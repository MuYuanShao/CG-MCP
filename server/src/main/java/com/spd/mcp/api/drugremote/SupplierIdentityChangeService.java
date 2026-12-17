package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.masterdata.*;
import com.spd.mcp.api.tenant.TenantContext;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 逐院确认有效合作、冻结审批范围、全部通过后逐院幂等生效，最后更新MCP主档。 */
@Service public class SupplierIdentityChangeService {
 private final JdbcTemplate db;private final ObjectMapper mapper;private final DrugSubmissionTransport transport;private final MasterIdentityService identities;
 private final TenantContext tenant;private final AuthContext auth;private final TransactionTemplate tx;
 private static final Set<String> ACTIVE=Set.of("DISCOVERING","VOTING","APPLYING","REJECTING");
 public SupplierIdentityChangeService(JdbcTemplate db,ObjectMapper mapper,DrugSubmissionTransport transport,MasterIdentityService identities,TenantContext tenant,AuthContext auth,PlatformTransactionManager manager){this.db=db;this.mapper=mapper;this.transport=transport;this.identities=identities;this.tenant=tenant;this.auth=auth;this.tx=new TransactionTemplate(manager);}
 public record Application(String name,String legalPerson,String reason,long expectedRevision){}
 private long tid(){return tenant.currentTenantId();}
 private AuthenticatedUser user(){return auth.currentUser().orElseThrow(()->error("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));}
 private Set<Long> owned(){return new HashSet<>(db.queryForList("""
  SELECT DISTINCT m.local_supplier_id FROM spd_drug_supplier_mapping m JOIN spd_drug_subject_binding b ON b.tenant_id=m.tenant_id AND b.instance_id=m.instance_id AND b.supplier_id=m.remote_supplier_id
  JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id WHERE m.tenant_id=? AND u.username=? AND u.status=1 AND u.deleted=0 AND b.enabled=1
  """,Long.class,tid(),user().username()));}
 private boolean canApply(long supplier){var own=owned();return own.size()==1&&own.contains(supplier)&&MasterAccessPolicy.allowed(db,tid(),user(),"drugs:submit")&&MasterAccessPolicy.allowed(db,tid(),user(),"drugs:read");}
 private void visible(long supplier){if(MasterAccessPolicy.allowed(db,tid(),user(),"integration:manage"))return;var own=owned();if(own.size()!=1||!own.contains(supplier))throw error("SUPPLIER_ACCESS_DENIED","无权查看其他企业身份申请",HttpStatus.FORBIDDEN);}
 public Object options(long supplier){visible(supplier);var row=company(tid(),supplier,false);return Map.of("name",row.get("supplier_name"),"identity",identities.read(tid(),"supplier",supplier),"canApply",canApply(supplier),"hospitals",members(tid(),supplier));}
 public Object list(long supplier){visible(supplier);company(tid(),supplier,false);return db.queryForList("SELECT id FROM supplier_identity_change WHERE tenant_id=? AND supplier_id=? ORDER BY created_at DESC,id DESC LIMIT 100",String.class,tid(),supplier).stream().map(this::view).toList();}
 public Object submit(long supplier,String key,Application body){
  if(key==null||!key.matches("[A-Za-z0-9_-]{16,100}"))throw bad("申请号格式无效");
  if(body==null||body.name()==null||body.name().trim().isEmpty()||body.name().trim().length()>128||body.legalPerson()==null||body.legalPerson().trim().length()>64||body.reason()==null||body.reason().trim().length()<10||body.reason().length()>500||body.expectedRevision()<0)throw bad("请填写有效的企业名称、法定代表人及10至500字申请说明");
  if(!canApply(supplier))throw error("IDENTITY_APPLY_DENIED","仅本企业有当前申报权限的账号可发起变更",HttpStatus.FORBIDDEN);
  var normalized=new Application(body.name().trim(),body.legalPerson().trim(),body.reason().trim(),body.expectedRevision());String canonical=json(normalized);long tenant=tid();String actor=user().username();
  long userId=db.queryForObject("SELECT id FROM sys_user WHERE tenant_id=? AND username=? AND status=1 AND deleted=0",Long.class,tenant,actor);
  String id=tx.execute(status->{
   var company=company(tenant,supplier,true);var previous=db.queryForList("SELECT id,request_json,supplier_id FROM supplier_identity_change WHERE tenant_id=? AND user_id=? AND request_key=?",tenant,userId,key);
   if(!previous.isEmpty()){var old=previous.get(0);if(((Number)old.get("supplier_id")).longValue()!=supplier||!canonical.equals(old.get("request_json")))throw conflict("原申请号的内容不能修改");return old.get("id").toString();}
   if(db.queryForObject("SELECT COUNT(*) FROM supplier_identity_change WHERE tenant_id=? AND supplier_id=? AND phase IN ('DISCOVERING','VOTING','APPLYING','REJECTING')",Integer.class,tenant,supplier)>0)throw conflict("该企业已有未结束的身份变更申请，请先核实原记录");
   JsonNode profile=identities.read(tenant,"supplier",supplier);if(profile.path("revision").asLong()!=body.expectedRevision())throw conflict("企业资料已更新，请刷新后申请");
   String creditCode=profile.path("creditCode").asText("");
   if(creditCode.isBlank()||(!profile.path("testInstitution").asBoolean()&&!MasterIdentityService.validCreditCode(creditCode)))
    throw conflict("请先维护有效的企业身份编码");
   if(Objects.toString(company.get("supplier_name"),"").equals(normalized.name())&&profile.path("legalPerson").asText("").equals(normalized.legalPerson()))throw bad("企业名称和法定代表人均未变化");
   if(db.queryForObject("SELECT COUNT(*) FROM supplier_cooperation_request WHERE tenant_id=? AND local_supplier_id=? AND status IN ('PENDING','RESULT_UNCERTAIN')",Integer.class,tenant,supplier)>0)throw conflict("存在待审或待核实的合作申请，请先结束合作申请再变更企业身份");
   var hospitals=members(tenant,supplier);if(hospitals.isEmpty())throw conflict("当前没有可核实的合作医院");
   String group=UUID.randomUUID().toString();var before=mapper.createObjectNode().put("name",company.get("supplier_name").toString()).put("legalPerson",profile.path("legalPerson").asText("")).put("creditCode",profile.path("creditCode").asText()).put("revision",profile.path("revision").asLong());
   var after=mapper.createObjectNode().put("name",normalized.name()).put("legalPerson",normalized.legalPerson());
   var scopes=new ArrayList<DrugOperationJournal.Scope>();for(var h:hospitals){var scope=transport.cooperationScope(h.get("instanceId").toString(),true);new SupplierIdentityGuard(db).requireCompany(tenant,scope.user(),supplier);
    if(db.queryForObject("SELECT COUNT(*) FROM spd_drug_supplier_mapping WHERE tenant_id=? AND instance_id=? AND local_supplier_id=? AND remote_supplier_id=?",Integer.class,tenant,scope.instance(),supplier,scope.supplier())!=1)throw conflict("合作医院缺少本账号的同企业映射，请管理员补全后申请");scopes.add(scope);}
   db.update("INSERT INTO supplier_identity_change(id,tenant_id,supplier_id,user_id,created_by,request_key,request_json,before_json,after_json,membership_json) VALUES(?,?,?,?,?,?,?,?,?,?)",group,tenant,supplier,scopes.get(0).user(),actor,key,canonical,before.toString(),after.toString(),json(hospitals));
   for(int i=0;i<hospitals.size();i++){var h=hospitals.get(i);var scope=scopes.get(i);long hospital=((Number)h.get("hospitalId")).longValue();ObjectNode identity=identities.read(tenant,"hospital",hospital);identity.put("name",h.get("hospitalName").toString());identity.put("localCode",h.get("hospitalCode").toString());
    db.update("INSERT INTO supplier_identity_change_target(id,request_id,hospital_id,hospital_name,instance_id,remote_supplier_id,client_id,api_base_url,request_key,hospital_json) VALUES(?,?,?,?,?,?,?,?,?,?)",UUID.randomUUID().toString(),group,hospital,h.get("hospitalName"),scope.instance(),scope.supplier(),scope.client(),scope.base(),UUID.randomUUID().toString(),identity.toString());}
   event(group,"CREATED",actor,"已保存申请，等待核实全部合作医院");return group;
  });return view(id);
 }
 /** 一个医院必须有唯一实例，不能按名称或随意挑一个映射代表院方。 */
 private List<Map<String,Object>> members(long tenant,long supplier){
  var rows=db.queryForList("""
   SELECT h.id AS hospitalId,h.hospital_name AS hospitalName,h.hospital_code AS hospitalCode,hm.instance_id AS instanceId FROM biz_supplier_hospital sh
   JOIN biz_hospital h ON h.tenant_id=sh.tenant_id AND h.id=sh.hospital_id AND h.deleted=0 AND h.status=1
   LEFT JOIN spd_drug_hospital_mapping hm ON hm.tenant_id=h.tenant_id AND hm.hospital_id=h.id
   WHERE sh.tenant_id=? AND sh.supplier_id=? ORDER BY h.id,hm.instance_id
   """,tenant,supplier);Set<Long> ids=new HashSet<>();for(var row:rows)if(row.get("instanceId")==null||!ids.add(((Number)row.get("hospitalId")).longValue()))throw conflict("合作医院的SPD实例映射缺失或不唯一，请管理员核实");return rows;
 }
 private Map<String,Object> company(long tenant,long supplier,boolean lock){var rows=db.queryForList("SELECT id,supplier_name FROM biz_supplier WHERE tenant_id=? AND id=? AND deleted=0 AND status=1"+(lock?" FOR UPDATE":""),tenant,supplier);if(rows.size()!=1)throw conflict("企业主档不存在或已停用");return rows.get(0);}
 public Object retry(long supplier,String id){visible(supplier);if(!canApply(supplier))throw error("IDENTITY_APPLY_DENIED","无当前企业申报权限",HttpStatus.FORBIDDEN);var row=group(id);if(((Number)row.get("supplier_id")).longValue()!=supplier)throw bad("申请与企业不匹配");if(!ACTIVE.contains(row.get("phase")))throw conflict("该申请已结束，不能重试");
  db.update("UPDATE supplier_identity_change_target SET state=CASE WHEN resume_state='UNCERTAIN' THEN 'READY' ELSE resume_state END,last_error=NULL WHERE request_id=? AND state='BLOCKED'",id);db.update("UPDATE supplier_identity_change SET last_error=NULL,blocked=0 WHERE id=?",id);event(id,"RETRY",user().username(),"按原号原文恢复，不重新生成医院申请号");return view(id);}
 public Object cancel(long supplier,String id,String reason){visible(supplier);if(!canApply(supplier))throw error("IDENTITY_APPLY_DENIED","无当前企业申报权限",HttpStatus.FORBIDDEN);if(reason==null||reason.trim().length()<10||reason.length()>500)throw bad("请填写10至500字撤回原因");
  tx.executeWithoutResult(status->{var row=group(id,true);if(((Number)row.get("supplier_id")).longValue()!=supplier)throw bad("申请与企业不匹配");if(!Set.of("DISCOVERING","VOTING","REJECTING").contains(row.get("phase")))throw conflict("已进入跨院生效或已经结束，不能撤回，请核实原结果");db.update("UPDATE supplier_identity_change_target SET state=resume_state,last_error=NULL WHERE request_id=? AND state='BLOCKED'",id);db.update("UPDATE supplier_identity_change SET phase='REJECTING',closing_status='CANCELLED',last_error=?,blocked=0 WHERE id=?",reason.trim(),id);event(id,"CANCEL",user().username(),reason.trim());});return view(id);}
 public Object refresh(long supplier,String id){visible(supplier);var row=group(id);if(((Number)row.get("supplier_id")).longValue()!=supplier)throw bad("申请与企业不匹配");advance(id);return view(id);}
 public void reconcile(){for(String id:db.queryForList("SELECT id FROM supplier_identity_change g WHERE phase IN ('DISCOVERING','VOTING','APPLYING','REJECTING') AND blocked=0 AND (lease_until IS NULL OR lease_until<CURRENT_TIMESTAMP(3)) AND NOT EXISTS(SELECT 1 FROM supplier_identity_change_target t WHERE t.request_id=g.id AND t.state='BLOCKED') ORDER BY updated_at LIMIT 2",String.class))advance(id);}
 void advance(String id){
  String token=UUID.randomUUID().toString();if(db.update("UPDATE supplier_identity_change SET lease_token=?,lease_until=DATE_ADD(CURRENT_TIMESTAMP(3),INTERVAL 90 SECOND) WHERE id=? AND blocked=0 AND phase IN ('DISCOVERING','VOTING','APPLYING','REJECTING') AND (lease_until IS NULL OR lease_until<CURRENT_TIMESTAMP(3))",token,id)!=1)return;
  Map<String,Object> target=null;
  try{var row=internalGroup(id);String phase=row.get("phase").toString();var all=targets(id);if(all.stream().anyMatch(t->"BLOCKED".equals(t.get("state"))))return;
   target=all.stream().filter(t->switch(phase){case "DISCOVERING"->t.get("state").equals("PREFLIGHT");case "VOTING"->Set.of("READY","UNCERTAIN","PENDING").contains(t.get("state"));case "APPLYING"->Set.of("APPROVED","APPLY_UNCERTAIN").contains(t.get("state"));case "REJECTING"->!Set.of("CANCELLED","REJECTED","EXCLUDED").contains(t.get("state"));default->false;}).findFirst().orElse(null);
   if(target!=null){var scope=scope(row,target);String key=target.get("request_key").toString(),path="/identity-changes/by-key/"+key;
    if(phase.equals("DISCOVERING")){
     var state=transport.scheduledCooperation(scope,"/state",null,null);if(!state.path("canPurchase").asBoolean()){db.update("UPDATE supplier_identity_change_target SET state='EXCLUDED',last_error=? WHERE id=? AND state='PREFLIGHT'",state.path("effectiveLabel").asText("合作尚未生效"),target.get("id"));}
     else{var remote=transport.scheduledCooperation(scope,"/supplier-identity",null,null);JsonNode before=parse(row.get("before_json"));if(!before.path("creditCode").asText().equalsIgnoreCase(remote.path("creditCode").asText()))throw conflict("医院企业信用代码不一致，不能自动改绑");
      var command=mapper.createObjectNode();command.set("hospital",parse(target.get("hospital_json")));command.set("before",mapper.createObjectNode().put("name",remote.path("name").asText()).put("legalPerson",remote.path("legalPerson").asText("")).put("creditCode",remote.path("creditCode").asText()));command.set("after",parse(row.get("after_json")));command.put("reason",parse(row.get("request_json")).path("reason").asText());command.put("groupKey",id);String json=command.toString();db.update("UPDATE supplier_identity_change_target SET state='READY',command_json=?,body_hash=?,last_error=NULL WHERE id=? AND state='PREFLIGHT'",json,HunanChangePublisher.hash(json.getBytes(StandardCharsets.UTF_8)),target.get("id"));}
    }else if(phase.equals("VOTING")){
     boolean send=target.get("state").equals("READY");if(send&&db.update("UPDATE supplier_identity_change_target SET state='UNCERTAIN' WHERE id=? AND state='READY'",target.get("id"))!=1)return;
     var receipt=transport.scheduledCooperation(scope,send?"/identity-changes":path,send?key:null,send?parse(target.get("command_json")):null);accept(row,target,receipt);
    }else if(phase.equals("APPLYING")){
     db.update("UPDATE supplier_identity_change_target SET state='APPLY_UNCERTAIN' WHERE id=? AND state='APPROVED'",target.get("id"));var receipt=transport.scheduledCooperation(scope,path+"/apply",key,mapper.createObjectNode().put("groupKey",id));accept(row,target,receipt);
    }else if(phase.equals("REJECTING")){
     if(Set.of("PREFLIGHT","READY").contains(target.get("state")))db.update("UPDATE supplier_identity_change_target SET state='CANCELLED' WHERE id=?",target.get("id"));
     else{var command=mapper.createObjectNode().put("originalHash",target.get("body_hash").toString()).put("reason","跨院申请已结束，撤销尚未生效的原身份变更申请");var receipt=transport.scheduledCooperation(scope,path+"/cancel",key,command);if(!key.equals(receipt.path("submissionKey").asText())||receipt.path("supplierId").asLong()!=scope.supplier()||!target.get("body_hash").equals(receipt.path("originalHash").asText())||!Set.of("CANCELLED","REJECTED").contains(receipt.path("status").asText()))throw conflict("院方撤销回执不一致");db.update("UPDATE supplier_identity_change_target SET state=?,receipt_json=?,last_error=NULL WHERE id=?",receipt.path("status").asText(),receipt.toString(),target.get("id"));}
    }
   }
   settle(id);
  }catch(BusinessException e){String message=e.getMessage();if(message.length()>500)message=message.substring(0,500);if(target!=null){String before=db.queryForObject("SELECT state FROM supplier_identity_change_target WHERE id=?",String.class,target.get("id"));db.update("UPDATE supplier_identity_change_target SET resume_state=?,state='BLOCKED',last_error=? WHERE id=? AND state NOT IN ('APPLIED','REJECTED','CANCELLED','EXCLUDED')",before,message,target.get("id"));}db.update("UPDATE supplier_identity_change SET last_error=?,blocked=1 WHERE id=?",message,id);}
  finally{db.update("UPDATE supplier_identity_change SET lease_token=NULL,lease_until=NULL,updated_at=CURRENT_TIMESTAMP(3) WHERE id=? AND lease_token=?",id,token);}
 }
 private void accept(Map<String,Object> group,Map<String,Object> target,JsonNode receipt){
  String state=receipt.path("status").asText();if(!receipt.path("accepted").asBoolean()||!target.get("request_key").equals(receipt.path("submissionKey").asText())||receipt.path("supplierId").asLong()!=((Number)target.get("remote_supplier_id")).longValue()||!parse(target.get("command_json")).equals(receipt.path("command"))||!Set.of("PENDING","APPROVED","REJECTED","APPLIED").contains(state))throw conflict("院方身份变更回执不一致，请核实原申请");
  if(state.equals("APPLIED")&&!"APPLYING".equals(group.get("phase")))throw conflict("尚未收齐全部医院通过结果，不能提前确认生效");
  if(state.equals("APPLIED")){var current=receipt.path("currentIdentity");var after=parse(group.get("after_json"));if(!current.path("name").asText().equals(after.path("name").asText())||!current.path("legalPerson").asText("").equals(after.path("legalPerson").asText())||!current.path("creditCode").asText().equalsIgnoreCase(parse(group.get("before_json")).path("creditCode").asText()))throw conflict("院方生效值与原审批不一致，不能更新MCP主档");}
  String old=target.get("state").toString();if((Set.of("APPROVED","APPLY_UNCERTAIN").contains(old)&&state.equals("PENDING"))||(old.equals("APPLIED")&&!state.equals("APPLIED")))throw conflict("院方回执不能回退已确认的审批或生效状态");
  db.update("UPDATE supplier_identity_change_target SET state=?,receipt_json=?,last_error=NULL,updated_at=CURRENT_TIMESTAMP(3) WHERE id=? AND state NOT IN ('APPLIED','REJECTED','CANCELLED','EXCLUDED')",state,receipt.toString(),target.get("id"));
 }
 private void settle(String id){tx.executeWithoutResult(status->{var row=internalGroup(id,true);var all=targets(id);String phase=row.get("phase").toString();
  if(phase.equals("DISCOVERING")&&all.stream().noneMatch(t->t.get("state").equals("PREFLIGHT"))){if(all.stream().allMatch(t->t.get("state").equals("EXCLUDED"))){transition(id,"REJECTED","没有当前有效的合作医院");}else transition(id,"VOTING","有效合作医院范围已冻结");}
  if(phase.equals("VOTING")){
   if(all.stream().anyMatch(t->t.get("state").equals("REJECTED"))){db.update("UPDATE supplier_identity_change SET closing_status='REJECTED' WHERE id=?",id);transition(id,"REJECTING","有院方驳回，结束其他未生效的申请");}
   else if(all.stream().allMatch(t->Set.of("APPROVED","EXCLUDED").contains(t.get("state"))))transition(id,"APPLYING","全部有效合作医院审批通过，开始逐院幂等生效");
  }
  if(phase.equals("REJECTING")&&all.stream().allMatch(t->Set.of("CANCELLED","REJECTED","EXCLUDED").contains(t.get("state"))))transition(id,Objects.toString(row.get("closing_status"),"REJECTED"),"原跨院申请已结束");
  if(phase.equals("APPLYING")&&all.stream().allMatch(t->Set.of("APPLIED","EXCLUDED").contains(t.get("state")))){
   long tenant=((Number)row.get("tenant_id")).longValue(),supplier=((Number)row.get("supplier_id")).longValue();var company=company(tenant,supplier,true);ObjectNode profile=identities.read(tenant,"supplier",supplier);var before=parse(row.get("before_json"));var after=parse(row.get("after_json"));
   for(var target:all){transport.verifyStoredCooperation(scope(row,target));var now=identities.read(tenant,"hospital",((Number)target.get("hospital_id")).longValue());var original=parse(target.get("hospital_json"));if(now.path("testInstitution").asBoolean()!=original.path("testInstitution").asBoolean()||!now.path("insuranceCode").asText("").equals(original.path("insuranceCode").asText("")))throw conflict("原医院身份已变化，请核实后恢复，不能按新身份套用旧审批");}
   if(!company.get("supplier_name").equals(before.path("name").asText())||!profile.path("creditCode").asText().equals(before.path("creditCode").asText())||!profile.path("legalPerson").asText("").equals(before.path("legalPerson").asText())){transition(id,"CONFLICT","MCP原企业身份已变化，保留审批记录，不覆盖新值");return;}
   if(!membershipKeys(mapper.valueToTree(members(tenant,supplier))).equals(membershipKeys(parse(row.get("membership_json"))))){transition(id,"CONFLICT","合作医院范围已变化，请重新核实审批范围");return;}
   db.update("UPDATE biz_supplier SET supplier_name=? WHERE tenant_id=? AND id=?",after.path("name").asText(),tenant,supplier);profile.put("legalPerson",after.path("legalPerson").asText());
   // 回写复用版本/历史接口；后台执行沿用已核实原申请人，不借用管理员登录。
   identities.applyApprovedSupplier(tenant,supplier,profile,row.get("created_by").toString(),id);transition(id,"APPLIED","全部有效合作医院已生效，MCP企业主档已更新");
  }
 });}
 private void transition(String id,String phase,String detail){db.update("UPDATE supplier_identity_change SET phase=?,last_error=NULL,blocked=0 WHERE id=?",phase,id);event(id,phase,"SYSTEM",detail);}
 private void event(String id,String action,String actor,String detail){db.update("INSERT INTO supplier_identity_change_event(request_id,action,actor,detail) VALUES(?,?,?,?)",id,action,actor,detail);}
 private DrugOperationJournal.Scope scope(Map<String,Object> group,Map<String,Object> target){return new DrugOperationJournal.Scope(((Number)group.get("tenant_id")).longValue(),target.get("instance_id").toString(),((Number)group.get("user_id")).longValue(),((Number)target.get("remote_supplier_id")).longValue(),target.get("client_id").toString(),target.get("api_base_url").toString());}
 private List<Map<String,Object>> targets(String id){return db.queryForList("SELECT * FROM supplier_identity_change_target WHERE request_id=? ORDER BY CASE WHEN state='READY' THEN 0 ELSE 1 END,updated_at,hospital_id",id);}
 private Map<String,Object> group(String id){return group(id,false);}
 private Map<String,Object> group(String id,boolean lock){var row=internalGroup(id,lock);if(((Number)row.get("tenant_id")).longValue()!=tid())throw error("IDENTITY_NOT_FOUND","身份变更申请不存在",HttpStatus.NOT_FOUND);return row;}
 private Map<String,Object> internalGroup(String id){return internalGroup(id,false);}
 private Map<String,Object> internalGroup(String id,boolean lock){var rows=db.queryForList("SELECT * FROM supplier_identity_change WHERE id=?"+(lock?" FOR UPDATE":""),id);if(rows.size()!=1)throw error("IDENTITY_NOT_FOUND","身份变更申请不存在",HttpStatus.NOT_FOUND);return rows.get(0);}
 private Object view(String id){var row=group(id);var all=targets(id);var value=new LinkedHashMap<String,Object>();for(String key:List.of("id","request_key","phase","last_error","created_at","updated_at"))value.put(key,row.get(key));value.put("before",parse(row.get("before_json")));value.put("after",parse(row.get("after_json")));value.put("reason",parse(row.get("request_json")).path("reason").asText());value.put("status",(Boolean.TRUE.equals(row.get("blocked"))||row.get("blocked") instanceof Number n&&n.intValue()==1||all.stream().anyMatch(t->"BLOCKED".equals(t.get("state"))))?"BLOCKED":row.get("phase"));
  value.put("hospitals",all.stream().map(t->{var h=new LinkedHashMap<String,Object>();for(String key:List.of("hospital_id","hospital_name","state","last_error"))h.put(key,t.get(key));if(t.get("receipt_json")!=null)h.put("receipt",parse(t.get("receipt_json")));return h;}).toList());value.put("events",db.queryForList("SELECT action,actor,detail,created_at FROM supplier_identity_change_event WHERE request_id=? ORDER BY id",id));return value;}
 private Set<String> membershipKeys(JsonNode rows){Set<String> keys=new HashSet<>();for(JsonNode h:rows)keys.add(h.path("hospitalId").asLong()+":"+h.path("instanceId").asText());return keys;}
 private String json(Object value){try{return mapper.writeValueAsString(value);}catch(Exception e){throw new IllegalStateException(e);}}
 private JsonNode parse(Object value){try{return mapper.readTree(value.toString());}catch(Exception e){throw new IllegalStateException("身份变更记录损坏",e);}}
 private BusinessException bad(String message){return error("IDENTITY_INVALID",message,HttpStatus.BAD_REQUEST);}
 private BusinessException conflict(String message){return error("IDENTITY_CONFLICT",message,HttpStatus.CONFLICT);}
 private BusinessException error(String code,String message,HttpStatus status){return new BusinessException(code,message,status);}
}
