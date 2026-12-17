package com.spd.mcp.api.drugremote;
import com.spd.mcp.api.auth.RequirePermission;import com.spd.mcp.api.common.ApiResponse;import com.spd.mcp.api.tenant.TenantContext;
import org.springframework.jdbc.core.JdbcTemplate;import org.springframework.web.bind.annotation.*;
@RestController @RequestMapping("/api/drug-sources/hunan/deliveries") @RequirePermission("integration:manage")
public class HunanDeliveryController {
 private final JdbcTemplate db;private final TenantContext tenant;private final DrugCatalogAccess access;
 public HunanDeliveryController(JdbcTemplate db,TenantContext tenant,DrugCatalogAccess access){this.db=db;this.tenant=tenant;this.access=access;}
 @GetMapping public Object list(){access.require("drugs:read");access.require("integration:manage");return ApiResponse.success(db.queryForList("SELECT d.run_id AS runId,d.instance_id AS instanceId,i.name,d.complete,d.paused,d.failure_count AS failureCount,d.last_error AS lastError,d.next_attempt_at AS nextAttemptAt,EXISTS(SELECT 1 FROM hunan_change_delivery p WHERE p.run_id=r.previous_run_id AND p.tenant_id=d.tenant_id AND p.instance_id=d.instance_id AND p.complete=0) AS waitingForPrevious FROM hunan_change_delivery d JOIN drug_source_run r ON r.id=d.run_id LEFT JOIN spd_instance i ON i.tenant_id=d.tenant_id AND i.id=d.instance_id WHERE d.tenant_id=? ORDER BY d.next_attempt_at DESC LIMIT 20",tenant.currentTenantId()));}
 @PostMapping("/{run}/{instance}/resume")
 public Object resume(@PathVariable String run,@PathVariable String instance){
  access.require("drugs:read");
  access.require("integration:manage");
  int changed=db.update("""
      UPDATE hunan_change_delivery SET paused=0,next_attempt_at=CURRENT_TIMESTAMP(3)
      WHERE tenant_id=? AND run_id=? AND instance_id=? AND complete=0 AND paused=1
      """,tenant.currentTenantId(),run,instance);
  if(changed!=1)throw new com.spd.mcp.api.common.BusinessException("DELIVERY_NOT_PAUSED","未找到暂停的通知投递",org.springframework.http.HttpStatus.NOT_FOUND);
  return ApiResponse.success(java.util.Map.of("scheduled",true));
 }
}
