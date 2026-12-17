package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.*;
import com.spd.mcp.api.tenant.TenantContext;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
class DrugSupplierReadTest {
 private DrugRemoteQueryController client(int port,JdbcTemplate db) {
  var auth=mock(AuthContext.class);var tenant=mock(TenantContext.class);when(tenant.currentTenantId()).thenReturn(1L);
  when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1003L,"testMCP","test",Set.of("drugs:read"))));
  when(db.queryForList(anyString(),eq(1L),eq("hospital"),eq("testMCP"))).thenReturn(List.of(Map.of("api_base_url","http://127.0.0.1:"+port,"client_id","test","secret_env","TEST_SECRET","user_id",1003L,"supplier_id",23L)));
  return new DrugRemoteQueryController(db,tenant,auth,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,"http://127.0.0.1:"+port)
    .withProperty("TEST_SECRET","supplier-read-test-secret-more-than-thirty-two-bytes"),new ObjectMapper());
 }
 @Test void routesToSignedSupplierReadEndpointsAndEncodesSearch() throws Exception {
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);var paths=new ArrayList<String>();
  server.createContext("/api/v1/integration/mcp/drugs/",exchange->{
   paths.add(exchange.getRequestURI().toString());assertThat(exchange.getRequestMethod()).isEqualTo("GET");
   assertThat(exchange.getRequestHeaders().getFirst("x-mcp-supplier")).isEqualTo("23");
   assertThat(exchange.getRequestHeaders().getFirst("x-mcp-signature")).isNotBlank();
   byte[] body="{\"success\":true,\"data\":{\"content\":[],\"totalElements\":0}}".getBytes(StandardCharsets.UTF_8);
   exchange.sendResponseHeaders(200,body.length);exchange.getResponseBody().write(body);exchange.close();
  });server.start();
  try {var c=client(server.getAddress().getPort(),mock(JdbcTemplate.class));
   c.inventory("hospital",2,"A&B",null,null,null);c.supplierReturns("hospital",0,"退货");c.supplierReturn("hospital",42,1);
   assertThat(paths).containsExactly("/api/v1/integration/mcp/drugs/inventory?page=2&size=20&keyword=A%26B",
    "/api/v1/integration/mcp/drugs/returns?page=0&size=20&keyword=%E9%80%80%E8%B4%A7",
    "/api/v1/integration/mcp/drugs/returns/42?page=1&size=20&keyword=");
  } finally {server.stop(0);}
 }
 @Test void invalidInputsFailBeforeReadingBindingOrCallingHospital() {
  var db=mock(JdbcTemplate.class);var c=client(1,db);
  assertThatThrownBy(()->c.inventory("hospital",-1,"",null,null,null)).isInstanceOf(BusinessException.class);
  assertThatThrownBy(()->c.supplierReturns("hospital",0,"x".repeat(101))).isInstanceOf(BusinessException.class);
  assertThatThrownBy(()->c.supplierReturn("hospital",0,0)).isInstanceOf(BusinessException.class);
  verify(db,never()).queryForList(anyString(),eq(1L),eq("hospital"),eq("testMCP"));
 }
 @Test void upstreamFailureIsNeverAnEmptyInventory() throws Exception {
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
  server.createContext("/",e->{e.sendResponseHeaders(503,-1);e.close();});server.start();
  try {var c=client(server.getAddress().getPort(),mock(JdbcTemplate.class));
   assertThatThrownBy(()->c.inventory("hospital",0,"",null,null,null)).isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getStatus().value()).isEqualTo(502));
  }finally{server.stop(0);}
 }
 @Test void stockDetailAndExpiryUseSignedScopeAndOldHospitalsCannotIgnoreExactFilters() throws Exception {
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
  var paths=new ArrayList<String>();
  server.createContext("/",e->{
   paths.add(e.getRequestURI().toString());
   assertThat(e.getRequestHeaders().getFirst("x-mcp-supplier")).isEqualTo("23");
   byte[] body="{\"success\":true,\"data\":{\"content\":[]}}".getBytes(StandardCharsets.UTF_8);
   e.sendResponseHeaders(200,body.length);e.getResponseBody().write(body);e.close();
  });
  server.start();
  try {
   var c=client(server.getAddress().getPort(),mock(JdbcTemplate.class));
   var expiry=LocalDate.of(2029,11,20);
   assertThatThrownBy(()->c.inventory("hospital",0,"","A&B",expiry,expiry))
       .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getCode()).isEqualTo("SPD_STOCK_FILTER_UNSUPPORTED"));
   c.inventoryBatch("hospital",42,"A&B",expiry);
   c.inventoryExpiryAlerts("hospital",0,"","A&B",expiry,null,"NEAR_EXPIRY");
   assertThat(paths).containsExactly(
       "/api/v1/integration/mcp/drugs/inventory?page=0&size=20&keyword=&batchNo=A%26B&expiryFrom=2029-11-20&expiryTo=2029-11-20",
       "/api/v1/integration/mcp/drugs/inventory/batch?drugId=42&batchNo=A%26B&expiryDate=2029-11-20",
       "/api/v1/integration/mcp/drugs/inventory/expiry-alerts?page=0&size=20&keyword=&batchNo=A%26B&expiryFrom=2029-11-20&status=NEAR_EXPIRY");
   assertThatThrownBy(()->c.inventoryExport("hospital","",null,null,null))
       .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getStatus().value()).isEqualTo(403));
  } finally {server.stop(0);}
 }
 @Test void forwardsEveryCombinedFilterInTheSignedRequest() throws Exception {
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);var paths=new ArrayList<String>();
  server.createContext("/",e->{
   paths.add(java.net.URLDecoder.decode(e.getRequestURI().getRawQuery(),StandardCharsets.UTF_8));
   assertThat(e.getRequestHeaders().getFirst("x-mcp-supplier")).isEqualTo("23");
   byte[] body="{\"success\":true,\"data\":{\"content\":[],\"totalElements\":0,\"catalogFilterVersion\":1}}".getBytes(StandardCharsets.UTF_8);
   e.sendResponseHeaders(200,body.length);e.getResponseBody().write(body);e.close();
  });server.start();
  try{
   var filters=new DrugCatalogFilters("测试&厂","批准","医保","片剂","0.25g","ENABLED");
   client(server.getAddress().getPort(),mock(JdbcTemplate.class)).filteredPage("hospital","药品",2,100,filters);
   assertThat(paths.get(0)).contains("page=2","catalogFilterVersion=1","keyword=药品","manufacturer=测试&厂","approvalNo=批准","insuranceCode=医保","dosageForm=片剂","specification=0.25g","state=ENABLED");
  }finally{server.stop(0);}
 }
 @Test void legacyHospitalCannotSilentlyIgnoreNewFilters() throws Exception {
  var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
  server.createContext("/",e->{byte[] body="{\"success\":true,\"data\":{\"content\":[],\"totalElements\":0}}".getBytes(StandardCharsets.UTF_8);e.sendResponseHeaders(200,body.length);e.getResponseBody().write(body);e.close();});server.start();
  try{
   assertThatThrownBy(()->client(server.getAddress().getPort(),mock(JdbcTemplate.class)).filteredPage("hospital","",0,100,new DrugCatalogFilters("厂",null,null,null,null,null)))
    .isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getCode()).isEqualTo("SPD_CATALOG_FILTER_UNSUPPORTED"));
  }finally{server.stop(0);}
 }
}
