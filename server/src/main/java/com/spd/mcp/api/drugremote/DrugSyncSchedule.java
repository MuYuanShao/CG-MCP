package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
import com.spd.mcp.api.common.*;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** 持久化触发时间和原请求号，院方审批始终由SPD-Z负责。 */
@Service
public class DrugSyncSchedule {

  private final JdbcTemplate db;private final DrugSubmissionTransport transport;private final ObjectMapper mapper;
  public DrugSyncSchedule(JdbcTemplate db,DrugSubmissionTransport transport,ObjectMapper mapper){this.db=db;this.transport=transport;this.mapper=mapper;}
  public record Settings(int defaultDelaySeconds,int pollSeconds){}
  Settings setting(DrugOperationJournal.Scope s){
    var rows=db.queryForList("SELECT default_delay_seconds,poll_seconds FROM spd_drug_sync_setting WHERE tenant_id=? AND instance_id=? AND user_id=?",s.tenant(),s.instance(),s.user());
    return rows.isEmpty()?new Settings(0,60):new Settings(((Number)rows.get(0).get("default_delay_seconds")).intValue(),((Number)rows.get(0).get("poll_seconds")).intValue());
  }
  public Settings settings(String instance){return setting(transport.scope(instance,false));}
  public Settings saveSettings(String instance,Settings value){
    if(value.defaultDelaySeconds()<0||value.defaultDelaySeconds()>2678400||value.pollSeconds()<15||value.pollSeconds()>86400)throw invalid();
    var s=transport.scope(instance,true);
    db.update("INSERT INTO spd_drug_sync_setting(tenant_id,instance_id,user_id,default_delay_seconds,poll_seconds) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE default_delay_seconds=VALUES(default_delay_seconds),poll_seconds=VALUES(poll_seconds)",s.tenant(),s.instance(),s.user(),value.defaultDelaySeconds(),value.pollSeconds());
    return value;
  }
  public List<Map<String,Object>> jobs(String instance){
    var s=transport.scope(instance,false);
    return db.queryForList("SELECT id,request_key AS requestKey,state,due_at AS dueAt,receipt_json AS receipt,error_code AS errorCode,created_at AS createdAt FROM spd_drug_sync_job WHERE tenant_id=? AND instance_id=? AND user_id=? AND supplier_id=? AND BINARY client_id=BINARY ? AND BINARY api_base_url=BINARY ? ORDER BY created_at DESC,id DESC LIMIT 100",s.tenant(),s.instance(),s.user(),s.supplier(),s.client(),s.base());
  }
  public Map<String,Object> enqueue(String instance,String key,JsonNode draft,Instant at){
    var s=transport.scope(instance,true);
    if(key==null||!key.matches("[A-Za-z0-9_-]{16,100}")||draft==null||!draft.isObject())throw invalid();
    if(draft.path("genericName").asText().isBlank()||draft.path("specification").asText().isBlank()||draft.path("manufacturer").asText().isBlank()||!draft.path("purchasePrice").isNumber()||draft.path("purchasePrice").decimalValue().signum()<0)throw invalid();
    String body=draft.toString();if(body.getBytes(java.nio.charset.StandardCharsets.UTF_8).length>262144)throw invalid();
    var prior=db.queryForList("SELECT id,supplier_id,client_id,api_base_url,draft_json FROM spd_drug_sync_job WHERE tenant_id=? AND instance_id=? AND user_id=? AND request_key=?",s.tenant(),s.instance(),s.user(),key);
    if(!prior.isEmpty()){
      var row=prior.get(0);
      if(((Number)row.get("supplier_id")).longValue()!=s.supplier()||!s.client().equals(row.get("client_id"))||!s.base().equals(row.get("api_base_url"))||!body.equals(row.get("draft_json")))throw new BusinessException("SYNC_REQUEST_CONFLICT","原请求号对应的资料或绑定已变化",HttpStatus.CONFLICT);
      return Map.of("id",row.get("id"),"requestKey",key);
    }
    Instant due=at==null?Instant.now().plusSeconds(setting(s).defaultDelaySeconds()):at;
    if(due.isBefore(Instant.now().minusSeconds(30))||due.isAfter(Instant.now().plusSeconds(2678400)))throw invalid();
    String id=UUID.randomUUID().toString();
    db.update("INSERT IGNORE INTO spd_drug_sync_job(id,tenant_id,instance_id,user_id,supplier_id,client_id,api_base_url,request_key,draft_json,due_at) VALUES(?,?,?,?,?,?,?,?,?,?)",id,s.tenant(),s.instance(),s.user(),s.supplier(),s.client(),s.base(),key,body,Timestamp.from(due));
    var row=db.queryForMap("SELECT id,supplier_id,client_id,api_base_url,draft_json FROM spd_drug_sync_job WHERE tenant_id=? AND instance_id=? AND user_id=? AND request_key=?",s.tenant(),s.instance(),s.user(),key);
    if(((Number)row.get("supplier_id")).longValue()!=s.supplier()||!s.client().equals(row.get("client_id"))||!s.base().equals(row.get("api_base_url"))||!body.equals(row.get("draft_json")))throw new BusinessException("SYNC_REQUEST_CONFLICT","原请求号对应的资料或绑定已变化",HttpStatus.CONFLICT);
    return Map.of("id",row.get("id"),"requestKey",key);
  }
  public void change(String instance,String id,Instant at,boolean cancel){
    var s=transport.scope(instance,true);
    if(!cancel&&(at==null||at.isBefore(Instant.now())||at.isAfter(Instant.now().plusSeconds(2678400))))throw invalid();
    int count=db.update("UPDATE spd_drug_sync_job SET state=?,due_at=? WHERE id=? AND tenant_id=? AND instance_id=? AND user_id=? AND supplier_id=? AND BINARY client_id=BINARY ? AND BINARY api_base_url=BINARY ? AND state='WAITING'",cancel?"CANCELLED":"WAITING",Timestamp.from(cancel?Instant.now():at),id,s.tenant(),s.instance(),s.user(),s.supplier(),s.client(),s.base());
    if(count!=1)throw new BusinessException("SYNC_JOB_STATE_CHANGED","任务已执行、待核实或无权访问，请刷新；不能取消已受理的院方申请",HttpStatus.CONFLICT);
  }
  public void resume(String instance,String id){
    var s=transport.scope(instance,true);
    int count=db.update("UPDATE spd_drug_sync_job SET state='UNCERTAIN',due_at=CURRENT_TIMESTAMP(3) WHERE id=? AND tenant_id=? AND instance_id=? AND user_id=? AND supplier_id=? AND BINARY client_id=BINARY ? AND BINARY api_base_url=BINARY ? AND state='BLOCKED'",id,s.tenant(),s.instance(),s.user(),s.supplier(),s.client(),s.base());
    if(count!=1)throw new BusinessException("SYNC_JOB_STATE_CHANGED","原任务状态或绑定已变化，不能改投其他医院或供应商",HttpStatus.CONFLICT);
  }
  void tick(){
    // 由持久化租约抢占任务，不依赖浏览器在线。
    var rows=db.queryForList("SELECT * FROM spd_drug_sync_job WHERE (state IN('WAITING','UNCERTAIN','SUBMITTED') AND due_at<=CURRENT_TIMESTAMP(3)) OR (state='RUNNING' AND locked_until<CURRENT_TIMESTAMP(3)) ORDER BY due_at LIMIT 5");
    for(var row:rows){
      String id=row.get("id").toString();
      // 每次抢占使用精确锁截止时间作为提交条件，慢请求的旧持有者不能覆盖新持有者结果。
      Timestamp until=new Timestamp(System.currentTimeMillis()+90000);
      int claimed=db.update("UPDATE spd_drug_sync_job SET state='RUNNING',locked_until=?,attempt_count=attempt_count+1 WHERE id=? AND ((state IN('WAITING','UNCERTAIN','SUBMITTED') AND due_at<=CURRENT_TIMESTAMP(3)) OR (state='RUNNING' AND locked_until<CURRENT_TIMESTAMP(3)))",until,id);
      if(claimed!=1)continue;
      var scope=new DrugOperationJournal.Scope(((Number)row.get("tenant_id")).longValue(),row.get("instance_id").toString(),((Number)row.get("user_id")).longValue(),((Number)row.get("supplier_id")).longValue(),row.get("client_id").toString(),row.get("api_base_url").toString());
      try{
        String key=row.get("request_key").toString();JsonNode result;
        try{result=transport.scheduledExchange(scope,key,null);}
        catch(BusinessException e){
          if(e.getStatus().value()!=404)throw e;
          if(row.get("receipt_json")!=null)throw new BusinessException("SYNC_RECEIPT_NOT_FOUND","已受理申请暂未查到，需核实",HttpStatus.SERVICE_UNAVAILABLE);
          result=transport.scheduledExchange(scope,key,mapper.readTree(row.get("draft_json").toString()));
        }
        if(!result.path("accepted").asBoolean()||!key.equals(result.path("submissionKey").asText()))throw new BusinessException("SYNC_RECEIPT_INVALID","同步回执无效，保留原请求核实",HttpStatus.BAD_GATEWAY);
        String business=result.path("businessStatus").asText();String state=Set.of("IMPORTED","REJECTED","TEMPORARY_PROFILE").contains(business)?business:"SUBMITTED";
        db.update("UPDATE spd_drug_sync_job SET state=?,receipt_json=?,error_code=NULL,consecutive_failures=0,due_at=?,locked_until=NULL WHERE id=? AND state='RUNNING' AND locked_until=?",state,result.toString(),Timestamp.from(Instant.now().plusSeconds(setting(scope).pollSeconds())),id,until);
      }catch(Exception e){
        int status=e instanceof BusinessException b?b.getStatus().value():503;
        int failures=((Number)row.getOrDefault("consecutive_failures",0)).intValue();
        boolean validation=Set.of(400,413,422).contains(status)&&row.get("receipt_json")==null;
        boolean needsReview=Set.of(401,403,409).contains(status);
        boolean exhausted=failures>=DrugRecoveryPolicy.MAX_RETRIES;
        String state=validation?"FAILED":needsReview||exhausted?"BLOCKED":"UNCERTAIN";
        String code=e instanceof BusinessException b?b.getCode():"SYNC_UNAVAILABLE";
        if(exhausted&&!needsReview&&!validation)code="SYNC_RETRY_EXHAUSTED";
        int delay="UNCERTAIN".equals(state)?DrugRecoveryPolicy.RETRY_MINUTES.get(failures):0;
        db.update("UPDATE spd_drug_sync_job SET state=?,error_code=?,consecutive_failures=consecutive_failures+1,due_at=?,locked_until=NULL WHERE id=? AND state='RUNNING' AND locked_until=?",state,code,Timestamp.from(Instant.now().plusSeconds(delay*60L)),id,until);
      }
    }
  }
  private BusinessException invalid(){return new BusinessException("SYNC_SCHEDULE_INVALID","请填写完整药品资料和采购价；提交时间须在未来31天内，回查周期为15至86400秒",HttpStatus.BAD_REQUEST);}
}
