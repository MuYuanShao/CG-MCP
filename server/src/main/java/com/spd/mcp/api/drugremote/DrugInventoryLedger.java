package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.spd.mcp.api.common.BusinessException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class DrugInventoryLedger {
  private final JdbcTemplate db;
  private final TransactionTemplate tx;
  public DrugInventoryLedger(JdbcTemplate db,TransactionTemplate tx){this.db=db;this.tx=tx;}

  record Scope(long tenant,String instance,long supplier,String source) {
    Object[] args(Object... rest){
      var args=new ArrayList<Object>(List.of(tenant,instance,supplier,source));
      Collections.addAll(args,rest);
      return args.toArray();
    }
  }
  static final String SCOPE=" tenant_id=? AND instance_id=? AND supplier_id=? AND source_key=? ";
  record Qty(long whole,long split,long transit){}
  record Batch(JsonNode row,Qty qty,Map<Long,JsonNode> sources){}
  private static final Qty ZERO=new Qty(0,0,0);

  private static void require(boolean valid){
    if(!valid)throw new BusinessException("INVENTORY_INVALID","院方库存快照不完整或存在冲突，已保留原库存，请核对后重试");
  }
  private static long number(JsonNode row,String key){
    JsonNode n=row.path(key);
    require(n.isNumber() && n.canConvertToLong() && n.decimalValue().stripTrailingZeros().scale()<=0 && n.asLong()>=0);
    return n.asLong();
  }
  private static String key(JsonNode row){
    return digest(Arrays.asList(row.path("drugId"),row.path("batchNo"),row.path("expiryDate")).toString());
  }
  private static String digest(String raw){
    try{
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(raw.getBytes(StandardCharsets.UTF_8)));
    }catch(java.security.NoSuchAlgorithmException e){throw new IllegalStateException(e);}
  }
  static Map<String,Batch> parse(JsonNode snapshot,long supplier){
    JsonNode rows=snapshot.path("rows");
    require(snapshot.path("version").asInt()==1 && snapshot.path("complete").isBoolean() && snapshot.path("complete").asBoolean()
      && Long.toString(supplier).equals(snapshot.path("supplierId").asText()) && rows.isArray()
      && number(snapshot,"count")==rows.size() && rows.size()<=10000);
    Instant.parse(snapshot.path("asOf").asText());
    var result=new LinkedHashMap<String,Batch>();
    for(JsonNode r:rows){
      require(number(r,"drugId")>0 && number(r,"receiptId")>0 && number(r,"itemId")>0 && number(r,"acceptedQty")>0);
      require(r.has("batchNo") && r.has("expiryDate"));
      if(r.hasNonNull("expiryDate"))LocalDate.parse(r.get("expiryDate").asText());
      for(String date:List.of("contractExpiry","ordinaryDeadline"))
        if(r.hasNonNull(date))LocalDate.parse(r.get(date).asText());
      if(r.hasNonNull("returnMonths"))require(number(r,"returnMonths")<=Integer.MAX_VALUE);
      var qty=new Qty(number(r,"wholeQuantity"),number(r,"splitPackageCount"),number(r,"inTransitQuantity"));
      require(!qty.equals(ZERO));
      var batch=result.computeIfAbsent(key(r),ignored->new Batch(r,qty,new LinkedHashMap<>()));
      for(String field:List.of("contractExpiry","ordinaryDeadline","returnMonths"))
        require(batch.row.path(field).equals(r.path(field)));
      require(qty.equals(batch.qty) && batch.sources.putIfAbsent(r.get("itemId").asLong(),r)==null);
    }
    return result;
  }
  private static String str(JsonNode r,String key){return r.path(key).asText(null);}

  void sync(Scope s,long user,java.util.function.Supplier<JsonNode> fetch){
    sync(s,user,fetch,0);
  }

  void sync(Scope s,long user,java.util.function.Supplier<JsonNode> fetch,int interval){
    try{
      tx.executeWithoutResult(status->{
        // 在获取快照前锁住本院该供应商的绑定，防止较旧响应覆盖较新库存。
        var users=db.queryForList("""
          SELECT user_id FROM spd_drug_subject_binding
          WHERE tenant_id=? AND instance_id=? AND supplier_id=? AND enabled=1 ORDER BY user_id FOR UPDATE
          """,Long.class,s.tenant,s.instance,s.supplier);
        require(users.contains(user));
        var previous=db.queryForList("SELECT user_id,snapshot_hash,TIMESTAMPDIFF(SECOND,created_at,NOW(3)) age_seconds FROM drug_inventory_sync WHERE "
          +SCOPE+"AND state='SUCCESS' ORDER BY id DESC LIMIT 1",s.args());
        boolean first=previous.isEmpty();
        if(interval>0 && (first || ((Number)previous.get(0).get("user_id")).longValue()!=user
            || ((Number)previous.get(0).get("age_seconds")).longValue()<interval))return;
        JsonNode snapshot=fetch.get();
        var incoming=parse(snapshot,s.supplier);
        String hash=digest(snapshot.get("rows").toString());
        db.update("INSERT INTO drug_inventory_sync(tenant_id,instance_id,supplier_id,source_key,user_id,state,observed_at,batch_count,snapshot_hash,message) VALUES(?,?,?,?,?,'SUCCESS',?,?,?,?)",
          s.args(user,str(snapshot,"asOf"),incoming.size(),hash,interval>0?"自动同步":"手动同步"));
        long sync=db.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
        boolean unchanged=!first && hash.equals(previous.get(0).get("snapshot_hash"));
        var old=new HashMap<String,Qty>();
        var ids=new HashMap<String,Long>();
        db.query("SELECT * FROM drug_inventory_batch WHERE "+SCOPE,(org.springframework.jdbc.core.RowCallbackHandler)rs->{
          String key=rs.getString("batch_key");
          ids.put(key,rs.getLong("id"));
          old.put(key,new Qty(rs.getLong("whole_qty"),rs.getLong("split_qty"),rs.getLong("transit_qty")));
        },s.args());
        var keys=new LinkedHashSet<>(incoming.keySet());
        keys.addAll(old.keySet());
        int changed=0;
        for(String key:keys){
          Batch batch=incoming.get(key);
          Qty before=old.getOrDefault(key,ZERO),now=batch==null?ZERO:batch.qty;
          if(unchanged && before.equals(now))continue;
          if(batch==null && before.equals(ZERO))continue;
          Long id=ids.get(key);
          if(batch!=null){
            var r=batch.row;
            if(id==null){
              db.update("""
                INSERT INTO drug_inventory_batch(tenant_id,instance_id,supplier_id,source_key,batch_key,spd_drug_id,
                batch_no,expiry_date,whole_qty,split_qty,transit_qty,sync_id) VALUES(?,?,?,?,?,?,?,?,0,0,0,?)
                """,s.args(key,r.get("drugId").asLong(),str(r,"batchNo"),str(r,"expiryDate"),sync));
              id=db.queryForObject("SELECT LAST_INSERT_ID()",Long.class);
            }
            int months=r.path("returnMonths").asInt();
            LocalDate deadline=months>0 && r.hasNonNull("expiryDate") && r.hasNonNull("contractExpiry")
              ? LocalDate.parse(str(r,"expiryDate")).minusMonths(months) : null;
            db.update("""
              UPDATE drug_inventory_batch SET drug_code=?,drug_name=?,spec=?,manufacturer=?,unit=?,
              contract_expiry=?,ordinary_deadline=?,return_months=?,near_deadline=? WHERE id=?
              """,str(r,"drugCode"),str(r,"drugName"),str(r,"spec"),str(r,"manufacturer"),str(r,"unit"),
              str(r,"contractExpiry"),str(r,"ordinaryDeadline"),months>0?months:null,deadline,id);
            db.update("DELETE FROM drug_inventory_source WHERE batch_id=?",id);
            for(var source:batch.sources.values()){
              db.update("""
                INSERT INTO drug_inventory_source(batch_id,item_id,receipt_id,purchase_no,supply_no,inbound_no,accepted_qty,confirmed_at,production_date)
                VALUES(?,?,?,?,?,?,?,?,?)
                """,id,source.get("itemId").asLong(),source.get("receiptId").asLong(),str(source,"purchaseNo"),
                str(source,"supplyNo"),str(source,"inboundNo"),source.get("acceptedQty").asLong(),str(source,"confirmedAt"),str(source,"productionDate"));
            }
          }
          db.update("UPDATE drug_inventory_batch SET whole_qty=?,split_qty=?,transit_qty=?,sync_id=? WHERE id=?",
            now.whole,now.split,now.transit,sync,id);
          if(!before.equals(now)){
            changed++;
            db.update("""
              INSERT INTO drug_inventory_flow(batch_id,sync_id,kind,whole_delta,split_delta,transit_delta,whole_after,split_after,transit_after)
              VALUES(?,?,?,?,?,?,?,?,?)
              """,id,sync,first?"OPENING":"ADJUSTMENT",now.whole-before.whole,now.split-before.split,now.transit-before.transit,
              now.whole,now.split,now.transit);
          }
        }
        // 校正后回读全部非零批次，遗漏、多余或任一数量不符均回滚。
        var actual=new HashMap<String,Qty>();
        db.query("SELECT batch_key,whole_qty,split_qty,transit_qty FROM drug_inventory_batch WHERE "+SCOPE+ACTIVE,
          (org.springframework.jdbc.core.RowCallbackHandler)rs->{
            actual.put(rs.getString(1),new Qty(rs.getLong(2),rs.getLong(3),rs.getLong(4)));
          },s.args());
        if(actual.size()!=incoming.size() || incoming.entrySet().stream().anyMatch(e->!e.getValue().qty.equals(actual.get(e.getKey()))))
          throw new BusinessException("STOCK_MISMATCH","库存对账未通过，已保留原库存，请重新同步或联系管理员");
        String result=first?"OPENING":changed==0?"MATCHED":"ADJUSTED";
        db.update("UPDATE drug_inventory_sync SET changed_count=?,balance_check=? WHERE id=?",changed,result,sync);
      });
    }catch(RuntimeException error){
      String message=error instanceof BusinessException ? error.getMessage() : "库存同步未完成，已保留上次库存，请重试或联系管理员";
      db.update("INSERT INTO drug_inventory_sync(tenant_id,instance_id,supplier_id,source_key,user_id,state,message) VALUES(?,?,?,?,?,'FAILED',?)",s.args(user,message));
      if(error instanceof BusinessException)throw error;
      org.slf4j.LoggerFactory.getLogger(getClass()).error("库存快照写入失败",error);
      throw new BusinessException("INVENTORY_SYNC_FAILED",message);
    }
  }

  public Map<String,Object> differences(Scope s,long sync,int page){
    if(page<0||page>100000)throw new BusinessException("FILTER","请核对页码");
    var counts=db.queryForList("SELECT changed_count FROM drug_inventory_sync WHERE "+SCOPE+
      "AND id=? AND state='SUCCESS'",Long.class,s.args(sync));
    if(counts.isEmpty())throw new BusinessException("NOT_FOUND","未找到该次库存同步记录，请刷新列表");
    var rows=db.queryForList("""
      SELECT CAST(b.id AS CHAR) id,b.drug_name drugName,b.drug_code drugCode,b.batch_no batchNo,b.expiry_date expiryDate,
        f.whole_after-f.whole_delta wholeBefore,f.whole_after wholeAfter,
        f.split_after-f.split_delta splitBefore,f.split_after splitAfter,
        f.transit_after-f.transit_delta transitBefore,f.transit_after transitAfter
      FROM drug_inventory_flow f JOIN drug_inventory_batch b ON b.id=f.batch_id
      WHERE
      """+SCOPE+"AND f.sync_id=? ORDER BY f.id LIMIT 20 OFFSET "+page*20,s.args(sync));
    return Map.of("total",counts.get(0),"rows",rows);
  }

  record Filter(String view,int page,String keyword,String batchNo,LocalDate from,LocalDate to,Long drugId){}
  private static final String ACTIVE=" AND (whole_qty>0 OR split_qty>0 OR transit_qty>0) ";
  private static final String DRUG=" CAST(spd_drug_id AS CHAR) drugId,drug_code drugCode,drug_name drugName,spec,manufacturer,unit,";
  private static final String BATCH="SELECT CAST(id AS CHAR) id,"+DRUG+"""
      batch_no batchNo,expiry_date expiryDate,whole_qty wholeQuantity,split_qty splitPackageCount,transit_qty inTransitQuantity,
      contract_expiry contractExpiry,ordinary_deadline ordinaryDeadline,return_months returnMonths,near_deadline nearDeadline
      FROM drug_inventory_batch WHERE
      """;
  @org.springframework.transaction.annotation.Transactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
  public Map<String,Object> list(Scope s,Filter f,boolean export){
    if(f.page<0 || f.page>100000 || f.keyword.length()>100 || f.batchNo.length()>100 ||
       f.from!=null && f.to!=null && f.from.isAfter(f.to) || !Set.of("summary","batch","sync","expiry","deadline","missing").contains(f.view))
      throw new BusinessException("FILTER","请核对页码、查询条件和效期范围");
    String where=SCOPE+ACTIVE;
    var args=new ArrayList<>(Arrays.asList(s.args()));
    LocalDate today=LocalDate.now(ZoneId.of("Asia/Shanghai"));
    switch(f.view){
      case "expiry" -> {where+=" AND expiry_date<?";args.add(today.plusDays(90));}
      case "deadline" -> {
        where+=" AND ((contract_expiry>=? AND LEAST(near_deadline,contract_expiry)<=?) OR ordinary_deadline<=?)";
        args.addAll(List.of(today,today.plusDays(30),today.plusDays(30)));
      }
      case "missing" -> {
        where+=" AND (expiry_date IS NULL OR contract_expiry<? OR near_deadline IS NULL OR ordinary_deadline IS NULL)";
        args.add(today);
      }
    }
    if(f.drugId!=null){where+=" AND spd_drug_id=?";args.add(f.drugId);}
    if(!f.keyword.isBlank()){where+=" AND LOCATE(?,CONCAT_WS(' ',drug_name,drug_code,batch_no))>0";args.add(f.keyword.trim());}
    if(!f.batchNo.isBlank()){where+=" AND batch_no=?";args.add(f.batchNo.trim());}
    if(f.from!=null){where+=" AND expiry_date>=?";args.add(f.from);}
    if(f.to!=null){where+=" AND expiry_date<=?";args.add(f.to);}
    String sql=switch(f.view){
      case "sync" -> """
        SELECT CAST(id AS CHAR) id,state,observed_at observedAt,created_at createdAt,batch_count batches,changed_count changed,message,balance_check balanceCheck
        FROM drug_inventory_sync WHERE
        """+SCOPE;
      case "summary" -> "SELECT "+DRUG+"""
        COUNT(*) batches,MIN(expiry_date) expiryDate,SUM(whole_qty) wholeQuantity,SUM(split_qty) splitPackageCount,
        SUM(transit_qty) inTransitQuantity FROM drug_inventory_batch WHERE
        """+where+" GROUP BY spd_drug_id,drug_code,drug_name,spec,manufacturer,unit";
      default -> BATCH+where;
    };
    boolean history="sync".equals(f.view);
    if(history)args=new ArrayList<>(Arrays.asList(s.args()));
    String order=history?" ORDER BY CAST(id AS UNSIGNED) DESC":" ORDER BY expiryDate IS NULL,expiryDate,spd_drug_id"+("batch".equals(f.view)?",batch_no,id":"");
    if("deadline".equals(f.view))order=" ORDER BY LEAST(COALESCE(ordinary_deadline,'9999-12-31'),COALESCE(near_deadline,'9999-12-31'),COALESCE(contract_expiry,'9999-12-31')),id";
    var total=db.queryForObject("SELECT COUNT(*) FROM ("+sql+") matched",Long.class,args.toArray());
    if(export && total>2000)throw new BusinessException("LIMIT","超过 2000 条，请缩小筛选范围后导出");
    var latest=db.queryForList("SELECT observed_at FROM drug_inventory_sync WHERE "+SCOPE+"AND state='SUCCESS' ORDER BY id DESC LIMIT 1",String.class,s.args());
    return Map.of("today",today.toString(),"total",total,"asOf",latest.isEmpty()?"":latest.get(0),
      "rows",db.queryForList(sql+order+(export?" LIMIT 2000":" LIMIT 20 OFFSET "+f.page*20),args.toArray()));
  }

  @org.springframework.transaction.annotation.Transactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
  public Map<String,Object> detail(Scope s,long id){
    var rows=db.queryForList(BATCH+SCOPE+"AND id=?",s.args(id));
    if(rows.isEmpty())throw new BusinessException("NOT_FOUND","未找到本供应商的库存批次，请刷新列表");
    return Map.of("today",LocalDate.now(ZoneId.of("Asia/Shanghai")).toString(),"batch",rows.get(0),"sources",db.queryForList("""
      SELECT purchase_no purchaseNo,supply_no supplyNo,inbound_no inboundNo,accepted_qty acceptedQty,
        production_date productionDate,confirmed_at confirmedAt FROM drug_inventory_source WHERE batch_id=? ORDER BY item_id
      """,id),"flows",db.queryForList("""
      SELECT kind,whole_delta wholeDelta,split_delta splitDelta,transit_delta transitDelta,created_at createdAt
      FROM drug_inventory_flow WHERE batch_id=? ORDER BY id DESC LIMIT 20
      """,id));
  }
}

