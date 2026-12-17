package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.common.BusinessException;
import java.util.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 医院、供应商主数据映射；远端逐用户授权仍独立生效。 */
@Service
public class DrugMasterLinks {
  private final JdbcTemplate db;
  private final AuthContext auth;
  public DrugMasterLinks(JdbcTemplate db, AuthContext auth) { this.db=db; this.auth=auth; }

  // 兼容尚未配置映射的旧实例；一旦建立映射，停用或删除医院即关闭所有药品访问路径。
  static final String ACTIVE_HOSPITAL = """
      AND NOT EXISTS (SELECT 1 FROM spd_drug_hospital_mapping hm
        LEFT JOIN biz_hospital h ON h.tenant_id=hm.tenant_id AND h.id=hm.hospital_id
        WHERE hm.tenant_id=i.tenant_id AND hm.instance_id=i.id
        AND (h.id IS NULL OR h.deleted<>0 OR h.status<>1))
      """;

  public Map<String,Object> read(long tenant, String instance) {
    var hospital=db.queryForList("""
        SELECT h.id,h.hospital_code AS code,h.hospital_name AS name,h.status,h.deleted,
          m.created_by AS createdBy,m.created_at AS createdAt
        FROM spd_drug_hospital_mapping m LEFT JOIN biz_hospital h
          ON h.tenant_id=m.tenant_id AND h.id=m.hospital_id
        WHERE m.tenant_id=? AND m.instance_id=?
        """,tenant,instance);
    var suppliers=db.queryForList("""
        SELECT m.local_supplier_id AS localSupplierId,m.remote_supplier_id AS remoteSupplierId,
          s.supplier_name AS name,s.supplier_code AS code,s.status,s.deleted,
          m.created_by AS createdBy,m.created_at AS createdAt
        FROM spd_drug_supplier_mapping m LEFT JOIN biz_supplier s
          ON s.tenant_id=m.tenant_id AND s.id=m.local_supplier_id
        WHERE m.tenant_id=? AND m.instance_id=? ORDER BY m.local_supplier_id
        """,tenant,instance);
    var accounts=db.queryForList("""
        SELECT u.id,u.username,b.supplier_id AS remoteSupplierId,b.enabled,
          m.local_supplier_id AS localSupplierId,s.supplier_name AS supplierName
        FROM spd_drug_subject_binding b JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
        LEFT JOIN spd_drug_supplier_mapping m ON m.tenant_id=b.tenant_id AND m.instance_id=b.instance_id
          AND m.remote_supplier_id=b.supplier_id
        LEFT JOIN biz_supplier s ON s.tenant_id=m.tenant_id AND s.id=m.local_supplier_id
        WHERE b.tenant_id=? AND b.instance_id=? AND u.deleted=0 ORDER BY u.username
        """,tenant,instance);
    Map<String,Object> result=new LinkedHashMap<>();
    result.put("hospital",hospital.isEmpty()?null:hospital.get(0)); result.put("suppliers",suppliers);
    result.put("accounts",accounts);
    result.put("hospitalOptions",db.queryForList("""
        SELECT id,hospital_code AS code,hospital_name AS name FROM biz_hospital
        WHERE tenant_id=? AND deleted=0 AND status=1 ORDER BY id
        """,tenant));
    result.put("supplierOptions",db.queryForList("""
        SELECT id,supplier_code AS code,supplier_name AS name FROM biz_supplier
        WHERE tenant_id=? AND deleted=0 AND status=1 ORDER BY id
        """,tenant));
    return result;
  }

  @Transactional
  public Map<String,Object> save(long tenant, String instance, long hospital, long localSupplier, long remoteSupplier) {
    // 锁定实例，防止同一实例的并发配置把供应商身份相互覆盖。
    lockInstance(tenant,instance);
    requireActive("biz_hospital",tenant,hospital,"医院");
    requireActive("biz_supplier",tenant,localSupplier,"供应商");
    var hospitals=db.queryForList("SELECT hospital_id FROM spd_drug_hospital_mapping WHERE tenant_id=? AND instance_id=?",tenant,instance);
    if(!hospitals.isEmpty() && ((Number)hospitals.get(0).get("hospital_id")).longValue()!=hospital)
      throw conflict("该实例已关联其他医院，请先核对历史业务，不能直接改绑");
    var suppliers=db.queryForList("""
        SELECT local_supplier_id,remote_supplier_id FROM spd_drug_supplier_mapping
        WHERE tenant_id=? AND instance_id=? AND (local_supplier_id=? OR remote_supplier_id=?)
        """,tenant,instance,localSupplier,remoteSupplier);
    if(suppliers.stream().anyMatch(s -> ((Number)s.get("local_supplier_id")).longValue()!=localSupplier
        || ((Number)s.get("remote_supplier_id")).longValue()!=remoteSupplier))
      throw conflict("供应商已存在不同的编码映射，不能直接覆盖");
    var boundUsers=db.queryForList("SELECT user_id FROM spd_drug_subject_binding WHERE tenant_id=? AND instance_id=? AND supplier_id=? AND enabled=1 ORDER BY user_id",Long.class,tenant,instance,remoteSupplier);
    for(long user:boundUsers){db.queryForList("SELECT id FROM sys_user WHERE tenant_id=? AND id=? FOR UPDATE",tenant,user);new SupplierIdentityGuard(db).requireCompany(tenant,user,localSupplier);}
    String actor=auth.currentUser().orElseThrow(() -> new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED)).username();
    try {
      if(hospitals.isEmpty())db.update("""
          INSERT INTO spd_drug_hospital_mapping(tenant_id,instance_id,hospital_id,created_by) VALUES(?,?,?,?)
          """,tenant,instance,hospital,actor);
      if(suppliers.isEmpty())db.update("""
          INSERT INTO spd_drug_supplier_mapping(tenant_id,instance_id,local_supplier_id,remote_supplier_id,created_by)
          VALUES(?,?,?,?,?)
          """,tenant,instance,localSupplier,remoteSupplier,actor);
      SupplierAccountBindings.inherit(db,tenant,localSupplier,instance,null);
      // 身份映射不替代院方合作审批，也不删除既有医院关系。
      // 新身份映射不自动建立合作；既有关系保留，新增关系须回查院方审批通过结果。
    } catch(DuplicateKeyException e) { throw conflict("该医院或供应商已关联其他实例，请刷新后核对"); }
    return read(tenant,instance);
  }

  @Transactional
  public Map<String,Object> unlinkSupplier(long tenant,String instance,long supplier,long expectedRemote) {
    lockInstance(tenant,instance);
    db.queryForList("SELECT id FROM biz_supplier WHERE tenant_id=? AND id=? FOR UPDATE",tenant,supplier);
    var mapping=db.queryForList("""
        SELECT remote_supplier_id FROM spd_drug_supplier_mapping
        WHERE tenant_id=? AND instance_id=? AND local_supplier_id=? FOR UPDATE
        """,Long.class,tenant,instance,supplier);
    if(mapping.size()!=1||mapping.get(0)!=expectedRemote)throw conflict("供应商关联已变化，请刷新后再解除");
    if(db.queryForObject("""
        SELECT COUNT(*) FROM supplier_cooperation_request
        WHERE tenant_id=? AND instance_id=? AND local_supplier_id=? AND status IN ('PENDING','RESULT_UNCERTAIN')
        """,Integer.class,tenant,instance,supplier)>0 || db.queryForObject("""
        SELECT COUNT(*) FROM supplier_identity_change
        WHERE tenant_id=? AND supplier_id=? AND phase IN ('DISCOVERING','VOTING','APPLYING','REJECTING')
        """,Integer.class,tenant,supplier)>0)
      throw conflict("企业有待审或待核实的申请，请先处理再解除关联");
    db.update("UPDATE spd_drug_subject_binding SET enabled=0 WHERE tenant_id=? AND instance_id=? AND supplier_id=?",
      tenant,instance,expectedRemote);
    db.update("DELETE FROM spd_drug_supplier_mapping WHERE tenant_id=? AND instance_id=? AND local_supplier_id=? AND remote_supplier_id=?",
      tenant,instance,supplier,expectedRemote);
    return read(tenant,instance);
  }

  @Transactional
  public Map<String,Object> unlinkHospital(long tenant,String instance,long expectedHospital) {
    lockInstance(tenant,instance);
    var mapping=db.queryForList("SELECT hospital_id FROM spd_drug_hospital_mapping WHERE tenant_id=? AND instance_id=? FOR UPDATE",
      Long.class,tenant,instance);
    if(mapping.size()!=1||mapping.get(0)!=expectedHospital)throw conflict("医院关联已变化，请刷新后再解除");
    if(db.queryForObject("SELECT COUNT(*) FROM spd_drug_supplier_mapping WHERE tenant_id=? AND instance_id=?",Integer.class,tenant,instance)>0)
      throw conflict("请先解除本实例下的供应商关联");
    db.update("UPDATE spd_drug_access_config SET enabled=0 WHERE tenant_id=? AND instance_id=?",tenant,instance);
    db.update("UPDATE spd_drug_subject_binding SET enabled=0 WHERE tenant_id=? AND instance_id=?",tenant,instance);
    db.update("DELETE FROM spd_drug_hospital_mapping WHERE tenant_id=? AND instance_id=? AND hospital_id=?",tenant,instance,expectedHospital);
    return read(tenant,instance);
  }

  private void lockInstance(long tenant,String instance) {
    if(db.queryForList("SELECT id FROM spd_instance WHERE tenant_id=? AND id=? FOR UPDATE",tenant,instance).size()!=1)
      throw new BusinessException("INSTANCE_NOT_FOUND","医院实例不存在",HttpStatus.NOT_FOUND);
  }

  private void requireActive(String table,long tenant,long id,String label) {
    // table 仅来自上面两个固定调用，不接受请求输入。
    var rows=db.queryForList("SELECT id FROM "+table+" WHERE tenant_id=? AND id=? AND deleted=0 AND status=1 FOR UPDATE",tenant,id);
    if(rows.size()!=1)throw new BusinessException("DRUG_MASTER_INVALID","当前租户中不存在有效的"+label,HttpStatus.BAD_REQUEST);
  }
  private BusinessException conflict(String message) { return new BusinessException("DRUG_MASTER_CONFLICT",message,HttpStatus.CONFLICT); }
}
