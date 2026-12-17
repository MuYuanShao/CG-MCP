package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockMultipartFile;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 合同上传的隔离传输契约测试，不连接真实SPD文件存储。 */
class DrugContractUploadTransportTest {
  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(strings={"wrong-key","missing-accepted"})
  void rejectsAnInvalidLookupReceipt(String scenario) throws Exception {
    String key="test-upload-key-0001";
    var mapper=new ObjectMapper();
    var envelope=mapper.createObjectNode().put("success",true);
    var receipt=envelope.putObject("data").put("uploadKey",scenario.equals("wrong-key")?"unrelated-key":key);
    if(scenario.equals("wrong-key"))receipt.put("accepted",true);
    byte[] body=mapper.writeValueAsBytes(envelope);
    var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{
      exchange.sendResponseHeaders(200,body.length);
      try(var out=exchange.getResponseBody()){out.write(body);}
    });
    server.start();
    try {
      assertThatThrownBy(()->client(server.getAddress().getPort(),true).exchange("test-instance",49,key,null,null))
          .isInstanceOfSatisfying(BusinessException.class,error->{
            assertThat(error.getCode()).isEqualTo("CONTRACT_UPLOAD_LOOKUP_FAILED");
            assertThat(error.getStatus().value()).isEqualTo(503);
          });
      assertThatThrownBy(()->client(server.getAddress().getPort(),true)
          .exchange("test-instance",49,key,file(),future()))
          .isInstanceOfSatisfying(BusinessException.class,error->
              assertThat(error.getCode()).isEqualTo("CONTRACT_UPLOAD_RESULT_UNCERTAIN"));
    } finally {server.stop(0);}
  }
  private static final String SECRET="test-secret-with-at-least-thirty-two-bytes";
  private static String future(){return java.time.LocalDate.now().plusYears(1).toString();}
  private final JdbcTemplate db=mock(JdbcTemplate.class);
  private DrugContractUploadTransport client(int port,boolean upload){
    var auth=mock(AuthContext.class);var tenant=mock(TenantContext.class);
    when(tenant.currentTenantId()).thenReturn(1L);when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"testMCP","test",
        upload?Set.of("drugs:read","drugs:submit","drugs:contracts:upload"):Set.of("drugs:read","drugs:submit"))));
    when(db.queryForList(anyString(),eq(1L),eq("test-instance"),eq("testMCP"))).thenReturn(List.of(Map.of("api_base_url","http://127.0.0.1:"+port,
        "client_id","test-client","secret_env","SPD_DRUG_TEST_SECRET","user_id",1003L,"supplier_id",23L)));
    return new DrugContractUploadTransport(db,tenant,auth,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,"http://127.0.0.1:"+port).withProperty("SPD_DRUG_TEST_SECRET",SECRET),new ObjectMapper(),mock(DrugOperationJournal.class));
  }
  private MockMultipartFile file(){return new MockMultipartFile("file","测试合同.pdf","application/pdf","%PDF-TEST-ONLY".getBytes(StandardCharsets.UTF_8));}
  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(strings={"暂未查到本人上传结果","<html>Not Found</html>","药品不存在或未授权"})
  void distinguishesMissingReceiptFromUnrecognized404(String message) throws Exception {
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{
      String body=message.startsWith("<")?message:"{\"message\":\""+message+"\"}";
      byte[] bytes=body.getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(404,bytes.length);
      try(var out=exchange.getResponseBody()){out.write(bytes);}
    });
    server.start();
    try {
      var transport=client(server.getAddress().getPort(),true);
      assertThatThrownBy(()->transport.exchange("test-instance",49,"test-upload-key-0001",null,null))
          .isInstanceOfSatisfying(BusinessException.class,error->
              assertThat(error.getStatus().value()).isEqualTo(message.equals("暂未查到本人上传结果")?404:503));
    } finally {server.stop(0);}
  }
  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(ints={408,422,429,302,499})
  void preservesRemoteStatusOrLeavesUploadUncertain(int status) throws Exception {
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{exchange.sendResponseHeaders(status,-1);exchange.close();});
    server.start();
    try {
      assertThatThrownBy(()->client(server.getAddress().getPort(),true)
          .exchange("test-instance",49,"test-upload-key-0001",file(),future()))
          .isInstanceOfSatisfying(BusinessException.class,error->{
            boolean uncertain=status==302||status==499;
            assertThat(error.getStatus().value()).isEqualTo(uncertain?503:status);
            assertThat(error.getCode()).isEqualTo(uncertain?"CONTRACT_UPLOAD_RESULT_UNCERTAIN":"SPD_CONTRACT_UPLOAD_"+status);
          });
    } finally {server.stop(0);}
  }
  @Test void submissionPermissionDoesNotGrantUpload(){var client=client(1,false);clearInvocations(db);
    assertThatThrownBy(()->client.exchange("test-instance",49,"test-upload-key-0001",file(),future()))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getStatus().value()).isEqualTo(403));verifyNoInteractions(db);}
  @Test void signsActualBytesAndMetadataWithV3()throws Exception{
    AtomicReference<Map<String,String>> captured=new AtomicReference<>();AtomicReference<byte[]> bytes=new AtomicReference<>();
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/",exchange->{
      Map<String,String> headers=new HashMap<>();for(String name:List.of("x-mcp-upload-version","x-mcp-file-name","x-mcp-file-type","x-mcp-expiry-date","x-mcp-timestamp","x-mcp-nonce","x-mcp-signature"))headers.put(name,exchange.getRequestHeaders().getFirst(name));
      captured.set(headers);bytes.set(exchange.getRequestBody().readAllBytes());byte[] body="{\"success\":true,\"data\":{\"accepted\":true,\"uploadKey\":\"test-upload-key-0001\",\"contractId\":1}}".getBytes();exchange.sendResponseHeaders(200,body.length);try(var out=exchange.getResponseBody()){out.write(body);}});
    server.start();try{client(server.getAddress().getPort(),true).exchange("test-instance",49,"test-upload-key-0001",file(),future());
      var headers=captured.get();assertThat(bytes.get()).isEqualTo(file().getBytes());assertThat(headers.get("x-mcp-upload-version")).isEqualTo("3");
      String canonical=String.join("\n","MCP-CONTRACT-V3","POST","/api/v1/integration/mcp/drugs/49/contracts/uploads","test-client","1","1003","23","test-upload-key-0001",
          HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes.get())),headers.get("x-mcp-file-name"),"application/pdf",future(),headers.get("x-mcp-timestamp"),headers.get("x-mcp-nonce"));
      Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
      assertThat(headers.get("x-mcp-signature")).isEqualTo(Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))));
    }finally{server.stop(0);}
  }
  @Test void upstreamFailureDoesNotClaimUploadFailed()throws Exception{
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/",exchange->{exchange.sendResponseHeaders(500,-1);exchange.close();});server.start();
    try{var client=client(server.getAddress().getPort(),true);assertThatThrownBy(()->client.exchange("test-instance",49,"test-upload-key-0001",file(),future()))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("CONTRACT_UPLOAD_RESULT_UNCERTAIN"));}finally{server.stop(0);}
  }
  @Test void emptyFileRejectedBeforeRemoteConfig(){var client=client(1,true);clearInvocations(db);
    assertThatThrownBy(()->client.exchange("test-instance",49,"test-upload-key-0001",new MockMultipartFile("file",new byte[0]),""))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getStatus().value()).isEqualTo(413));verifyNoInteractions(db);}
  @Test void rejectsContentThatDoesNotMatchItsDeclaredType(){
    var client=client(1,true);
    assertThatThrownBy(()->client.exchange("test-instance",49,"test-upload-key-0001",
        new MockMultipartFile("file","合同.pdf","application/pdf","<html>alert(1)</html>".getBytes(StandardCharsets.UTF_8)),future()))
        .isInstanceOfSatisfying(BusinessException.class,error->{
          assertThat(error.getCode()).isEqualTo("CONTRACT_FILE_INVALID");
          assertThat(error.getStatus().value()).isEqualTo(400);
        });
    assertThatThrownBy(()->client.exchange("test-instance",49,"test-upload-key-0001",
        new MockMultipartFile("file","合同.png","image/png",file().getBytes()),future()))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("CONTRACT_FILE_INVALID"));
  }
  @Test void rejectsALookupStyleFileName(){
    assertThatThrownBy(()->client(1,true).exchange("test-instance",49,"test-upload-key-0001",
        new MockMultipartFile("file","../合同.pdf","application/pdf",file().getBytes()),future()))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("CONTRACT_FILE_INVALID"));
  }
  @Test void acceptsTheDocumentedTypesByTheirRealHeaders()throws Exception{
    var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{String key=exchange.getRequestHeaders().getFirst("x-mcp-idempotency-key");byte[] body=("{\"success\":true,\"data\":{\"accepted\":true,\"uploadKey\":\""+key+"\"}}").getBytes();exchange.sendResponseHeaders(200,body.length);try(var out=exchange.getResponseBody()){out.write(body);}});
    server.start();
    try{
      var client=client(server.getAddress().getPort(),true);
      byte[] png={(byte)0x89,'P','N','G',0x0d,0x0a,0x1a,0x0a,1,2,3};
      byte[] jpeg={(byte)0xff,(byte)0xd8,(byte)0xff,(byte)0xe0,1,2,3};
      assertThat(client.exchange("test-instance",49,"test-upload-key-0001",new MockMultipartFile("file","合同.png","image/png",png),future()).path("accepted").asBoolean()).isTrue();
      assertThat(client.exchange("test-instance",49,"test-upload-key-0002",new MockMultipartFile("file","合同.jpg","image/jpeg",jpeg),future()).path("accepted").asBoolean()).isTrue();
    }finally{server.stop(0);}
  }
}
