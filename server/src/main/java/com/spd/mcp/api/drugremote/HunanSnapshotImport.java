package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.core.type.TypeReference;
import java.nio.file.*;import java.nio.charset.StandardCharsets;import java.util.*;import java.sql.Timestamp;
import org.springframework.boot.ApplicationArguments;import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;import org.springframework.stereotype.Component;

/** 可选的首轮来源快照导入。仅操作员启动参数可指定本机采集产物，不接受浏览器路径。 */
@Component @ConditionalOnProperty(name="app.drug-source.initial-snapshot")
public class HunanSnapshotImport implements ApplicationRunner {
 private final JdbcTemplate db;private final ObjectMapper mapper;private final Environment env;
 public HunanSnapshotImport(JdbcTemplate db,ObjectMapper mapper,Environment env){this.db=db;this.mapper=mapper;this.env=env;}
 public void run(ApplicationArguments args)throws Exception{
  Path directory=Path.of(env.getRequiredProperty("app.drug-source.initial-snapshot")).toAbsolutePath().normalize();
  var status=mapper.readTree(Files.readString(directory.resolve("status.json")));
  if(!status.path("complete").asBoolean()||!HunanPublicDrugClient.URL.equals(status.path("url").asText())||status.path("rows").asInt()!=status.path("total").asInt()||status.path("completedPages").asInt()!=status.path("pages").asInt())throw new IllegalStateException("只允许导入已完成全量核对的官网快照");
  String id=UUID.randomUUID().toString();var lease=new Timestamp(System.currentTimeMillis()+600000);
  if(db.update("UPDATE drug_source_state SET active_run_id=?,locked_until=? WHERE id=1 AND active_run_id IS NULL AND (locked_until IS NULL OR locked_until<CURRENT_TIMESTAMP(3))",id,lease)!=1)throw new IllegalStateException("已有来源同步运行，不覆盖当前任务");
  db.update("INSERT INTO drug_source_run(id,state,total_pages,total_rows) VALUES(?,'IMPORTING',?,?)",id,status.path("pages").asInt(),status.path("total").asInt());
  int count=0;var keys=new HashSet<String>();var batch=new ArrayList<Object[]>();
  try(var reader=Files.newBufferedReader(directory.resolve("rows.jsonl"),StandardCharsets.UTF_8)){
   String line;while((line=reader.readLine())!=null){
    var row=mapper.readValue(line,new TypeReference<Map<String,String>>(){});
    if(row.size()!=11||row.getOrDefault("platformItemId","").isBlank()||row.getOrDefault("genericName","").isBlank())throw new IllegalStateException("官网快照字段不完整");
    String identity=row.get("platformItemId")+"\n"+row.get("catalogCategory");
    String key=HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(identity.getBytes(StandardCharsets.UTF_8)));
    if(!keys.add(key))throw new IllegalStateException("官网存在重复交易编码和目录属性，需明确来源唯一标识，不能静默丢行");
    batch.add(new Object[]{id,key,row.get("platformItemId"),row.get("genericName"),row.get("manufacturer"),line});count++;
    if(batch.size()==200){insert(batch);batch.clear();}
   }
   if(!batch.isEmpty())insert(batch);
   if(count!=status.path("total").asInt())throw new IllegalStateException("快照条数不一致，不发布部分目录");
   db.update("UPDATE drug_source_run SET state='COMPLETE',next_page=total_pages+1,read_rows=?,finished_at=CURRENT_TIMESTAMP(3) WHERE id=?",count,id);
   if(db.update("UPDATE drug_source_state SET published_run_id=?,active_run_id=NULL,locked_until=NULL,last_error=NULL WHERE id=1 AND active_run_id=? AND locked_until=?",id,id,lease)!=1)throw new IllegalStateException("导入租约变化，不发布");
  }catch(Exception e){db.update("UPDATE drug_source_run SET state='FAILED' WHERE id=?",id);db.update("UPDATE drug_source_state SET active_run_id=NULL,locked_until=NULL,last_error='SNAPSHOT_INVALID' WHERE id=1 AND active_run_id=? AND locked_until=?",id,lease);throw e;}
 }
 private void insert(List<Object[]> rows){db.batchUpdate("INSERT INTO drug_source_item(run_id,source_key,platform_item_id,generic_name,manufacturer,payload_json) VALUES(?,?,?,?,?,?)",rows);}
}
