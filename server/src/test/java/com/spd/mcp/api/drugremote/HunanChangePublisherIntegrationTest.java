package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.*;import com.sun.net.httpserver.HttpServer;
import java.net.*;import java.nio.charset.StandardCharsets;import java.util.*;
import org.junit.jupiter.api.*;import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.datasource.DriverManagerDataSource;import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;import org.springframework.mock.env.MockEnvironment;
import static org.junit.jupiter.api.Assertions.*;

/** 真MySQL独立库、显式SQL来源，模拟接收端只限隔离测试HTTP服务。 */
@EnabledIfEnvironmentVariable(named="MCP_SOURCE_TEST_DB",matches="mcp_hunan_notice_[a-f0-9]{8}")
class HunanChangePublisherIntegrationTest {
 JdbcTemplate db;HttpServer server;HunanChangePublisher publisher;final ObjectMapper mapper=new ObjectMapper();final List<JsonNode> received=new ArrayList<>();boolean unavailable;
 @BeforeEach void setup()throws Exception{
  String name=System.getenv("MCP_SOURCE_TEST_DB");assertTrue(name.matches("mcp_hunan_notice_[a-f0-9]{8}"));
  var ds=new DriverManagerDataSource("jdbc:mysql://127.0.0.1:"+Integer.getInteger("mcp.master.test.port",3307)+"/"+name+"?useSSL=false&allowPublicKeyRetrieval=true&characterEncoding=utf8",System.getenv("MCP_SOURCE_TEST_USER"),System.getenv("MCP_SOURCE_TEST_PASSWORD"));db=new JdbcTemplate(ds);assertEquals(name,db.queryForObject("SELECT DATABASE()",String.class));
  new ResourceDatabasePopulator(new ClassPathResource("sql/hunan-publisher-fixture.sql"),new ClassPathResource("db/migration/V43__hunan_change_delivery.sql"),new ClassPathResource("db/migration/V46__hunan_delivery_lease.sql"),new ClassPathResource("db/migration/V50__hunan_delivery_retry.sql")).execute(ds);
  server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/api/v1/integration/mcp/hunan-changes",e->{
   try{byte[] body=e.getRequestBody().readAllBytes();JsonNode values=mapper.readTree(body);received.add(values);
    var mac=javax.crypto.Mac.getInstance("HmacSHA256");mac.init(new javax.crypto.spec.SecretKeySpec("TEST-ONLY-source-notice-secret-over-32-bytes".getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
    String canonical=String.join("\n","HUNAN-SOURCE-V1","POST",e.getRequestURI().toString(),e.getRequestHeaders().getFirst("x-mcp-client"),e.getRequestHeaders().getFirst("x-mcp-tenant"),HunanChangePublisher.hash(body),e.getRequestHeaders().getFirst("x-mcp-timestamp"),e.getRequestHeaders().getFirst("x-mcp-nonce"));
    assertEquals(Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))),e.getRequestHeaders().getFirst("x-mcp-signature"));
    byte[] response=mapper.writeValueAsBytes(Map.of("success",true,"data",Map.of("accepted",values.size())));e.sendResponseHeaders(unavailable?503:200,response.length);e.getResponseBody().write(response);
   }catch(Exception error){throw new RuntimeException(error);}finally{e.close();}
  });server.start();String base="http://127.0.0.1:"+server.getAddress().getPort();publisher=new HunanChangePublisher(db,mapper,new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,base).withProperty("TEST_SOURCE_SECRET","TEST-ONLY-source-notice-secret-over-32-bytes"));
  db.update("INSERT INTO spd_instance VALUES('hospital',1,1)");db.update("INSERT INTO spd_drug_access_config VALUES(1,'hospital',1,?,'test-client','TEST_SOURCE_SECRET')",base);
  db.update("INSERT INTO drug_source_run(id,state,finished_at) VALUES('old','COMPLETE',CURRENT_TIMESTAMP(3))");db.update("INSERT INTO drug_source_run(id,state,previous_run_id,published_at,finished_at) VALUES('new','COMPLETE','old',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))");db.update("INSERT INTO drug_source_state VALUES(1,'new')");
 }
 @AfterEach void stop(){if(server!=null)server.stop(0);}
 void row(String run,String key,String name){db.update("INSERT INTO drug_source_item VALUES(?,?,?)",run,key.repeat(64),"{\"platformItemId\":\"TEST-"+key+"\",\"catalogCategory\":\"TEST-ONLY\",\"tradeName\":\""+name+"\"}");}
 @Test void completeSnapshotChangesAdditionsAndWithdrawalsAreDeliveredOnce(){row("old","a","old");row("new","a","new");row("old","b","removed");row("new","c","added");row("old","d","same");row("new","d","same");publisher.tick();assertEquals(1,received.size(),db.queryForList("SELECT *,CURRENT_TIMESTAMP(3) AS db_now FROM hunan_change_delivery").toString());assertEquals(3,received.get(0).size());assertEquals(1,db.queryForObject("SELECT complete FROM hunan_change_delivery",Integer.class));publisher.tick();assertEquals(1,received.size(),db.queryForList("SELECT *,CURRENT_TIMESTAMP(3) AS db_now FROM hunan_change_delivery").toString());}
 @Test void failedReceiverKeepsCursorAndRetryUsesOriginalEvents(){row("old","a","old");row("new","a","new");unavailable=true;publisher.tick();assertEquals("",db.queryForObject("SELECT cursor_key FROM hunan_change_delivery",String.class));assertNotNull(db.queryForObject("SELECT last_error FROM hunan_change_delivery",String.class),db.queryForList("SELECT *,CURRENT_TIMESTAMP(3) AS db_now FROM hunan_change_delivery").toString());unavailable=false;db.update("UPDATE hunan_change_delivery SET next_attempt_at=CURRENT_TIMESTAMP(3)");publisher.tick();assertEquals(2,received.size());assertEquals(received.get(0),received.get(1));assertEquals(1,db.queryForObject("SELECT complete FROM hunan_change_delivery",Integer.class));}
 @Test void partialAndInitialSnapshotsDoNotCreateChanges(){db.update("UPDATE drug_source_run SET published_at=NULL,state='RUNNING' WHERE id='new'");publisher.tick();assertEquals(0,received.size());assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM hunan_change_delivery",Integer.class));}
 @Test void publicationCrashGapIsRecovered(){row("old","a","old");row("new","a","new");db.update("UPDATE drug_source_run SET published_at=NULL WHERE id='new'");publisher.tick();assertEquals(1,received.size(),db.queryForList("SELECT *,CURRENT_TIMESTAMP(3) AS db_now FROM hunan_change_delivery").toString());}
 @Test void failedPredecessorBlocksLaterVersionsUntilItsCursorCompletes(){
  row("old","a","old");row("new","a","new");unavailable=true;publisher.tick();
  db.update("INSERT INTO drug_source_run(id,state,previous_run_id,published_at,finished_at) VALUES('later','COMPLETE','new',CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))");row("later","a","latest");db.update("UPDATE drug_source_state SET published_run_id='later'");
  unavailable=false;publisher.tick();assertEquals(1,received.size(),"新版本不能越过等待重试的旧版本");
  db.update("UPDATE hunan_change_delivery SET next_attempt_at=CURRENT_TIMESTAMP(3) WHERE run_id='new'");publisher.tick();assertEquals(received.get(0),received.get(1));publisher.tick();assertEquals("later",received.get(2).get(0).path("runId").asText());
 }
 @Test void expiredExecutorCannotAdvanceOrUnlockAnotherOwnersLease(){
  row("old","a","old");row("new","a","new");server.removeContext("/api/v1/integration/mcp/hunan-changes");server.createContext("/api/v1/integration/mcp/hunan-changes",e->{try{db.update("UPDATE hunan_change_delivery SET lease_token='another-owner',locked_until=DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL 60 SECOND)");byte[] body="{\"success\":true,\"data\":{\"accepted\":1}}".getBytes();e.sendResponseHeaders(200,body.length);e.getResponseBody().write(body);}finally{e.close();}});
  publisher.tick();assertEquals("another-owner",db.queryForObject("SELECT lease_token FROM hunan_change_delivery",String.class));assertEquals("",db.queryForObject("SELECT cursor_key FROM hunan_change_delivery",String.class));assertEquals(0,db.queryForObject("SELECT complete FROM hunan_change_delivery",Integer.class));
 }
}
