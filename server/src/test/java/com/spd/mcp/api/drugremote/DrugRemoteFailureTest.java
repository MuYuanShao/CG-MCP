package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.AuthenticatedUser;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 隔离的传输故障注入，不作为SPD业务API或业务数据源。 */
class DrugRemoteFailureTest {
  private DrugRemoteQueryController controller(int port) {
    JdbcTemplate db=mock(JdbcTemplate.class);
    TenantContext tenant=mock(TenantContext.class);
    AuthContext auth=mock(AuthContext.class);
    when(tenant.currentTenantId()).thenReturn(1L);
    when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"testMCP","drug_reader",Set.of("drugs:read"))));
    when(db.queryForList(anyString(),eq(1L),eq("fault-instance"),eq("testMCP"))).thenReturn(List.of(Map.of(
        "api_base_url","http://127.0.0.1:"+port,"client_id","test-client","secret_env","SPD_DRUG_TEST_SECRET","user_id",1003L,"supplier_id",23L)));
    return new DrugRemoteQueryController(db,tenant,auth,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,"http://127.0.0.1:"+port)
        .withProperty("SPD_DRUG_TEST_SECRET","test-only-secret-with-at-least-32-bytes"),new ObjectMapper());
  }

  private void assertRemoteFailure(int upstream,String body,int expected,String code) throws Exception {
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{byte[] bytes=body.getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(upstream,bytes.length);try(var out=exchange.getResponseBody()){out.write(bytes);}});
    server.start();
    try {var client=controller(server.getAddress().getPort());
      assertThatThrownBy(()->client.list("fault-instance","","","",1,20))
          .isInstanceOfSatisfying(BusinessException.class,error->{assertThat(error.getStatus().value()).isEqualTo(expected);assertThat(error.getCode()).isEqualTo(code);});
    } finally {server.stop(0);}
  }

  @Test void mapsRemoteAuthorizationFailure() throws Exception {assertRemoteFailure(401,"denied",403,"SPD_DRUG_REMOTE_401");}
  @Test void mapsRemoteServerFailure() throws Exception {assertRemoteFailure(500,"failed",502,"SPD_DRUG_REMOTE_500");}
  @Test void rejectsInvalidEnvelope() throws Exception {assertRemoteFailure(200,"{\"success\":false,\"data\":null}",502,"SPD_DRUG_RESPONSE_INVALID");}
  @Test void rejectsOversizedBody() throws Exception {assertRemoteFailure(200,"x".repeat(2*1024*1024+1),502,"SPD_DRUG_RESPONSE_TOO_LARGE");}

  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(booleans={false,true})
  void timesOutEvenIfUpstreamHasStartedTheBody(boolean partialBody) throws Exception {
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    var release=new java.util.concurrent.CountDownLatch(1);
    server.createContext("/",exchange->{
      try {
        if(partialBody){
          exchange.sendResponseHeaders(200,2);
          exchange.getResponseBody().write('{');
          exchange.getResponseBody().flush();
        }
        release.await(20,java.util.concurrent.TimeUnit.SECONDS);
      } catch(InterruptedException ex){Thread.currentThread().interrupt();}
      finally{exchange.close();}
    });
    server.start();
    try {var client=controller(server.getAddress().getPort());long start=System.nanoTime();
      assertThatThrownBy(()->client.list("fault-instance","","","",1,20))
          .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("SPD_DRUG_UNAVAILABLE"));
      assertThat((System.nanoTime()-start)/1_000_000).isBetween(8000L,15000L);
    }finally{release.countDown();server.stop(0);}
  }
}
