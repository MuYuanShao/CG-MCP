package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.spd.mcp.api.common.BusinessException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/** D07真实供货业务；根锁串行数量分配，正式叶子与持久投递同事务保存。 */
@Service
public class DrugSupplyService {
 private final JdbcTemplate db;private final ObjectMapper mapper;private final DrugSubmissionTransport remote;private final TransactionTemplate tx;
 public DrugSupplyService(JdbcTemplate db,ObjectMapper mapper,DrugSubmissionTransport remote,PlatformTransactionManager manager){this.db=db;this.mapper=mapper;this.remote=remote;this.tx=new TransactionTemplate(manager);}
 @org.springframework.beans.factory.annotation.Value("${spd.supply-trace.mode:auto}")
 private String traceMode = "auto";
 @org.springframework.beans.factory.annotation.Value("${spring.profiles.active:}")
 private String profiles = "";
 private final java.security.SecureRandom traceRandom = new java.security.SecureRandom();

 private record Plan(DrugOperationJournal.Scope actor,long root,String draft,long revision,String actual,String remaining,JsonNode actualScope,JsonNode remainingScope,JsonNode lines,JsonNode header,JsonNode body,String hash,JsonNode source,boolean split){}
 private String path(String po){id(po);return "/"+po+"/supplies";}
 private JsonNode source(DrugOperationJournal.Scope actor,String po){var value=remote.exchangeSupply(actor,path(po)+"/source",null,null);if(value.path("contractVersion").asInt()!=1)throw invalid("医院供货契约版本无效");if(!value.path("order").path("purchaseId").asText().equals(po)||!value.path("order").path("supplierId").asText().equals(Long.toString(actor.supplier()))||!value.path("items").isArray()||value.path("items").isEmpty()||!value.path("sourceHash").asText().matches("[0-9a-f]{64}"))throw invalid("医院供货快照身份或明细无效");return value;}
 /** 查询只读取已有草稿，绝不在打开页面时创建GH或RK。 */
 public Object read(String instance,String po){
  var actor=remote.supplyScope(instance,false);
  var root=find(actor,po,false);
  JsonNode source;
  boolean cachedSource=false;
  try {
   source=source(actor,po);
  } catch (BusinessException failure) {
   if (root==null || !"SPD_PURCHASE_UNAVAILABLE".equals(failure.getCode())) throw failure;
   source=parse(root.get("snapshot_json"));
   if (!awaitsReply(source)) throw failure;
   cachedSource=true;
  }
  var result=(ObjectNode)tree(root,source);
  if (cachedSource) result.put("sourceUnavailable",true);
  if(root!=null){
   var diagnostics=db.queryForList("""
       SELECT failure_count AS failureCount,first_failed_at AS firstFailedAt,
              last_failure_code AS lastFailureCode,next_attempt_at AS nextAttemptAt,last_success_at AS lastSuccessAt
       FROM spd_drug_supply_inbound_sync WHERE root_id=?
       """,root.get("id"));
   if(!diagnostics.isEmpty())result.set("inboundSync",mapper.valueToTree(diagnostics.get(0)));
  }
  if(root!=null && result.path("nodes").findValuesAsText("state").stream().anyMatch("ACCEPTED"::equals)){
   var cached=db.queryForList("SELECT snapshot_json FROM spd_drug_supply_inbound_sync WHERE root_id=? AND snapshot_json IS NOT NULL",root.get("id"));
   JsonNode prior=cached.isEmpty()?null:parse(cached.get(0).get("snapshot_json"));
   try {
    var diagnostics=result.path("inboundSync");
    if(isReviewRequired(diagnostics.path("lastFailureCode").asText())&&diagnostics.path("nextAttemptAt").isNull())
     throw uncertain("院方验收同步等待管理员核对");
    var snapshot=remote.exchangeSupply(actor,path(po)+"/inbound-results",null,null);
    if(prior!=null&&!resultVersionsAtLeast(snapshot,prior))throw uncertain("院方返回了较旧的入库结果");
    var enriched=result.deepCopy();
    applyInboundResults(enriched,snapshot,po,actor.supplier());
    return enriched;
   } catch (BusinessException failure) {
    result.put("inboundResultsUnavailable",true);
    if(prior!=null){
     try {
      var enriched=result.deepCopy();
      applyInboundResults(enriched,prior,po,actor.supplier());
      return enriched;
     } catch (BusinessException invalidCache) {
      // 当前供货树已变化，旧快照不能用于推断新增节点是否已结清。
     }
    }
   }
  }
  return result;
 }

 /** 使用本地冻结的行身份验算院方累计结果，再从叶子向父节点归集。 */
 static void applyInboundResults(ObjectNode tree,JsonNode snapshot,String po,long supplier){
  if(!po.equals(snapshot.path("purchaseId").asText())
          || !Long.toString(supplier).equals(snapshot.path("supplierId").asText())
          || !snapshot.path("lines").isArray() || !snapshot.path("events").isArray())throw uncertain("院方入库结果来源不一致");
  Map<String,JsonNode> latestEvents=new HashMap<>();
  Set<String> eventIds=new HashSet<>();
  for(var event:snapshot.path("events")){
   String eventId=uuid(event.path("eventId").asText());
   if(!eventIds.add(eventId) || event.path("revision").asLong()<1
           || latestEvents.put(event.path("supplyId").asText(),event)!=null)throw uncertain("院方入库事件身份或版本重复");
  }
  Map<String,List<JsonNode>> bySupply=new HashMap<>();
  for(var line:snapshot.path("lines"))bySupply.computeIfAbsent(line.path("supplyId").asText(),ignored->new ArrayList<>()).add(line);
  Map<String,long[]> branchTotals=new HashMap<>();
  Map<String,Boolean> branchClosed=new HashMap<>();
  Map<String,long[]> purchaseTotals=new HashMap<>();
  var nodes=(ArrayNode)tree.path("nodes");
  for(int index=nodes.size()-1;index>=0;index--){
   var node=(ObjectNode)nodes.get(index);
   String id=node.path("id").asText(),state=node.path("state").asText();
   long[] totals=branchTotals.computeIfAbsent(id,ignored->new long[2]);
   boolean closed=false;
   if("SPLIT".equals(state)){
    closed=branchClosed.getOrDefault(id,false);
   }else if("ACCEPTED".equals(state)){
    var expected=new HashMap<String,JsonNode>();
    for(var line:node.path("frozen").path("items"))expected.put(line.path("id").asText(),line);
    closed=true;
    long observedRevision=0;
    for(var line:bySupply.getOrDefault(id,List.of())){
     var planned=expected.remove(line.path("supplyItemId").asText());
     long accepted=line.path("acceptedQty").asLong(-1),rejected=line.path("rejectedQty").asLong(-1);
     long supplied=line.path("suppliedQty").asLong(-1);
     String purchaseItem=line.path("purchaseItemId").asText();
     if(planned==null || !purchaseItem.equals(planned.path("purchaseItemId").asText())
             || !node.path("receipt").path("inboundId").asText().equals(line.path("inboundId").asText())
             || supplied!=planned.path("quantity").asLong() || accepted<0 || rejected<0
             || accepted>supplied || rejected>supplied-accepted)throw uncertain("院方入库结果与原供货行不一致");
     totals[0]+=accepted;
     totals[1]+=rejected;
     observedRevision=Math.max(observedRevision,line.path("revision").asLong());
     var purchase=purchaseTotals.computeIfAbsent(purchaseItem,ignored->new long[2]);
     purchase[0]+=accepted;
     purchase[1]+=rejected;
     closed &= accepted+rejected==supplied && "CONFIRMED".equals(line.path("status").asText());
    }
    closed &= expected.isEmpty();
    var event=latestEvents.get(id);
    if(observedRevision>0 && (event==null || observedRevision!=event.path("revision").asLong()
           || !node.path("receipt").path("inboundId").asText().equals(event.path("inboundId").asText())))
        throw uncertain("院方入库结果版本与持久事件不一致，请刷新后核实");
   }
   node.putObject("inboundProgress").put("acceptedQty",totals[0]).put("rejectedQty",totals[1]).put("closed",closed);
   if(node.path("parentId").isTextual()){
    String parent=node.path("parentId").asText();
    var aggregate=branchTotals.computeIfAbsent(parent,ignored->new long[2]);
    aggregate[0]+=totals[0];
    aggregate[1]+=totals[1];
    branchClosed.merge(parent,closed,(left,right)->left&&right);
   }
  }
  boolean closed=nodes.size()>0 && nodes.get(0).path("inboundProgress").path("closed").asBoolean();
  for(var entry:tree.path("progress")){
   var row=(ObjectNode)entry;
   var totals=purchaseTotals.getOrDefault(row.path("purchaseItemId").asText(),new long[2]);
   long remaining=row.path("plannedQty").asLong()-totals[0]-totals[1];
   if(remaining<0)throw uncertain("院方验收累计超过原采购行");
   row.put("receivedQty",totals[0]).put("rejectedQty",totals[1]).put("awaitingInboundQty",remaining);
   closed &= remaining==0 && row.path("remainingDraftQty").asLong()==0 && row.path("pendingAcceptanceQty").asLong()==0;
  }
  tree.put("inboundClosed",closed);
 }
 /** 一CG唯一根；自增序列用于显示编号，UUID用于关联，不从编号推断身份。 */
 public Object create(String instance,String po){
  var actor=remote.supplyScope(instance,true);var source=source(actor,po);var existing=find(actor,po,false);if(existing!=null)return tree(existing,source);if(!source.path("canCreate").asBoolean())throw conflict(source.path("unavailableReason").asText());
  return createRoot(actor,po,source);
 }

 @Transactional(readOnly=true)
 public Object list(String instance,int page,String keyword,String documentState) {
  if (!documentState.isEmpty() && !Set.of("DRAFT","SPLIT","PENDING","ACCEPTED","BLOCKED").contains(documentState)) {
   throw invalid("供货单状态筛选无效");
  }
  var actor = remote.supplyScope(instance,false);
  var scope = new StringBuilder("""
      FROM spd_drug_supply_root r JOIN spd_drug_supply_node n ON n.root_id=r.id
        LEFT JOIN spd_drug_supply_node parent ON parent.root_id=r.id AND parent.id=n.parent_id
      LEFT JOIN spd_drug_supply_inbound_sync sync ON sync.root_id=r.id
      WHERE r.tenant_id=? AND r.instance_id=? AND r.supplier_id=?
        AND BINARY r.client_id=BINARY ? AND BINARY r.api_base_url=BINARY ?
      """);
  var args = new ArrayList<Object>(List.of(actor.tenant(),actor.instance(),actor.supplier(),actor.client(),actor.base()));
  if (!keyword.isEmpty()) {
   scope.append(" AND (LOCATE(?,n.supply_number)>0 OR LOCATE(?,JSON_VALUE(r.snapshot_json,'$.order.purchaseNumber'))>0)");
   args.add(keyword);
   args.add(keyword);
  }
  if (!documentState.isEmpty()) {
   scope.append(" AND n.document_state=?");
   args.add(documentState);
  }
  Long total = db.queryForObject("SELECT COUNT(*) " + scope,Long.class,args.toArray());
  args.add(page*20L);
  var rows = db.queryForList("""
      SELECT n.id AS nodeId,n.supply_number AS supplyNumber,n.parent_id AS parentId,
        parent.supply_number AS parentSupplyNumber,
        r.root_uuid AS rootId,r.purchase_id AS purchaseId,
        JSON_VALUE(r.snapshot_json,'$.order.purchaseNumber') AS purchaseNumber,
        JSON_VALUE(r.snapshot_json,'$.order.supplierName') AS supplierName,
        CASE WHEN n.body_json IS NULL OR JSON_VALUE(n.body_json,'$.sourceHash')=JSON_VALUE(r.snapshot_json,'$.sourceHash')
             THEN JSON_VALUE(r.snapshot_json,'$.order.receivingOrganizationName') END AS receivingOrganizationName,
        CASE WHEN n.body_json IS NULL OR JSON_VALUE(n.body_json,'$.sourceHash')=JSON_VALUE(r.snapshot_json,'$.sourceHash')
             THEN JSON_VALUE(r.snapshot_json,'$.order.receivingAddress') END AS receivingAddress,
        n.document_state AS documentState,n.updated_at AS updatedAt,n.revision,
        JSON_VALUE(n.body_json,'$.submittedAmount') AS submittedAmount,
        JSON_VALUE(n.receipt_json,'$.inboundNumber') AS inboundNumber,
        COALESCE(
          (SELECT MAX(observation.rk_status) FROM JSON_TABLE(COALESCE(sync.snapshot_json,JSON_OBJECT()),'$.lines[*]'
             COLUMNS(supply_id VARCHAR(36) PATH '$.supplyId',inbound_id VARCHAR(20) PATH '$.inboundId',
                     rk_status VARCHAR(32) PATH '$.status')) AS observation
           WHERE observation.supply_id=n.id AND observation.inbound_id=JSON_VALUE(n.receipt_json,'$.inboundId')),
          JSON_VALUE(n.receipt_json,'$.inbound.status'),JSON_VALUE(n.receipt_json,'$.inboundStatus')) AS inboundStatus,
        CASE WHEN n.receipt_json IS NOT NULL
             AND JSON_SEARCH(sync.snapshot_json,'one',n.id,NULL,'$.lines[*].supplyId') IS NOT NULL
             THEN sync.last_success_at END AS inboundCheckedAt,
        sync.failure_count AS inboundSyncFailures,
        CASE WHEN n.document_state='DRAFT' THEN n.lines_json
             WHEN n.document_state<>'SPLIT' THEN JSON_EXTRACT(n.body_json,'$.items') END AS quantityLines,
        CASE WHEN n.document_state='DRAFT' THEN JSON_EXTRACT(r.snapshot_json,'$.items') END AS sourceItems
      """ + scope + " ORDER BY n.updated_at DESC,n.id DESC LIMIT 20 OFFSET ?",args.toArray());
  for (var row : rows) {
   Object lines = row.remove("quantityLines");
   Object sourceItems = row.remove("sourceItems");
   Object failures = row.remove("inboundSyncFailures");
   row.put("documentQuantities", documentQuantities(lines,sourceItems));
   row.put("inboundVerificationPending",row.get("inboundNumber")!=null
       && (row.get("inboundCheckedAt")==null || failures instanceof Number count && count.intValue()>0));
  }
  return Map.of("content",rows,"totalElements",total,"page",page,"size",20);
 }

 private record SupplyQuantity(String unit,String quantity) {}

 private List<SupplyQuantity> documentQuantities(Object savedLines,Object draftSourceItems) {
  if (savedLines==null) return List.of();
  var unitsByItem = new HashMap<String,String>();
  if (draftSourceItems!=null) {
   for (JsonNode item : parse(draftSourceItems)) {
    unitsByItem.put(item.path("purchaseItemId").asText(),item.path("unit").asText(null));
   }
  }
  var totals = new TreeMap<String,Long>(Comparator.nullsLast(Comparator.naturalOrder()));
  for (JsonNode line : parse(savedLines)) {
   long quantity = line.path("quantity").asLong();
   if (quantity<=0) continue;
   String unit = draftSourceItems==null ? line.path("unit").asText(null) : unitsByItem.get(line.path("purchaseItemId").asText());
   totals.merge(unit==null || unit.isBlank() ? null : unit.trim(),quantity,Math::addExact);
  }
  return totals.entrySet().stream().map(row->new SupplyQuantity(row.getKey(),row.getValue().toString())).toList();
 }

 /** Keep the original order and operation identity if the hospital's reply was lost. */
 public Object acceptAndCreate(String instance,String po) {
  var actor = remote.supplyScope(instance,true);
  JsonNode initial = source(actor,po);
  if (initial.path("canCreate").asBoolean()) {
   return Map.of("replyState","CONFIRMED","supplyTree",createRoot(actor,po,initial));
  }
  if ("CONFIRMED".equals(initial.path("decision").asText())) {
   var existing=find(actor,po,false);
   if (existing!=null) return Map.of("replyState","CONFIRMED","supplyTree",tree(existing,initial));
  }
  if (!awaitsReply(initial)) throw conflict(initial.path("unavailableReason").asText());
  String key = UUID.nameUUIDFromBytes(mapper.valueToTree(List.of(
      "SUPPLY_ACCEPT",actor.tenant(),actor.instance(),actor.user(),actor.supplier(),po)).toString()
      .getBytes(StandardCharsets.UTF_8)).toString();
  boolean confirmed = false;
  try {
   JsonNode reply = remote.confirmPurchaseForSupply(actor,po,key,mapper.createObjectNode().put("decision","CONFIRMED"));
   confirmed = po.equals(reply.path("id").asText()) && "CONFIRMED".equals(reply.path("decision").asText());
  } catch (BusinessException failure) {
   if (!"SPD_PURCHASE_UNAVAILABLE".equals(failure.getCode())) throw failure;
  }
  DrugOperationJournal.requireScope(actor,remote.supplyScope(instance,true));
  JsonNode current = initial;
  try {
   current = source(actor,po);
   if (!awaitsReply(current) && !current.path("canCreate").asBoolean()) throw conflict(current.path("unavailableReason").asText());
   confirmed = current.path("canCreate").asBoolean();
  } catch (BusinessException failure) {
   if (!"SPD_PURCHASE_UNAVAILABLE".equals(failure.getCode())) throw failure;
  }
  return Map.of("replyState",confirmed ? "CONFIRMED" : "UNKNOWN","supplyTree",createRoot(actor,po,current));
 }

 private static boolean awaitsReply(JsonNode source) {
  return "NOT_STARTED".equals(source.path("mode").asText()) && "SENT".equals(source.path("logisticsStatus").asText())
      && source.path("decision").asText("").isBlank();
 }

 private Object createRoot(DrugOperationJournal.Scope actor,String po,JsonNode source) {
  return tx.execute(status->{
   db.update("INSERT INTO spd_drug_supply_root(root_uuid,tenant_id,instance_id,supplier_id,purchase_id,client_id,api_base_url,snapshot_json,created_by) VALUES(?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)",UUID.randomUUID().toString(),actor.tenant(),actor.instance(),actor.supplier(),po,actor.client(),actor.base(),source.toString(),actor.user());
   var root=find(actor,po,true);String rootId=root.get("root_uuid").toString();
   if(db.queryForList("SELECT id FROM spd_drug_supply_node WHERE id=?",rootId).isEmpty()){
    var scope=mapper.createObjectNode();for(JsonNode row:source.path("items")){String item=row.path("purchaseItemId").asText();id(item);int count=positive(row,"quantity",false);if(scope.has(item))throw invalid("原采购行ID重复");scope.put(item,count);}
    String number="GH"+Long.toString(((Number)root.get("id")).longValue(),36).toUpperCase(Locale.ROOT);
    insertNode(rootId,root,null,"",number,0,scope,mapper.createArrayNode(),mapper.createObjectNode());history(root,rootId,actor.user(),"CREATED",Map.of("scope",scope,"number",number));
   }else if (source.path("canCreate").asBoolean() && awaitsReply(parse(root.get("snapshot_json")))) {
    syncSource(root,source,actor.user());
   }
   return tree(root,source);
  });
 }
 /** 草稿可缺批号日期码资料；原CG行及数量范围不可由浏览器改写。 */
 public Object save(String instance,String po,String nodeId,JsonNode command){
  var actor=remote.supplyScope(instance,true);
  JsonNode latest=null;
  try {
   latest=source(actor,po);
   if ("REJECTED".equals(latest.path("decision").asText())) throw conflict("此采购单已拒单");
  } catch (BusinessException failure) {
   if (!"SPD_PURCHASE_UNAVAILABLE".equals(failure.getCode())) throw failure;
  }
  JsonNode liveSource=latest;
  return tx.execute(status->{var root=required(actor,po,true);
   JsonNode source=liveSource;
   if (source==null) {
    source=parse(root.get("snapshot_json"));
    if (!awaitsReply(source)) throw new BusinessException("SPD_PURCHASE_UNAVAILABLE","院方采购暂时不可用，请刷新后重试",HttpStatus.BAD_GATEWAY);
   } else syncSource(root,source,actor.user());
   var node=node(root,nodeId);editable(node,revision(command));
   fields(command,Set.of("revision","header","lines"));JsonNode header=header(command.path("header"));ArrayNode lines=lines(command.path("lines"),node,source);
   db.update("UPDATE spd_drug_supply_node SET header_json=?,lines_json=?,revision=revision+1 WHERE id=?",header.toString(),lines.toString(),nodeId);
   history(root,nodeId,actor.user(),"SAVED",Map.of("header",header,"lines",lines,"revision",((Number)node.get("revision")).longValue()+1));return tree(root,source);
  });
 }
 /** 院方预校验在本地冻结事务之外执行；随后复核节点版本，防止校验期间被另一页面编辑。 */
 public Object submit(String instance,String po,String nodeId,JsonNode command){
  fields(command,Set.of("revision"));var actor=remote.supplyScope(instance,true);var source=source(actor,po);if(!source.path("canCreate").asBoolean())throw conflict(source.path("unavailableReason").asText());
  JsonNode attachmentInfo=(JsonNode)files(instance,po,nodeId);
  var expected = revision(command);
  Plan proposal=prepareTraceSubmission(actor,po,nodeId,expected,source,attachmentInfo);
  if(proposal==null) return read(instance,po);
  try {
    uploadGeneratedTraceFiles(proposal,po);
    var checked=remote.exchangeSupply(actor,path(po)+"/validate",proposal.body().path("requestKey").asText(),proposal.body());if(!checked.path("valid").asBoolean()||!checked.path("sourceHash").asText().equals(source.path("sourceHash").asText()))throw invalid("院方未确认供货预校验，请刷新原单");
  } catch (RuntimeException error) {
   db.update("UPDATE spd_supply_trace_task SET state='VALIDATION_FAILED' WHERE supply_id=? AND draft_revision=? AND state<>'SUBMITTED'",proposal.actual(),proposal.revision());
   throw error;
  }
  return tx.execute(status->{
   var root=required(actor,po,true);var draft=node(root,nodeId); if (!"DRAFT".equals(draft.get("document_state")) && db.queryForObject("SELECT COUNT(*) FROM spd_supply_trace_task WHERE draft_id=? AND draft_revision=? AND state='SUBMITTED'",Integer.class,nodeId,proposal.revision()) > 0) return tree(root,source); editable(draft,proposal.revision());if(!parse(root.get("snapshot_json")).path("sourceHash").equals(source.path("sourceHash")))throw conflict("原单配置已变化，请重新核对");
   if(proposal.split()){
    db.update("UPDATE spd_drug_supply_node SET document_state='SPLIT',revision=revision+1 WHERE id=?",nodeId);
    String prefix=draft.get("node_path").toString();String one=prefix.isEmpty()?"1":prefix+".1",two=prefix.isEmpty()?"2":prefix+".2";int depth=((Number)draft.get("depth")).intValue()+1;
    insertNode(proposal.actual(),root,nodeId,one,draft.get("supply_number")+"-1",depth,proposal.actualScope(),proposal.lines(),proposal.header());
    // 剩余范围是同结构草稿，不复制本次已供批号/日期/追溯/运单信息。
    insertNode(proposal.remaining(),root,nodeId,two,draft.get("supply_number")+"-2",depth,proposal.remainingScope(),mapper.createArrayNode(),mapper.createObjectNode());
    history(root,nodeId,actor.user(),"SPLIT",Map.of("actual",proposal.actual(),"remaining",proposal.remaining(),"actualScope",proposal.actualScope(),"remainingScope",proposal.remainingScope()));
   }
   db.update("UPDATE spd_drug_supply_node SET document_state='PENDING',body_json=?,body_hash=?,request_key=?,submitted_by=?,submitted_at=CURRENT_TIMESTAMP(3),revision=revision+1 WHERE id=?",proposal.body().toString(),proposal.hash(),proposal.body().path("requestKey").asText(),actor.user(),proposal.actual());
   db.update("UPDATE spd_supply_trace_task SET state='SUBMITTED' WHERE supply_id=? AND draft_revision=?",proposal.actual(),proposal.revision());
   db.update("INSERT INTO spd_drug_supply_outbox(node_id,actor_id) VALUES(?,?)",proposal.actual(),actor.user());history(root,proposal.actual(),actor.user(),"SUBMITTED",proposal.body());return tree(root,source);
  });
 }
 private Plan prepareTraceSubmission(DrugOperationJournal.Scope actor,String po,String nodeId,long expected,
                                     JsonNode source,JsonNode attachmentInfo) {
  for(int attempt=0;;attempt++) {
   try {
    return tx.execute(status->{
     required(actor,po,true);
     var existing=db.queryForList("""
         SELECT state FROM spd_supply_trace_task
         WHERE draft_id=? AND draft_revision=? AND tenant_id=? AND instance_id=? AND supplier_id=?
         """,nodeId,expected,actor.tenant(),actor.instance(),actor.supplier());
     if(!existing.isEmpty() && "SUBMITTED".equals(existing.get(0).get("state"))) return null;
     return acquireTrace(proposal(actor,po,nodeId,expected,source,attachmentInfo,true));
    });
   } catch(org.springframework.dao.DuplicateKeyException collision) {
    if(attempt>=2 || !String.valueOf(collision.getMostSpecificCause().getMessage()).contains("uk_supply_trace_claim")) throw collision;
   }
  }
 }

 private Plan acquireTrace(Plan plan) {
  var sourceLines=new HashMap<String,JsonNode>();
  plan.source().path("items").forEach(item->sourceLines.put(item.path("purchaseItemId").asText(),item));
  var lines=new ArrayList<ObjectNode>();
  for (JsonNode line : plan.body().path("items")) {
   if ("DRUG_TRACE".equals(line.path("traceabilityType").asText())) lines.add((ObjectNode)line);
  }
  if (lines.isEmpty()) return plan;
  var actor=plan.actor();
  var previous=db.queryForList("SELECT body_json FROM spd_supply_trace_task WHERE draft_id=? AND draft_revision=?",plan.draft(),plan.revision());
  if (!previous.isEmpty()) {
   var frozen=parse(previous.get(0).get("body_json"));
   if (!frozen.path("sourceHash").equals(plan.body().path("sourceHash"))) throw conflict("院方配置已变化，请重新保存草稿后提交");
   return tracedPlan(plan,frozen);
  }
  var activeProfiles=Arrays.stream(profiles.split(",")).map(String::strip).toList();
  boolean testProfile=activeProfiles.stream().anyMatch(Set.of("local","test")::contains)
      && activeProfiles.stream().noneMatch(Set.of("prod","production")::contains);
  if (!testProfile) throw conflict("请使用 MCP 的 local 或 test 启动配置运行本地测试接码");
  if (!plan.source().path("hospital").path("testInstitution").asBoolean())
   throw conflict("院方未将当前医院标记为测试机构，不能生成测试追溯码");
  if (!Set.of("auto","local-test").contains(traceMode)) throw conflict("MCP 本地测试接码已关闭");
  int cap=plan.source().path("limits").path("maxTraceCodes").asInt();
  var quantities=new LinkedHashMap<ObjectNode,Integer>();
  int total=0;
  for(var line:lines) {
   var rule=sourceLines.get(line.path("purchaseItemId").asText()).path("rule");
   long count=(long)line.path("quantity").asInt()*rule.path("codesPerPurchaseUnit").asInt();
   if(count==0&&!rule.path("traceRequired").asBoolean()) continue;
   if(count<1||count>cap||(long)total+count>cap) throw invalid("本次接码数量超出院方限制，请拆分供货");
   quantities.put(line,(int)count);total+=(int)count;
  }
  if(quantities.isEmpty()) return plan;
  var batches=quantities.entrySet().stream().map(entry->{
   var line=entry.getKey();
   return new SupplyTraceProvider.Batch(line.path("id").asText(),line.path("purchaseItemId").asText(),
     line.path("drugId").asText(),null,line.path("batchNo").asText(),
     line.path("productionDate").asText(null),line.path("expiryDate").asText(null),line.path("unit").asText(),entry.getValue());
  }).toList();
  SupplyTraceProvider provider=this::localTrace;
  var receipt=provider.acquire(new SupplyTraceProvider.Request(plan.body().path("requestKey").asText(),actor.instance(),
    actor.supplier(),plan.body().path("purchaseId").asText(),plan.actual(),null,batches));
  var rows=new ArrayList<Object[]>();
  int sequence=0;
  for(var entry:quantities.entrySet()) {
   var line=entry.getKey();
   var codes=receipt.codesByBatch().get(line.path("id").asText());
   if(codes==null||codes.size()!=entry.getValue()) throw invalid("接码结果与应接数量不一致");
   var payload=line.putArray("traceCodes");
   line.remove(List.of("traceFileId","traceFileSha256"));
   for(String code:codes) {
    payload.add(code);
    rows.add(new Object[]{plan.actual(),plan.revision(),++sequence,actor.tenant(),actor.instance(),receipt.source(),code,line.path("id").asText(),
      line.path("purchaseItemId").asText(),line.path("drugId").asText(),sourceLines.get(line.path("purchaseItemId").asText()).path("drugName").asText(),line.path("batchNo").asText()});
   }
  }
  ((ObjectNode)plan.body()).put("traceSource",receipt.source());
  if(plan.body().toString().getBytes(StandardCharsets.UTF_8).length>262144) {
   for(var line:quantities.keySet()) {
    var codes=receipt.codesByBatch().get(line.path("id").asText());
    byte[] file=traceFile(codes);
    if(file.length>plan.source().path("limits").path("maxFileBytes").asInt())
     throw invalid("生成的追溯文件超过院方上限，请拆分本次供货");
    String fileId=UUID.nameUUIDFromBytes((plan.actual()+":"+line.path("id").asText()).getBytes(StandardCharsets.UTF_8)).toString();
    line.remove("traceCodes");
    line.put("traceFileId",fileId).put("traceFileSha256",sha(file));
   }
  }
  var acquired=tracedPlan(plan,plan.body());
  db.update("""
      INSERT INTO spd_supply_trace_task(draft_id,draft_revision,supply_id,request_key,tenant_id,instance_id,supplier_id,source,state,body_json)
      VALUES(?,?,?,?,?,?,?,'LOCAL_TEST','ACQUIRED',?)
      """,plan.draft(),plan.revision(),plan.actual(),plan.body().path("requestKey").asText(),actor.tenant(),actor.instance(),actor.supplier(),plan.body().toString());
  db.batchUpdate("""
      INSERT INTO spd_supply_trace_code(supply_id,draft_revision,sequence_no,tenant_id,instance_id,issuer,trace_code,batch_id,purchase_item_id,drug_id,drug_name,batch_no)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
      """,rows);
  return acquired;
 }

 private static byte[] traceFile(List<String> codes) {
  return (String.join("\n",codes)+"\n").getBytes(StandardCharsets.UTF_8);
 }

 private void uploadGeneratedTraceFiles(Plan plan,String po) {
  if(!"LOCAL_TEST".equals(plan.body().path("traceSource").asText())) return;
  for(var line:plan.body().path("items")) {
   if(!"DRUG_TRACE".equals(line.path("traceabilityType").asText())||!line.hasNonNull("traceFileId")) continue;
   var codes=db.queryForList("""
       SELECT trace_code FROM spd_supply_trace_code WHERE supply_id=? AND draft_revision=? AND batch_id=? ORDER BY sequence_no
       """,String.class,plan.actual(),plan.revision(),line.path("id").asText());
   if(codes.isEmpty()) continue;
   byte[] file=traceFile(codes);
   String fileId=line.path("traceFileId").asText(),hash=sha(file);
   if(!hash.equals(line.path("traceFileSha256").asText())) throw conflict("接码文件与已保存摘要不一致");
   var payload=mapper.createObjectNode().put("fileId",fileId).put("draftNodeId",plan.draft())
       .put("kind","TRACE").put("name","trace-"+fileId+".txt").put("contentType","text/plain")
       .put("contentBase64",Base64.getEncoder().encodeToString(file)).put("sha256",hash);
   var receipt=remote.exchangeSupply(plan.actor(),path(po)+"/files",fileId,payload);
   if(!fileId.equals(receipt.path("id").asText())||!hash.equals(receipt.path("sha256").asText()))
    throw conflict("院方未确认接码文件，请重试原提交");
  }
 }

 private SupplyTraceProvider.Receipt localTrace(SupplyTraceProvider.Request request) {
  var ranges=new HashMap<String,Long>();
  var batches=new LinkedHashMap<String,List<String>>();
  var assigned=new HashSet<String>();
  for(var batch:request.batches()) {
   long first=ranges.computeIfAbsent(batch.drugId(),ignored->traceRandom.nextLong(10_000_000_000_000L));
   var codes=new ArrayList<String>();
   for(int offset=0;offset<batch.expectedCodes();offset++) {
    String code="999999"+String.format(Locale.ROOT,"%014d",first+offset);
    if(!assigned.add(code)) throw conflict("测试接码号段冲突，请重试原提交");
    codes.add(code);
   }
   batches.put(batch.id(),List.copyOf(codes));
   ranges.put(batch.drugId(),first+batch.expectedCodes());
  }
  return new SupplyTraceProvider.Receipt("LOCAL_TEST",null,batches);
 }

 private Plan tracedPlan(Plan plan,JsonNode body) {
  byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);
  if(bytes.length>262144) throw invalid("自动接码正文超过院方上限，请拆分本次供货");
  return new Plan(plan.actor(),plan.root(),plan.draft(),plan.revision(),body.path("supplyId").asText(),plan.remaining(),
      plan.actualScope(),plan.remainingScope(),plan.lines(),plan.header(),body,sha(bytes),plan.source(),plan.split());
 }

 public Object traceCodes(String instance,String supplyId,int page) {
  uuid(supplyId);
  if(page<0||page>100000) throw invalid("分页范围无效");
  var actor=remote.supplyScope(instance,false);
  var tasks=db.queryForList("""
      SELECT t.supply_id AS supplyId,t.draft_revision AS draftRevision,t.source,t.state,JSON_UNQUOTE(JSON_EXTRACT(t.body_json,'$.supplyNumber')) AS supplyNumber
      FROM spd_supply_trace_task t WHERE (t.supply_id=? OR t.draft_id=?) AND t.tenant_id=? AND t.instance_id=? AND t.supplier_id=? ORDER BY t.draft_revision DESC LIMIT 1
      """,supplyId,supplyId,actor.tenant(),actor.instance(),actor.supplier());
  if(tasks.isEmpty()) throw new BusinessException("SUPPLY_TRACE_NOT_FOUND","未查到该供货单接码记录",HttpStatus.NOT_FOUND);
  String actualId=tasks.get(0).get("supplyId").toString();
  var taskRevision=tasks.get(0).get("draftRevision");
  var rows=db.queryForList("""
      SELECT sequence_no AS sequenceNo,trace_code AS traceCode,drug_id AS drugId,drug_name AS drugName,batch_no AS batchNo
      FROM spd_supply_trace_code WHERE supply_id=? AND draft_revision=? ORDER BY sequence_no LIMIT 50 OFFSET ?
      """,actualId,taskRevision,page*50L);
  return Map.of("task",tasks.get(0),"content",rows,"total",db.queryForObject(
      "SELECT COUNT(*) FROM spd_supply_trace_code WHERE supply_id=? AND draft_revision=?",Long.class,actualId,taskRevision));
 }

 public Object splitPreview(String instance,String po,String nodeId,JsonNode command) {
  fields(command,Set.of("revision"));
  var actor = remote.supplyScope(instance,true);
  var source = source(actor,po);
  JsonNode attachments = (JsonNode)files(instance,po,nodeId);
  Plan draft = tx.execute(status -> proposal(actor,po,nodeId,revision(command),source,attachments,false));
  var result = mapper.createObjectNode();
  String actual = draft.body().path("supplyNumber").asText();
  result.put("revision",draft.revision()).put("split",draft.split())
      .put("canSubmit",source.path("canCreate").asBoolean()).put("actualNumber",actual)
      .put("amount",draft.body().path("submittedAmount").asText()).put("currencyCode","CNY");
  if (draft.split()) result.put("remainingNumber",actual.substring(0,actual.length()-2)+"-2");
  else result.putNull("remainingNumber");
  var items = result.putArray("items");
  for (JsonNode original : source.path("items")) {
   String id = original.path("purchaseItemId").asText();
   if (!draft.actualScope().has(id) && !draft.remainingScope().has(id)) continue;
   items.addObject().put("purchaseItemId",id).put("unit",original.path("unit").asText())
       .put("expectedTraceCount","DRUG_TRACE".equals(original.path("rule").path("traceabilityType").asText())
           ? (long)draft.actualScope().path(id).asInt()*original.path("rule").path("codesPerPurchaseUnit").asInt() : 0L)
       .put("actualQty",draft.actualScope().path(id).asInt()).put("remainingQty",draft.remainingScope().path(id).asInt());
  }
  return result;
 }

 private Plan proposal(DrugOperationJournal.Scope actor,String po,String nodeId,long expected,JsonNode source,
     JsonNode attachmentInfo,boolean refreshSource){
  var root=required(actor,po,refreshSource);
  if (refreshSource) syncSource(root,source,actor.user());
  else changedSource(root,source);
  var draft=node(root,nodeId);editable(draft,expected);
  var entered=lines(parse(draft.get("lines_json")),draft,source);var actualScope=mapper.createObjectNode();for(JsonNode line:entered){int count=line.path("quantity").asInt();if(count>0)actualScope.put(line.path("purchaseItemId").asText(),Math.addExact(actualScope.path(line.path("purchaseItemId").asText()).asInt(),count));}
  if(actualScope.isEmpty())throw invalid("至少填写一条正数供货批次，先保存草稿后再正式提交");
  var remainingScope=mapper.createObjectNode();parse(draft.get("scope_json")).fields().forEachRemaining(entry->{int left=entry.getValue().asInt()-actualScope.path(entry.getKey()).asInt();if(left<0)throw conflict("供货超出本叶子原行范围");if(left>0)remainingScope.put(entry.getKey(),left);});
  boolean split=!remainingScope.isEmpty();int depth=((Number)draft.get("depth")).intValue();if(split&&depth>=source.path("limits").path("maxDepth").asInt())throw invalid("当前叶子已达拆分层级上限，请全部供货或联系院方核实");
  String actual=split?UUID.randomUUID().toString():nodeId,remaining=split?UUID.randomUUID().toString():null;
  var body=mapper.createObjectNode();String requestKey=UUID.randomUUID().toString();body.put("contractVersion",1);body.put("requestKey",requestKey);body.put("supplyId",actual);body.put("rootSupplyId",root.get("root_uuid").toString());body.put("draftNodeId",nodeId);
  if(split)body.put("parentSupplyId",nodeId);else if(draft.get("parent_id")!=null)body.put("parentSupplyId",draft.get("parent_id").toString());else body.putNull("parentSupplyId");
  String currentPath=draft.get("node_path").toString();body.put("nodePath",split?(currentPath.isEmpty()?"1":currentPath+".1"):currentPath);body.put("supplyNumber",draft.get("supply_number")+(split?"-1":""));body.put("revision",split?2:expected+1);body.put("purchaseId",po);body.put("sourceHash",source.path("sourceHash").asText());body.set("hospital",source.path("hospital"));
  var order=source.path("order");for(String key:List.of("supplierId","supplierCreditCode","receivingOrganizationId","currencyCode","taxBasis"))body.set(key,order.path(key));
  var header=header(parse(draft.get("header_json")));header.fields().forEachRemaining(entry->body.set(entry.getKey(),entry.getValue()));
  var originals=new HashMap<String,JsonNode>();source.path("items").forEach(line->originals.put(line.path("purchaseItemId").asText(),line));
  var formal=body.putArray("items");BigDecimal total=BigDecimal.ZERO;for(JsonNode input:entered){if(input.path("quantity").asInt()==0)continue;var line=(ObjectNode)input.deepCopy();var original=originals.get(line.path("purchaseItemId").asText());var price=decimal(original.path("unitPrice"));var amount=price.multiply(BigDecimal.valueOf(line.path("quantity").asInt())).setScale(2);line.put("drugId",original.path("drugId").asText());line.set("unit",original.path("unit"));line.put("unitPrice",price.toPlainString());line.put("amount",amount.toPlainString());line.put("ruleRevision",original.path("rule").path("revision").asLong());line.put("traceabilityType",original.path("rule").path("traceabilityType").asText());formal.add(line);total=total.add(amount);}
  for(JsonNode value:formal){var line=(ObjectNode)value;for(String field:List.of("traceFileId","inspectionFileId","coldChainFileId")){String file=line.path(field).asText("");if(file.isEmpty())continue;JsonNode info=null;for(JsonNode candidate:attachmentInfo)if(candidate.path("id").asText().equals(file)){info=candidate;break;}if(info==null||!info.path("sha256").asText().matches("[0-9a-f]{64}"))throw invalid("附件不属于原草稿或摘要缺失，请重新核对资料");line.put(field.replace("Id","Sha256"),info.path("sha256").asText());}}
  String delivery=header.path("deliveryFileId").asText("");if(!delivery.isEmpty()){JsonNode info=null;for(JsonNode candidate:attachmentInfo)if(candidate.path("id").asText().equals(delivery)){info=candidate;break;}if(info==null||!info.path("sha256").asText().matches("[0-9a-f]{64}"))throw invalid("随货单原件不属于本草稿或摘要缺失");body.put("deliveryFileSha256",info.path("sha256").asText());}
  body.put("submittedAmount",total.toPlainString());byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);if(bytes.length>262144)throw invalid("正式供货正文超过256KiB，请拆分批次或采用追溯文本附件");
  return new Plan(actor,((Number)root.get("id")).longValue(),nodeId,expected,actual,remaining,actualScope,remainingScope,entered,header,body,sha(bytes),source,split);
 }
 /** 附件只允许当前真实草稿节点；接收方再次校验企业/CG/草稿及用途。 */
 public Object files(String instance,String po,String nodeId){var actor=remote.supplyScope(instance,false);var root=required(actor,po,false);node(root,nodeId);return remote.exchangeSupply(actor,path(po)+"/files?node="+uuid(nodeId),null,null);}
 /** 沿用原供货企业和医院绑定，只有已受理的实际叶子可回查院方验收。 */
 public Object confirmations(String instance,String po,String nodeId){
  var actor=remote.supplyScope(instance,false);
  var root=required(actor,po,false);
  var supply=node(root,nodeId);
  if(!"ACCEPTED".equals(supply.get("document_state")))throw conflict("仅院方已受理的供货单可以回查验收记录");
  return remote.exchangeSupply(actor,path(po)+"/"+uuid(nodeId)+"/confirmations",null,null);
 }
 public Object file(String instance,String po,String nodeId,String fileId){var actor=remote.supplyScope(instance,false);var root=required(actor,po,false);node(root,nodeId);return remote.exchangeSupply(actor,path(po)+"/files/"+uuid(fileId)+"?node="+uuid(nodeId),null,null);}
 public Object upload(String instance,String po,String nodeId,JsonNode command){var actor=remote.supplyScope(instance,true);var root=required(actor,po,false);var node=node(root,nodeId);if(!node.get("document_state").equals("DRAFT"))throw conflict("只有草稿叶子可以上传供货资料");var payload=(ObjectNode)command.deepCopy();payload.put("draftNodeId",uuid(nodeId));return remote.exchangeSupply(actor,path(po)+"/files",uuid(payload.path("fileId").asText()),payload);}
 public Object history(String instance,String po,int page){if(page<0||page>10000)throw invalid("供货历史页码无效");var actor=remote.supplyScope(instance,false);var root=required(actor,po,false);return Map.of("content",db.queryForList("SELECT id,node_id AS nodeId,CAST(actor_id AS CHAR) AS actorId,action,detail_json AS detail,created_at AS createdAt FROM spd_drug_supply_history WHERE root_id=? ORDER BY id DESC LIMIT 20 OFFSET ?",root.get("id"),page*20L),"totalElements",db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_history WHERE root_id=?",Long.class,root.get("id")));}
 /** 手动核实只查原GH，不更换正文、不重建单据；网络未知保留原占用。 */
 public Object refresh(String instance,String po,String nodeId){var actor=remote.supplyScope(instance,false);var root=required(actor,po,false);var node=node(root,nodeId);if(node.get("body_json")==null)throw invalid("此节点尚未正式提交");var reply=remote.exchangeSupply(actor,path(po)+"/"+uuid(nodeId),null,null);accept(root,node,reply,null,actor.user());return read(instance,po);}
 /** 数据库持久任务支持进程重启；每次先查原号，再决定同文续投。 */
 public void reconcile(){
  for(String nodeId:db.queryForList("SELECT node_id FROM spd_drug_supply_outbox WHERE state='PENDING' AND next_attempt_at<=CURRENT_TIMESTAMP(3) AND (lease_until IS NULL OR lease_until<CURRENT_TIMESTAMP(3)) ORDER BY next_attempt_at LIMIT 5",String.class))dispatch(nodeId);
 }
 /** 从院方持久事件与权威累计快照拉取结果，独立于浏览器与供应商页面。 */
 public void reconcileInboundResults(){
  var orders=db.queryForList("""
    SELECT r.*, n.submitted_by AS actor_id,sync.root_id AS sync_root_id
    FROM spd_drug_supply_root r
    JOIN spd_drug_supply_node n ON n.id=(
      SELECT accepted.id FROM spd_drug_supply_node accepted
      WHERE accepted.root_id=r.id AND accepted.document_state='ACCEPTED'
      ORDER BY accepted.submitted_at,accepted.id LIMIT 1
    )
    LEFT JOIN spd_drug_supply_inbound_sync sync ON sync.root_id=r.id
    WHERE sync.root_id IS NULL OR (sync.closed=0
      AND (sync.last_failure_code IS NULL OR sync.next_attempt_at<=CURRENT_TIMESTAMP(3))
      AND sync.checked_at<=TIMESTAMPADD(SECOND,-15,CURRENT_TIMESTAMP(3)))
    ORDER BY sync.checked_at,r.id LIMIT 5
    """);
  for(var root:orders){
   if(root.get("sync_root_id")==null){
    if(db.update("INSERT IGNORE INTO spd_drug_supply_inbound_sync(root_id) VALUES(?)",root.get("id"))==0)continue;
   }else if(db.update("""
       UPDATE spd_drug_supply_inbound_sync SET checked_at=CURRENT_TIMESTAMP(3)
       WHERE root_id=? AND closed=0
         AND (last_failure_code IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP(3))
         AND checked_at<=TIMESTAMPADD(SECOND,-15,CURRENT_TIMESTAMP(3))
       """,root.get("id"))==0)continue;
   var actor=new DrugOperationJournal.Scope(((Number)root.get("tenant_id")).longValue(),
     root.get("instance_id").toString(),((Number)root.get("actor_id")).longValue(),
     ((Number)root.get("supplier_id")).longValue(),root.get("client_id").toString(),root.get("api_base_url").toString());
   String po=root.get("purchase_id").toString();
   try {
    var snapshot=remote.scheduledSupply(actor,path(po)+"/inbound-results",null,null);
    tx.executeWithoutResult(status->{
     db.queryForList("SELECT id FROM spd_drug_supply_root WHERE id=? FOR UPDATE",root.get("id"));
     var sync=db.queryForMap("SELECT snapshot_json FROM spd_drug_supply_inbound_sync WHERE root_id=?",root.get("id"));
     if(sync.get("snapshot_json")!=null&&!resultVersionsAtLeast(snapshot,parse(sync.get("snapshot_json"))))
      throw uncertain("院方返回了较旧的入库结果");
     var enriched=(ObjectNode)tree(root,parse(root.get("snapshot_json")));
     applyInboundResults(enriched,snapshot,po,actor.supplier());
     db.update("""
         UPDATE spd_drug_supply_inbound_sync SET snapshot_json=?,closed=?,failure_count=0,
            first_failed_at=NULL,last_failure_code=NULL,next_attempt_at=NULL,last_success_at=CURRENT_TIMESTAMP(3)
         WHERE root_id=?
         """,
             snapshot.toString(),enriched.path("inboundClosed").asBoolean(),root.get("id"));
    });
   } catch (BusinessException failure) {
    // 只保存标准化分类，避免把远端原文、地址或身份信息写入供应商诊断。
    int code=failure.getStatus().value();
    String category=switch(code){
     case 401,403 -> "AUTHORIZATION";
     case 400,404,409,422 -> "RESULT_REVIEW";
     default -> "TEMPORARY";
    };
    db.update("""
        UPDATE spd_drug_supply_inbound_sync
        SET next_attempt_at=CASE WHEN ?='TEMPORARY' THEN
              TIMESTAMPADD(MINUTE,ELT(failure_count+1,%s),CURRENT_TIMESTAMP(3)) END,
            last_failure_code=CASE WHEN ?='TEMPORARY' AND failure_count>=%d THEN 'RETRY_EXHAUSTED' ELSE ? END,
            first_failed_at=COALESCE(first_failed_at,CURRENT_TIMESTAMP(3)),
            failure_count=failure_count+1
        WHERE root_id=? AND closed=0
        """.formatted(DrugRecoveryPolicy.RETRY_MINUTES_SQL,DrugRecoveryPolicy.MAX_RETRIES),category,category,category,root.get("id"));
   }
  }
 }

 private static boolean isReviewRequired(String code){
  return "AUTHORIZATION".equals(code)||"RESULT_REVIEW".equals(code)||"RETRY_EXHAUSTED".equals(code);
 }

 List<Map<String,Object>> pausedInboundSync(long tenant,int offset){
  if(offset<0)throw invalid("分页偏移量无效");
  return db.queryForList("""
      SELECT r.root_uuid AS rootId,r.instance_id AS instanceId,CAST(r.supplier_id AS CHAR) AS supplierId,
             r.purchase_id AS purchaseId,s.last_failure_code AS lastFailureCode,
             s.failure_count AS failureCount,s.first_failed_at AS firstFailedAt,
             (s.next_attempt_at IS NULL) AS paused
      FROM spd_drug_supply_inbound_sync s
      JOIN spd_drug_supply_root r ON r.id=s.root_id
      WHERE r.tenant_id=? AND s.closed=0 AND s.last_failure_code IS NOT NULL
        AND (s.next_attempt_at IS NULL OR s.first_failed_at<=TIMESTAMPADD(MINUTE,-15,CURRENT_TIMESTAMP(3)))
      ORDER BY s.first_failed_at,r.id LIMIT 50 OFFSET ?
      """,tenant,offset);
 }

 void resumeInboundSync(long tenant,String root){
  int updated=db.update("""
      UPDATE spd_drug_supply_inbound_sync s
      JOIN spd_drug_supply_root r ON r.id=s.root_id
      SET s.next_attempt_at=CURRENT_TIMESTAMP(3)
      WHERE r.tenant_id=? AND r.root_uuid=? AND s.closed=0 AND s.next_attempt_at IS NULL
        AND s.last_failure_code IN ('AUTHORIZATION','RESULT_REVIEW','RETRY_EXHAUSTED')
      """,tenant,uuid(root));
  if(updated==0)throw new BusinessException("INBOUND_SYNC_NOT_PAUSED","未找到待恢复的验收同步任务",HttpStatus.NOT_FOUND);
 }

 static boolean resultVersionsAtLeast(JsonNode candidate,JsonNode previous){
  var events=new HashMap<String,JsonNode>();
  for(var event:candidate.path("events"))events.put(event.path("supplyId").asText(),event);
  for(var prior:previous.path("events")){
   var current=events.get(prior.path("supplyId").asText());
   if(current==null || current.path("revision").asLong()<prior.path("revision").asLong()
           || current.path("revision").asLong()==prior.path("revision").asLong()
              && !current.path("eventId").equals(prior.path("eventId")))return false;
  }
  return true;
 }
 public Object retryBlocked(String instance,String po,String nodeId){
  var actor=remote.supplyScope(instance,true);
  var root=required(actor,po,false);
  node(root,nodeId);
  dispatch(nodeId,actor.user());
  return read(instance,po);
 }

 void dispatch(String nodeId){dispatch(nodeId,null);}

 private void dispatch(String nodeId,Long manualActor){
  String lease=UUID.randomUUID().toString();
  var row=tx.execute(status->{
   int changed=db.update("""
       UPDATE spd_drug_supply_outbox
       SET lease_token=?,lease_until=TIMESTAMPADD(SECOND,90,CURRENT_TIMESTAMP(3)),attempt_count=attempt_count+1
       WHERE node_id=? AND state=? AND (lease_until IS NULL OR lease_until<CURRENT_TIMESTAMP(3))
       """,lease,nodeId,manualActor==null?"PENDING":"BLOCKED");
   if(changed==0){
    if(manualActor!=null)throw conflict("该供货单当前不可重新投递，请刷新状态");
    return null;
   }
   var claimed=db.queryForMap("SELECT r.*,n.body_json,n.body_hash,n.request_key,n.revision AS node_revision,n.id AS node_id,o.actor_id,o.attempt_count FROM spd_drug_supply_root r JOIN spd_drug_supply_node n ON n.root_id=r.id JOIN spd_drug_supply_outbox o ON o.node_id=n.id WHERE n.id=?",nodeId);
   if(manualActor!=null)history(claimed,nodeId,manualActor,"MANUAL_RETRY",Map.of("requestKey",claimed.get("request_key")));
   return claimed;
  });
  if(row==null)return;
  var actor=new DrugOperationJournal.Scope(((Number)row.get("tenant_id")).longValue(),row.get("instance_id").toString(),((Number)row.get("actor_id")).longValue(),((Number)row.get("supplier_id")).longValue(),row.get("client_id").toString(),row.get("api_base_url").toString());String po=row.get("purchase_id").toString();
  try{
   JsonNode reply;try{reply=remote.scheduledSupply(actor,path(po)+"/"+nodeId,null,null);}catch(BusinessException error){if(error.getStatus().value()!=404||!error.getMessage().equals("尚未查到此GH的受理结果"))throw error;reply=remote.scheduledSupply(actor,path(po),row.get("request_key").toString(),parse(row.get("body_json")));}
   accept(row,Map.of("id",nodeId,"body_json",row.get("body_json"),"body_hash",row.get("body_hash")),reply,lease,actor.user());
  }catch(Exception failure){
   String message=Objects.toString(failure.getMessage(),"供货结果待核实");
   String detail=message.substring(0,Math.min(message.length(),500));
   int attempt=((Number)row.get("attempt_count")).intValue();
   boolean needsReview=failure instanceof BusinessException business
       && Set.of(400,401,403,404,409,422).contains(business.getStatus().value());
   tx.executeWithoutResult(status->{
    var held=db.queryForList("SELECT node_id FROM spd_drug_supply_outbox WHERE node_id=? AND lease_token=? FOR UPDATE",nodeId,lease);
    if(held.isEmpty())return;
    String state=manualActor!=null||needsReview||attempt>DrugRecoveryPolicy.MAX_RETRIES?"BLOCKED":"PENDING";
    db.update("""
        UPDATE spd_drug_supply_outbox
        SET state=?,last_error=?,lease_token=NULL,lease_until=NULL,
            next_attempt_at=TIMESTAMPADD(MINUTE,COALESCE(ELT(?,%s),0),CURRENT_TIMESTAMP(3))
        WHERE node_id=? AND lease_token=?
        """.formatted(DrugRecoveryPolicy.RETRY_MINUTES_SQL),state,detail,attempt,nodeId,lease);
    db.update("""
        UPDATE spd_drug_supply_node
        SET document_state=CASE WHEN document_state='ACCEPTED' THEN document_state ELSE ? END,last_error=?
        WHERE id=?
        """,state,detail,nodeId);
   });
  }
 }
 private void accept(Map<String,Object> root,Map<String,Object> node,JsonNode receipt,String lease,long actor){
  var body=parse(node.get("body_json"));String id=node.get("id").toString();
  try{if(decimal(receipt.path("acceptedAmount")).compareTo(decimal(body.path("submittedAmount")))!=0)throw uncertain("院方受理金额与冻结GH不一致，保留原号待核实");}catch(BusinessException ex){throw uncertain("院方受理金额缺失或与冻结GH不一致，保留原号待核实");}
  if(!receipt.path("accepted").isBoolean()||!receipt.path("accepted").asBoolean()||!receipt.path("supplyId").asText().equals(id)||!receipt.path("purchaseId").asText().equals(root.get("purchase_id").toString())||!receipt.path("requestKey").equals(body.path("requestKey"))||!receipt.path("bodySha256").asText().equals(node.get("body_hash"))||!receipt.path("revision").equals(body.path("revision"))||!receipt.path("inboundId").asText().matches("[1-9]\\d*")||receipt.path("inboundNumber").asText().isBlank()||receipt.path("declared").isObject()&&!receipt.path("declared").equals(body))throw uncertain("院方受理回执与冻结GH不一致，保留原号待核实");
  var expected=new TreeMap<String,String>();for(JsonNode item:body.path("items"))expected.put(item.path("id").asText(),item.path("purchaseItemId").asText());var actual=new TreeMap<String,String>();var inboundIds=new HashSet<String>();for(JsonNode item:receipt.path("items")){if(actual.put(item.path("supplyItemId").asText(),item.path("purchaseItemId").asText())!=null||!inboundIds.add(item.path("inboundItemId").asText())||!item.path("inboundItemId").asText().matches("[1-9]\\d*"))throw uncertain("院方RK行映射重复或缺失，保留原GH待核实");}if(!actual.equals(expected))throw uncertain("院方RK行映射与完整供货批次不一致");
  tx.executeWithoutResult(status->{db.queryForList("SELECT id FROM spd_drug_supply_root WHERE id=? FOR UPDATE",root.get("id"));if(lease!=null&&db.queryForList("SELECT node_id FROM spd_drug_supply_outbox WHERE node_id=? AND lease_token=? AND state IN ('PENDING','BLOCKED') FOR UPDATE",id,lease).isEmpty())return;var current=db.queryForMap("SELECT receipt_json,body_hash FROM spd_drug_supply_node WHERE id=?",id);if(!Objects.equals(current.get("body_hash"),node.get("body_hash")))throw conflict("本地正式原文发生变化，禁止记受理成功");
   db.update("UPDATE spd_drug_supply_node SET document_state='ACCEPTED',receipt_json=?,last_error=NULL WHERE id=?",receipt.toString(),id);db.update("UPDATE spd_drug_supply_outbox SET state='DONE',lease_token=NULL,lease_until=NULL,last_error=NULL WHERE node_id=?",id);if(current.get("receipt_json")==null)history(root,id,actor,"ACCEPTED",receipt);
  });
 }
 private Map<String,Object> find(DrugOperationJournal.Scope actor,String po,boolean lock){id(po);var rows=db.queryForList("SELECT * FROM spd_drug_supply_root WHERE tenant_id=? AND instance_id=? AND supplier_id=? AND purchase_id=?"+(lock?" FOR UPDATE":""),actor.tenant(),actor.instance(),actor.supplier(),po);if(rows.isEmpty())return null;var row=rows.get(0);if(!row.get("client_id").equals(actor.client())||!row.get("api_base_url").equals(actor.base()))throw new BusinessException("SUPPLY_BINDING_CHANGED","原供货医院接入身份已变化，请核对原绑定，不能迁移原单",HttpStatus.FORBIDDEN);return row;}
 private Map<String,Object> required(DrugOperationJournal.Scope actor,String po,boolean lock){var root=find(actor,po,lock);if(root==null)throw new BusinessException("SUPPLY_NOT_FOUND","尚未生成此原单的供货草稿",HttpStatus.NOT_FOUND);return root;}
 private Map<String,Object> node(Map<String,Object> root,String id){uuid(id);var rows=db.queryForList("SELECT * FROM spd_drug_supply_node WHERE root_id=? AND id=?",root.get("id"),id);if(rows.isEmpty())throw new BusinessException("SUPPLY_NODE_NOT_FOUND","未找到本企业原CG的供货节点",HttpStatus.NOT_FOUND);return rows.get(0);}
 private void editable(Map<String,Object> node,long revision){if(!node.get("document_state").equals("DRAFT")||((Number)node.get("revision")).longValue()!=revision)throw conflict("供货节点已更新或不再是可编辑叶子，请刷新原树");}
 private void insertNode(String id,Map<String,Object> root,String parent,String path,String number,int depth,JsonNode scope,JsonNode lines,JsonNode header){db.update("INSERT INTO spd_drug_supply_node(id,root_id,parent_id,node_path,supply_number,depth,scope_json,lines_json,header_json) VALUES(?,?,?,?,?,?,?,?,?)",id,root.get("id"),parent,path,number,depth,scope.toString(),lines.toString(),header.toString());}
 private void history(Map<String,Object> root,String node,long actor,String action,Object detail){db.update("INSERT INTO spd_drug_supply_history(root_id,node_id,actor_id,action,detail_json) VALUES(?,?,?,?,?)",root.get("id"),node,actor,action,mapper.valueToTree(detail).toString());}
 /** 原行事实不变且尚无正式占用时，允许刷新院方后补的明确收货配置，留历史。 */
 private boolean changedSource(Map<String,Object> root,JsonNode source){var old=parse(root.get("snapshot_json"));if(old.path("sourceHash").equals(source.path("sourceHash")))return false;
  if(db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_node WHERE root_id=? AND body_json IS NOT NULL",Integer.class,root.get("id"))>0)throw conflict("正式供货已冻结，原CG快照变化须联系院方核实");
  if(!identityComparable(old).equals(identityComparable(source)))throw conflict("原采购行、金额或医院身份变化，不能自动重建供货范围");
  return true;
 }
 private void syncSource(Map<String,Object> root,JsonNode source,long actor){
  boolean configurationChanged=changedSource(root,source);
  boolean replyConfirmed=awaitsReply(parse(root.get("snapshot_json")))&&source.path("canCreate").asBoolean();
  if(!configurationChanged&&!replyConfirmed)return;
  db.update("UPDATE spd_drug_supply_root SET snapshot_json=? WHERE id=?",source.toString(),root.get("id"));
  root.put("snapshot_json",source.toString());
  if(configurationChanged)history(root,root.get("root_uuid").toString(),actor,"SOURCE_REFRESHED",source.path("order"));
  if(replyConfirmed)history(root,root.get("root_uuid").toString(),actor,"PURCHASE_REPLY_CONFIRMED",Map.of("purchaseId",source.path("order").path("purchaseId").asText()));
 }
 private JsonNode identityComparable(JsonNode source){var result=mapper.createObjectNode();var order=(ObjectNode)source.path("order").deepCopy();order.remove(List.of("receivingOrganizationId","receivingOrganizationName","receivingOrganizationCode","receivingIsStorage","receivingStatus","receivingAddress","configurationRevision"));result.set("order",order);var items=result.putArray("items");for(JsonNode item:source.path("items")){var row=(ObjectNode)item.deepCopy();row.remove("rule");items.add(row);}var hospital=(ObjectNode)source.path("hospital").deepCopy();hospital.remove(List.of("revision","updatedAt"));result.set("hospital",hospital);return result;}
 private Object tree(Map<String,Object> root,JsonNode source){var result=mapper.createObjectNode();result.set("source",source);if(root==null){result.putNull("rootId");result.putArray("nodes");return result;}result.put("rootId",root.get("root_uuid").toString());var nodes=result.putArray("nodes");
  var storedSource=parse(root.get("snapshot_json"));
  var storedOrder=storedSource.path("order");
  var savedDestination=result.putObject("savedDestination");
  savedDestination.set("sourceHash",storedSource.get("sourceHash"));
  for(String key:List.of("receivingOrganizationId","receivingOrganizationName","receivingAddress")){
   savedDestination.set(key,storedOrder.get(key));
  }
  var submitted=new HashMap<String,Long>();var accepted=new HashMap<String,Long>();var remaining=new HashMap<String,Long>();
  for(var row:db.queryForList("SELECT * FROM spd_drug_supply_node WHERE root_id=? ORDER BY depth,node_path",root.get("id"))){var value=nodes.addObject();value.put("id",row.get("id").toString());if(row.get("parent_id")==null)value.putNull("parentId");else value.put("parentId",row.get("parent_id").toString());value.put("number",row.get("supply_number").toString());value.put("path",row.get("node_path").toString());value.put("depth",((Number)row.get("depth")).intValue());value.put("revision",((Number)row.get("revision")).longValue());String state=row.get("document_state").toString();value.put("state",state);value.set("scope",parse(row.get("scope_json")));value.set("lines",parse(row.get("lines_json")));value.set("header",parse(row.get("header_json")));value.set("receipt",row.get("receipt_json")==null?NullNode.instance:parse(row.get("receipt_json")));value.set("frozen",row.get("body_json")==null?NullNode.instance:parse(row.get("body_json")));if(row.get("last_error")!=null)value.put("lastError",row.get("last_error").toString());
   if(!state.equals("SPLIT"))value.path("scope").fields().forEachRemaining(entry->{var target=state.equals("DRAFT")?remaining:submitted;target.merge(entry.getKey(),entry.getValue().asLong(),Math::addExact);if(state.equals("ACCEPTED"))accepted.merge(entry.getKey(),entry.getValue().asLong(),Math::addExact);});
  }
  var progress=result.putArray("progress");for(JsonNode row:storedSource.path("items")){String item=row.path("purchaseItemId").asText();long q=row.path("quantity").asLong(),s=submitted.getOrDefault(item,0L),u=remaining.getOrDefault(item,0L),d=accepted.getOrDefault(item,0L);if(q!=s+u||d>s)throw conflict("供货数量树守恒异常，请保留原单联系维护人员");progress.addObject().put("purchaseItemId",item).put("drugName",row.path("drugName").asText()).put("unit",row.path("unit").asText()).put("plannedQty",q).put("submittedQty",s).put("acceptedSupplyQty",d).put("pendingAcceptanceQty",s-d).put("remainingDraftQty",u);}
  return result;
 }
 private ArrayNode lines(JsonNode input,Map<String,Object> node,JsonNode source){if(!input.isArray()||input.size()>source.path("limits").path("maxBatchRows").asInt())throw invalid("草稿批次行数无效");var scope=parse(node.get("scope_json"));var known=new HashSet<String>();parse(node.get("lines_json")).forEach(line->known.add(line.path("id").asText()));var ids=new HashSet<String>();var quantities=new HashMap<String,Integer>();var result=mapper.createArrayNode();
  for(JsonNode value:input){try {
   fields(value,Set.of("id","purchaseItemId","quantity","batchNo","productionDate","expiryDate","udiDi","udiPi","traceCodes","traceFileId","inspectionFileId","coldChainFileId"));var row=(ObjectNode)value.deepCopy();String id=value.path("id").asText("");if(id.isEmpty())id=UUID.randomUUID().toString();else if(!known.contains(id))throw invalid("批次行标识不属于此草稿，请新增行后先保存");uuid(id);if(!ids.add(id))throw invalid("草稿批次行重复");row.put("id",id);String item=value.path("purchaseItemId").asText();if(!scope.has(item))throw invalid("此批次不属于当前叶子的原CG行范围");int quantity=positive(value,"quantity",true);long sum=(long)quantities.getOrDefault(item,0)+quantity;if(sum>scope.path(item).asLong())throw invalid("本次各批次合计超过当前叶子可供范围");quantities.put(item,(int)sum);
   for(String key:List.of("batchNo","productionDate","expiryDate","udiDi","udiPi","traceFileId","inspectionFileId","coldChainFileId")){int max=key.equals("batchNo")?32:key.equals("udiPi")?256:key.endsWith("Date")?10:36;text(value,key,max,false);}
   if(value.has("traceCodes")){if(!value.path("traceCodes").isArray()||value.path("traceCodes").size()>source.path("limits").path("maxTraceCodes").asInt())throw invalid("批次追溯资料须为受限数组");for(var code:value.path("traceCodes"))if(!code.isTextual()||code.asText().length()>256||code.asText().chars().anyMatch(Character::isISOControl))throw invalid("追溯资料格式无效");}
   result.add(row);
  } catch (BusinessException error) {
   throw invalid("第 " + (result.size() + 1) + " 批次：" + error.getMessage());
  }
  }return result;
 }
 private ObjectNode header(JsonNode value){fields(value,Set.of("trackingNumber","carrier","estimatedShipDate","actualShipDate","supplierRemark","deliveryFileId"));var result=mapper.createObjectNode();for(String key:List.of("trackingNumber","carrier","estimatedShipDate","actualShipDate","supplierRemark","deliveryFileId"))result.put(key,text(value,key,key.endsWith("Date")?10:key.equals("supplierRemark")?500:key.equals("deliveryFileId")?36:64,false));return result;}
 private JsonNode parse(Object value){try{return mapper.readTree(value.toString());}catch(Exception ex){throw new IllegalStateException("持久供货资料无法读取",ex);}}
 private static long revision(JsonNode command){var value=command.path("revision");if(!value.isIntegralNumber()||!value.canConvertToLong()||value.asLong()<1)throw invalid("请提供当前草稿版本");return value.asLong();}
 private static int positive(JsonNode value,String field,boolean zero){var node=value.path(field);if(!node.isIntegralNumber()||!node.canConvertToInt()||node.asInt()<(zero?0:1))throw invalid(field+"须为合法整数");return node.asInt();}
 private static BigDecimal decimal(JsonNode value){try{var amount=new BigDecimal(value.asText());if(amount.signum()<0||amount.scale()>2)throw new IllegalArgumentException();return amount;}catch(Exception ex){throw invalid("原采购单价缺失或精度无效，不能猜测金额");}}
 private static void fields(JsonNode value,Set<String> allowed){if(value==null||!value.isObject())throw invalid("供货资料须为对象");value.fieldNames().forEachRemaining(key->{if(!allowed.contains(key))throw invalid("不支持的供货字段："+key);});}
 private static String text(JsonNode value,String key,int max,boolean required){var node=value.path(key);if(!node.isMissingNode()&&!node.isNull()&&!node.isTextual())throw invalid(key+"须为文本");String result=node.asText("").trim();if(result.length()>max||result.chars().anyMatch(Character::isISOControl)||required&&result.isBlank())throw invalid(key+"缺失、过长或包含控制符");return result;}
 private static void id(String value){try{if(!value.matches("[1-9]\\d{0,18}")||Long.parseLong(value)<1)throw new IllegalArgumentException();}catch(Exception ex){throw invalid("原采购单标识无效");}}
 private static String uuid(String value){if(value==null||!value.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"))throw invalid("供货/文件标识无效");return value;}
 private static String sha(byte[] value){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value));}catch(Exception ex){throw new IllegalStateException(ex);}}
 private static BusinessException uncertain(String message){return new BusinessException("SUPPLY_RESULT_UNCERTAIN",message,HttpStatus.SERVICE_UNAVAILABLE);}
 private static BusinessException invalid(String message){return new BusinessException("SUPPLY_INVALID",message);}
 private static BusinessException conflict(String message){return new BusinessException("SUPPLY_CONFLICT",message,HttpStatus.CONFLICT);}
}
