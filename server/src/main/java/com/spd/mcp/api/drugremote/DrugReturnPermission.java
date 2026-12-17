package com.spd.mcp.api.drugremote;

import org.springframework.jdbc.core.JdbcTemplate;

/** 高影响签收权限每次再读当前角色，旧token中的权限不能覆盖撤权或角色停用。 */
final class DrugReturnPermission {
  private DrugReturnPermission() {}
  static final String CURRENT_USER = """
      AND EXISTS(SELECT 1 FROM sys_user_role ur
        JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0
        JOIN sys_role_permission rp ON rp.role_id=r.id
        JOIN sys_permission p ON p.id=rp.permission_id AND p.permission_code='drugs:returns:sign'
        WHERE ur.user_id=u.id)
      """;
  static boolean allowed(JdbcTemplate db,long tenant,String username) {
    var count=db.queryForObject("SELECT COUNT(*) FROM sys_user u WHERE u.tenant_id=? AND u.username=? AND u.deleted=0 AND u.status=1 "
        +CURRENT_USER,Integer.class,tenant,username);
    return count!=null&&count==1;
  }
}
