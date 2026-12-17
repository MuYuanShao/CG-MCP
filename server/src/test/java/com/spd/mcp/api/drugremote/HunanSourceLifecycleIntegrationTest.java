package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

/** 随机独立MySQL，显式V42/V43来源表；不采集或修改共享库。 */
@EnabledIfEnvironmentVariable(named="MCP_MASTER_TEST_DB",matches="mcp_master_[a-f0-9]{8}")
class HunanSourceLifecycleIntegrationTest {
 MasterCooperationIntegrationTest f;HunanPublicDrugClient client;HunanDrugSource source;DrugCatalogAccess access;
 @BeforeEach void setup()throws Exception{
  f=new MasterCooperationIntegrationTest();f.setup();f.mapper.findAndRegisterModules();client=mock(HunanPublicDrugClient.class);
  if(f.db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='drug_source_state'",Integer.class)==0)new ResourceDatabasePopulator(new ClassPathResource("db/migration/V42__hunan_public_drug_source.sql"),new ClassPathResource("db/migration/V43__hunan_change_delivery.sql")).execute(f.db.getDataSource());
  if(f.db.queryForObject("SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_schema=DATABASE() AND table_name='drug_source_state' AND constraint_name='d01_pin_old_publication'",Integer.class)>0)f.db.execute("ALTER TABLE drug_source_state DROP CHECK d01_pin_old_publication");
  for(String table:List.of("hunan_change_delivery","drug_source_item","drug_source_run","drug_source_state"))f.db.update("DELETE FROM "+table);
  f.db.update("INSERT INTO drug_source_state(id,requested,published_run_id) VALUES(1,1,'published-old')");
  f.db.update("INSERT INTO drug_source_run(id,state,total_rows,read_rows,total_pages,next_page,published_at) VALUES('published-old','COMPLETE',1,1,1,2,CURRENT_TIMESTAMP(3))");
  insertOld();source=new HunanDrugSource(f.db,client,f.mapper,new DataSourceTransactionManager(f.db.getDataSource()));
  var tenant=mock(TenantContext.class);when(tenant.currentTenantId()).thenReturn(1L);access=new DrugCatalogAccess(f.db,tenant,f.auth);
 }
 @AfterEach void stop(){if(f!=null)f.stop();}
 Map<String,String> row(int id){return new LinkedHashMap<>(Map.ofEntries(Map.entry("platformItemId","TEST-"+id),Map.entry("genericName","仅供独立库的测试药品"+id),Map.entry("tradeName","测试商品"),Map.entry("dosageForm","片剂"),Map.entry("specification","TEST-规格"),Map.entry("minPackageQty","1"),Map.entry("manufacturer","TEST-厂家"),Map.entry("insuranceCode",""),Map.entry("approvalNo","TEST-批文"),Map.entry("listingPrice","0"),Map.entry("catalogCategory","TEST-目录")));}
 void insertOld()throws Exception{var row=row(999);f.db.update("INSERT INTO drug_source_item VALUES('published-old',?,?,?,?,?)",HunanChangePublisher.hash(row.get("platformItemId")+"\n"+row.get("catalogCategory")),row.get("platformItemId"),row.get("genericName"),row.get("manufacturer"),f.mapper.writeValueAsString(row));}
 HunanPublicDrugClient.Page page(int page,int total){List<Map<String,String>> rows=new ArrayList<>();for(int i=(page-1)*20;i<Math.min(page*20,total);i++)rows.add(row(i));return new HunanPublicDrugClient.Page(page,(total+19)/20,total,rows,Map.of("__VIEWSTATE","TEST-ONLY"));}
 String active(){return f.db.queryForObject("SELECT active_run_id FROM drug_source_state WHERE id=1",String.class);}
 JsonNode read(){return f.mapper.valueToTree(source.list(0,""));}
 void first()throws Exception{when(client.fetch(eq(1),anyMap())).thenReturn(page(1,21));source.tick();}
 @Test void exactCodeLookupUsesOnlyPublishedRecords()throws Exception{
  first();
  assertTrue(source.findByPlatformItemId("TEST-99").isEmpty());
  assertTrue(source.findByPlatformItemId("TEST-0").isEmpty());
  var matches=source.findByPlatformItemId(" TEST-999 ");
  assertEquals(1,matches.size());
  assertEquals("TEST-999",matches.get(0).path("platformItemId").asText());
 }
 @Test void partialRoundRemainsInvisibleAndFinalPublicationIsCompleteAndVersioned()throws Exception{
  first();String run=active();assertNotNull(run);assertEquals("published-old",read().path("publishedRunId").asText());assertEquals(1,read().path("totalElements").asInt());assertEquals(20,f.db.queryForObject("SELECT read_rows FROM drug_source_run WHERE id=?",Integer.class,run));when(client.fetch(eq(2),anyMap())).thenReturn(page(2,21));source.tick();assertEquals(run,source.publishedVersion());assertEquals(21,read().path("totalElements").asInt());assertNull(active());assertNotNull(f.db.queryForObject("SELECT published_at FROM drug_source_run WHERE id=?",Object.class,run));assertEquals("published-old",f.db.queryForObject("SELECT previous_run_id FROM drug_source_run WHERE id=?",String.class,run));
 }
 @Test void publicationDatabaseFailureRollsBackItemsProgressAndCompletionTogether()throws Exception{
  first();String run=active();f.db.execute("ALTER TABLE drug_source_state ADD CONSTRAINT d01_pin_old_publication CHECK (published_run_id='published-old')");when(client.fetch(eq(2),anyMap())).thenReturn(page(2,21));source.tick();assertEquals("published-old",source.publishedVersion());assertEquals(20,f.db.queryForObject("SELECT COUNT(*) FROM drug_source_item WHERE run_id=?",Integer.class,run));assertEquals(2,f.db.queryForObject("SELECT next_page FROM drug_source_run WHERE id=?",Integer.class,run));assertEquals("RUNNING",f.db.queryForObject("SELECT state FROM drug_source_run WHERE id=?",String.class,run));assertEquals("SOURCE_STORAGE_ERROR",f.db.queryForObject("SELECT last_error FROM drug_source_state",String.class));
 }
 @Test void expiredWorkerCannotWriteAfterAnotherWorkerClaimsTheLease()throws Exception{
  when(client.fetch(eq(1),anyMap())).thenAnswer(a->{f.db.update("UPDATE drug_source_state SET locked_until=DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL 120 SECOND)");return page(1,1);});source.tick();String run=active();assertEquals("published-old",source.publishedVersion());assertEquals(0,f.db.queryForObject("SELECT COUNT(*) FROM drug_source_item WHERE run_id=?",Integer.class,run));assertEquals(1,f.db.queryForObject("SELECT next_page FROM drug_source_run WHERE id=?",Integer.class,run));assertNotNull(f.db.queryForObject("SELECT locked_until FROM drug_source_state",Object.class));
 }
 @Test void pauseDuringHttpReadDiscardsThatPageAndKeepsOldPublication()throws Exception{
  when(client.fetch(eq(1),anyMap())).thenAnswer(a->{source.configure(false,3600);return page(1,1);});source.tick();assertEquals("published-old",source.publishedVersion());assertEquals(0,f.db.queryForObject("SELECT COUNT(*) FROM drug_source_item WHERE run_id=?",Integer.class,active()));assertFalse(f.db.queryForObject("SELECT requested FROM drug_source_state",Boolean.class));assertEquals("PAUSED",f.mapper.valueToTree(source.status()).path("syncState").asText());
 }
 @Test void duplicateIdentityOnLaterPageDoesNotOverwriteAnEarlierPage()throws Exception{
  first();var changed=row(0);changed.put("tradeName","不应覆盖的重复行");when(client.fetch(eq(2),anyMap())).thenReturn(new HunanPublicDrugClient.Page(2,2,21,List.of(changed),Map.of()));String run=active();source.tick();assertEquals("published-old",source.publishedVersion());assertEquals("SOURCE_DUPLICATE_IDENTITY",f.db.queryForObject("SELECT last_error FROM drug_source_state",String.class));assertEquals("测试商品",source.selected("TEST-0","TEST-目录",run).path("tradeName").asText());
 }
 @Test void changedOfficialTotalStopsAndManualRestartCreatesAFreshRun()throws Exception{
  first();String oldRun=active();when(client.fetch(eq(2),anyMap())).thenReturn(page(2,22));source.tick();assertEquals("SOURCE_TOTAL_CHANGED",f.db.queryForObject("SELECT last_error FROM drug_source_state",String.class));source.start();assertNull(active());assertEquals("FAILED",f.db.queryForObject("SELECT state FROM drug_source_run WHERE id=?",String.class,oldRun));when(client.fetch(eq(1),anyMap())).thenReturn(page(1,1));source.tick();assertNotEquals(oldRun,source.publishedVersion());assertNotEquals("published-old",source.publishedVersion());
 }
 @Test void invalidFieldShapeAndNetworkFailureNeverReplaceThePreviousVersion()throws Exception{
  when(client.fetch(eq(1),anyMap())).thenReturn(new HunanPublicDrugClient.Page(1,1,1,List.of(Map.of("platformItemId","BAD")),Map.of()));source.tick();assertEquals("SOURCE_SCHEMA_CHANGED",f.db.queryForObject("SELECT last_error FROM drug_source_state",String.class));assertEquals("published-old",source.publishedVersion());source.start();when(client.fetch(eq(1),anyMap())).thenThrow(new java.io.IOException("TEST-ONLY-unavailable"));source.tick();assertEquals("SOURCE_UNAVAILABLE",f.db.queryForObject("SELECT last_error FROM drug_source_state",String.class));assertEquals("published-old",source.publishedVersion());
 }
 @Test void startCannotOverrideAnActiveDatabaseLease(){f.db.update("UPDATE drug_source_state SET locked_until=DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL 60 SECOND)");assertEquals("SOURCE_SYNC_BUSY",assertThrows(BusinessException.class,source::start).getCode());}
 @Test void selectedExportCannotUseANewSourceVersionOrMixVersions(){source.requirePublishedVersion("published-old");assertThrows(BusinessException.class,()->source.requirePublishedVersion("stale-version"));assertEquals("TEST-999",source.selected("TEST-999","TEST-目录","published-old").path("platformItemId").asText());assertThrows(BusinessException.class,()->source.selected("TEST-999","TEST-目录","missing-version"));}
 @Test void revokedManagementPermissionCannotChangeGlobalSyncOrScheduleAnotherRun(){var controller=new HunanDrugSourceController(source,access);f.db.update("DELETE FROM sys_role_permission WHERE permission_id=3");assertThrows(BusinessException.class,()->controller.settings(new HunanDrugSourceController.Config(true,3600)));assertThrows(BusinessException.class,controller::start);assertFalse(f.db.queryForObject("SELECT enabled FROM drug_source_state",Boolean.class));}
 @Test void revokedReadPermissionCannotReadPublishedReferenceOrUnifiedCatalog(){f.db.update("DELETE FROM sys_role_permission WHERE permission_id=1");assertThrows(BusinessException.class,()->new HunanDrugSourceController(source,access).status());assertThrows(BusinessException.class,()->new UnifiedDrugCatalogController(mock(DrugRemoteQueryController.class),source,f.mapper,access).list(0,"","HUNAN"));}
 @Test void filtersAreAppliedBeforeCountingAndSourceVersionIsFixedForThePage(){var filters=new DrugCatalogFilters("TEST-厂家",null,null,"片剂","TEST-规格","REFERENCE");assertEquals(1,f.mapper.valueToTree(source.list(0,"999",filters)).path("totalElements").asInt());assertEquals(0,f.mapper.valueToTree(source.list(0,"",new DrugCatalogFilters("其他厂家",null,null,null,null,"ALL"))).path("totalElements").asInt());assertEquals(0,f.mapper.valueToTree(source.list(0,"",new DrugCatalogFilters(null,null,null,null,null,"ENABLED"))).path("totalElements").asInt());}
 @Test void changingTheIntervalRecomputesTheNextRunUsingTheDatabaseClock(){f.db.update("UPDATE drug_source_state SET requested=0,next_run_at=DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL 1 DAY)");source.configure(true,3600);int remaining=f.db.queryForObject("SELECT TIMESTAMPDIFF(SECOND,CURRENT_TIMESTAMP(3),next_run_at) FROM drug_source_state",Integer.class);assertTrue(remaining>=3595&&remaining<=3600,"同步周期变化必须更新下次运行时间");assertEquals(3600,f.db.queryForObject("SELECT interval_seconds FROM drug_source_state",Integer.class));source.configure(false,7200);assertFalse(f.db.queryForObject("SELECT requested FROM drug_source_state",Boolean.class));assertFalse(f.db.queryForObject("SELECT enabled FROM drug_source_state",Boolean.class));}
}
