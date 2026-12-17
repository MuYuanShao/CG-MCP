package com.spd.mcp.api.drugremote;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name="app.inventory.auto-enabled",havingValue="true",matchIfMissing=true)
class DrugInventoryWorker {
  private final ScheduledExecutorService executor=Executors.newSingleThreadScheduledExecutor(r->{
    Thread t=new Thread(r,"inventory-sync");
    t.setDaemon(true);
    return t;
  });
  private final JdbcTemplate db;
  private final DrugRemoteQueryController remote;
  private final DrugInventoryLedger ledger;
  private final int delay;
  private static final org.slf4j.Logger log=org.slf4j.LoggerFactory.getLogger(DrugInventoryWorker.class);

  DrugInventoryWorker(JdbcTemplate db,DrugRemoteQueryController remote,DrugInventoryLedger ledger,
                      @Value("${app.inventory.interval-seconds:300}") int seconds){
    this.db=db;
    this.remote=remote;
    this.ledger=ledger;
    delay=Math.max(30,seconds);
  }

  @PostConstruct void start(){
    executor.scheduleWithFixedDelay(()->{
      try{tick();}
      catch(RuntimeException error){log.warn("库存同步扫描失败，下一轮重试",error);}
    },30,delay,TimeUnit.SECONDS);
  }
  @PreDestroy void stop(){executor.shutdownNow();}

  // 只延续最近一次成功同步的身份，不切换到其他账号或旧接入地址。
  void tick(){
    var targets=db.queryForList("""
      SELECT tenant_id,instance_id,supplier_id,source_key,user_id FROM (
        SELECT tenant_id,instance_id,supplier_id,source_key,user_id,
          ROW_NUMBER() OVER(PARTITION BY tenant_id,instance_id,supplier_id,source_key ORDER BY id DESC) rn
        FROM drug_inventory_sync WHERE state='SUCCESS'
      ) latest WHERE rn=1
      """);
    for(var t:targets){
      if(Thread.currentThread().isInterrupted())return;
      var scope=new DrugInventoryLedger.Scope(((Number)t.get("tenant_id")).longValue(),
        (String)t.get("instance_id"),((Number)t.get("supplier_id")).longValue(),(String)t.get("source_key"));
      long user=((Number)t.get("user_id")).longValue();
      try{
        var config=authorized(scope,user);
        if(config==null)continue;
        ledger.sync(scope,user,()->remote.fetchForTenant(scope.tenant(),"/inventory/snapshot",config),delay);
      }catch(RuntimeException e){
        log.warn("院方库存自动同步失败，下一轮重试：{}",e.getClass().getSimpleName());
      }
    }
  }

  private Map<String,Object> authorized(DrugInventoryLedger.Scope s,long user){
    var rows=db.queryForList("""
      SELECT c.api_base_url,c.client_id,c.secret_env,b.user_id,b.supplier_id
      FROM spd_drug_access_config c
      JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
      JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id
      JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
      WHERE c.tenant_id=? AND c.instance_id=? AND b.supplier_id=? AND b.user_id=?
        AND c.enabled=1 AND i.enabled=1 AND b.enabled=1 AND u.deleted=0 AND u.status=1
        AND EXISTS(SELECT 1 FROM sys_user_role ur
          JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0
          JOIN sys_role_permission rp ON rp.role_id=r.id
          JOIN sys_permission p ON p.id=rp.permission_id AND p.permission_code='drugs:read'
          WHERE ur.user_id=u.id)
      """+DrugMasterLinks.ACTIVE_HOSPITAL,s.tenant(),s.instance(),s.supplier(),user);
    if(rows.size()!=1||!s.source().equals(remote.snapshotSourceKey(rows.get(0))))return null;
    return rows.get(0);
  }
}
