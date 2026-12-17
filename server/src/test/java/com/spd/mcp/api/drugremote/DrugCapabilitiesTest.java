package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.*;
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

/** 双端能力交集不能因字段缺失、字符串true或任意一端拒绝而提升。 */
class DrugCapabilitiesTest {
    private DrugRemoteQueryController client(int port,Set<String> permissions,boolean currentRight){
        var db=mock(JdbcTemplate.class);var auth=mock(AuthContext.class);var tenant=mock(TenantContext.class);
        when(tenant.currentTenantId()).thenReturn(1L);when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"testMCP","test",permissions)));
        when(db.queryForObject(anyString(),eq(Integer.class),eq(1L),eq("testMCP"))).thenReturn(currentRight?1:0);
        when(db.queryForList(anyString(),eq(1L),eq("test-instance"),eq("testMCP"))).thenReturn(List.of(Map.of("api_base_url","http://127.0.0.1:"+port,"client_id","test","secret_env","TEST_SECRET","user_id",1003L,"supplier_id",23L)));
        return new DrugRemoteQueryController(db,tenant,auth,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,"http://127.0.0.1:"+port).withProperty("TEST_SECRET","test-capabilities-secret-over-thirty-two-bytes"),new ObjectMapper());
    }
    private Map<?,?> call(String json,Set<String> local) throws Exception {
        return call(json,local,true);
    }
    private Map<?,?> call(String json,Set<String> local,boolean currentRight) throws Exception {
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/api/v1/integration/mcp/drugs/capabilities",e->{byte[] bytes=("{\"success\":true,\"data\":"+json+"}").getBytes(StandardCharsets.UTF_8);e.sendResponseHeaders(200,bytes.length);e.getResponseBody().write(bytes);e.close();});server.start();
        try{var response=client(server.getAddress().getPort(),local,currentRight).capabilities("test-instance");assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");return (Map<?,?>)((ApiResponse<?>)response.getBody()).data();}finally{server.stop(0);}
    }
    @Test void remoteCannotGrantMissingLocalRights() throws Exception {
        var result=call("{\"read\":true,\"submit\":true,\"contractUpload\":true,\"export\":true}",Set.of("drugs:read"));
        assertThat(result.get("read")).isEqualTo(true);for(String key:List.of("submit","contractUpload","export"))assertThat(result.get(key)).isEqualTo(false);
    }
    @Test void localCannotOverrideRemoteDenial() throws Exception {
        var result=call("{\"read\":true,\"submit\":false,\"contractUpload\":false,\"export\":false}",Set.of("drugs:read","drugs:submit","drugs:contracts:upload","drugs:export"));
        for(String key:List.of("submit","contractUpload","export"))assertThat(result.get(key)).isEqualTo(false);
    }
    @Test void rejectsMissingAndNonBooleanFlags() throws Exception {
        for(String json:List.of("{}","{\"read\":true,\"submit\":\"true\",\"contractUpload\":true,\"export\":true}"))
            assertThatThrownBy(()->call(json,Set.of("drugs:read"))).isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getStatus().value()).isEqualTo(502));
    }
    @Test void readDenialClosesAllCapabilities() throws Exception {
        var result=call("{\"read\":false,\"submit\":true,\"contractUpload\":true,\"export\":true}",Set.of("drugs:read","drugs:submit","drugs:contracts:upload","drugs:export"));
        for(Object value:result.values())assertThat(value).isEqualTo(false);
    }
    @Test void returnSignRequiresExplicitBooleanRemoteFlagAndLocalPermission() throws Exception {
        String flags="{\"read\":true,\"submit\":true,\"contractUpload\":true,\"export\":true";
        assertThat(call(flags+",\"returnSign\":true}",Set.of("drugs:read")).get("returnSign")).isEqualTo(false);
        for(String suffix:List.of("}",",\"returnSign\":false}",",\"returnSign\":\"true\"}"))
          assertThat(call(flags+suffix,Set.of("drugs:read","drugs:returns:sign")).get("returnSign")).isEqualTo(false);
        assertThat(call(flags+",\"returnSign\":true}",Set.of("drugs:read","drugs:returns:sign")).get("returnSign")).isEqualTo(true);
    }
    @Test void oldTokenCannotKeepAnInactiveLocalSignRole() throws Exception {
        var flags="{\"read\":true,\"submit\":true,\"contractUpload\":true,\"export\":true,\"returnSign\":true}";
        assertThat(call(flags,Set.of("drugs:read","drugs:returns:sign"),false).get("returnSign")).isEqualTo(false);
    }
}
