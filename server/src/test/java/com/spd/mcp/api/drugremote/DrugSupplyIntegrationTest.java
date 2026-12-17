package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.tenant.TenantContext;
import com.spd.mcp.api.common.BusinessException;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.env.MockEnvironment;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 真实独立MySQL与签名HTTP测试接收端；不启动日常项目，不伪装SPD-Z真实受理验收。 */
class DrugSupplyIntegrationTest extends MasterCooperationIntegrationTest {
 boolean rejectValidation;
 DrugSupplyService supplies;ObjectNode snapshot;final Map<String,JsonNode> receipts=new ConcurrentHashMap<>();final AtomicInteger formalPosts=new AtomicInteger();final AtomicInteger inboundReads=new AtomicInteger();int inboundStatus=503;boolean loseReply,unavailable;ExecutorService httpThreads;
 @BeforeEach void supplySetup()throws Exception{
  if(db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='spd_drug_supply_root'",Integer.class)==0)new ResourceDatabasePopulator(new ClassPathResource("db/migration/V47__drug_supply_documents.sql")).execute(Objects.requireNonNull(db.getDataSource()));
  if(db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='spd_drug_supply_inbound_sync'",Integer.class)==0)new ResourceDatabasePopulator(new ClassPathResource("db/migration/V48__drug_supply_inbound_results.sql")).execute(Objects.requireNonNull(db.getDataSource()));
  if(db.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='spd_drug_supply_inbound_sync' AND column_name='failure_count'",Integer.class)==0)new ResourceDatabasePopulator(new ClassPathResource("db/migration/V49__drug_supply_sync_diagnostics.sql")).execute(Objects.requireNonNull(db.getDataSource()));
  if(db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='spd_supply_trace_task'",Integer.class)==0)
   new ResourceDatabasePopulator(new ClassPathResource("db/migration/V62__supply_trace_acquisition.sql")).execute(Objects.requireNonNull(db.getDataSource()));
  if(db.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='spd_supply_trace_code' AND column_name='draft_revision'",Integer.class)==0)
   new ResourceDatabasePopulator(new ClassPathResource("db/migration/V63__supply_trace_revisions.sql")).execute(Objects.requireNonNull(db.getDataSource()));
  db.update("DELETE FROM spd_supply_trace_code");
  db.update("DELETE FROM spd_supply_trace_task");
  for(String table:List.of("spd_drug_supply_inbound_sync","spd_drug_supply_history","spd_drug_supply_outbox","spd_drug_supply_node","spd_drug_supply_root"))db.update("DELETE FROM "+table);
  db.update("INSERT INTO sys_permission VALUES(7,'drugs:purchase:ship')");db.update("INSERT INTO sys_role_permission VALUES(1,7)");when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"TEST-owner","supplier",Set.of("drugs:read","drugs:purchase:ship"))));
  var tenant=mock(TenantContext.class);when(tenant.currentTenantId()).thenReturn(1L);var env=new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,base).withProperty("TEST_SECRET",SECRET);
  var transport=new DrugSubmissionTransport(db,tenant,auth,env,mapper,new DrugOperationJournal(db));supplies=new DrugSupplyService(db,mapper,transport,new DataSourceTransactionManager(Objects.requireNonNull(db.getDataSource())));
  snapshot=(ObjectNode)mapper.readTree("""
   {"contractVersion":1,"sourceHash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","canCreate":true,"mode":"NOT_STARTED","unavailableReason":"","decision":"CONFIRMED","hospital":{"name":"D07显式隔离测试医院","testInstitution":true,"localCode":"TEST-ONLY"},"order":{"purchaseId":"41","purchaseNumber":"D07-TEST-CG","supplierId":"101","supplierName":"TEST-supplier","supplierCreditCode":"TEST-ONLY","receivingOrganizationId":"201","receivingOrganizationName":"测试收货点","configurationRevision":1,"currencyCode":"CNY","taxBasis":"TAX_INCLUDED"},"limits":{"maxDepth":8,"maxBatchRows":200,"maxTraceCodes":2000,"maxFileBytes":131072,"maxPurchaseRows":1000},"items":[{"purchaseItemId":"9007199254740993","drugId":"51","drugName":"D07测试药品","unit":"盒","quantity":100,"unitPrice":"10.00","amount":"1000.00","rule":{"configured":true,"revision":1,"productionRequired":true,"traceabilityType":"EXEMPT","traceRequired":false,"codesPerPurchaseUnit":1}}],"fileOptions":[],"stateOptions":[]}
   """);
  server.createContext("/api/v1/integration/mcp/purchase-orders/41/supplies",exchange->{try{
   byte[] bytes=exchange.getRequestBody().readAllBytes();var headers=exchange.getRequestHeaders();boolean post=exchange.getRequestMethod().equals("POST");String path=exchange.getRequestURI().toASCIIString(),key=headers.getFirst("x-mcp-idempotency-key");String canonical=post?String.join("\n","MCP-WRITE-V2","POST",path,headers.getFirst("x-mcp-client"),headers.getFirst("x-mcp-tenant"),headers.getFirst("x-mcp-user"),headers.getFirst("x-mcp-supplier"),key,HunanChangePublisher.hash(bytes),headers.getFirst("x-mcp-timestamp"),headers.getFirst("x-mcp-nonce")):String.join("\n","GET",path,headers.getFirst("x-mcp-client"),headers.getFirst("x-mcp-tenant"),headers.getFirst("x-mcp-user"),headers.getFirst("x-mcp-supplier"),headers.getFirst("x-mcp-timestamp"),headers.getFirst("x-mcp-nonce"));
   var mac=javax.crypto.Mac.getInstance("HmacSHA256");mac.init(new javax.crypto.spec.SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));assertEquals(Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))),headers.getFirst("x-mcp-signature"));
   JsonNode data=null;int status=200;String message="SUCCESS";
   if(path.endsWith("/inbound-results")){inboundReads.incrementAndGet();status=inboundStatus;message="TEST_INBOUND_UNAVAILABLE";}
   else if(unavailable){status=503;message="D07_TEST_UNAVAILABLE";}
   else if(path.endsWith("/source"))data=snapshot.deepCopy();
   else if(path.contains("/files?"))data=mapper.createArrayNode();
   else if(path.endsWith("/validate"))data=mapper.createObjectNode().put("valid",!rejectValidation).put("sourceHash",snapshot.path("sourceHash").asText());
   else if(post){formalPosts.incrementAndGet();var input=mapper.readTree(bytes);String supply=input.path("supplyId").asText();var receipt=mapper.createObjectNode().put("accepted",true).put("requestKey",key).put("supplyId",supply).put("purchaseId","41").put("revision",input.path("revision").asLong()).put("bodySha256",HunanChangePublisher.hash(bytes)).put("inboundId",Integer.toString(500+receipts.size())).put("inboundNumber","RK-TEST-"+receipts.size()).put("inboundStatus","PENDING").put("acceptedAmount",input.path("submittedAmount").asText());var mapping=receipt.putArray("items");for(JsonNode item:input.path("items"))mapping.addObject().put("supplyItemId",item.path("id").asText()).put("purchaseItemId",item.path("purchaseItemId").asText()).put("inboundItemId",UUID.randomUUID().getMostSignificantBits()&Long.MAX_VALUE);
    receipt.set("declared",input);receipts.put(supply,receipt);data=receipt;if(loseReply){status=503;message="D07_TEST_LOST_REPLY";}
   }else{String supply=path.substring(path.lastIndexOf('/')+1);data=receipts.get(supply);if(data==null){status=404;message="尚未查到此GH的受理结果";}}
   var envelope=mapper.createObjectNode().put("success",status==200).put("message",message);envelope.set("data",data==null?NullNode.instance:data);byte[] response=mapper.writeValueAsBytes(envelope);exchange.sendResponseHeaders(status,response.length);exchange.getResponseBody().write(response);
  }catch(Throwable error){byte[] response=error.toString().getBytes(StandardCharsets.UTF_8);try{exchange.sendResponseHeaders(500,response.length);exchange.getResponseBody().write(response);}catch(Exception ignored){}}finally{exchange.close();}});
 }
 private ObjectNode tree(){return mapper.valueToTree(supplies.read("test-hospital","41"));}
 private ObjectNode create(){return mapper.valueToTree(supplies.create("test-hospital","41"));}
 private ObjectNode node(JsonNode tree,String state){for(JsonNode node:tree.path("nodes"))if(node.path("state").asText().equals(state))return (ObjectNode)node;throw new AssertionError("No "+state+" node: "+tree);}
 private ObjectNode save(JsonNode node,int qty){var command=mapper.createObjectNode().put("revision",node.path("revision").asLong());command.putObject("header").put("trackingNumber","D07-TEST-ONLY");command.putArray("lines").addObject().put("purchaseItemId","9007199254740993").put("quantity",qty).put("batchNo","TEST-BATCH").put("productionDate","2026-01-01").put("expiryDate","2028-12-31");return mapper.valueToTree(supplies.save("test-hospital","41",node.path("id").asText(),command));}
 private ObjectNode submit(JsonNode node){return mapper.valueToTree(supplies.submit("test-hospital","41",node.path("id").asText(),mapper.createObjectNode().put("revision",node.path("revision").asLong())));}
 @Test void localTraceIsAllocatedOnlyOnConfirmAndReusedForTheOriginalRevision() {
  var rule=(ObjectNode)snapshot.path("items").get(0).path("rule");
  rule.put("traceabilityType","DRUG_TRACE").put("traceRequired",true);
  org.springframework.test.util.ReflectionTestUtils.setField(supplies,"traceMode","local-test");
  org.springframework.test.util.ReflectionTestUtils.setField(supplies,"profiles","test");
  var initial=node(create(),"DRAFT");
  var command=mapper.createObjectNode().put("revision",initial.path("revision").asLong());
  command.putObject("header");
  var lines=command.putArray("lines");
  for (var batch : List.of("FIRST","SECOND")) {
   lines.addObject().put("purchaseItemId","9007199254740993").put("quantity",1)
       .put("batchNo",batch).put("productionDate","2026-01-01").put("expiryDate","2028-12-31");
  }
  var draft=node(mapper.valueToTree(supplies.save("test-hospital","41",initial.path("id").asText(),command)),"DRAFT");
  assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM spd_supply_trace_task",Integer.class));
  var submitted=node(submit(draft),"PENDING");
  assertEquals(submitted.path("id"),node(submit(draft),"PENDING").path("id"));
  var codes=db.queryForList("SELECT trace_code FROM spd_supply_trace_code ORDER BY sequence_no",String.class);
  assertEquals(2,codes.size());
  assertEquals(1,new java.math.BigInteger(codes.get(1)).subtract(new java.math.BigInteger(codes.get(0))).intValueExact());
  assertTrue(codes.get(0).matches("999999[0-9]{14}"));
  var detail=mapper.valueToTree(supplies.traceCodes("test-hospital",submitted.path("id").asText(),0));
  assertEquals(2,detail.path("total").asInt());
  assertEquals("FIRST",detail.path("content").get(0).path("batchNo").asText());
  assertEquals("SECOND",detail.path("content").get(1).path("batchNo").asText());
 }
 @Test void fullSupplyCanBeCorrectedAfterValidationFailureWithoutMixingCodes() {
  ((ObjectNode)snapshot.path("items").get(0).path("rule")).put("traceabilityType","DRUG_TRACE").put("traceRequired",true);
  org.springframework.test.util.ReflectionTestUtils.setField(supplies,"traceMode","local-test");
  org.springframework.test.util.ReflectionTestUtils.setField(supplies,"profiles","test");
  var first=node(save(node(create(),"DRAFT"),100),"DRAFT");
  rejectValidation=true;
  assertThrows(RuntimeException.class,()->submit(first));
  assertEquals("VALIDATION_FAILED",db.queryForObject("SELECT state FROM spd_supply_trace_task",String.class));
  var oldKey=db.queryForObject("SELECT request_key FROM spd_supply_trace_task",String.class);
  assertThrows(RuntimeException.class,()->submit(first));
  assertEquals(oldKey,db.queryForObject("SELECT request_key FROM spd_supply_trace_task",String.class));
  var revised=node(save(first,100),"DRAFT");
  rejectValidation=false;
  var submitted=node(submit(revised),"PENDING");
  assertEquals(first.path("id"),submitted.path("id"));
  assertEquals(List.of("VALIDATION_FAILED","SUBMITTED"),db.queryForList("SELECT state FROM spd_supply_trace_task ORDER BY draft_revision",String.class));
  assertEquals(200,db.queryForObject("SELECT COUNT(*) FROM spd_supply_trace_code",Integer.class));
  var detail=mapper.valueToTree(supplies.traceCodes("test-hospital",first.path("id").asText(),0));
  assertEquals(100,detail.path("total").asInt());
  assertEquals("SUBMITTED",detail.path("task").path("state").asText());
  submit(revised);
  assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_outbox",Integer.class));
 }
 @Test void inboundSyncPersistsFailureAndHonorsNextAttempt(){
  submit(node(save(node(create(),"DRAFT"),100),"DRAFT"));
  supplies.reconcile();
  supplies.reconcileInboundResults();
  var sync=db.queryForMap("SELECT failure_count,first_failed_at,last_failure_code,next_attempt_at FROM spd_drug_supply_inbound_sync");
  assertEquals(1,((Number)sync.get("failure_count")).intValue());
  assertEquals("TEMPORARY",sync.get("last_failure_code"));
  assertNotNull(sync.get("first_failed_at"));
  assertNotNull(sync.get("next_attempt_at"));
  assertEquals(1,inboundReads.get());
  db.update("UPDATE spd_drug_supply_inbound_sync SET checked_at=TIMESTAMPADD(SECOND,-20,CURRENT_TIMESTAMP(3))");
  supplies.reconcileInboundResults();
  assertEquals(1,inboundReads.get());
  assertTrue(supplies.pausedInboundSync(1,0).isEmpty());
  db.update("UPDATE spd_drug_supply_inbound_sync SET first_failed_at=TIMESTAMPADD(MINUTE,-16,CURRENT_TIMESTAMP(3))");
  assertEquals("TEMPORARY",supplies.pausedInboundSync(1,0).get(0).get("lastFailureCode"));
  for(int attempt=0;attempt<5;attempt++){
   db.update("UPDATE spd_drug_supply_inbound_sync SET checked_at=TIMESTAMPADD(SECOND,-20,CURRENT_TIMESTAMP(3)),next_attempt_at=CURRENT_TIMESTAMP(3)");
   supplies.reconcileInboundResults();
  }
  assertEquals("RETRY_EXHAUSTED",supplies.pausedInboundSync(1,0).get(0).get("lastFailureCode"));
  assertNull(db.queryForObject("SELECT next_attempt_at FROM spd_drug_supply_inbound_sync",java.sql.Timestamp.class));
  assertEquals(6,inboundReads.get());
  assertEquals(1,formalPosts.get());
 }
 @Test void d10ManualRetryRecoversBlockedOriginalWithoutSecondPost(){
  loseReply=true;
  var submitted=node(submit(node(save(node(create(),"DRAFT"),100),"DRAFT")),"PENDING");
  String id=submitted.path("id").asText();
  db.update("UPDATE spd_drug_supply_outbox SET attempt_count=5");
  supplies.reconcile();
  assertEquals("BLOCKED",db.queryForObject("SELECT state FROM spd_drug_supply_outbox",String.class));
  supplies.retryBlocked("test-hospital","41",id);
  assertEquals("DONE",db.queryForObject("SELECT state FROM spd_drug_supply_outbox",String.class));
  assertEquals(1,formalPosts.get());
  assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_history WHERE action='MANUAL_RETRY'",Integer.class));
 }
 @Test void inboundAuthorizationFailureWaitsForSameTenantRecovery(){
  inboundStatus=403;
  var submitted=submit(node(save(node(create(),"DRAFT"),100),"DRAFT"));
  String root=submitted.path("rootId").asText();
  supplies.reconcile();
  supplies.reconcileInboundResults();
  assertEquals("AUTHORIZATION",supplies.pausedInboundSync(1,0).get(0).get("lastFailureCode"));
  assertTrue(supplies.pausedInboundSync(2,0).isEmpty());
  assertThrows(BusinessException.class,()->supplies.resumeInboundSync(2,root));
  db.update("UPDATE spd_drug_supply_inbound_sync SET checked_at=TIMESTAMPADD(SECOND,-20,CURRENT_TIMESTAMP(3))");
  supplies.reconcileInboundResults();
  assertEquals(1,inboundReads.get());
  supplies.resumeInboundSync(1,root);
  supplies.reconcileInboundResults();
  assertEquals(2,inboundReads.get());
  assertEquals(1,formalPosts.get());
 }
 @Test void d07OneOriginalHasOneRootAndCompleteLargeIdentifiersSurvive(){var first=create();var second=create();assertEquals(first.path("rootId"),second.path("rootId"));assertEquals(1,first.path("nodes").size());assertEquals(100,first.path("nodes").get(0).path("scope").path("9007199254740993").asInt());assertEquals(0,formalPosts.get());assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_root",Integer.class));}
 @Test void d07CreateCopiesAllOriginalRowsEvenBeyondTheDisplayPage(){var items=(ArrayNode)snapshot.path("items");var original=items.get(0).deepCopy();for(int n=1;n<25;n++){var item=(ObjectNode)original.deepCopy();item.put("purchaseItemId",new java.math.BigInteger("9007199254740993").add(java.math.BigInteger.valueOf(n)).toString());items.add(item);}assertEquals(25,create().path("nodes").get(0).path("scope").size());assertEquals(0,formalPosts.get());}
 @Test void d07SavedDraftDoesNotSendFormalRequestOrReserveSupply(){var root=node(create(),"DRAFT");var saved=save(root,60);assertEquals(0,formalPosts.get());assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_outbox",Integer.class));assertEquals(0,saved.path("progress").get(0).path("submittedQty").asInt());assertEquals(100,saved.path("progress").get(0).path("remainingDraftQty").asInt());}
 @Test void workspacePreviewPreservesTheDraftAndListFiltersLocally(){
  snapshot.withObject("/order").put("receivingAddress","原采购配置");
  var draft=node(save(node(create(),"DRAFT"),60),"DRAFT");
  int history=db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_history",Integer.class);
  var preview=mapper.<JsonNode>valueToTree(supplies.splitPreview("test-hospital","41",draft.path("id").asText(),
      mapper.createObjectNode().put("revision",draft.path("revision").asLong())));
  assertTrue(preview.path("split").asBoolean());
  assertEquals(draft.path("number").asText()+"-1",preview.path("actualNumber").asText());
  assertEquals(draft.path("number").asText()+"-2",preview.path("remainingNumber").asText());
  assertEquals("600.00",preview.path("amount").asText());
  assertEquals(60,preview.path("items").get(0).path("actualQty").asInt());
  assertEquals(40,preview.path("items").get(0).path("remainingQty").asInt());
  assertEquals(0,formalPosts.get());
  assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_outbox",Integer.class));
  assertEquals(history,db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_history",Integer.class));
  assertEquals(draft.path("revision"),node(tree(),"DRAFT").path("revision"));
  var apiMapper=new ObjectMapper().findAndRegisterModules();
  var list=apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"D07-TEST-CG","DRAFT"));
  assertEquals(1,list.path("totalElements").asInt());
  assertEquals(draft.path("id"),list.path("content").get(0).path("nodeId"));
  assertEquals("60",list.path("content").get(0).path("documentQuantities").get(0).path("quantity").asText());
  assertEquals("盒",list.path("content").get(0).path("documentQuantities").get(0).path("unit").asText());
  assertTrue(list.path("content").get(0).path("parentSupplyNumber").isNull());
  assertFalse(list.path("content").get(0).has("quantityLines"));
  assertEquals(0,apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"","ACCEPTED")).path("totalElements").asInt());
  assertEquals(0,apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",1,"","")).path("content").size());
  submit(draft);
  var pending=apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"","PENDING")).path("content").get(0);
  assertEquals(draft.path("number"),pending.path("parentSupplyNumber"));
  assertEquals("60",pending.path("documentQuantities").get(0).path("quantity").asText());
  var parent=apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"","SPLIT")).path("content").get(0);
  assertTrue(parent.path("documentQuantities").isEmpty());
  var remaining=apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"","DRAFT")).path("content").get(0);
  assertEquals(draft.path("number"),remaining.path("parentSupplyNumber"));
  assertTrue(remaining.path("documentQuantities").isEmpty());
  supplies.reconcile();
  snapshot.withObject("/order").put("receivingAddress","院方当前配置");
  var view=tree();
  assertEquals("院方当前配置",view.path("source").path("order").path("receivingAddress").asText());
  assertEquals("原采购配置",view.path("savedDestination").path("receivingAddress").asText());
  var accepted=node(view,"ACCEPTED");
  var cached=mapper.createObjectNode();
  var observed=cached.putArray("lines").addObject().put("supplyId","different-node")
      .put("inboundId",accepted.path("receipt").path("inboundId").asText()).put("status","CONFIRMED");
  assertEquals(1,db.update("""
      INSERT INTO spd_drug_supply_inbound_sync(root_id,snapshot_json,last_success_at)
      SELECT id,?,CURRENT_TIMESTAMP(3) FROM spd_drug_supply_root
      """,cached.toString()));
  var notChecked=apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"","ACCEPTED")).path("content").get(0);
  assertTrue(notChecked.path("inboundCheckedAt").isNull());
  assertTrue(notChecked.path("inboundVerificationPending").asBoolean());
  observed.put("supplyId",accepted.path("id").asText());
  db.update("UPDATE spd_drug_supply_inbound_sync SET snapshot_json=?",cached.toString());
  var checked=apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"","ACCEPTED")).path("content").get(0);
  assertEquals("CONFIRMED",checked.path("inboundStatus").asText());
  assertFalse(checked.path("inboundCheckedAt").isNull());
  assertFalse(checked.path("inboundVerificationPending").asBoolean());
  db.update("UPDATE spd_drug_supply_inbound_sync SET failure_count=1");
  var stale=apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"","ACCEPTED")).path("content").get(0);
  assertEquals("CONFIRMED",stale.path("inboundStatus").asText());
  assertTrue(stale.path("inboundVerificationPending").asBoolean());
  db.update("UPDATE spd_drug_supply_root SET snapshot_json=JSON_SET(snapshot_json,'$.sourceHash',?)","b".repeat(64));
  var versionMismatch=apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"","ACCEPTED")).path("content").get(0);
  assertTrue(versionMismatch.path("receivingOrganizationName").isNull());
  assertTrue(versionMismatch.path("receivingAddress").isNull());
  db.update("UPDATE spd_drug_supply_root SET client_id='separate-client'");
  assertEquals(0,apiMapper.<JsonNode>valueToTree(supplies.list("test-hospital",0,"","")).path("totalElements").asInt());
 }
 @Test void workspaceLostAcceptanceReplyKeepsDraftAndRetainsTheSameOperation(){
  db.update("INSERT INTO sys_permission VALUES(8,'drugs:purchase:reply')");
  db.update("INSERT INTO sys_role_permission VALUES(1,8)");
  when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"TEST-owner","supplier",
      Set.of("drugs:read","drugs:purchase:ship","drugs:purchase:reply"))));
  snapshot.put("canCreate",false).put("decision","").put("logisticsStatus","SENT");
  var keys=new CopyOnWriteArrayList<String>();
  server.createContext("/api/v1/integration/mcp/purchase-orders/41/decision",exchange -> {
   try {
    keys.add(exchange.getRequestHeaders().getFirst("x-mcp-idempotency-key"));
    exchange.getRequestBody().readAllBytes();
    exchange.sendResponseHeaders(503,-1);
   } finally {exchange.close();}
  });
  var first=mapper.<JsonNode>valueToTree(supplies.acceptAndCreate("test-hospital","41"));
  assertEquals("UNKNOWN",first.path("replyState").asText());
  var draft=node(first.path("supplyTree"),"DRAFT");
  unavailable=true;
  assertTrue(tree().path("sourceUnavailable").asBoolean());
  save(draft,60);
  assertThrows(BusinessException.class,()->submit(node(tree(),"DRAFT")));
  unavailable=false;
  var second=mapper.<JsonNode>valueToTree(supplies.acceptAndCreate("test-hospital","41"));
  assertEquals(2,keys.size());
  assertDoesNotThrow(()->UUID.fromString(keys.get(0)));
  assertEquals(keys.get(0),keys.get(1));
  snapshot.put("canCreate",true).put("decision","CONFIRMED").put("logisticsStatus","CONFIRMED");
  var last=mapper.<JsonNode>valueToTree(supplies.acceptAndCreate("test-hospital","41"));
  assertEquals("CONFIRMED",last.path("replyState").asText());
  assertEquals(second.path("supplyTree").path("rootId"),last.path("supplyTree").path("rootId"));
  assertEquals(60,node(last.path("supplyTree"),"DRAFT").path("lines").get(0).path("quantity").asInt());
  assertEquals(2,keys.size());
  assertEquals(0,formalPosts.get());
 }
 @Test void d07PartialAndRecursiveSubmissionsConserveEachOriginalLine(){
  var state=submit(node(save(node(create(),"DRAFT"),60),"DRAFT"));assertEquals(3,state.path("nodes").size());assertEquals(60,state.path("progress").get(0).path("submittedQty").asInt());assertEquals(40,state.path("progress").get(0).path("remainingDraftQty").asInt());var remainder=node(state,"DRAFT");assertTrue(remainder.path("lines").isEmpty());assertTrue(remainder.path("header").isEmpty());
  state=submit(node(save(remainder,25),"DRAFT"));assertEquals(5,state.path("nodes").size());assertEquals(15,state.path("progress").get(0).path("remainingDraftQty").asInt());state=submit(node(save(node(state,"DRAFT"),15),"DRAFT"));assertEquals(5,state.path("nodes").size());assertEquals(0,state.path("progress").get(0).path("remainingDraftQty").asInt());assertEquals(100,state.path("progress").get(0).path("submittedQty").asInt());
  supplies.reconcile();var accepted=tree();assertEquals(3,formalPosts.get());assertEquals(100,accepted.path("progress").get(0).path("acceptedSupplyQty").asInt());assertEquals(0,accepted.path("progress").get(0).path("pendingAcceptanceQty").asInt());assertEquals(3,db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_node WHERE document_state='ACCEPTED'",Integer.class));assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_node WHERE document_state='SPLIT' AND receipt_json IS NOT NULL",Integer.class));
 }
 @Test void d07LostReplyKeepsAllocationAndRecoversByOriginalGhWithoutAnotherPost(){loseReply=true;var pending=submit(node(save(node(create(),"DRAFT"),100),"DRAFT"));supplies.reconcile();assertEquals(1,formalPosts.get());assertEquals(100,tree().path("progress").get(0).path("pendingAcceptanceQty").asInt());db.update("UPDATE spd_drug_supply_outbox SET next_attempt_at=CURRENT_TIMESTAMP(3)");supplies.reconcile();assertEquals(1,formalPosts.get());assertEquals(100,tree().path("progress").get(0).path("acceptedSupplyQty").asInt());assertEquals(pending.path("rootId"),create().path("rootId"));}
 @Test void d07StaleRevisionAndOverAllocationDoNotWriteAnotherTree(){var root=node(create(),"DRAFT");save(root,60);assertEquals(409,assertThrows(BusinessException.class,()->save(root,50)).getStatus().value());var current=node(tree(),"DRAFT");assertThrows(BusinessException.class,()->save(current,101));assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM spd_drug_supply_node",Integer.class));}
 @Test void d07ConcurrentSubmitsCannotBothAllocateTheSameEditableLeaf()throws Exception{var editable=node(save(node(create(),"DRAFT"),60),"DRAFT");var pool=Executors.newFixedThreadPool(2);try{var tasks=List.<Callable<Boolean>>of(()->{try{submit(editable);return true;}catch(BusinessException e){return false;}},()->{try{submit(editable);return true;}catch(BusinessException e){return false;}});var results=pool.invokeAll(tasks);assertEquals(1,results.stream().filter(future->{try{return future.get();}catch(Exception e){throw new IllegalStateException(e);}}).count());assertEquals(3,tree().path("nodes").size());assertEquals(60,tree().path("progress").get(0).path("submittedQty").asInt());}finally{pool.shutdownNow();}}
 @Test void d07RoleRevokedInDatabaseStopsDraftWriteDespiteExistingClaims(){var editable=node(create(),"DRAFT");db.update("DELETE FROM sys_role_permission WHERE permission_id=7");assertEquals(403,assertThrows(BusinessException.class,()->save(editable,60)).getStatus().value());assertEquals(1,node(tree(),"DRAFT").path("revision").asInt());}
 @Test void d07PendingAndAcceptedLeavesCannotBeEditedOrSplitAgain(){var pending=node(submit(node(save(node(create(),"DRAFT"),60),"DRAFT")),"PENDING");assertThrows(BusinessException.class,()->save(pending,1));assertThrows(BusinessException.class,()->submit(pending));supplies.reconcile();var accepted=node(tree(),"ACCEPTED");assertThrows(BusinessException.class,()->save(accepted,1));assertEquals(1,formalPosts.get());}
 @Test void d07CurrentReceiverConfigurationCanRefreshBeforeFirstFormalButPriceCannot(){snapshot.withObject("/order").putNull("receivingOrganizationId");create();snapshot.withObject("/order").put("receivingOrganizationId","201").put("configurationRevision",2);snapshot.put("sourceHash","b".repeat(64));save(node(tree(),"DRAFT"),1);((ObjectNode)snapshot.path("items").get(0)).put("unitPrice","11.00");snapshot.put("sourceHash","c".repeat(64));assertThrows(BusinessException.class,()->save(node(tree(),"DRAFT"),1));}
}
