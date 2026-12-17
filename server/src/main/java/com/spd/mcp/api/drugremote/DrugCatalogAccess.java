package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.masterdata.MasterAccessPolicy;
import com.spd.mcp.api.tenant.TenantContext;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** 公开参考资料仍受平台当前权限约束；旧令牌不能继续修改全局采集设置。 */
@Component
public class DrugCatalogAccess {
 private final JdbcTemplate db;private final TenantContext tenant;private final AuthContext auth;
 public DrugCatalogAccess(JdbcTemplate db,TenantContext tenant,AuthContext auth){this.db=db;this.tenant=tenant;this.auth=auth;}
 void require(String permission){
  var user=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));
  if(!MasterAccessPolicy.allowed(db,tenant.currentTenantId(),user,permission))throw new BusinessException("CATALOG_PERMISSION_REVOKED","目录权限已变化，请重新登录后核实",HttpStatus.FORBIDDEN);
 }
}
