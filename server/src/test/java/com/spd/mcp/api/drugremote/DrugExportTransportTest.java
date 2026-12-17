package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 远程导出代理不生成业务文件，验证独立授权、签名筛选及文件错误语义。 */
class DrugExportTransportTest {
    private static final String SECRET="test-export-secret-with-thirty-two-bytes";
    private DrugExportTransport client(int port,Set<String> permissions){
        var db=mock(JdbcTemplate.class);var auth=mock(AuthContext.class);var tenant=mock(TenantContext.class);
        when(tenant.currentTenantId()).thenReturn(1L);when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"testMCP","test",permissions)));
        when(db.queryForList(anyString(),eq(1L),eq("test-instance"),eq("testMCP"))).thenReturn(List.of(Map.of("api_base_url","http://127.0.0.1:"+port,"client_id","test-client","secret_env","TEST_SECRET","user_id",1003L,"supplier_id",23L)));
        return new DrugExportTransport(db,tenant,auth,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,"http://127.0.0.1:"+port).withProperty("TEST_SECRET",SECRET));
    }
    private Set<String> allowed(){return Set.of("drugs:read","drugs:export");}
    @Test void timesOutAWorkbookThatStallsAfterItsHeaders() throws Exception {
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var release=new java.util.concurrent.CountDownLatch(1);
        server.createContext("/",exchange->{
            try(exchange){
                exchange.getResponseHeaders().set("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
                exchange.sendResponseHeaders(200,4);
                exchange.getResponseBody().write(new byte[]{'P','K'});
                exchange.getResponseBody().flush();
                release.await(25,java.util.concurrent.TimeUnit.SECONDS);
            } catch(InterruptedException error){Thread.currentThread().interrupt();}
        });
        server.start();
        try {
            long started=System.nanoTime();
            assertThatThrownBy(()->client(server.getAddress().getPort(),allowed()).download("test-instance","","",""))
                .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("SPD_DRUG_EXPORT_UNAVAILABLE"));
            assertThat((System.nanoTime()-started)/1_000_000).isBetween(13000L,20000L);
        } finally {release.countDown();server.stop(0);}
    }
    @Test void signsFullEncodedFilterAndReturnsExactFile() throws Exception {
        byte[] bytes={'P','K',3,4,1,2};var received=new AtomicReference<String>();
        HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/",exchange->{try{
            var h=exchange.getRequestHeaders();String canonical=String.join("\n","GET",exchange.getRequestURI().toASCIIString(),"test-client","1","1003","23",h.getFirst("x-mcp-timestamp"),h.getFirst("x-mcp-nonce"));
            Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            received.set(Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)))+"|"+h.getFirst("x-mcp-signature")+"|"+exchange.getRequestURI());
            exchange.getResponseHeaders().set("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");exchange.sendResponseHeaders(200,bytes.length);exchange.getResponseBody().write(bytes);
        }catch(Exception e){throw new java.io.IOException(e);}finally{exchange.close();}});server.start();
        try{var result=client(server.getAddress().getPort(),allowed()).download("test-instance","测试 & =","片剂","TEST");assertThat(result.getBody()).isEqualTo(bytes);assertThat(result.getHeaders().getCacheControl()).isEqualTo("no-store");var parts=received.get().split("\\|",3);assertThat(parts[0]).isEqualTo(parts[1]);assertThat(parts[2]).contains("%E6%B5%8B%E8%AF%95+%26+%3D").contains("dosageForm=");}finally{server.stop(0);}
    }
    @Test void readAloneDoesNotGrantExport(){assertThatThrownBy(()->client(1,Set.of("drugs:read")).download("test-instance","","","")).isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getStatus().value()).isEqualTo(403));}
    @Test void exportAloneDoesNotGrantRead(){assertThatThrownBy(()->client(1,Set.of("drugs:export")).download("test-instance","","","")).isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getStatus().value()).isEqualTo(403));}
    @Test void preservesRemotePermissionAndLimitErrors() throws Exception {
        for(int status:new int[]{403,413}){HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/",e->{e.sendResponseHeaders(status,-1);e.close();});server.start();try{assertThatThrownBy(()->client(server.getAddress().getPort(),allowed()).download("test-instance","","","")).isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getStatus().value()).isEqualTo(status));}finally{server.stop(0);}}
    }
    @Test void htmlSuccessCannotBecomeDownloadedWorkbook() throws Exception {
        HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/",e->{byte[] bytes="<html>error</html>".getBytes(StandardCharsets.UTF_8);e.getResponseHeaders().set("Content-Type","text/html");e.sendResponseHeaders(200,bytes.length);e.getResponseBody().write(bytes);e.close();});server.start();try{assertThatThrownBy(()->client(server.getAddress().getPort(),allowed()).download("test-instance","","","")).isInstanceOfSatisfying(BusinessException.class,e->assertThat(e.getStatus().value()).isEqualTo(502));}finally{server.stop(0);}
    }
}
