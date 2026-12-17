package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.masterdata.MasterAccessPolicy;
import com.spd.mcp.api.tenant.TenantContext;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequirePermission("drugs:submit")
public class LicenseWorkflowController {
  private final JdbcTemplate db;
  private final TenantContext tenant;
  private final AuthContext auth;

  public LicenseWorkflowController(JdbcTemplate db, TenantContext tenant, AuthContext auth) {
    this.db = db;
    this.tenant = tenant;
    this.auth = auth;
  }

  @GetMapping("/api/licenses/typed/submissions")
  public Object statuses() {
    long tenantId = tenant.currentTenantId();
    var user = auth.currentUser().orElseThrow(() ->
        new BusinessException("AUTH_REQUIRED", "请先登录", HttpStatus.UNAUTHORIZED));
    if (!MasterAccessPolicy.allowed(db, tenantId, user, "drugs:submit")
        || !MasterAccessPolicy.allowed(db, tenantId, user, "drugs:read")) {
      throw new BusinessException("LICENSE_WRITE_DENIED", "当前账号无证照维护权限", HttpStatus.FORBIDDEN);
    }
    return ApiResponse.success(db.queryForList("""
        WITH owned AS (
          SELECT j.id,
            ROW_NUMBER() OVER (PARTITION BY j.instance_id,j.license_type,j.license_id ORDER BY j.id DESC) AS per_license,
            ROW_NUMBER() OVER (ORDER BY j.id DESC) AS recent
          FROM mcp_license_submission j JOIN sys_user u ON u.id=j.user_id AND u.tenant_id=j.tenant_id
          WHERE j.tenant_id=? AND u.username=? AND u.deleted=0 AND u.status=1
        )
        SELECT job.instance_id AS instanceId,COALESCE(hospital.name,job.instance_id) AS hospitalName,
          job.license_type AS type,job.license_id AS licenseId,job.license_no AS licenseNo,
          job.license_revision AS revision,job.restored_revision AS restoredRevision,job.submission_key AS submissionKey,job.state,
          DATE_FORMAT(job.scheduled_at,'%Y-%m-%dT%H:%i:%sZ') AS scheduledAt,job.decision_reason AS decisionReason,job.last_error AS lastError
        FROM owned JOIN mcp_license_submission job ON job.id=owned.id
        LEFT JOIN spd_instance hospital ON hospital.tenant_id=job.tenant_id AND hospital.id=job.instance_id
        WHERE owned.per_license=1 OR owned.recent<=50 OR job.state='REJECTED'
        ORDER BY (job.state='REJECTED') DESC,job.id DESC
        """, tenantId, user.username()));
  }
}
