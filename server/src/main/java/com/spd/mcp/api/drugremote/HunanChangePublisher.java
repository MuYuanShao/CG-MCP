package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
import java.util.*;import java.time.*;
import java.net.*;import java.net.http.*;import java.nio.charset.StandardCharsets;import java.security.MessageDigest;
import javax.crypto.Mac;import javax.crypto.spec.SecretKeySpec;
import org.springframework.jdbc.core.JdbcTemplate;import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;

/** 仅传递完整发布版本的公开资料差异，不以任何供应商/院方账号写正式药品。 */
@Service
public class HunanChangePublisher {
 private final JdbcTemplate db;private final ObjectMapper mapper;private final Environment env;
 private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build();
 public HunanChangePublisher(JdbcTemplate db,ObjectMapper mapper,Environment env){this.db=db;this.mapper=mapper;this.env=env;}
 public void tick(){
  // 发布指针与完成标记之间发生进程退出时，可依据指针/后续版本的前驱关系恢复投递。
  db.update("UPDATE drug_source_run r SET r.published_at=COALESCE(r.finished_at,CURRENT_TIMESTAMP(3)) WHERE r.state='COMPLETE' AND r.previous_run_id IS NOT NULL AND r.published_at IS NULL AND (EXISTS(SELECT 1 FROM drug_source_state s WHERE s.published_run_id=r.id) OR EXISTS(SELECT 1 FROM (SELECT DISTINCT previous_run_id FROM drug_source_run) child WHERE child.previous_run_id=r.id))");
  db.update("""
   INSERT IGNORE INTO hunan_change_delivery(run_id,tenant_id,instance_id,api_base_url,client_id,secret_env)
   SELECT r.id,c.tenant_id,c.instance_id,c.api_base_url,c.client_id,c.secret_env FROM drug_source_run r
   JOIN spd_drug_access_config c ON c.enabled=1 JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id AND i.enabled=1
   WHERE r.state='COMPLETE' AND r.published_at IS NOT NULL AND r.previous_run_id IS NOT NULL
   """+DrugMasterLinks.ACTIVE_HOSPITAL);
  var tasks=db.queryForList("SELECT d.*,r.previous_run_id FROM hunan_change_delivery d JOIN drug_source_run r ON r.id=d.run_id WHERE d.complete=0 AND d.paused=0 AND d.next_attempt_at<=CURRENT_TIMESTAMP(3) AND (d.locked_until IS NULL OR d.locked_until<CURRENT_TIMESTAMP(3)) AND NOT EXISTS(SELECT 1 FROM hunan_change_delivery predecessor WHERE predecessor.run_id=r.previous_run_id AND predecessor.tenant_id=d.tenant_id AND predecessor.instance_id=d.instance_id AND predecessor.complete=0) ORDER BY r.published_at,d.instance_id LIMIT 1");
  if(tasks.isEmpty())return;var task=tasks.get(0);String lease=UUID.randomUUID().toString();
  Object[] identity={task.get("run_id"),task.get("tenant_id"),task.get("instance_id")};
  if(db.update("UPDATE hunan_change_delivery SET locked_until=DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL 60 SECOND),lease_token=? WHERE run_id=? AND tenant_id=? AND instance_id=? AND complete=0 AND paused=0 AND next_attempt_at<=CURRENT_TIMESTAMP(3) AND (locked_until IS NULL OR locked_until<CURRENT_TIMESTAMP(3))",lease,identity[0],identity[1],identity[2])!=1)return;
  try{
   var active=db.queryForList("SELECT c.api_base_url,c.client_id,c.secret_env FROM spd_drug_access_config c JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id WHERE c.tenant_id=? AND c.instance_id=? AND c.enabled=1 AND i.enabled=1 "+DrugMasterLinks.ACTIVE_HOSPITAL,identity[1],identity[2]);
   if(active.size()!=1||!active.get(0).get("api_base_url").equals(task.get("api_base_url"))||!active.get(0).get("client_id").equals(task.get("client_id"))||!active.get(0).get("secret_env").equals(task.get("secret_env")))throw new IllegalStateException("接入已停用或变更，原通知不得改投");
   var rows=db.queryForList("""
    SELECT n.source_key,n.payload_json AS after_json,o.payload_json AS before_json FROM drug_source_item n
    LEFT JOIN drug_source_item o ON o.run_id=? AND o.source_key=n.source_key
    WHERE n.run_id=? AND n.source_key>? AND (o.source_key IS NULL OR BINARY n.payload_json<>BINARY o.payload_json)
    UNION ALL SELECT o.source_key,NULL AS after_json,o.payload_json AS before_json FROM drug_source_item o
    LEFT JOIN drug_source_item n ON n.run_id=? AND n.source_key=o.source_key
    WHERE o.run_id=? AND o.source_key>? AND n.source_key IS NULL ORDER BY source_key LIMIT 20
    """,task.get("previous_run_id"),identity[0],task.get("cursor_key"),identity[0],task.get("previous_run_id"),task.get("cursor_key"));
   var events=mapper.createArrayNode();
   for(var row:rows){JsonNode before=row.get("before_json")==null?mapper.nullNode():mapper.readTree(row.get("before_json").toString()),after=row.get("after_json")==null?mapper.nullNode():mapper.readTree(row.get("after_json").toString());
    if(before.equals(after))continue;var e=events.addObject();e.put("eventId",hash(identity[0]+":"+row.get("source_key")));e.put("runId",identity[0].toString());e.set("before",before);e.set("after",after);
   }
   if(!events.isEmpty())send(task,mapper.writeValueAsBytes(events));
   String cursor=rows.isEmpty()?task.get("cursor_key").toString():rows.get(rows.size()-1).get("source_key").toString();
   db.update("UPDATE hunan_change_delivery SET cursor_key=?,complete=?,failure_count=0,last_error=NULL,locked_until=NULL,lease_token=NULL,next_attempt_at=CURRENT_TIMESTAMP(3) WHERE run_id=? AND tenant_id=? AND instance_id=? AND lease_token=?",cursor,rows.size()<20,identity[0],identity[1],identity[2],lease);
  }catch(Exception e){
   boolean needsReview=e instanceof IllegalStateException;
   String error=needsReview?e.getMessage():"医院通知投递失败，已保留原事件和断点";
   db.update("""
       UPDATE hunan_change_delivery
       SET locked_until=NULL,lease_token=NULL,last_error=?,
           next_attempt_at=TIMESTAMPADD(MINUTE,COALESCE(ELT(failure_count+1,%s),0),CURRENT_TIMESTAMP(3)),
           paused=(? OR failure_count>=%d),failure_count=failure_count+1
       WHERE run_id=? AND tenant_id=? AND instance_id=? AND lease_token=?
       """.formatted(DrugRecoveryPolicy.RETRY_MINUTES_SQL,DrugRecoveryPolicy.MAX_RETRIES),error,needsReview,identity[0],identity[1],identity[2],lease);
  }
 }
 private void send(Map<String,Object> task,byte[] bytes)throws Exception{
  String base=DrugApiAddress.requireAllowed(task.get("api_base_url").toString(),env),client=task.get("client_id").toString(),tenant=task.get("tenant_id").toString();
  String secret=env.getProperty(task.get("secret_env").toString());if(secret==null||secret.length()<32)throw new IllegalStateException("同步凭证未配置");
  String path="/api/v1/integration/mcp/hunan-changes",time=Long.toString(Instant.now().getEpochSecond()),nonce=UUID.randomUUID().toString();
  String canonical=String.join("\n","HUNAN-SOURCE-V1","POST",path,client,tenant,hash(bytes),time,nonce);Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
  var request=HttpRequest.newBuilder(URI.create(base+path)).timeout(Duration.ofSeconds(15)).header("Content-Type","application/json").header("x-mcp-client",client).header("x-mcp-tenant",tenant).header("x-mcp-timestamp",time).header("x-mcp-nonce",nonce).header("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)))).POST(HttpRequest.BodyPublishers.ofByteArray(bytes)).build();
  var response=DrugBoundedResponse.send(http,request);int status=response.statusCode();if(status>=400&&status<500&&status!=429)throw new IllegalStateException("医院拒绝变更提醒，请核对授权或请求内容");if(status!=200)throw new java.io.IOException("医院变更服务暂不可用");var body=mapper.readTree(response.body());if(!body.path("success").asBoolean()||body.path("data").path("accepted").asInt(-1)!=mapper.readTree(bytes).size())throw new IllegalStateException("医院变更提醒未完整受理");
 }
 static String hash(String text){return hash(text.getBytes(StandardCharsets.UTF_8));}
 static String hash(byte[] data){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));}catch(Exception e){throw new IllegalStateException(e);}}
}
