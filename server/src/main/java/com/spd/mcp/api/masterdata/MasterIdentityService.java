package com.spd.mcp.api.masterdata;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.common.BusinessException;
import java.net.URI;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 官方医保编码和企业身份独立于内部主键；历史主档不猜测回填。 */
@Service
public class MasterIdentityService {
 private static final String CREDIT_CHARACTERS="0123456789ABCDEFGHJKLMNPQRTUWXY";
 private static final int[] CREDIT_WEIGHTS={1,3,9,27,19,26,16,17,20,29,25,13,8,24,10,30,28};
 private final JdbcTemplate db; private final ObjectMapper mapper; private final AuthContext auth;
 public MasterIdentityService(JdbcTemplate db,ObjectMapper mapper,AuthContext auth){this.db=db;this.mapper=mapper;this.auth=auth;}
 /** 所有公开主档写入口共用；正式机构按官方编码建档，旧关联编号保持稳定。 */
 public ObjectNode prepareWrite(long tenant,String kind,Long id,JsonNode body){
  if(body==null||!body.isObject())throw bad("主档资料必须为对象");
  JsonNode input=body.get("identity");if(input==null||!input.isObject())throw bad("请填写机构身份资料；正式机构必须填写官方机构编码");
  if(!input.path("revision").isIntegralNumber()||input.path("revision").asLong()<0)throw bad("请携带有效的资料版本");
  if(kind.equals("supplier")){
   ObjectNode company=((ObjectNode)input).deepCopy();
   company.remove(List.of("verificationStatus","verificationSource"));
   if(!company.path("testInstitution").asBoolean())company.remove("verificationNote");
   input=company;
  }
  ObjectNode identity=validate(kind,input);boolean test=identity.path("testInstitution").asBoolean();
  String official=identity.path(kind.equals("hospital")?"insuranceCode":"creditCode").asText("");
  if(test){
   if(!body.path("name").asText("").matches("(?is).*(测试|联调|test).*"))throw bad("测试机构名称须包含测试、联调或test标识");
   if(identity.path("verificationNote").asText("").trim().length()<10)throw bad("请填写至少10字的测试说明");
   if(!"UNVERIFIED".equals(identity.path("verificationStatus").asText()))throw bad("测试机构只能保持待核验状态");
  }else if(kind.equals("hospital")){
   if(!official.matches("H[0-9]{11}"))throw bad("请填写有效的医保机构编码（H加11位数字），不能使用内部编号代替");
  }else if(!validCreditCode(official))throw bad("请填写有效的18位统一社会信用代码，并核对校验位");
  ObjectNode normalized=((ObjectNode)body).deepCopy();identity.set("revision",input.get("revision"));normalized.set("identity",identity);
  if(id==null){
   String supplied=body.path("code").asText("").trim();
   if(!test&&!supplied.isBlank()&&!supplied.equalsIgnoreCase(official))throw bad("机构编码必须与官方身份编码一致");
   normalized.put("code",test?(supplied.isBlank()?"TEST-"+(kind.equals("hospital")?"H-":"S-")+UUID.randomUUID():supplied):official);
  }else{
   String table=kind.equals("hospital")?"biz_hospital":"biz_supplier",column=kind.equals("hospital")?"hospital_code":"supplier_code";
   var rows=db.queryForList("SELECT "+column+" AS code,"+(kind.equals("hospital")?"hospital_name":"supplier_name")+" AS name FROM "+table+" WHERE tenant_id=? AND id=? AND deleted=0 FOR UPDATE",tenant,id);
   if(rows.size()!=1)throw new BusinessException("MASTER_NOT_FOUND","机构主档不存在",HttpStatus.NOT_FOUND);
   ObjectNode old=read(tenant,kind,id);String oldCode=old.path(kind.equals("hospital")?"insuranceCode":"creditCode").asText("");
   boolean oldFormal=kind.equals("hospital")?oldCode.matches("H[0-9]{11}"):validCreditCode(oldCode);
   if(!old.path("testInstitution").asBoolean()&&oldFormal&&(test||!oldCode.equals(official)))throw bad("已有机构编码不能直接替换或改为测试机构，请单独办理机构身份变更");
   if(old.path("testInstitution").asBoolean()&&!test)throw bad("测试机构不能直接改为正式机构，请按官方编码单独新增");
   if(kind.equals("supplier")){
    Integer count=db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital WHERE tenant_id=? AND supplier_id=?",Integer.class,tenant,id);
    if(count!=null&&count>0&&(!Objects.toString(rows.get(0).get("name"),"").equals(body.path("name").asText("").trim())||!old.path("legalPerson").asText("").trim().equals(identity.path("legalPerson").asText("").trim())))
     throw new BusinessException("SUPPLIER_IDENTITY_APPROVAL_REQUIRED","已合作企业的名称、法定代表人变更须发起身份变更申请，全部有效合作医院通过后生效",HttpStatus.CONFLICT);
   }
   // 编号可能被旧系统单据引用；机构识别使用identity中的官方编码，禁止重新编号。
   normalized.put("code",rows.get(0).get("code").toString());
  }
  return normalized;
 }
 public static boolean validCreditCode(String code){
  if(!code.matches("[0-9ABCDEFGHJKLMNPQRTUWXY]{18}"))return false;
  int sum=0;for(int i=0;i<CREDIT_WEIGHTS.length;i++)sum+=CREDIT_CHARACTERS.indexOf(code.charAt(i))*CREDIT_WEIGHTS[i];
  return CREDIT_CHARACTERS.charAt((31-sum%31)%31)==code.charAt(17);
 }
 public ObjectNode read(long tenant,String kind,long id){
  var rows=db.queryForList("SELECT profile_json,revision,updated_at FROM master_identity WHERE tenant_id=? AND entity_kind=? AND entity_id=?",tenant,kind,id);
  ObjectNode value=mapper.createObjectNode();value.put("verificationStatus","UNVERIFIED");value.put("revision",0);
  if(!rows.isEmpty())try{value=(ObjectNode)mapper.readTree(rows.get(0).get("profile_json").toString());value.put("revision",((Number)rows.get(0).get("revision")).longValue());value.put("updatedAt",rows.get(0).get("updated_at").toString());}catch(Exception e){throw new IllegalStateException("主数据资料损坏",e);}
  return value;
 }
 /** 主档行锁覆盖首次建档与版本校验，避免并发创建覆盖。 */
 @Transactional public void save(long tenant,String kind,long id,JsonNode input){
  if(input==null||input.isNull())return;
  saveAs(tenant,kind,id,input,auth.currentUser().orElseThrow().username());
 }
 /** 仅协调器已保存全部院方生效凭据时允许后台补丁写入，仍走行锁、版本和历史。 */
 @Transactional public void applyApprovedSupplier(long tenant,long supplier,JsonNode input,String actor,String request){
  Integer authorized=db.queryForObject("""
   SELECT COUNT(*) FROM supplier_identity_change g JOIN sys_user u ON u.tenant_id=g.tenant_id AND u.id=g.user_id AND u.status=1 AND u.deleted=0
   WHERE g.id=? AND g.tenant_id=? AND g.supplier_id=? AND g.phase='APPLYING'
   AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0 JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id WHERE ur.user_id=u.id AND p.permission_code='drugs:submit')
   AND EXISTS(SELECT 1 FROM supplier_identity_change_target t WHERE t.request_id=g.id AND t.state='APPLIED')
   AND NOT EXISTS(SELECT 1 FROM supplier_identity_change_target t WHERE t.request_id=g.id AND t.state NOT IN ('APPLIED','EXCLUDED'))
   """,Integer.class,request,tenant,supplier);
  if(authorized==null||authorized!=1)throw new BusinessException("IDENTITY_APPLY_DENIED","跨院生效凭据或原申请人权限不可用，已暂停主档更新",HttpStatus.FORBIDDEN);
  saveAs(tenant,"supplier",supplier,input,actor);
 }
 private void saveAs(long tenant,String kind,long id,JsonNode input,String actor){
  if(input==null||input.isNull())return;
  String table=kind.equals("hospital")?"biz_hospital":"biz_supplier";
  if(db.queryForList("SELECT id FROM "+table+" WHERE tenant_id=? AND id=? AND deleted=0 FOR UPDATE",tenant,id).size()!=1)throw bad("主档不存在");
  ObjectNode next=validate(kind,input);ObjectNode old=read(tenant,kind,id);long revision=old.path("revision").asLong();
  // 上级医院必须同租户真实存在，并禁止自引用或形成院区循环。
  if(kind.equals("hospital")&&next.hasNonNull("parentHospitalId")){
   long parent=next.path("parentHospitalId").asLong();Set<Long> visited=new HashSet<>();visited.add(id);
   for(int depth=0;;depth++){
    if(depth>=100||!visited.add(parent))throw bad("医院上下级关系存在循环或层级过深");
    if(db.queryForList("SELECT id FROM biz_hospital WHERE tenant_id=? AND id=? AND deleted=0",tenant,parent).size()!=1)throw bad("上级医院不存在或不属于当前租户");
    JsonNode profile=read(tenant,kind,parent);if(!profile.hasNonNull("parentHospitalId"))break;parent=profile.path("parentHospitalId").asLong();
   }
  }
  if(!input.path("revision").isIntegralNumber()||input.path("revision").asLong()!=revision)throw new BusinessException("MASTER_VERSION_CONFLICT","资料已更新，请刷新后重新编辑",HttpStatus.CONFLICT);
  String key=kind.equals("hospital")?"insuranceCode":"creditCode";String official=next.path("testInstitution").asBoolean()?"":next.path(key).asText("");
  if("VERIFIED".equals(old.path("verificationStatus").asText())&&!old.path(key).asText().equals(official))throw bad("已核验的官方编码不能直接改写，请核实历史业务后办理身份变更");
  String json=next.toString();
  try{
   if(revision==0)db.update("INSERT INTO master_identity(tenant_id,entity_kind,entity_id,official_code,profile_json,revision,updated_by) VALUES(?,?,?,?,?,?,?)",tenant,kind,id,official.isEmpty()?null:official,json,1,actor);
   else db.update("UPDATE master_identity SET official_code=?,profile_json=?,revision=?,updated_by=? WHERE tenant_id=? AND entity_kind=? AND entity_id=?",official.isEmpty()?null:official,json,revision+1,actor,tenant,kind,id);
  }catch(org.springframework.dao.DuplicateKeyException e){throw new BusinessException("MASTER_CODE_EXISTS","该官方编码已被其他主档使用",HttpStatus.CONFLICT);}
  db.update("INSERT INTO master_identity_history(tenant_id,entity_kind,entity_id,revision,profile_json,changed_by) VALUES(?,?,?,?,?,?)",tenant,kind,id,revision+1,json,actor);
 }
 /** 仅手工核验的证据完整时可标记已核验，不假装调用国家开放接口。 */
 ObjectNode validate(String kind,JsonNode input){
  if(!input.isObject())throw bad("身份资料必须为对象");
  Set<String> allowed=kind.equals("hospital")?Set.of("insuranceCode","registrationNumber","creditCode","province","district","address","institutionType","parentHospitalId","testInstitution","verificationStatus","verificationSource","verificationNote","revision","updatedAt"):
   Set.of("creditCode","legalPerson","address","businessScope","deliveryRegion","testInstitution","verificationStatus","verificationSource","verificationNote","revision","updatedAt");
  ObjectNode next=mapper.createObjectNode();input.fields().forEachRemaining(e->{if(!allowed.contains(e.getKey()))throw bad("不支持的主数据字段："+e.getKey());if(!Set.of("revision","updatedAt").contains(e.getKey()))next.set(e.getKey(),e.getValue());});
  for(String code:List.of("insuranceCode","registrationNumber","creditCode"))if(next.hasNonNull(code)){if(!next.get(code).isTextual())throw bad("编码须为文本");String value=next.get(code).asText().trim().toUpperCase(Locale.ROOT);if(value.length()>64||(!value.isEmpty()&&!value.matches("[A-Z0-9-]+")))throw bad("编码格式不正确");next.put(code,value);}
  for(var it=next.fields();it.hasNext();){var e=it.next();if(Set.of("parentHospitalId","testInstitution").contains(e.getKey()))continue;if(!e.getValue().isNull()&&(!e.getValue().isTextual()||e.getValue().asText().length()>500))throw bad("资料字段须为不超过500字的文本");}
  if(next.has("testInstitution")&&!next.get("testInstitution").isBoolean())throw bad("测试机构标记无效");
  if(next.path("testInstitution").asBoolean()&&!next.path("insuranceCode").asText("").isBlank())throw bad("联调医院不能填写虚构的官方医保机构编码");
  if(next.hasNonNull("parentHospitalId")&&(!next.get("parentHospitalId").isIntegralNumber()||next.get("parentHospitalId").asLong()<1))throw bad("上级医院标识无效");
  String state=next.path("verificationStatus").asText("UNVERIFIED");if(!Set.of("UNVERIFIED","VERIFIED","FAILED").contains(state))throw bad("核验状态无效");next.put("verificationStatus",state);
  if("VERIFIED".equals(state)){
   if(next.path(kind.equals("hospital")?"insuranceCode":"creditCode").asText("").isBlank()||(kind.equals("hospital")&&next.path("verificationNote").asText("").trim().length()<10))throw bad("请填写官方编码和至少10字的核验依据");
   try{URI source=URI.create(next.path("verificationSource").asText());String host=source.getHost();if(!"https".equals(source.getScheme())||host==null||!(host.endsWith(".gov.cn")||host.equals("gsxt.gov.cn"))||source.getUserInfo()!=null)throw bad("请填写政府官网核验链接");}catch(IllegalArgumentException e){throw bad("核验链接无效");}
   if(next.path("testInstitution").asBoolean())throw bad("测试机构不能标记为官方已核验");
  }
  return next;
 }
 private BusinessException bad(String text){return new BusinessException("MASTER_IDENTITY_INVALID",text);}
}
