package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.*;import com.spd.mcp.api.auth.*;import com.spd.mcp.api.tenant.TenantContext;import com.spd.mcp.api.common.*;
import com.sun.net.httpserver.HttpServer;import java.net.*;import java.nio.charset.StandardCharsets;import java.util.*;
import org.junit.jupiter.api.*;import org.springframework.jdbc.core.JdbcTemplate;import org.springframework.mock.env.MockEnvironment;
import static org.junit.jupiter.api.Assertions.*;import static org.mockito.Mockito.*;import static org.mockito.ArgumentMatchers.*;
class DrugCatalogAdminReadTest {
 final ObjectMapper json=new ObjectMapper();JdbcTemplate db;AuthContext auth;DrugRemoteQueryController remote;HttpServer server;boolean admin=true,export=true;int requests;String path;Map<String,List<String>> headers;
 static final String SECRET="TEST-ONLY-catalog-admin-secret-longer-than-32-bytes";
 @BeforeEach void setup()throws Exception{
  db=mock(JdbcTemplate.class);auth=mock(AuthContext.class);var tenant=mock(TenantContext.class);when(tenant.currentTenantId()).thenReturn(7L);
  when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(7L,"admin-test","admin",Set.of("drugs:read","drugs:export","integration:manage"))));
  when(db.queryForList(anyString(),eq(Long.class),eq(7L),eq("admin-test"))).thenAnswer(i->admin&&(!i.<String>getArgument(0).contains("permission_code='drugs:export'")||export)?List.of(42L):List.of());
  server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/",e->{try{
   requests++;path=e.getRequestURI().toString();headers=new HashMap<>(e.getRequestHeaders());
   var h=e.getRequestHeaders();String target=e.getRequestURI().toString();String canonical=String.join("\n","MCP-CATALOG-ADMIN-V1","GET",target,h.getFirst("x-mcp-client"),h.getFirst("x-mcp-tenant"),h.getFirst("x-mcp-user"),h.getFirst("x-mcp-timestamp"),h.getFirst("x-mcp-nonce"));
   var mac=javax.crypto.Mac.getInstance("HmacSHA256");mac.init(new javax.crypto.spec.SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
   assertEquals(Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))),h.getFirst("x-mcp-signature"));
   byte[] body=json.writeValueAsBytes(Map.of("success",true,"data",Map.of("content",List.of(Map.of("id",99,"catalogReadOnly",true)),"totalElements",1,"catalogFilterVersion",1,"id",99,"catalogReadOnly",true)));
   e.sendResponseHeaders(200,body.length);e.getResponseBody().write(body);
  }catch(Exception failure){throw new RuntimeException(failure);}finally{e.close();}});server.start();String base="http://127.0.0.1:"+server.getAddress().getPort();
  when(db.queryForList(anyString(),eq(7L),eq("hospital-a"))).thenAnswer(i->i.<String>getArgument(0).contains("JOIN spd_drug_subject_binding")?List.of():List.of(Map.of("api_base_url",base,"client_id","test-client","secret_env","TEST_SECRET")));
  when(db.queryForList(anyString(),eq(7L))).thenReturn(List.of(Map.of("id","hospital-a","name","测试甲院")));
  remote=new DrugRemoteQueryController(db,tenant,auth,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,base).withProperty("TEST_SECRET",SECRET),json);
 }
 @AfterEach void stop(){server.stop(0);}
 @Test void administratorWithoutSupplierBindingCanReadUsingDedicatedPurposeSignature(){
  assertTrue(remote.isCatalogAdministrator());assertNotNull(remote.catalogInstances());
  remote.unifiedPage("hospital-a","",0,100);assertTrue(path.startsWith("/api/v1/integration/mcp/catalog-admin/drugs?"));
  assertEquals("42",headers.entrySet().stream().filter(x->x.getKey().equalsIgnoreCase("x-mcp-user")).findFirst().orElseThrow().getValue().get(0));
  assertFalse(headers.keySet().stream().anyMatch(x->x.equalsIgnoreCase("x-mcp-supplier")));
 }
 @Test void detailCodesAndSelectedExportUseSameAdministratorScope(){
  remote.detail("hospital-a",99);assertTrue(path.endsWith("/catalog-admin/drugs/99"));
  remote.codeMappings("hospital-a",99);assertTrue(path.endsWith("/99/code-mappings"));
  remote.selectedExport("hospital-a",List.of(99L));assertTrue(path.endsWith("/export/selected?ids=99"));
 }
 @Test void exportPermissionRevocationBlocksAnOldAccessTokenBeforeSending(){export=false;assertThrows(BusinessException.class,()->remote.selectedExport("hospital-a",List.of(99L)));assertEquals(0,requests);}
 @Test void roleRevocationCannotUseTokenClaimsToKeepFullCatalogAccess(){admin=false;assertFalse(remote.isCatalogAdministrator());assertThrows(BusinessException.class,()->remote.detail("hospital-a",99));assertEquals(0,requests);}
 @Test void ordinarySupplierCannotAcquireAdministratorScopeFromConfigurationPermissionAlone(){
  admin=false;when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(7L,"admin-test","supplier",Set.of("drugs:read","drugs:export","integration:manage"))));
  assertThrows(BusinessException.class,()->remote.unifiedPage("hospital-a","",0,20));assertEquals(0,requests);
 }
 @Test void inventoryAndContractsDoNotUseAdministratorCatalogScope(){
  assertThrows(BusinessException.class,()->remote.inventory("hospital-a",0,"",null,null,null));
  assertThrows(BusinessException.class,()->remote.supplierReturns("hospital-a",0,""));
  assertEquals(0,requests);
 }
}
