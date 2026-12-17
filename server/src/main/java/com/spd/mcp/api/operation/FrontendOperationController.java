package com.spd.mcp.api.operation;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.AuthenticatedUser;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/operation-logs")
public class FrontendOperationController {
  private final JdbcTemplate jdbcTemplate;
  private final ObjectMapper objectMapper;
  private final TenantContext tenantContext;
  private final AuthContext auth;
  private final String defaultOperatorName;

  public FrontendOperationController(
      JdbcTemplate jdbcTemplate,
      ObjectMapper objectMapper,
      TenantContext tenantContext,
      AuthContext auth,
      @Value("${app.audit.default-operator-name}") String defaultOperatorName) {
    this.jdbcTemplate = jdbcTemplate;
    this.objectMapper = objectMapper;
    this.tenantContext = tenantContext;
    this.auth = auth;
    this.defaultOperatorName = defaultOperatorName;
  }

  @GetMapping
  @RequirePermission("integration:manage")
  public ApiResponse<Map<String, Object>> list(@RequestParam(defaultValue = "1") int page) {
    if (page < 1) throw new BusinessException("LOG_PAGE_INVALID", "日志页码须大于零");
    long tenant = tenantContext.currentTenantId();
    int pageSize = 25;
    var records = jdbcTemplate.queryForList("""
        SELECT CAST(id AS CHAR) AS id, module_code AS moduleCode, action_code AS actionCode,
               message, business_id AS businessId, operator_name AS operatorName, created_time AS createdTime
        FROM biz_frontend_operation_log WHERE tenant_id=?
        ORDER BY created_time DESC,id DESC LIMIT ? OFFSET ?
        """, tenant, pageSize, (long) (page - 1) * pageSize);
    Long total = jdbcTemplate.queryForObject(
        "SELECT COUNT(*) FROM biz_frontend_operation_log WHERE tenant_id=?", Long.class, tenant);
    return ApiResponse.success(Map.of("records", records, "total", total, "size", pageSize));
  }

  @PostMapping
  public ApiResponse<Map<String, Object>> record(
      @Valid @RequestBody FrontendOperationRequest request,
      HttpServletRequest httpRequest
  ) throws JsonProcessingException {
    String details = request.details() == null ? null : objectMapper.writeValueAsString(request.details());
    String userAgent = httpRequest.getHeader("User-Agent");

    jdbcTemplate.update("""
        INSERT INTO biz_frontend_operation_log (
          tenant_id, module_code, action_code, message, business_id, details, operator_name, user_agent
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        tenantContext.currentTenantId(),
        request.moduleCode(),
        request.actionCode(),
        request.message(),
        request.businessId(),
        details,
        auth.currentUser().map(AuthenticatedUser::username).orElse(defaultOperatorName),
        userAgent);

    return ApiResponse.success(Map.of("saved", true));
  }
}
