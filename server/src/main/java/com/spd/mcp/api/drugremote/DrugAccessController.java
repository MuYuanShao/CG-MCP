package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.integration.IntegrationRepository;
import com.spd.mcp.api.tenant.TenantContext;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

/** 药品远程接入配置；凭证只保存环境变量名，不向浏览器返回密钥。 */
@RestController
@RequestMapping("/api/spd-instances/{instanceId}")
@RequirePermission("integration:manage")
public class DrugAccessController {
  private final JdbcTemplate db;
  private final IntegrationRepository instances;
  private final TenantContext tenant;
  private final String allowedBases;

  public DrugAccessController(JdbcTemplate db, IntegrationRepository instances, TenantContext tenant,
      @Value("${" + DrugApiAddress.PROPERTY + ":" + DrugApiAddress.DEFAULT_BASES + "}") String allowedBases) {
    this.db = db;
    this.instances = instances;
    this.tenant = tenant;
    this.allowedBases = allowedBases;
  }

  public record AccessConfig(@NotBlank @Size(max=500) String apiBaseUrl,
      @NotBlank @Size(max=100) String clientId,
      @NotBlank @Pattern(regexp="SPD_DRUG_[A-Z0-9_]+") @Size(max=100) String secretEnv,
      boolean enabled) {}
  public record SubjectBinding(@Positive long supplierId, boolean enabled) {}

  /** 按租户查实例，防止管理员配置其他租户的接入。 */
  private long authorize(String instanceId) {
    long tenantId = tenant.currentTenantId();
    instances.instance(tenantId, instanceId, false);
    return tenantId;
  }

  @GetMapping("/drug-access-config")
  public Object config(@PathVariable String instanceId) {
    long tenantId = authorize(instanceId);
    return ApiResponse.success(db.query("SELECT * FROM spd_drug_access_config WHERE tenant_id=? AND instance_id=?",
        (rs,n) -> new AccessConfig(rs.getString("api_base_url"), rs.getString("client_id"),
            rs.getString("secret_env"), rs.getBoolean("enabled")), tenantId, instanceId)
        .stream().findFirst().orElse(null));
  }

  /** 只提供当前租户的真实用户供管理员绑定，不返回密码或会话字段。 */
  @GetMapping("/drug-access-users")
  public Object users(@PathVariable String instanceId) {
    long tenantId = authorize(instanceId);
    return ApiResponse.success(db.queryForList("""
        SELECT id,username,real_name AS realName,status FROM sys_user
        WHERE tenant_id=? AND deleted=0 ORDER BY username,id
        """, tenantId));
  }

  @PutMapping("/drug-access-config")
  public Object saveConfig(@PathVariable String instanceId, @Valid @RequestBody AccessConfig request) {
    long tenantId = authorize(instanceId);
    String base = DrugApiAddress.requireAllowed(request.apiBaseUrl().replaceAll("/+$", ""), allowedBases);
    db.update("""
        INSERT INTO spd_drug_access_config(tenant_id,instance_id,api_base_url,client_id,secret_env,enabled)
        VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE api_base_url=VALUES(api_base_url),
        client_id=VALUES(client_id),secret_env=VALUES(secret_env),enabled=VALUES(enabled)
        """, tenantId, instanceId, base, request.clientId(), request.secretEnv(), request.enabled());
    return config(instanceId);
  }

  @GetMapping("/subject-bindings/{userId}")
  public Object binding(@PathVariable String instanceId, @PathVariable long userId) {
    long tenantId = authorize(instanceId);
    return ApiResponse.success(db.query("""
        SELECT supplier_id,enabled FROM spd_drug_subject_binding
        WHERE tenant_id=? AND instance_id=? AND user_id=?
        """, (rs,n) -> new SubjectBinding(rs.getLong(1), rs.getBoolean(2)), tenantId, instanceId, userId)
        .stream().findFirst().orElse(null));
  }

  @org.springframework.transaction.annotation.Transactional
  @PutMapping("/subject-bindings/{userId}")
  public Object saveBinding(@PathVariable String instanceId, @PathVariable long userId,
      @Valid @RequestBody SubjectBinding request) {
    long tenantId = authorize(instanceId);
    Integer count = db.queryForObject("SELECT COUNT(*) FROM sys_user WHERE tenant_id=? AND id=? AND deleted=0",
        Integer.class, tenantId, userId);
    if (count == null || count != 1) {
      throw new BusinessException("DRUG_USER_NOT_FOUND", "当前租户中不存在该用户", HttpStatus.NOT_FOUND);
    }
    // 锁账号并确认跨医院企业一致，不能用不同SPD名单绕过单企业身份约定。
    db.queryForList("SELECT id FROM sys_user WHERE tenant_id=? AND id=? FOR UPDATE",tenantId,userId);
    if(request.enabled()){
      var local=db.queryForList("SELECT local_supplier_id FROM spd_drug_supplier_mapping WHERE tenant_id=? AND instance_id=? AND remote_supplier_id=?",Long.class,tenantId,instanceId,request.supplierId());
      if(local.size()!=1)throw new BusinessException("SUPPLIER_MAPPING_REQUIRED","请先配置本院的供应商主数据映射，再启用账号绑定");
      new SupplierIdentityGuard(db).requireCompany(tenantId,userId,local.get(0));
    }
    db.update("""
        INSERT INTO spd_drug_subject_binding(tenant_id,instance_id,user_id,supplier_id,enabled)
        VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE supplier_id=VALUES(supplier_id),enabled=VALUES(enabled)
        """, tenantId, instanceId, userId, request.supplierId(), request.enabled());
    return binding(instanceId, userId);
  }
}
