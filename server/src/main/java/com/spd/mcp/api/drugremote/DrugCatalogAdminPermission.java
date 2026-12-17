package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.AuthenticatedUser;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;

/** 管理读取不借用供应商身份；每个请求复核当前角色及有效权限。 */
final class DrugCatalogAdminPermission {
 private DrugCatalogAdminPermission() {}
 static Optional<Long> userId(JdbcTemplate db,long tenant,AuthenticatedUser user,boolean export){
  if(!user.permissions().containsAll(Set.of("drugs:read","integration:manage"))||(export&&!user.permissions().contains("drugs:export")))return Optional.empty();
  var ids=db.queryForList("""
   SELECT u.id FROM sys_user u WHERE u.tenant_id=? AND u.username=? AND u.status=1 AND u.deleted=0
   AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id
    WHERE ur.user_id=u.id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0 AND r.role_code='admin')
   AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id
    WHERE ur.user_id=u.id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0 AND p.permission_code='drugs:read')
   AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id
    WHERE ur.user_id=u.id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0 AND p.permission_code='integration:manage')
   """+(export?"""
   AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id
    WHERE ur.user_id=u.id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0 AND p.permission_code='drugs:export')
   """:""),Long.class,tenant,user.username());
  return ids.size()==1?Optional.of(ids.get(0)):Optional.empty();
 }
}
