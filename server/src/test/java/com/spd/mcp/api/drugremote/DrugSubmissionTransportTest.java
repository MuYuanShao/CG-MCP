package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 提交传输的隔离契约测试，不向实际SPD写业务数据。 */
class DrugSubmissionTransportTest {
  @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"wrong-drug","missing-drug","wrong-status"})
  void neverConfirmsAnEditReceiptForTheWrongDrugOrInvalidStatus(String scenario)throws Exception{
    var mapper=new ObjectMapper();var envelope=mapper.createObjectNode().put("success",true);var data=envelope.putObject("data").put("accepted",true).put("submissionKey","test-key-000000001").put("businessStatus",scenario.equals("wrong-status")?"IMPORTED":"PENDING");
    if(!scenario.equals("missing-drug"))data.put("drugId",scenario.equals("wrong-drug")?99:46);byte[] response=mapper.writeValueAsBytes(envelope);
    var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/",exchange->{exchange.sendResponseHeaders(200,response.length);try(var out=exchange.getResponseBody()){out.write(response);}});server.start();
    try{assertThatThrownBy(()->transport(server.getAddress().getPort(),true).exchange("test-instance","/edits/46","test-key-000000001",mapper.createObjectNode())).isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("SUBMISSION_RESULT_UNCERTAIN"));verify(journal,never()).accepted(any(),any(),anyString(),any());}finally{server.stop(0);}
  }
  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(strings={"wrong-key","missing-accepted","wrong-key-edit","missing-accepted-edit"})
  void rejectsAnInvalidLookupReceipt(String scenario) throws Exception {
    String key="test-key-000000001";
    var mapper=new ObjectMapper();
    var envelope=mapper.createObjectNode().put("success",true);
    var receipt=envelope.putObject("data").put("submissionKey",scenario.startsWith("wrong-key")?"unrelated-key":key);
    if(scenario.startsWith("wrong-key"))receipt.put("accepted",true);
    byte[] body=mapper.writeValueAsBytes(envelope);
    var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{
      exchange.sendResponseHeaders(200,body.length);
      try(var out=exchange.getResponseBody()){out.write(body);}
    });
    server.start();
    try {
      assertThatThrownBy(()->transport(server.getAddress().getPort(),true).exchange("test-instance",(scenario.endsWith("-edit")?"/edits/by-key/":"/by-key/")+key,null,null))
          .isInstanceOfSatisfying(BusinessException.class,error->{
            assertThat(error.getCode()).isEqualTo("SUBMISSION_REMOTE_UNAVAILABLE");
            assertThat(error.getStatus().value()).isEqualTo(503);
          });
      assertThatThrownBy(()->transport(server.getAddress().getPort(),true)
          .exchange("test-instance",scenario.endsWith("-edit")?"/edits/46":"",key,mapper.createObjectNode()))
          .isInstanceOfSatisfying(BusinessException.class,error->
              assertThat(error.getCode()).isEqualTo("SUBMISSION_RESULT_UNCERTAIN"));
    } finally {server.stop(0);}
  }
  private final JdbcTemplate db=mock(JdbcTemplate.class);
  private final DrugOperationJournal journal=mock(DrugOperationJournal.class);
  private DrugSubmissionTransport transport(int port,boolean canSubmit){
    return transport(port,canSubmit?Set.of("drugs:read","drugs:submit"):Set.of("drugs:read"));
  }
  private DrugSubmissionTransport transport(int port,Set<String> permissions){
    AuthContext auth=mock(AuthContext.class);TenantContext tenant=mock(TenantContext.class);
    when(tenant.currentTenantId()).thenReturn(1L);
    when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"testMCP","test",permissions)));
    when(db.queryForList(anyString(),eq(1L),eq("test-instance"),eq("testMCP"))).thenReturn(List.of(Map.of(
        "api_base_url","http://127.0.0.1:"+port,"client_id","test-client","secret_env","SPD_DRUG_TEST_SECRET","user_id",1003L,"supplier_id",23L)));
    return new DrugSubmissionTransport(db,tenant,auth,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,"http://127.0.0.1:"+port).withProperty("SPD_DRUG_TEST_SECRET","test-only-secret-with-more-than-32-bytes"),new ObjectMapper(),journal);
  }
  @Test void purchaseReplyUsesBoundSupplierAndIndependentReplyPermission() throws Exception {
    var actual = new java.util.concurrent.atomic.AtomicReference<String>();
    var headers = new java.util.concurrent.atomic.AtomicReference<com.sun.net.httpserver.Headers>();
    var server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/api/v1/integration/mcp/purchase-orders/42/decision",exchange -> {
      actual.set(new String(exchange.getRequestBody().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8));
      headers.set(exchange.getRequestHeaders());
      byte[] result="{\"success\":true,\"data\":{\"decision\":\"CONFIRMED\"}}".getBytes();
      exchange.sendResponseHeaders(200,result.length);
      try(var out=exchange.getResponseBody()){out.write(result);}
    });
    server.start();
    try {
      var payload=new ObjectMapper().createObjectNode().put("decision","CONFIRMED");
      int port=server.getAddress().getPort();
      assertThatThrownBy(()->transport(port,true).exchangePurchase("test-instance","/42/decision",payload))
          .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getStatus().value()).isEqualTo(403));
      assertThat(actual.get()).isNull();
      var reply=transport(port,Set.of("drugs:read","drugs:purchase:reply")).exchangePurchase("test-instance","/42/decision",payload);
      assertThat(reply.path("decision").asText()).isEqualTo("CONFIRMED");
      assertThat(actual.get()).isEqualTo(payload.toString());
      assertThat(headers.get().getFirst("x-mcp-supplier")).isEqualTo("23");
      assertThat(headers.get().getFirst("x-mcp-write-version")).isEqualTo("2");
      assertThat(headers.get().getFirst("x-mcp-signature")).isNotBlank();
      verifyNoInteractions(journal);
    } finally { server.stop(0); }
  }
  @Test void purchaseShipmentUsesIndependentShipmentPermission() throws Exception {
    var received=new java.util.concurrent.atomic.AtomicReference<String>();
    var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/api/v1/integration/mcp/purchase-orders/42/shipment",exchange->{
      received.set(new String(exchange.getRequestBody().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8));
      byte[] result="{\"success\":true,\"data\":{\"logisticsStatus\":\"SHIPPED\"}}".getBytes();
      exchange.sendResponseHeaders(200,result.length);
      try(var out=exchange.getResponseBody()){out.write(result);}
    });
    server.start();
    try {
      int port=server.getAddress().getPort();
      var shipment=new ObjectMapper().createObjectNode().put("trackingNumber","UAT-WAYBILL-01");
      assertThatThrownBy(()->transport(port,Set.of("drugs:read","drugs:purchase:reply"))
          .exchangePurchase("test-instance","/42/shipment",shipment))
          .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getStatus().value()).isEqualTo(403));
      assertThat(received.get()).isNull();
      var result=transport(port,Set.of("drugs:read","drugs:purchase:ship"))
          .exchangePurchase("test-instance","/42/shipment",shipment);
      assertThat(result.path("logisticsStatus").asText()).isEqualTo("SHIPPED");
      assertThat(received.get()).isEqualTo(shipment.toString());
    } finally {server.stop(0);}
  }
  @Test void purchaseAcceptanceIsSignedReadWithBoundSupplierAndFullPagingTarget() throws Exception {
    var headers=new java.util.concurrent.atomic.AtomicReference<com.sun.net.httpserver.Headers>();
    var target=new java.util.concurrent.atomic.AtomicReference<String>();
    var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/api/v1/integration/mcp/purchase-orders/42/acceptance",exchange->{
      headers.set(exchange.getRequestHeaders());target.set(exchange.getRequestURI().toString());
      byte[] result="{\"success\":true,\"data\":{\"receipt\":{\"receivedQty\":1},\"items\":[],\"totalItems\":0}}".getBytes();
      exchange.sendResponseHeaders(200,result.length);
      try(var out=exchange.getResponseBody()){out.write(result);}
    });
    server.start();
    try {
      var result=transport(server.getAddress().getPort(),false).exchangePurchase("test-instance","/42/acceptance?page=1&size=20",null);
      assertThat(result.path("receipt").path("receivedQty").asInt()).isEqualTo(1);
      assertThat(target.get()).isEqualTo("/api/v1/integration/mcp/purchase-orders/42/acceptance?page=1&size=20");
      assertThat(headers.get().getFirst("x-mcp-supplier")).isEqualTo("23");
      assertThat(headers.get().getFirst("x-mcp-signature")).isNotBlank();
      assertThat(headers.get().getFirst("x-mcp-write-version")).isNull();
      verifyNoInteractions(journal);
    } finally { server.stop(0); }
  }
  @Test void readOnlyUserCannotSubmit() throws Exception {
    var client=transport(1,false);clearInvocations(db);
    assertThatThrownBy(()->client.exchange("test-instance","","test-key-000000001",new ObjectMapper().readTree("{}")))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getStatus().value()).isEqualTo(403));
    verifyNoInteractions(db);
  }
  @Test void retryPreservesKeyAndBodyButUsesNewNonce() throws Exception {
    List<String> bodies=new ArrayList<>(),keys=new ArrayList<>(),nonces=new ArrayList<>(),versions=new ArrayList<>();
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{bodies.add(new String(exchange.getRequestBody().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8));
      keys.add(exchange.getRequestHeaders().getFirst("x-mcp-idempotency-key"));nonces.add(exchange.getRequestHeaders().getFirst("x-mcp-nonce"));versions.add(exchange.getRequestHeaders().getFirst("x-mcp-write-version"));
      byte[] response="{\"success\":true,\"data\":{\"id\":\"same-submission\",\"accepted\":true,\"submissionKey\":\"test-key-000000001\"}}".getBytes();exchange.sendResponseHeaders(200,response.length);try(var out=exchange.getResponseBody()){out.write(response);}});
    server.start();try {var client=transport(server.getAddress().getPort(),true);var draft=new ObjectMapper().readTree("{\"genericName\":\"TEST\"}");
      client.exchange("test-instance","","test-key-000000001",draft);client.exchange("test-instance","","test-key-000000001",draft);
      assertThat(keys).containsExactly("test-key-000000001","test-key-000000001");assertThat(bodies).hasSize(2);assertThat(bodies.get(0)).isEqualTo(bodies.get(1));
      assertThat(nonces.get(0)).isNotEqualTo(nonces.get(1));assertThat(versions).containsExactly("2","2");
    }finally{server.stop(0);}
  }
  private void error(int status,String response,String code,int expected) throws Exception {
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/",exchange->{byte[] bytes=response.getBytes();exchange.sendResponseHeaders(status,bytes.length);try(var out=exchange.getResponseBody()){out.write(bytes);}});
    server.start();try{var client=transport(server.getAddress().getPort(),true);var draft=new ObjectMapper().readTree("{}");
      assertThatThrownBy(()->client.exchange("test-instance","","test-key-000000001",draft)).isInstanceOfSatisfying(BusinessException.class,ex->{assertThat(ex.getCode()).isEqualTo(code);assertThat(ex.getStatus().value()).isEqualTo(expected);});
    }finally{server.stop(0);}
  }
  @Test void serverFailureMeansUnknownSubmissionResult() throws Exception {error(500,"failed","SUBMISSION_RESULT_UNCERTAIN",503);}
  @Test void conflictPreservesHttpSemantics() throws Exception {error(409,"{\"message\":\"key conflict\"}","SPD_SUBMISSION_409",409);}
  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(strings={"尚未查到该提交号","<html>Not Found</html>","路由不存在"})
  void onlyRecognizedLookup404AllowsSameKeyRetry(String message) throws Exception {
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{
      String body=message.startsWith("<")?message:"{\"message\":\""+message+"\"}";
      byte[] bytes=body.getBytes(java.nio.charset.StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(404,bytes.length);
      try(var out=exchange.getResponseBody()){out.write(bytes);}
    });
    server.start();
    try {
      var client=transport(server.getAddress().getPort(),true);
      assertThatThrownBy(()->client.exchange("test-instance","/by-key/test-key-000000001",null,null))
          .isInstanceOfSatisfying(BusinessException.class,ex->
              assertThat(ex.getStatus().value()).isEqualTo(message.equals("尚未查到该提交号")?404:503));
    }finally{server.stop(0);}
  }
  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(ints={408,422,429})
  void remoteClientStatusesAreNotConvertedToValidationFailure(int status) throws Exception {
    error(status,"{\"message\":\"retry later\"}","SPD_SUBMISSION_"+status,status);
  }
  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(ints={302,499})
  void redirectsAndUnknownStatusesRemainUncertain(int status) throws Exception {
    error(status,"unexpected","SUBMISSION_RESULT_UNCERTAIN",503);
  }
  @Test void previewUsesAuthorizedPostWithoutCreatingSubmissionJournal() throws Exception {
    var received = new java.util.concurrent.atomic.AtomicReference<byte[]>();
    var version = new java.util.concurrent.atomic.AtomicReference<String>();
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/api/v1/integration/mcp/drug-submissions/batch-preview", exchange -> {
      received.set(new ObjectMapper().readTree(exchange.getRequestBody()).binaryValue());
      version.set(exchange.getRequestHeaders().getFirst("x-mcp-write-version"));
      byte[] response = "{\"success\":true,\"data\":{\"rows\":[]}}".getBytes();
      exchange.sendResponseHeaders(200, response.length);
      try (var out = exchange.getResponseBody()) { out.write(response); }
    });
    server.start();
    try {
      int port = server.getAddress().getPort();
      byte[] fixture = {80, 75, 3, 4};
      assertThat(transport(port, true).preview("test-instance", fixture).path("rows").isArray()).isTrue();
      assertThat(received.get()).isEqualTo(fixture);
      assertThat(version.get()).isEqualTo("2");
      assertThatThrownBy(() -> transport(port, false).preview("test-instance", fixture))
          .isInstanceOfSatisfying(BusinessException.class, error -> assertThat(error.getStatus().value()).isEqualTo(403));
      verifyNoInteractions(journal);
    } finally { server.stop(0); }
  }
  @Test void withContractRequiresTheIndependentUploadPermission() throws Exception {
    var draft=new ObjectMapper().readTree("{\"draft\":{\"genericName\":\"TEST\"},\"contract\":{\"expiryDate\":\"2029-01-01\"}}");
    var client=transport(1,true);clearInvocations(db);
    assertThatThrownBy(()->client.exchange("test-instance","/with-contract","test-key-000000001",draft))
        .isInstanceOfSatisfying(BusinessException.class,error->{
          assertThat(error.getCode()).isEqualTo("PERMISSION_DENIED");
          assertThat(error.getStatus().value()).isEqualTo(403);
        });
    verifyNoInteractions(db, journal);
  }
  @Test void withContractForwardsTheFileAsMultipartWithV3Signature() throws Exception {
    var headers = new java.util.concurrent.atomic.AtomicReference<com.sun.net.httpserver.Headers>();
    var body = new java.util.concurrent.atomic.AtomicReference<byte[]>();
    var target = new java.util.concurrent.atomic.AtomicReference<String>();
    var server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/", exchange -> {
      headers.set(exchange.getRequestHeaders());
      target.set(exchange.getRequestURI().toString());
      body.set(exchange.getRequestBody().readAllBytes());
      byte[] response = "{\"success\":true,\"data\":{\"accepted\":true,\"submissionKey\":\"test-key-000000001\"}}".getBytes();
      exchange.sendResponseHeaders(200, response.length);
      try (var out = exchange.getResponseBody()) { out.write(response); }
    });
    server.start();
    try {
      byte[] draft = "{\"genericName\":\"TEST\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
      byte[] file = {(byte) 0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3};
      var data = transport(server.getAddress().getPort(), Set.of("drugs:read","drugs:submit","drugs:contracts:upload"))
          .exchangeContractMultipart("test-instance", "/with-contract", "test-key-000000001", draft, file,
              "合同.png", "image/png", "2029-01-01", "2027-06-30", 6, null);
      assertThat(data.path("accepted").asBoolean()).isTrue();
      assertThat(headers.get().getFirst("x-mcp-write-version")).isEqualTo("3");
      assertThat(headers.get().getFirst("x-mcp-file-type")).isEqualTo("image/png");
      assertThat(java.util.Base64.getDecoder().decode(headers.get().getFirst("x-mcp-file-name")))
          .isEqualTo("合同.png".getBytes(java.nio.charset.StandardCharsets.UTF_8));
      assertThat(headers.get().getFirst("Content-Type")).startsWith("multipart/form-data; boundary=");
      assertThat(target.get()).startsWith("/api/v1/integration/mcp/drug-submissions/with-contract?expiryDate=2029-01-01");
      var sent = new String(body.get(), java.nio.charset.StandardCharsets.ISO_8859_1);
      assertThat(sent).contains("name=\"draft\"").contains("genericName")
          .contains("name=\"file\"").contains(new String(file, java.nio.charset.StandardCharsets.ISO_8859_1));
      verify(journal).accepted(any(), eq(DrugOperationJournal.Kind.SUBMISSION), eq("test-key-000000001"), isNull());
    } finally { server.stop(0); }
  }

  @Test void withContractKeepsTheKeyAndIsJournaled() throws Exception {
    var body=new java.util.concurrent.atomic.AtomicReference<String>();
    var idempotency=new java.util.concurrent.atomic.AtomicReference<String>();
    var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{
      body.set(new String(exchange.getRequestBody().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8));
      idempotency.set(exchange.getRequestHeaders().getFirst("x-mcp-idempotency-key"));
      byte[] response="{\"success\":true,\"data\":{\"accepted\":true,\"submissionKey\":\"test-key-000000001\"}}".getBytes();
      exchange.sendResponseHeaders(200,response.length);
      try(var out=exchange.getResponseBody()){out.write(response);}
    });
    server.start();
    try {
      var draft=new ObjectMapper().readTree("{\"draft\":{\"genericName\":\"TEST\"},\"contract\":{\"expiryDate\":\"2029-01-01\",\"file\":\"JVBERi0=\"}}");
      transport(server.getAddress().getPort(),Set.of("drugs:read","drugs:submit","drugs:contracts:upload"))
          .exchange("test-instance","/with-contract","test-key-000000001",draft);
      assertThat(idempotency.get()).isEqualTo("test-key-000000001");
      assertThat(body.get()).isEqualTo(draft.toString());
      verify(journal).accepted(any(),eq(DrugOperationJournal.Kind.SUBMISSION),eq("test-key-000000001"),isNull());
    } finally { server.stop(0); }
  }
}
