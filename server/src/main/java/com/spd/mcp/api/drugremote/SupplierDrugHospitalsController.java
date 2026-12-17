package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.common.*;
import com.spd.mcp.api.tenant.TenantContext;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

/** 多院目录入口不授予管理员冒用供应商身份的权限。 */
@RestController
@RequestMapping("/api/suppliers/{supplierId}/drug-hospitals")
public class SupplierDrugHospitalsController {
  private final JdbcTemplate db; private final AuthContext auth; private final TenantContext tenant;
  public SupplierDrugHospitalsController(JdbcTemplate db,AuthContext auth,TenantContext tenant){this.db=db;this.auth=auth;this.tenant=tenant;}
  @GetMapping public Object list(@PathVariable long supplierId){
    var user=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));
    long tid=tenant.currentTenantId();boolean manage=user.permissions().contains("integration:manage");
    if(!manage&&!user.permissions().contains("drugs:read"))throw denied();
    Integer owned=db.queryForObject("""
      SELECT COUNT(*) FROM biz_supplier s WHERE s.tenant_id=? AND s.id=? AND s.deleted=0
        AND (? OR EXISTS(SELECT 1 FROM spd_drug_supplier_mapping sm
          JOIN spd_drug_subject_binding b ON b.tenant_id=sm.tenant_id AND b.instance_id=sm.instance_id AND b.supplier_id=sm.remote_supplier_id
          JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
          WHERE sm.tenant_id=s.tenant_id AND sm.local_supplier_id=s.id AND u.username=? AND u.deleted=0 AND u.status=1 AND b.enabled=1))
      """,Integer.class,tid,supplierId,manage,user.username());
    if(owned==null||owned!=1)throw denied();
    return ApiResponse.success(db.queryForList("""
      SELECT h.id AS hospitalId,h.hospital_code AS hospitalCode,h.hospital_name AS hospitalName,
        hm.instance_id AS instanceId,sm.remote_supplier_id AS remoteSupplierId,
        (h.status=1 AND i.enabled=1 AND c.enabled=1 AND EXISTS(SELECT 1 FROM spd_drug_subject_binding b
          JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
          WHERE b.tenant_id=sm.tenant_id AND b.instance_id=sm.instance_id AND b.supplier_id=sm.remote_supplier_id
            AND b.enabled=1 AND u.username=? AND u.deleted=0 AND u.status=1)) AS canRead
      FROM biz_supplier_hospital sh JOIN biz_hospital h ON h.tenant_id=sh.tenant_id AND h.id=sh.hospital_id AND h.deleted=0
      LEFT JOIN spd_drug_hospital_mapping hm ON hm.tenant_id=h.tenant_id AND hm.hospital_id=h.id
      LEFT JOIN spd_drug_supplier_mapping sm ON sm.tenant_id=hm.tenant_id AND sm.instance_id=hm.instance_id AND sm.local_supplier_id=sh.supplier_id
      LEFT JOIN spd_instance i ON i.tenant_id=hm.tenant_id AND i.id=hm.instance_id
      LEFT JOIN spd_drug_access_config c ON c.tenant_id=hm.tenant_id AND c.instance_id=hm.instance_id
      WHERE sh.tenant_id=? AND sh.supplier_id=? ORDER BY h.hospital_name,h.id
      """,user.username(),tid,supplierId));
  }
  private BusinessException denied(){return new BusinessException("SUPPLIER_CATALOG_DENIED","无权维护该供应商的医院目录",HttpStatus.FORBIDDEN);}
}
