package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.*;import com.fasterxml.jackson.core.type.TypeReference;
import com.spd.mcp.api.common.*;import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;import org.springframework.stereotype.Service;import org.springframework.http.HttpStatus;

/** 完整版本发布；半轮来源数据不覆盖已发布目录，也不自动纳入任何医院。 */
@Service
public class HunanDrugSource {
 private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(HunanDrugSource.class);
 private final JdbcTemplate db;private final HunanPublicDrugClient client;private final ObjectMapper mapper;
 private final org.springframework.transaction.support.TransactionTemplate tx;
 public HunanDrugSource(JdbcTemplate db,HunanPublicDrugClient client,ObjectMapper mapper,org.springframework.transaction.PlatformTransactionManager manager){this.db=db;this.client=client;this.mapper=mapper;this.tx=new org.springframework.transaction.support.TransactionTemplate(manager);}
 public Object status(){
  var result=db.queryForMap("SELECT s.enabled,s.requested,s.active_run_id AS activeRunId,s.interval_seconds AS intervalSeconds,s.published_run_id AS publishedRunId,s.last_error AS lastErrorCode,s.next_run_at AS nextRunAt,r.id AS runId,r.state,r.next_page AS nextPage,r.total_pages AS totalPages,r.total_rows AS totalRows,r.read_rows AS readRows,r.created_at AS startedAt,p.published_at AS publishedAt,p.total_rows AS publishedRows FROM drug_source_state s LEFT JOIN drug_source_run r ON r.id=COALESCE(s.active_run_id,s.published_run_id) LEFT JOIN drug_source_run p ON p.id=s.published_run_id WHERE s.id=1");
  result.put("lastError",errorLabel(Objects.toString(result.get("lastErrorCode"),"")));
  result.put("syncState",result.get("lastErrorCode")!=null?"FAILED":result.get("activeRunId")!=null?(truth(result.get("enabled"))||truth(result.get("requested"))?"RUNNING":"PAUSED"):truth(result.get("requested"))?"SCHEDULED":truth(result.get("enabled"))?"WAITING":"PAUSED");return result;
 }
 static String errorLabel(String code){return switch(code){
  case ""->null;
  case "SOURCE_SCHEMA_CHANGED"->"官网药品字段或分页结构变化，已暂停同步；请核实后重新同步";
  case "SOURCE_TOTAL_CHANGED"->"采集期间官网总量发生变化，已保留原完整目录，请重新全量同步";
  case "SOURCE_DUPLICATE_IDENTITY"->"官网品规身份重复或数量不完整，未发布本轮数据，请核实来源";
  case "SOURCE_RUN_CHANGED"->"同步进度已变化，已暂停本轮处理，请核实后重新同步";
  case "SOURCE_UNAVAILABLE"->"官网暂时不可访问，已保留原完整目录，请稍后重试";
  default->"来源同步失败，已保留原完整目录；请核实来源和服务日志后重新同步";
 };}
 public String publishedVersion(){return Objects.toString(db.queryForObject("SELECT published_run_id FROM drug_source_state WHERE id=1",String.class),"");}
 public void requirePublishedVersion(String version){if(!Objects.equals(version,publishedVersion()))throw new BusinessException("SOURCE_RECORD_CHANGED","来源版本已更新，请刷新后重新勾选导出",HttpStatus.CONFLICT);}
 public Object list(int page,String keyword){return list(page,keyword,DrugCatalogFilters.EMPTY);}
 public JsonNode selected(String code,String category){return selected(code,category,publishedVersion());}
 public JsonNode selected(String code,String category,String version){
  var rows=db.queryForList("SELECT payload_json FROM drug_source_item WHERE run_id=? AND platform_item_id=? AND JSON_UNQUOTE(JSON_EXTRACT(payload_json,'$.catalogCategory'))=?",version,code,category);
  if(rows.size()!=1)throw new BusinessException("SOURCE_RECORD_CHANGED","勾选的来源记录已变化，请刷新后重新选择",HttpStatus.CONFLICT);
  try{return mapper.readTree(rows.get(0).get("payload_json").toString());}catch(Exception e){throw new IllegalStateException(e);}
 }
 public List<JsonNode> findByPlatformItemId(String code){
  String normalized=code.trim();
  if(normalized.isEmpty()||normalized.length()>100)throw new BusinessException("SOURCE_QUERY_INVALID","请输入有效的招采药品编码");
  return db.query("SELECT payload_json FROM drug_source_item WHERE run_id=? AND platform_item_id=? ORDER BY source_key",
    (rs,row)->{try{return mapper.readTree(rs.getString(1));}catch(com.fasterxml.jackson.core.JsonProcessingException e){throw new IllegalStateException(e);}},
    publishedVersion(),normalized);
 }
 public Object list(int page,String keyword,DrugCatalogFilters filters){if(page<0||page>100000||keyword.length()>100)throw new BusinessException("SOURCE_QUERY_INVALID","来源查询条件无效");
  filters.validate();
  // 固定本次读取的完整发布版本，切换快照时内容和总数不能混读。
  String published=db.queryForObject("SELECT published_run_id FROM drug_source_state WHERE id=1",String.class);
  String scope=" FROM drug_source_item d WHERE d.run_id=? AND (?='' OR LOCATE(?,d.generic_name)>0 OR LOCATE(?,d.platform_item_id)>0 OR LOCATE(?,JSON_UNQUOTE(JSON_EXTRACT(d.payload_json,'$.tradeName')))>0)";
  var args=new ArrayList<Object>(Arrays.asList(published,keyword,keyword,keyword,keyword));
  for(var entry:filters.parameters().entrySet()){
   if(entry.getKey().equals("state")){if(!entry.getValue().equals("REFERENCE"))scope+=" AND 1=0";continue;}
   scope+=" AND LOCATE(?,JSON_UNQUOTE(JSON_EXTRACT(d.payload_json,'$."+entry.getKey()+"')))>0";args.add(entry.getValue());
  }
  var pageArgs=new ArrayList<>(args);pageArgs.add(page*20);
  var raw=db.queryForList("SELECT d.payload_json"+scope+" ORDER BY d.platform_item_id,d.source_key LIMIT 20 OFFSET ?",pageArgs.toArray());
  var rows=raw.stream().map(r->{try{return mapper.readTree(r.get("payload_json").toString());}catch(Exception e){throw new IllegalStateException(e);}}).toList();
  return Map.of("content",rows,"totalElements",db.queryForObject("SELECT COUNT(*)"+scope,Long.class,args.toArray()),"publishedRunId",published==null?"":published,"page",page,"size",20);
 }
 public void configure(boolean enabled,int seconds){if(seconds<3600||seconds>2592000)throw new BusinessException("SOURCE_INTERVAL_INVALID","官网同步周期须为1小时至30天");db.update("UPDATE drug_source_state SET enabled=?,requested=CASE WHEN ?=FALSE THEN FALSE ELSE requested END,interval_seconds=?,next_run_at=CASE WHEN ?=FALSE OR active_run_id IS NOT NULL THEN next_run_at WHEN published_run_id IS NULL THEN CURRENT_TIMESTAMP(3) ELSE DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL ? SECOND) END WHERE id=1",enabled,enabled,seconds,enabled,seconds);}
 @org.springframework.transaction.annotation.Transactional
 public void start(){
  var state=db.queryForMap("SELECT * FROM drug_source_state WHERE id=1 FOR UPDATE");
  if(!db.queryForList("SELECT id FROM drug_source_state WHERE id=1 AND locked_until>CURRENT_TIMESTAMP(3)").isEmpty())throw new BusinessException("SOURCE_SYNC_BUSY","当前同步正在处理一页，请稍后刷新",HttpStatus.CONFLICT);
  if(state.get("last_error")!=null&&state.get("active_run_id")!=null){db.update("UPDATE drug_source_run SET state='FAILED' WHERE id=?",state.get("active_run_id"));db.update("UPDATE drug_source_state SET active_run_id=NULL WHERE id=1");}
  db.update("UPDATE drug_source_state SET requested=1,last_error=NULL,next_run_at=CURRENT_TIMESTAMP(3) WHERE id=1");
 }
 /** 网络读取不持有行锁；写入一页及发布指针必须在同一事务、原租约下提交。 */
 void tick(){
  java.time.LocalDateTime lease=tx.execute(status->{
   if(db.update("UPDATE drug_source_state SET locked_until=DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL 60 SECOND) WHERE id=1 AND (enabled=1 OR requested=1) AND (locked_until IS NULL OR locked_until<CURRENT_TIMESTAMP(3)) AND (active_run_id IS NOT NULL OR requested=1 OR next_run_at<=CURRENT_TIMESTAMP(3))")!=1)return null;
   return db.queryForObject("SELECT locked_until FROM drug_source_state WHERE id=1",java.time.LocalDateTime.class);
  });
  if(lease==null)return;
  try{
   var run=tx.execute(status->{
    var state=lockedState(lease);if(state==null||paused(state))return null;
    String id=Objects.toString(state.get("active_run_id"),"");
    if(id.isEmpty()){id=UUID.randomUUID().toString();db.update("INSERT INTO drug_source_run(id,state,previous_run_id) VALUES(?,'RUNNING',?)",id,state.get("published_run_id"));db.update("UPDATE drug_source_state SET active_run_id=? WHERE id=1",id);}
    var value=db.queryForMap("SELECT * FROM drug_source_run WHERE id=? FOR UPDATE",id);
    if(!"RUNNING".equals(value.get("state")))throw new SyncFailure("SOURCE_RUN_CHANGED");return value;
   });
   if(run==null)return;String id=run.get("id").toString();int next=((Number)run.get("next_page")).intValue();
   Map<String,String> form=run.get("form_json")==null?Map.of():mapper.readValue(run.get("form_json").toString(),new TypeReference<Map<String,String>>(){});
   var result=client.fetch(next,form);validatePage(next,result);
   if(next>1&&(result.total()!=((Number)run.get("total_rows")).intValue()||result.pages()!=((Number)run.get("total_pages")).intValue()))throw new SyncFailure("SOURCE_TOTAL_CHANGED");
   tx.executeWithoutResult(status->{
    var state=lockedState(lease);if(state==null||paused(state))return;
    if(!id.equals(state.get("active_run_id")))throw new SyncFailure("SOURCE_RUN_CHANGED");
    var current=db.queryForMap("SELECT * FROM drug_source_run WHERE id=? FOR UPDATE",id);
    if(!"RUNNING".equals(current.get("state"))||((Number)current.get("next_page")).intValue()!=next)throw new SyncFailure("SOURCE_RUN_CHANGED");
    for(var row:result.rows()){
     String key=HunanChangePublisher.hash(row.get("platformItemId")+"\n"+row.get("catalogCategory"));
     db.update("INSERT INTO drug_source_item(run_id,source_key,platform_item_id,generic_name,manufacturer,payload_json) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE payload_json=VALUES(payload_json)",id,key,row.get("platformItemId"),row.get("genericName"),row.get("manufacturer"),writeJson(row));
    }
    long count=db.queryForObject("SELECT COUNT(*) FROM drug_source_item WHERE run_id=?",Long.class,id);
    if(count!=Math.min((long)next*20,result.total()))throw new SyncFailure("SOURCE_DUPLICATE_IDENTITY");
    db.update("UPDATE drug_source_run SET next_page=?,total_pages=?,total_rows=?,read_rows=?,form_json=? WHERE id=?",next+1,result.pages(),result.total(),count,writeJson(result.form()),id);
    if(result.page()==result.pages()){
     db.update("UPDATE drug_source_run SET state='COMPLETE',finished_at=CURRENT_TIMESTAMP(3),published_at=CURRENT_TIMESTAMP(3) WHERE id=?",id);
     db.update("UPDATE drug_source_state SET published_run_id=?,active_run_id=NULL,requested=0,last_error=NULL,next_run_at=DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL interval_seconds SECOND) WHERE id=1",id);
    }
   });
  }catch(Exception e){
   String code=e instanceof SyncFailure f?f.code:e.getCause() instanceof IllegalArgumentException?"SOURCE_SCHEMA_CHANGED":e instanceof java.io.IOException||e instanceof InterruptedException?"SOURCE_UNAVAILABLE":"SOURCE_STORAGE_ERROR";
   LOG.warn("Hunan source scan stopped: {}",code,e);
   if(e instanceof InterruptedException)Thread.currentThread().interrupt();
   db.update("UPDATE drug_source_state SET last_error=?,enabled=0,requested=0 WHERE id=1 AND locked_until=? AND locked_until>CURRENT_TIMESTAMP(3)",code,lease);
  }finally{db.update("UPDATE drug_source_state SET locked_until=NULL WHERE id=1 AND locked_until=?",lease);}
 }
 private Map<String,Object> lockedState(java.time.LocalDateTime lease){var rows=db.queryForList("SELECT * FROM drug_source_state WHERE id=1 AND locked_until=? AND locked_until>CURRENT_TIMESTAMP(3) FOR UPDATE",lease);return rows.size()==1?rows.get(0):null;}
 private boolean paused(Map<String,Object> state){return !truth(state.get("enabled"))&&!truth(state.get("requested"));}
 private boolean truth(Object value){return Boolean.TRUE.equals(value)||value instanceof Number n&&n.intValue()!=0;}
 private String writeJson(Object value){try{return mapper.writeValueAsString(value);}catch(Exception e){throw new IllegalStateException(e);}}
 private void validatePage(int next,HunanPublicDrugClient.Page result){
  if(result==null||result.page()!=next||result.total()<1||result.pages()!=(result.total()+19L)/20||next>result.pages()||result.rows()==null||result.rows().size()!=Math.min(20,result.total()-(next-1)*20))throw new SyncFailure("SOURCE_SCHEMA_CHANGED");
  Set<String> fields=Set.of("platformItemId","genericName","tradeName","dosageForm","specification","minPackageQty","manufacturer","insuranceCode","approvalNo","listingPrice","catalogCategory");Set<String> keys=new HashSet<>();
  for(var row:result.rows()){
   if(row==null||!row.keySet().equals(fields)||row.values().stream().anyMatch(Objects::isNull)||row.get("platformItemId").isBlank()||row.get("genericName").isBlank())throw new SyncFailure("SOURCE_SCHEMA_CHANGED");
   if(!keys.add(row.get("platformItemId")+"\n"+row.get("catalogCategory")))throw new SyncFailure("SOURCE_DUPLICATE_IDENTITY");
  }
 }
 private static class SyncFailure extends RuntimeException {final String code;SyncFailure(String code){super(code);this.code=code;}}
}
