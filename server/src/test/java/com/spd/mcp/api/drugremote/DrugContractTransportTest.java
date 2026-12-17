package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.http.ContentDisposition;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 文件传输隔离测试，不访问实际SPD合同或文件。 */
class DrugContractTransportTest {
  @Test void boundsContractListWhenTheBodyStalls() throws Exception {
    var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    var release=new java.util.concurrent.CountDownLatch(1);
    server.createContext("/",exchange->{
      try(exchange){
        exchange.sendResponseHeaders(200,2);
        exchange.getResponseBody().write('{');
        exchange.getResponseBody().flush();
        release.await(25,java.util.concurrent.TimeUnit.SECONDS);
      } catch(InterruptedException error){Thread.currentThread().interrupt();}
    });
    server.start();
    try {
      var client=client(server.getAddress().getPort());
      long started=System.nanoTime();
      assertThatThrownBy(()->client.list("test-instance",49))
          .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("SPD_CONTRACT_UNAVAILABLE"));
      assertThat((System.nanoTime()-started)/1_000_000).isBetween(13000L,20000L);
    } finally {release.countDown();server.stop(0);}
  }
  private DrugContractTransport client(int port){
    var db=mock(JdbcTemplate.class);var auth=mock(AuthContext.class);var tenant=mock(TenantContext.class);
    when(tenant.currentTenantId()).thenReturn(1L);when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"testMCP","test",Set.of("drugs:read"))));
    when(db.queryForList(anyString(),eq(1L),eq("test-instance"),eq("testMCP"))).thenReturn(List.of(Map.of(
      "api_base_url","http://127.0.0.1:"+port,"client_id","test-client","secret_env","SPD_DRUG_TEST_SECRET","user_id",1003L,"supplier_id",23L)));
    return new DrugContractTransport(db,tenant,auth,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,"http://127.0.0.1:"+port).withProperty("SPD_DRUG_TEST_SECRET","test-secret-with-at-least-thirty-two-bytes"),new ObjectMapper());
  }
  @Test void streamsExactBytesWithSafeChineseFilename() throws Exception {
    byte[] expected="TEST CONTRACT ONLY 非真实合同".getBytes(StandardCharsets.UTF_8);
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{exchange.getResponseHeaders().set("Content-Disposition",ContentDisposition.attachment().filename("测试合同.pdf",StandardCharsets.UTF_8).build().toString());
      exchange.sendResponseHeaders(200,expected.length);try(var out=exchange.getResponseBody()){out.write(expected);}});
    server.start();try{
      var response=client(server.getAddress().getPort()).download("test-instance",49,1);var out=new ByteArrayOutputStream();response.getBody().writeTo(out);
      assertThat(out.toByteArray()).isEqualTo(expected);assertThat(response.getHeaders().getContentDisposition().getFilename()).isEqualTo("测试合同.pdf");
      assertThat(response.getHeaders().getContentLength()).isEqualTo(expected.length);assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
    }finally{server.stop(0);}
  }
  @Test void rejectsOversizedDeclaredFile() throws Exception {
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{exchange.sendResponseHeaders(200,21L*1024*1024);exchange.close();});server.start();
    try{var client=client(server.getAddress().getPort());assertThatThrownBy(()->client.download("test-instance",49,1))
      .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getStatus().value()).isEqualTo(413));}finally{server.stop(0);}
  }
  @Test void preservesHiddenContract404() throws Exception {
    HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
    server.createContext("/",exchange->{exchange.sendResponseHeaders(404,-1);exchange.close();});server.start();
    try{var client=client(server.getAddress().getPort());assertThatThrownBy(()->client.download("test-instance",49,1))
      .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getStatus().value()).isEqualTo(404));}finally{server.stop(0);}
  }
}
