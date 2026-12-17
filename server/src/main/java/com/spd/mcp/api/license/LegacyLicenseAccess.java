package com.spd.mcp.api.license;

import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.RoleManagementController;
import com.spd.mcp.api.common.BusinessException;
import org.springframework.http.HttpStatus;

/** Legacy records have tenant ownership but no verified supplier ownership. */
public final class LegacyLicenseAccess {
  private LegacyLicenseAccess() {}

  public static long require(AuthContext auth, String permission) {
    return auth.currentUser()
        .filter(user -> RoleManagementController.isAdministrator(user.role()) && user.permissions().contains(permission))
        .orElseThrow(() -> new BusinessException("PERMISSION_DENIED", "无权访问历史证照", HttpStatus.FORBIDDEN))
        .tenantId();
  }
}
