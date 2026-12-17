package com.spd.mcp.api.masterdata;
import com.spd.mcp.api.auth.AuthenticatedUser;
import org.springframework.jdbc.core.JdbcTemplate;
/** 主档管理须复核数据库中的当前权限，旧登录声明不能保留已撤销权限。 */
public final class MasterAccessPolicy {
 private MasterAccessPolicy(){}
 public static boolean allowed(JdbcTemplate db,long tenant,AuthenticatedUser user,String permission){
  if(!user.permissions().contains(permission))return false;
  return db.queryForList("""
   SELECT u.id FROM sys_user u WHERE u.tenant_id=? AND u.username=? AND u.status=1 AND u.deleted=0
   AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0
    JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id
    WHERE ur.user_id=u.id AND p.permission_code=?)
   """,Long.class,tenant,user.username(),permission).size()==1;
 }
}
