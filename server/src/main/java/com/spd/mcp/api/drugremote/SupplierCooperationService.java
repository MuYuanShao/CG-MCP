package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.spd.mcp.api.masterdata.MasterIdentityService;
import com.spd.mcp.api.common.BusinessException;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 先持久化原申请号与身份，再发送；响应丢失时用同一号回查，不重复申请。 */
@Service
public class SupplierCooperationService {
 private final JdbcTemplate db;private final ObjectMapper mapper;private final DrugSubmissionTransport transport;private final MasterIdentityService identities;private final TransactionTemplate tx;
 public SupplierCooperationService(JdbcTemplate db,ObjectMapper mapper,DrugSubmissionTransport transport,MasterIdentityService identities,PlatformTransactionManager manager){this.db=db;this.mapper=mapper;this.transport=transport;this.identities=identities;this.tx=new TransactionTemplate(manager);}
 public record Application(long supplierId,long hospitalId,String reason){}
 private Map<String,Object> mapping(DrugOperationJournal.Scope scope){var rows=db.queryForList("""
  SELECT hm.hospital_id,sm.local_supplier_id,h.hospital_name,h.hospital_code,s.supplier_name
  FROM spd_drug_hospital_mapping hm JOIN spd_drug_supplier_mapping sm ON sm.tenant_id=hm.tenant_id AND sm.instance_id=hm.instance_id
  JOIN biz_hospital h ON h.tenant_id=hm.tenant_id AND h.id=hm.hospital_id AND h.deleted=0 AND h.status=1
  JOIN biz_supplier s ON s.tenant_id=sm.tenant_id AND s.id=sm.local_supplier_id AND s.deleted=0 AND s.status=1
  WHERE hm.tenant_id=? AND hm.instance_id=? AND sm.remote_supplier_id=?
  """,scope.tenant(),scope.instance(),scope.supplier());if(rows.size()!=1)throw conflict("请先由管理员配置本医院和本供应商的两端身份映射");new SupplierIdentityGuard(db).requireCompany(scope.tenant(),scope.user(),((Number)rows.get(0).get("local_supplier_id")).longValue());return rows.get(0);}
 private void requireKey(String key){if(key==null||!key.matches("[A-Za-z0-9_-]{16,100}"))throw new BusinessException("COOPERATION_KEY_INVALID","合作申请号格式无效");}
 public Object submit(String instance,String key,Application request){
  return submit(instance,key,request,null);
 }
 public Object submit(String instance,String key,Application request,org.springframework.web.multipart.MultipartFile file){
  return submit(instance,key,request,file,false);
 }
 public Object submit(String instance,String key,Application request,org.springframework.web.multipart.MultipartFile file,boolean delegated){
  ObjectNode operator=delegated?transport.cooperationAdministrator():null;
  ObjectNode agreement=file==null?null:agreement(file);
  requireKey(key);if(request.reason()==null||request.reason().trim().length()<10||request.reason().length()>500)throw new BusinessException("COOPERATION_REASON_INVALID","请填写10至500字合作申请说明");
  var scope=delegated?transport.delegatedCooperationScope(instance,request.supplierId(),true):transport.cooperationScope(instance,true);var link=mapping(scope);
  if(((Number)link.get("local_supplier_id")).longValue()!=request.supplierId()||((Number)link.get("hospital_id")).longValue()!=request.hospitalId())throw conflict("申请人与当前供应商或医院映射不一致，不能代表其他企业提交");
  Map<String,Object> saved=tx.execute(status->{
   db.queryForList("SELECT id FROM biz_supplier WHERE tenant_id=? AND id=? FOR UPDATE",scope.tenant(),request.supplierId());
   var currentLink=mapping(scope);
   if(!Objects.equals(currentLink.get("local_supplier_id"),link.get("local_supplier_id"))
       ||!Objects.equals(currentLink.get("hospital_id"),link.get("hospital_id")))
    throw conflict("合作申请映射已变更，请刷新后重试");
   var previous=find(scope,key);if(!previous.isEmpty()){var old=previous.get(0);requireScope(scope,old);var command=json(old.get("command_json"));if(((Number)old.get("hospital_id")).longValue()!=request.hospitalId()||((Number)old.get("local_supplier_id")).longValue()!=request.supplierId()||!command.path("reason").asText().equals(request.reason().trim()))throw conflict("同一申请号的资料不一致，请回查原申请");if(!Objects.equals(operator,command.get("operator")))throw conflict("只有原申请操作人可以按原号重试");if(agreement!=null&&!agreement.equals(command.path("agreement")))throw conflict("同一申请号的供应协议不一致，请回查原申请");return old;}
   if(agreement==null)throw new BusinessException("COOPERATION_AGREEMENT_REQUIRED","请上传该医院的供应协议 PDF");
   if(db.queryForObject("SELECT COUNT(*) FROM supplier_identity_change WHERE tenant_id=? AND supplier_id=? AND phase IN ('DISCOVERING','VOTING','APPLYING','REJECTING')",Integer.class,scope.tenant(),request.supplierId())>0)throw conflict("企业身份变更审批尚未结束，不能新增合作医院");
   var ongoing=db.queryForList("SELECT status FROM supplier_cooperation_request WHERE tenant_id=? AND local_supplier_id=? AND hospital_id=? AND status IN ('RESULT_UNCERTAIN','PENDING','APPROVED')",scope.tenant(),request.supplierId(),request.hospitalId());
   if(ongoing.stream().anyMatch(r->!"APPROVED".equals(r.get("status"))))throw conflict("已有待核实或待审的合作申请，请先核实原申请");
   if(!ongoing.isEmpty()&&!"TERMINATED".equals(exchange(scope,delegated,"/state",null,null).path("state").asText()))throw conflict("已有通过的合作申请；终止合作后可重新申请");
   ObjectNode hospital=identities.read(scope.tenant(),"hospital",request.hospitalId());ObjectNode supplier=identities.read(scope.tenant(),"supplier",request.supplierId());
   if(!hospital.path("testInstitution").asBoolean()&&(!"VERIFIED".equals(hospital.path("verificationStatus").asText())||hospital.path("insuranceCode").asText("").isBlank()))throw conflict("正式医院须先核验官方医保机构编码");
   if(!supplier.path("testInstitution").asBoolean()&&supplier.path("creditCode").asText("").isBlank())throw conflict("请先维护供应商统一社会信用代码，并与SPD-Z核对");
   supplier.remove(List.of("verificationStatus","verificationSource"));
   if(!supplier.path("testInstitution").asBoolean())supplier.remove("verificationNote");
   hospital.put("name",link.get("hospital_name").toString());hospital.put("localCode",link.get("hospital_code").toString());supplier.put("name",link.get("supplier_name").toString());
   ObjectNode command=mapper.createObjectNode();command.set("hospital",hospital);command.set("supplier",supplier);command.put("reason",request.reason().trim());command.set("agreement",agreement);if(operator!=null)command.set("operator",operator);String body=command.toString();
   db.update("INSERT INTO supplier_cooperation_request(id,tenant_id,user_id,local_supplier_id,hospital_id,instance_id,remote_supplier_id,client_id,api_base_url,submission_key,command_json,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",UUID.randomUUID().toString(),scope.tenant(),scope.user(),request.supplierId(),request.hospitalId(),instance,scope.supplier(),scope.client(),scope.base(),key,body,HunanChangePublisher.hash(body.getBytes(java.nio.charset.StandardCharsets.UTF_8)));var created=find(scope,key).get(0);created.put("fresh",true);return created;
  });
  db.update("UPDATE supplier_cooperation_request SET status='RESULT_UNCERTAIN' WHERE id=? AND status='NOT_ACCEPTED'",saved.get("id"));
  try{return accept(scope,saved,exchange(scope,delegated,"",key,json(saved.get("command_json"))));}catch(BusinessException e){recordFailure(saved,e);if(Boolean.TRUE.equals(saved.get("fresh"))&&e.getStatus().is4xxClientError())db.update("UPDATE supplier_cooperation_request SET status='NOT_ACCEPTED' WHERE id=? AND status='RESULT_UNCERTAIN'",saved.get("id"));throw e;}
 }
 private ObjectNode agreement(org.springframework.web.multipart.MultipartFile file){
  String name=file.getOriginalFilename();
  if(name==null||name.isBlank()||name.length()>200||name.chars().anyMatch(Character::isISOControl)
      ||!name.toLowerCase(Locale.ROOT).endsWith(".pdf")||file.getSize()>10*1024*1024)
   throw new BusinessException("COOPERATION_AGREEMENT_INVALID","请上传不超过 10 MiB 的供应协议 PDF");
  byte[] bytes;
  try{bytes=file.getBytes();}catch(java.io.IOException e){throw new BusinessException("COOPERATION_AGREEMENT_INVALID","无法读取供应协议 PDF");}
  if(bytes.length<5||bytes.length>10*1024*1024||!new String(bytes,0,5,java.nio.charset.StandardCharsets.US_ASCII).equals("%PDF-"))
   throw new BusinessException("COOPERATION_AGREEMENT_INVALID","供应协议 PDF 内容无效");
  return mapper.createObjectNode().put("name",name).put("sha256",HunanChangePublisher.hash(bytes))
    .put("content",Base64.getEncoder().encodeToString(bytes));
 }
 private JsonNode exchange(DrugOperationJournal.Scope scope,boolean delegated,String suffix,String key,JsonNode body){
  return delegated?transport.scheduledCooperation(scope,suffix,key,body):transport.exchangeCooperation(scope.instance(),suffix,key,body);
 }
 private DrugOperationJournal.Scope scope(String instance,Long supplier){
  if(supplier==null)return transport.cooperationScope(instance,false);
  transport.cooperationAdministrator();
  return transport.delegatedCooperationScope(instance,supplier,true);
 }
 public Object refresh(String instance,String key){return refresh(instance,key,null);}
 public Object refresh(String instance,String key,Long supplier){requireKey(key);var scope=scope(instance,supplier);var rows=find(scope,key);if(rows.size()!=1)throw new BusinessException("COOPERATION_NOT_FOUND","本人合作申请不存在",HttpStatus.NOT_FOUND);var row=rows.get(0);requireScope(scope,row);try{return accept(scope,row,exchange(scope,supplier!=null,"/by-key/"+key,null,null));}catch(BusinessException e){recordFailure(row,e);throw e;}}
 public Object state(String instance,Long supplier){var scope=scope(instance,supplier);mapping(scope);return exchange(scope,supplier!=null,"/state",null,null);}
 public Object checkIdentity(String instance,Long supplier){var scope=scope(instance,supplier);var link=mapping(scope);var remote=exchange(scope,supplier!=null,"/hospital-identity",null,null);var local=identities.read(scope.tenant(),"hospital",((Number)link.get("hospital_id")).longValue());var differences=new ArrayList<Map<String,Object>>();for(String field:List.of("insuranceCode","registrationNumber","creditCode","province","district","address","institutionType","testInstitution")){if(!local.path(field).equals(remote.path(field)))differences.add(Map.of("field",field,"mcp",local.path(field).asText(""),"spd",remote.path(field).asText("")));}return Map.of("matches",differences.isEmpty(),"differences",differences,"mcp",local,"spd",remote);}
 public Object list(String instance,Long supplier){var scope=scope(instance,supplier);mapping(scope);return db.queryForList("SELECT id,local_supplier_id AS supplierId,hospital_id AS hospitalId,submission_key AS submissionKey,status,last_error AS lastError,receipt_json AS receipt,created_at AS createdAt FROM supplier_cooperation_request WHERE tenant_id=? AND user_id=? AND instance_id=? AND remote_supplier_id=? ORDER BY created_at DESC LIMIT 100",scope.tenant(),scope.user(),instance,scope.supplier());}
 private List<Map<String,Object>> find(DrugOperationJournal.Scope scope,String key){return db.queryForList("SELECT * FROM supplier_cooperation_request WHERE tenant_id=? AND user_id=? AND submission_key=?",scope.tenant(),scope.user(),key);}
 private void requireScope(DrugOperationJournal.Scope scope,Map<String,Object> row){if(!scope.instance().equals(row.get("instance_id"))||!scope.client().equals(row.get("client_id"))||!scope.base().equals(row.get("api_base_url"))||scope.supplier()!=((Number)row.get("remote_supplier_id")).longValue())throw conflict("原申请的接入身份或地址已变化，请管理员核查，禁止投递到其他医院");}
 private Object accept(DrugOperationJournal.Scope scope,Map<String,Object> saved,JsonNode receipt){
  JsonNode command=json(saved.get("command_json"));
  if(command.path("agreement") instanceof ObjectNode agreement){
   agreement.remove("content");
   String expected=switch(receipt.path("status").asText()){
    case "APPROVED" -> "VERIFIED"; case "REJECTED" -> "FAILED"; default -> "UNVERIFIED";
   };
   if(!expected.equals(receipt.path("verificationStatus").asText()))throw new BusinessException("COOPERATION_RECEIPT_INVALID","院方核验回执不一致，请保留申请号核实",HttpStatus.SERVICE_UNAVAILABLE);
  }
  if(!receipt.path("accepted").asBoolean()||!saved.get("submission_key").equals(receipt.path("submissionKey").asText())||!receipt.path("supplierId").isIntegralNumber()||receipt.path("supplierId").asLong()!=scope.supplier()||!command.equals(receipt.path("command"))||!Set.of("PENDING","APPROVED","REJECTED").contains(receipt.path("status").asText()))throw new BusinessException("COOPERATION_RECEIPT_INVALID","合作申请回执不一致，请保留申请号核实",HttpStatus.SERVICE_UNAVAILABLE);
  tx.executeWithoutResult(status->{var link=mapping(scope);if(((Number)link.get("hospital_id")).longValue()!=((Number)saved.get("hospital_id")).longValue()||((Number)link.get("local_supplier_id")).longValue()!=((Number)saved.get("local_supplier_id")).longValue())throw conflict("合作申请映射已变更，请核查");
   var current=db.queryForMap("SELECT status FROM supplier_cooperation_request WHERE id=? FOR UPDATE",saved.get("id"));String before=current.get("status").toString(),after=receipt.path("status").asText();if(Set.of("APPROVED","REJECTED").contains(before)&&!before.equals(after))throw conflict("审批结果与已确认终态不一致，请核查");
   if("APPROVED".equals(after)){
    db.queryForList("SELECT id FROM biz_hospital WHERE tenant_id=? AND id=? FOR UPDATE",scope.tenant(),saved.get("hospital_id"));db.queryForList("SELECT id FROM biz_supplier WHERE tenant_id=? AND id=? FOR UPDATE",scope.tenant(),saved.get("local_supplier_id"));
    JsonNode requested=json(saved.get("command_json"));JsonNode hospital=identities.read(scope.tenant(),"hospital",((Number)saved.get("hospital_id")).longValue());JsonNode supplier=identities.read(scope.tenant(),"supplier",((Number)saved.get("local_supplier_id")).longValue());
    // 只允许将审批结果应用于原医院和原企业；资料已换身份时保留原申请等待人工核实。
    if(hospital.path("testInstitution").asBoolean()!=requested.path("hospital").path("testInstitution").asBoolean()
      ||!hospital.path("insuranceCode").asText("").equals(requested.path("hospital").path("insuranceCode").asText(""))
      ||supplier.path("testInstitution").asBoolean()!=requested.path("supplier").path("testInstitution").asBoolean()
      ||!supplier.path("creditCode").asText("").equals(requested.path("supplier").path("creditCode").asText(""))
      ||(hospital.path("testInstitution").asBoolean()&&!link.get("hospital_code").equals(requested.path("hospital").path("localCode").asText())))
     throw conflict("本地医院或企业身份已变化，原审批结果不能自动建立合作，请核实映射");
   }
   db.update("UPDATE supplier_cooperation_request SET status=?,receipt_json=?,last_error=NULL,poll_failures=0,poll_paused=0,next_poll_at=NULL,updated_at=CURRENT_TIMESTAMP(3) WHERE id=?",after,receipt.toString(),saved.get("id"));
   if("APPROVED".equals(after))db.update("INSERT IGNORE INTO biz_supplier_hospital(tenant_id,supplier_id,hospital_id) VALUES(?,?,?)",scope.tenant(),saved.get("local_supplier_id"),saved.get("hospital_id"));
  });return receipt;
 }
 /** 待审和未知结果按原身份自动核实；读取错误保留状态，不能猜测审批通过。 */
 public void reconcile(){
  for(var row:db.queryForList("""
      SELECT id,tenant_id,instance_id,user_id,remote_supplier_id,client_id,api_base_url,
             submission_key,hospital_id,local_supplier_id,updated_at,
             JSON_REMOVE(command_json,'$.agreement.content') AS command_json
      FROM supplier_cooperation_request
      WHERE status IN ('PENDING','RESULT_UNCERTAIN') AND poll_paused=0
        AND (next_poll_at IS NULL OR next_poll_at<=CURRENT_TIMESTAMP(3))
        AND updated_at<DATE_SUB(CURRENT_TIMESTAMP(3),INTERVAL 30 SECOND)
      ORDER BY updated_at LIMIT 4
      """)){
   var scope=new DrugOperationJournal.Scope(((Number)row.get("tenant_id")).longValue(),row.get("instance_id").toString(),((Number)row.get("user_id")).longValue(),((Number)row.get("remote_supplier_id")).longValue(),row.get("client_id").toString(),row.get("api_base_url").toString());
   try{accept(scope,row,transport.scheduledCooperation(scope,row.get("submission_key").toString()));}
   catch(BusinessException e){
    boolean needsReview=Set.of(400,401,403,409,422).contains(e.getStatus().value());
    db.update("""
        UPDATE supplier_cooperation_request
        SET last_error=?,updated_at=CURRENT_TIMESTAMP(3),
            next_poll_at=TIMESTAMPADD(MINUTE,ELT(poll_failures+1,%s),CURRENT_TIMESTAMP(3)),
            poll_paused=(? OR poll_failures>=%d),poll_failures=poll_failures+1
        WHERE id=? AND updated_at=? AND status IN ('PENDING','RESULT_UNCERTAIN')
        """.formatted(DrugRecoveryPolicy.RETRY_MINUTES_SQL,DrugRecoveryPolicy.MAX_RETRIES),e.getCode().substring(0,Math.min(200,e.getCode().length())),needsReview,row.get("id"),row.get("updated_at"));
   }
  }
 }
 private void recordFailure(Map<String,Object> saved,BusinessException e){db.update("UPDATE supplier_cooperation_request SET last_error=?,updated_at=CURRENT_TIMESTAMP(3) WHERE id=?",e.getCode().substring(0,Math.min(200,e.getCode().length())),saved.get("id"));}
 private JsonNode json(Object value){try{return mapper.readTree(value.toString());}catch(Exception e){throw new IllegalStateException("合作申请资料损坏",e);}}
 private BusinessException conflict(String message){return new BusinessException("COOPERATION_CONFLICT",message,HttpStatus.CONFLICT);}
}
