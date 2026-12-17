package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class DrugReturnSignTransportTest {
 static final String KEY="return-sign-test-key-0001",SECRET="return-sign-transport-secret-over-32-bytes";
 final ObjectMapper mapper=new ObjectMapper();final JdbcTemplate db=mock(JdbcTemplate.class);final DrugOperationJournal journal=mock(DrugOperationJournal.class);
 DrugSubmissionTransport transport(int port,Set<String> permissions) {
  var auth=mock(AuthContext.class);var tenant=mock(TenantContext.class);when(tenant.currentTenantId()).thenReturn(7L);
  when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(7L,"testMCP","test",permissions)));
  when(db.queryForList(anyString(),eq(7L),eq("local"),eq("testMCP"))).thenReturn(List.of(Map.of("api_base_url","http://127.0.0.1:"+port,"client_id","test-client","secret_env","SPD_DRUG_TEST_SECRET","user_id",1003L,"supplier_id",23L)));
  return new DrugSubmissionTransport(db,tenant,auth,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,"http://127.0.0.1:"+port).withProperty("SPD_DRUG_TEST_SECRET",SECRET),mapper,journal);
 }
 JsonNode confirmation(){return mapper.createObjectNode().put("confirm",true);}
 String receipt(){return "{\"success\":true,\"data\":{\"accepted\":true,\"returnId\":42,\"status\":\"SIGNED\",\"signedAt\":\"2026-11-20T15:00:00\",\"requestKey\":\""+KEY+"\"}}";}
 @Test void bindsBodyRequestKeyPathAndSupplierInWriteSignature()throws Exception {
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);var calls=new AtomicInteger();var errors=new ArrayList<Throwable>();
  server.createContext("/",e->{try {
   calls.incrementAndGet();assertThat(e.getRequestURI().toString()).isEqualTo("/api/v1/integration/mcp/drugs/returns/42/sign");assertThat(e.getRequestMethod()).isEqualTo("POST");
   var body=e.getRequestBody().readAllBytes();var h=e.getRequestHeaders();assertThat(new String(body,StandardCharsets.UTF_8)).isEqualTo("{\"confirm\":true}");assertThat(h.getFirst("x-mcp-idempotency-key")).isEqualTo(KEY);
   String canonical=String.join("\n","MCP-WRITE-V2","POST",e.getRequestURI().toString(),"test-client","7","1003","23",KEY,HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(body)),h.getFirst("x-mcp-timestamp"),h.getFirst("x-mcp-nonce"));
   var mac=javax.crypto.Mac.getInstance("HmacSHA256");mac.init(new javax.crypto.spec.SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));assertThat(h.getFirst("x-mcp-signature")).isEqualTo(Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))));
  }catch(Throwable error){errors.add(error);}byte[] bytes=receipt().getBytes(StandardCharsets.UTF_8);e.sendResponseHeaders(200,bytes.length);e.getResponseBody().write(bytes);e.close();});server.start();
  try {var result=transport(server.getAddress().getPort(),Set.of("drugs:read","drugs:returns:sign")).exchangeReturnSign("local",42,KEY,confirmation());assertThat(result.path("status").asText()).isEqualTo("SIGNED");assertThat(errors).isEmpty();assertThat(calls).hasValue(1);
   verify(journal).begin(any(),eq(DrugOperationJournal.Kind.RETURN_SIGN),eq(KEY),eq("/42/sign"),isNull());
   verify(journal).accepted(any(),eq(DrugOperationJournal.Kind.RETURN_SIGN),eq(KEY),isNull());
  }finally{server.stop(0);}
 }
 @Test void legacyWriteRightsDoNotGrantSignPermission() {
  var client=transport(1,Set.of("drugs:read","drugs:submit","drugs:purchase:ship","drugs:contracts:upload"));
  assertThatThrownBy(()->client.exchangeReturnSign("local",42,KEY,confirmation())).isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getStatus().value()).isEqualTo(403));verify(db,never()).queryForList(anyString(),any(Object[].class));
 }
 @Test void invalidKeyOrIdCannotReachHospital() {
  var client=transport(1,Set.of("drugs:read","drugs:returns:sign"));
  assertThatThrownBy(()->client.exchangeReturnSign("local",42,"short",confirmation())).isInstanceOf(BusinessException.class);
  assertThatThrownBy(()->client.exchangeReturnSign("local",0,KEY,confirmation())).isInstanceOf(BusinessException.class);verify(db,never()).queryForList(anyString(),any(Object[].class));
 }
 @ParameterizedTest @ValueSource(strings={"accepted","id","status","time","key","envelope"})
 void invalidReceiptsRemainUncertain(String field)throws Exception {
  var root=(com.fasterxml.jackson.databind.node.ObjectNode)mapper.readTree(receipt());var data=(com.fasterxml.jackson.databind.node.ObjectNode)root.get("data");
  switch(field){case "accepted"->data.put("accepted","true");case "id"->data.put("returnId",43);case "status"->data.put("status","SHIPPED");case "time"->data.remove("signedAt");case "key"->data.put("requestKey","wrong-key");default->root.put("success",false);}
  assertFailure(200,mapper.writeValueAsString(root),503,"RETURN_SIGN_RESULT_UNCERTAIN");
 }
 @ParameterizedTest @ValueSource(ints={403,404,409}) void preservesDefiniteUpstreamDenials(int status)throws Exception {assertFailure(status,"{\"message\":\"请核对退货状态\"}",status,"SPD_RETURN_SIGN_"+status);}
 @Test void serverErrorDoesNotAutomaticallyRetryOrClaimFailure()throws Exception {assertFailure(500,"{}",503,"RETURN_SIGN_RESULT_UNCERTAIN");}
 void assertFailure(int remote,String payload,int expected,String code)throws Exception {
  var calls=new AtomicInteger();var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/",e->{calls.incrementAndGet();e.getRequestBody().readAllBytes();byte[] bytes=payload.getBytes(StandardCharsets.UTF_8);e.sendResponseHeaders(remote,bytes.length);e.getResponseBody().write(bytes);e.close();});server.start();
  try {assertThatThrownBy(()->transport(server.getAddress().getPort(),Set.of("drugs:read","drugs:returns:sign")).exchangeReturnSign("local",42,KEY,confirmation())).isInstanceOfSatisfying(BusinessException.class,e->{assertThat(e.getStatus().value()).isEqualTo(expected);assertThat(e.getCode()).isEqualTo(code);});assertThat(calls).hasValue(1);}finally{server.stop(0);}
 }
}
