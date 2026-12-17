package com.spd.mcp.api.masterdata;

import com.fasterxml.jackson.databind.*;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.*;
import com.spd.mcp.api.hospital.*;
import com.spd.mcp.api.supplier.*;
import com.spd.mcp.api.tenant.TenantContext;
import java.util.*;
import java.nio.charset.StandardCharsets;
import org.springframework.http.ResponseEntity;
import org.springframework.http.ContentDisposition;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** 主档与身份资料同事务保存；合作申请不借此接口修改正式准入状态。 */
@RestController @RequestMapping("/api/master-data")
public class MasterDataController {
 private final HospitalService hospitals;private final SupplierService suppliers;private final MasterIdentityService identities;
 private final TenantContext tenant;private final AuthContext auth;private final JdbcTemplate db;private final ObjectMapper mapper;private final jakarta.validation.Validator validator;
 public MasterDataController(HospitalService hospitals,SupplierService suppliers,MasterIdentityService identities,TenantContext tenant,AuthContext auth,JdbcTemplate db,ObjectMapper mapper,jakarta.validation.Validator validator){this.hospitals=hospitals;this.suppliers=suppliers;this.identities=identities;this.tenant=tenant;this.auth=auth;this.db=db;this.mapper=mapper;this.validator=validator;}
 private boolean admin(){return MasterAccessPolicy.allowed(db,tenant.currentTenantId(),auth.currentUser().orElseThrow(),"integration:manage");}
 private Set<Long> ownSuppliers(){Set<Long> owned=new HashSet<>(db.queryForList("""
  SELECT DISTINCT m.local_supplier_id FROM spd_drug_supplier_mapping m JOIN spd_drug_subject_binding b
   ON b.tenant_id=m.tenant_id AND b.instance_id=m.instance_id AND b.supplier_id=m.remote_supplier_id
   JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
   WHERE m.tenant_id=? AND u.username=? AND u.deleted=0 AND u.status=1 AND b.enabled=1
  """,Long.class,tenant.currentTenantId(),auth.currentUser().orElseThrow().username()));
  owned.addAll(db.queryForList("SELECT supplier_id FROM sys_user WHERE tenant_id=? AND username=? AND status=1 AND deleted=0 AND supplier_id IS NOT NULL",Long.class,tenant.currentTenantId(),auth.currentUser().orElseThrow().username()));
  // 历史错误绑定也不能扩大可见范围；管理员可检查主档，但提交仍校验单企业身份。
  if(!admin()&&owned.size()>1)throw new BusinessException("SUPPLIER_ACCOUNT_CONFLICT","当前账号存在多个企业身份，请管理员核对后再访问",HttpStatus.CONFLICT);
  return owned;}
 @GetMapping("/suppliers") public Object suppliers(){var own=ownSuppliers();return ApiResponse.success(suppliers.findAll().stream().filter(s->admin()||own.contains(s.id())).map(s->enrich("supplier",s.id(),s)).toList());}
 @GetMapping("/hospitals") public Object hospitals(){var own=ownSuppliers();Set<Long> visible=admin()?Set.of():new HashSet<>(db.queryForList("""
  SELECT DISTINCT hm.hospital_id FROM spd_drug_hospital_mapping hm JOIN spd_drug_subject_binding b ON b.tenant_id=hm.tenant_id AND b.instance_id=hm.instance_id
  JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id WHERE hm.tenant_id=? AND u.username=? AND u.deleted=0 AND u.status=1 AND b.enabled=1
  """,Long.class,tenant.currentTenantId(),auth.currentUser().orElseThrow().username()));return ApiResponse.success(hospitals.findAll().stream().filter(h->admin()||visible.contains(h.id())).map(h->enrich("hospital",h.id(),h)).toList());}
 private Map<String,Object> enrich(String kind,long id,Object value){Map<String,Object> row=mapper.convertValue(value,new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>(){});row.put("identity",identities.read(tenant.currentTenantId(),kind,id));if(kind.equals("supplier")){
  int hospitalCount=db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital WHERE tenant_id=? AND supplier_id=?",Integer.class,tenant.currentTenantId(),id);
  row.put("identityLocked",hospitalCount>0);
  row.put("hospitalCount",hospitalCount);
  row.put("userCount",db.queryForObject("SELECT COUNT(*) FROM sys_user WHERE tenant_id=? AND supplier_id=? AND deleted=0",Integer.class,tenant.currentTenantId(),id));
 }return row;}
 public void requireAdmin(){if(!admin())throw new BusinessException("MASTER_MANAGE_DENIED","正式医院和企业主档由接入管理员维护",HttpStatus.FORBIDDEN);}
 private <T>T parse(JsonNode body,Class<T> type){try{var copy=body.deepCopy();((com.fasterxml.jackson.databind.node.ObjectNode)copy).remove("identity");T value=mapper.treeToValue(copy,type);return value;}catch(Exception e){throw new BusinessException("MASTER_DATA_INVALID","主档字段格式无效");}}
 /** 可申请医院仅来自本人双端身份绑定；尚未合作也能申请，不以合作关系作为前置条件。 */
 @GetMapping("/suppliers/{id}/cooperation-targets") public Object targets(@PathVariable long id){
  boolean administrator=admin();
  if(!administrator&&!ownSuppliers().contains(id))throw new BusinessException("SUPPLIER_ACCESS_DENIED","无权查看其他供应商的合作申请",HttpStatus.FORBIDDEN);
  return ApiResponse.success(db.queryForList("""
   SELECT DISTINCT h.id AS hospitalId,h.hospital_name AS hospitalName,h.hospital_code AS hospitalCode,hm.instance_id AS instanceId,
    EXISTS(SELECT 1 FROM biz_supplier_hospital sh WHERE sh.tenant_id=h.tenant_id AND sh.hospital_id=h.id AND sh.supplier_id=sm.local_supplier_id) AS cooperating
   FROM spd_drug_hospital_mapping hm JOIN biz_hospital h ON h.tenant_id=hm.tenant_id AND h.id=hm.hospital_id AND h.deleted=0 AND h.status=1
   JOIN spd_drug_supplier_mapping sm ON sm.tenant_id=hm.tenant_id AND sm.instance_id=hm.instance_id
   JOIN spd_drug_subject_binding b ON b.tenant_id=sm.tenant_id AND b.instance_id=sm.instance_id AND b.supplier_id=sm.remote_supplier_id AND b.enabled=1
   JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id AND u.deleted=0 AND u.status=1
   WHERE hm.tenant_id=? AND sm.local_supplier_id=? AND (u.username=? OR (? AND u.supplier_id=sm.local_supplier_id)) ORDER BY h.hospital_name,h.id
   """,tenant.currentTenantId(),id,auth.currentUser().orElseThrow().username(),administrator));
 }
 private void requireSupplierView(long id) {
  if(!admin() && !ownSuppliers().contains(id))
   throw new BusinessException("SUPPLIER_ACCESS_DENIED","无权查看该供应商",HttpStatus.FORBIDDEN);
 }
 @GetMapping("/suppliers/{id}/members")
 public Object members(@PathVariable long id) {
  requireSupplierView(id);
  return ApiResponse.success(db.queryForList("SELECT real_name AS name,username FROM sys_user WHERE tenant_id=? AND supplier_id=? AND deleted=0 ORDER BY real_name,id",tenant.currentTenantId(),id));
 }
 @GetMapping("/suppliers/{id}/partners")
 public Object partners(@PathVariable long id) {
  requireSupplierView(id);
  return ApiResponse.success(db.queryForList("""
    SELECT h.id,h.hospital_name AS name FROM biz_supplier_hospital sh
    JOIN biz_hospital h ON h.tenant_id=sh.tenant_id AND h.id=sh.hospital_id
    WHERE sh.tenant_id=? AND sh.supplier_id=? ORDER BY h.hospital_name,h.id
    """,tenant.currentTenantId(),id));
 }
 @GetMapping("/suppliers/{id}/details")
 public Object supplierDetails(@PathVariable long id) {
  requireSupplierView(id);
  long tid=tenant.currentTenantId();
  var contacts=db.queryForList("""
   SELECT real_name AS name,phone FROM sys_user WHERE tenant_id=? AND supplier_id=? AND deleted=0
   UNION SELECT contact_name AS name,contact_phone AS phone FROM biz_supplier
   WHERE tenant_id=? AND id=? AND deleted=0 AND (COALESCE(contact_name,'')<>'' OR COALESCE(contact_phone,'')<>'')
   ORDER BY name
   """,tid,id,tid,id);
  var files=db.queryForList("SELECT file_name FROM supplier_agreement WHERE tenant_id=? AND supplier_id=?",String.class,tid,id);
  return ApiResponse.success(Map.of("contacts",contacts,"agreementName",files.stream().findFirst().orElse("")));
 }
 @GetMapping("/suppliers/{id}/agreement")
 public ResponseEntity<byte[]> agreement(@PathVariable long id) {
  requireSupplierView(id);
  return db.query("SELECT file_name,content FROM supplier_agreement WHERE tenant_id=? AND supplier_id=?",
    (rs,n)->ResponseEntity.ok().header("Content-Type","application/pdf")
      .header("Content-Disposition",ContentDisposition.attachment().filename(rs.getString(1),StandardCharsets.UTF_8).build().toString())
      .header("Cache-Control","private, no-store").body(rs.getBytes(2)),tenant.currentTenantId(),id)
    .stream().findFirst().orElseThrow(()->new BusinessException("NO_AGREEMENT","尚未上传供应协议",HttpStatus.NOT_FOUND));
 }
 @PostMapping("/suppliers/import") @Transactional
 public Object importSuppliers(@RequestBody List<JsonNode> profiles) {
  requireAdmin();
  if(profiles.isEmpty()||profiles.size()>200)throw new BusinessException("INVALID_BATCH","每次导入 1 至 200 家供应商");
  for(JsonNode profile:profiles)createSupplier(profile);
  return ApiResponse.success(profiles.size());
 }
 @GetMapping("/hospitals/{id}/suppliers") public Object cooperatingSuppliers(@PathVariable long id){var own=ownSuppliers();return ApiResponse.success(db.queryForList("SELECT s.id,s.supplier_name AS name,s.supplier_code AS code FROM biz_supplier_hospital sh JOIN biz_supplier s ON s.tenant_id=sh.tenant_id AND s.id=sh.supplier_id AND s.deleted=0 WHERE sh.tenant_id=? AND sh.hospital_id=? ORDER BY s.id",tenant.currentTenantId(),id).stream().filter(row->admin()||own.contains(((Number)row.get("id")).longValue())).map(row->{row.put("identity",identities.read(tenant.currentTenantId(),"supplier",((Number)row.get("id")).longValue()));return row;}).toList());}
 private <T>T valid(T value){var errors=validator.validate(value);if(!errors.isEmpty())throw new BusinessException("MASTER_DATA_INVALID",errors.iterator().next().getMessage());return value;}
 @PostMapping("/hospitals") @Transactional public Object createHospital(@RequestBody JsonNode body){requireAdmin();var normalized=identities.prepareWrite(tenant.currentTenantId(),"hospital",null,body);var h=hospitals.create(valid(parse(normalized,HospitalRequest.class)));identities.save(tenant.currentTenantId(),"hospital",h.id(),normalized.get("identity"));return ApiResponse.success(enrich("hospital",h.id(),h));}
 @PutMapping("/hospitals/{id}") @Transactional public Object updateHospital(@PathVariable long id,@RequestBody JsonNode body){requireAdmin();var normalized=identities.prepareWrite(tenant.currentTenantId(),"hospital",id,body);var h=hospitals.update(id,valid(parse(normalized,HospitalRequest.class)));identities.save(tenant.currentTenantId(),"hospital",id,normalized.get("identity"));return ApiResponse.success(enrich("hospital",id,h));}
 @PostMapping("/suppliers") @Transactional public Object createSupplier(@RequestBody JsonNode body){requireAdmin();var normalized=identities.prepareWrite(tenant.currentTenantId(),"supplier",null,body);var s=suppliers.create(valid(parse(normalized,SupplierRequest.class)));identities.save(tenant.currentTenantId(),"supplier",s.id(),normalized.get("identity"));return ApiResponse.success(enrich("supplier",s.id(),s));}
 @PutMapping("/suppliers/{id}") @Transactional public Object updateSupplier(@PathVariable long id,@RequestBody JsonNode body){requireAdmin();var normalized=identities.prepareWrite(tenant.currentTenantId(),"supplier",id,body);var s=suppliers.update(id,valid(parse(normalized,SupplierRequest.class)));identities.save(tenant.currentTenantId(),"supplier",id,normalized.get("identity"));return ApiResponse.success(enrich("supplier",id,s));}
 @GetMapping("/{kind}/{id}/identity-history") public Object history(@PathVariable String kind,@PathVariable long id){requireAdmin();if(!Set.of("hospital","supplier").contains(kind))throw new BusinessException("MASTER_KIND_INVALID","主档类型无效");return ApiResponse.success(db.queryForList("SELECT revision,profile_json AS profile,changed_by AS changedBy,created_at AS createdAt FROM master_identity_history WHERE tenant_id=? AND entity_kind=? AND entity_id=? ORDER BY revision DESC LIMIT 100",tenant.currentTenantId(),kind,id));}
}
