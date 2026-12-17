package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;

class DrugInventoryLedgerTest {
  private ObjectNode snapshot() throws Exception {
    return (ObjectNode)new ObjectMapper().readTree("""
      {"version":1,"complete":true,"supplierId":"26","asOf":"2026-12-16T10:00:00Z","count":1,"rows":[
        {"drugId":1,"drugName":"药品A","batchNo":"B","expiryDate":"2028-01-01","wholeQuantity":4,
         "splitPackageCount":0,"inTransitQuantity":0,"receiptId":10,"itemId":11,"acceptedQty":4}]}
      """);
  }

  @Test void validateBeforeReplacing() throws Exception {
    var data=snapshot();
    assertThrows(RuntimeException.class,()->DrugInventoryLedger.parse(data,27));
    assertThrows(RuntimeException.class,()->DrugInventoryLedger.parse(data.put("complete",false),26));
    data.put("complete",true).put("count",2);
    assertThrows(RuntimeException.class,()->DrugInventoryLedger.parse(data,26));
    var rows=data.withArray("rows");
    var copy=(ObjectNode)rows.get(0).deepCopy();
    rows.add(copy);
    assertThrows(RuntimeException.class,()->DrugInventoryLedger.parse(data,26));
    copy.put("itemId",12);
    var batch=DrugInventoryLedger.parse(data,26).values().iterator().next();
    assertEquals(2,batch.sources().size());
    assertEquals(4,batch.qty().whole());
    copy.put("wholeQuantity",3);
    assertThrows(RuntimeException.class,()->DrugInventoryLedger.parse(data,26));
  }

  @Test
  @EnabledIfEnvironmentVariable(named="INVENTORY_TEST_DB",matches="zlspd_display_upgrade_20261008")
  void syncInTemporaryTables() throws Exception {
    var ds=new SingleConnectionDataSource("jdbc:mysql://127.0.0.1:3306/zlspd_display_upgrade_20261008",
      System.getenv("INVENTORY_TEST_USER"),System.getenv("MYSQL_PWD"),true);
    try {
      var db=new JdbcTemplate(ds);
      // MySQL 临时表不支持外键，连接关闭后自动释放。
      var ddl=new ClassPathResource("db/migration/V65__drug_inventory_ledger.sql")
        .getContentAsString(StandardCharsets.UTF_8).replace("CREATE TABLE","CREATE TEMPORARY TABLE")
        .replaceAll(",\\s*FOREIGN KEY[^,\\r\\n]+","");
      for(String sql:ddl.split(";"))if(!sql.isBlank())db.execute(sql);
      db.execute(new ClassPathResource("db/migration/V66__inventory_auto_sync.sql").getContentAsString(StandardCharsets.UTF_8));
      db.execute(new ClassPathResource("db/migration/V67__inventory_deadlines.sql").getContentAsString(StandardCharsets.UTF_8));
      db.execute(new ClassPathResource("db/migration/V68__inventory_reconciliation.sql").getContentAsString(StandardCharsets.UTF_8));
      db.execute("CREATE TEMPORARY TABLE spd_drug_subject_binding(tenant_id bigint,instance_id varchar(36),supplier_id bigint,user_id bigint,enabled boolean)");
      db.update("INSERT INTO spd_drug_subject_binding VALUES(1,'hospital',26,5,true)");
      var ledger=new DrugInventoryLedger(db,new TransactionTemplate(new DataSourceTransactionManager(ds)));
      var scope=new DrugInventoryLedger.Scope(1,"hospital",26,"test");
      var data=snapshot();
      ledger.sync(scope,5,()->fail("未初始化不能自动拉取"),30);
      ledger.sync(scope,5,()->data);
      ledger.sync(scope,5,()->fail("间隔内不能重复拉取"),30);
      ledger.sync(scope,5,()->data);
      var summary=new DrugInventoryLedger.Filter("summary",0,"药品","B",java.time.LocalDate.parse("2028-01-01"),java.time.LocalDate.parse("2028-01-01"),null);
      assertEquals(1L,ledger.list(scope,summary,false).get("total"));
      assertEquals(1L,ledger.list(scope,new DrugInventoryLedger.Filter("batch",0,"","",null,null,1L),true).get("total"));
      assertEquals(1,((List<?>)ledger.detail(scope,1).get("sources")).size());
      assertThrows(RuntimeException.class,()->ledger.detail(new DrugInventoryLedger.Scope(1,"hospital",27,"test"),1));
      ((ObjectNode)data.get("rows").get(0)).put("wholeQuantity",2);
      db.update("UPDATE drug_inventory_sync SET created_at=NOW()-INTERVAL 1 HOUR");
      ledger.sync(scope,5,()->data,30);
      assertThrows(RuntimeException.class,()->ledger.sync(scope,5,()->data.put("complete",false)));
      assertEquals(2L,db.queryForObject("SELECT whole_qty FROM drug_inventory_batch",Long.class));
      data.put("complete",true).put("count",0).putArray("rows");
      ledger.sync(scope,5,()->data);
      assertEquals(0L,ledger.list(scope,summary,false).get("total"));
      assertEquals(List.of(4L,-2L,-2L),db.queryForList("SELECT whole_delta FROM drug_inventory_flow ORDER BY id",Long.class));
      assertEquals(5L,ledger.list(scope,new DrugInventoryLedger.Filter("sync",0,"","",null,null,null),false).get("total"));
      var stock=snapshot();
      ((ObjectNode)stock.get("rows").get(0)).put("wholeQuantity",1).put("splitPackageCount",1).put("inTransitQuantity",2);
      db.update("UPDATE drug_inventory_sync SET created_at=NOW()-INTERVAL 1 HOUR");
      ledger.sync(scope,5,()->stock,30);
      assertEquals("1,1,2",db.queryForObject("SELECT CONCAT_WS(',',whole_qty,split_qty,transit_qty) FROM drug_inventory_batch",String.class));
      assertEquals(2,db.queryForObject("SELECT COUNT(*) FROM drug_inventory_sync WHERE message='自动同步'",Integer.class));
      db.execute("CREATE TEMPORARY TABLE spd_drug_access_config AS SELECT 1 tenant_id,'hospital' instance_id,1 enabled,'local' api_base_url,'test' client_id,'test' secret_env");
      db.execute("CREATE TEMPORARY TABLE spd_instance AS SELECT 1 tenant_id,'hospital' id,1 enabled");
      db.execute("ALTER TABLE spd_drug_access_config CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
      db.execute("ALTER TABLE spd_instance CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
      db.execute("ALTER TABLE spd_drug_subject_binding CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
      db.execute("CREATE TEMPORARY TABLE sys_user AS SELECT 1 tenant_id,5 id,0 deleted,1 status");
      db.execute("CREATE TEMPORARY TABLE sys_user_role AS SELECT 5 user_id,6 role_id");
      db.execute("CREATE TEMPORARY TABLE sys_role AS SELECT 1 tenant_id,6 id,0 deleted,1 status");
      db.execute("CREATE TEMPORARY TABLE sys_role_permission AS SELECT 6 role_id,7 permission_id");
      db.execute("CREATE TEMPORARY TABLE sys_permission AS SELECT 7 id,'drugs:read' permission_code");
      db.execute("CREATE TEMPORARY TABLE spd_drug_hospital_mapping(tenant_id bigint,instance_id varchar(36),hospital_id bigint) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
      db.execute("CREATE TEMPORARY TABLE biz_hospital(tenant_id bigint,id bigint,deleted int,status int)");
      var remote=org.mockito.Mockito.mock(DrugRemoteQueryController.class);
      org.mockito.Mockito.when(remote.snapshotSourceKey(org.mockito.ArgumentMatchers.anyMap())).thenReturn("test");
      org.mockito.Mockito.when(remote.fetchForTenant(org.mockito.ArgumentMatchers.eq(1L),
        org.mockito.ArgumentMatchers.eq("/inventory/snapshot"),org.mockito.ArgumentMatchers.anyMap())).thenReturn(data);
      var worker=new DrugInventoryWorker(db,remote,ledger,30);
      try {
        db.update("UPDATE drug_inventory_sync SET created_at=NOW()-INTERVAL 1 HOUR");
        worker.tick();
        assertEquals(0L,ledger.list(scope,summary,false).get("total"));
        db.update("UPDATE sys_role SET status=0");
        db.update("UPDATE drug_inventory_sync SET created_at=NOW()-INTERVAL 1 HOUR");
        org.mockito.Mockito.clearInvocations(remote);
        worker.tick();
        org.mockito.Mockito.verifyNoInteractions(remote);
      } finally {worker.stop();}
      var today=java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai"));
      var row=(ObjectNode)stock.get("rows").get(0);
      row.put("expiryDate","2028-12-31").put("returnMonths",6).put("contractExpiry","2030-01-01");
      ledger.sync(scope,5,()->stock);
      assertEquals("2028-06-30",db.queryForObject("SELECT near_deadline FROM drug_inventory_batch WHERE whole_qty>0",String.class));
      var expiry=new DrugInventoryLedger.Filter("expiry",0,"","",null,null,null);
      var deadline=new DrugInventoryLedger.Filter("deadline",0,"","",null,null,null);
      var missing=new DrugInventoryLedger.Filter("missing",0,"","",null,null,null);
      row.put("expiryDate",today.plusDays(90).toString()).put("returnMonths",1)
        .put("contractExpiry",today.plusYears(1).toString()).put("ordinaryDeadline",today.plusDays(31).toString());
      ledger.sync(scope,5,()->stock);
      assertEquals(0L,ledger.list(scope,expiry,false).get("total"));
      assertEquals(0L,ledger.list(scope,deadline,false).get("total"));
      row.put("expiryDate",today.plusDays(89).toString()).put("ordinaryDeadline",today.plusDays(30).toString());
      ledger.sync(scope,5,()->stock);
      assertEquals(1L,ledger.list(scope,expiry,false).get("total"));
      assertEquals(1L,ledger.list(scope,deadline,false).get("total"));
      row.put("contractExpiry",today.minusDays(1).toString());
      ledger.sync(scope,5,()->stock);
      assertEquals(1L,ledger.list(scope,missing,false).get("total"));
      db.update("UPDATE drug_inventory_batch SET whole_qty=7,split_qty=2,transit_qty=0 WHERE whole_qty>0");
      ledger.sync(scope,5,()->stock);
      long run=db.queryForObject("SELECT MAX(id) FROM drug_inventory_sync",Long.class);
      assertEquals("ADJUSTED",db.queryForObject("SELECT balance_check FROM drug_inventory_sync WHERE id=?",String.class,run));
      var diff=(java.util.Map<?,?>)((List<?>)ledger.differences(scope,run,0).get("rows")).get(0);
      assertEquals(List.of(7L,1L,2L,1L,0L,2L),List.of(diff.get("wholeBefore"),diff.get("wholeAfter"),
        diff.get("splitBefore"),diff.get("splitAfter"),diff.get("transitBefore"),diff.get("transitAfter")));
      assertThrows(RuntimeException.class,()->ledger.differences(new DrugInventoryLedger.Scope(1,"hospital",27,"test"),run,0));
      ledger.sync(scope,5,()->stock);
      assertEquals("MATCHED",db.queryForObject("SELECT balance_check FROM drug_inventory_sync ORDER BY id DESC LIMIT 1",String.class));
      assertEquals(1L,ledger.differences(scope,run,0).get("total"));
    } finally { ds.destroy(); }
  }
}
