package com.spd.mcp.api.auth;

import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.common.DbIdGenerator;
import com.spd.mcp.api.masterdata.MasterAccessPolicy;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/roles")
@RequirePermission("users:assignRole")
public class RoleManagementController {
    static final String ADMIN_CODES="'ADMIN','ROLE_ADMIN','SPD_ADMIN','SYSTEM_ADMIN'";
    private final JdbcTemplate db;
    private final AuthContext auth;
    private final DbIdGenerator ids;

    public RoleManagementController(JdbcTemplate db,AuthContext auth,DbIdGenerator ids){
        this.db=db;this.auth=auth;this.ids=ids;
    }

    public record RoleInput(@NotBlank @Size(max=100) String name,@NotNull @Size(max=500) Set<@NotBlank String> permissions) {}

    @GetMapping
    public Object list(){
        long tenant=administrator();
        return ApiResponse.success(Map.of(
          "roles",db.queryForList("""
            SELECT CAST(r.id AS CHAR) id,r.role_name name,(UPPER(r.role_code) IN (%s)) protectedRole,
                   (SELECT COUNT(*) FROM sys_user_role ur JOIN sys_user u ON u.id=ur.user_id AND u.tenant_id=r.tenant_id
                    AND u.deleted=0 WHERE ur.role_id=r.id) userCount
            FROM sys_role r WHERE r.tenant_id=? AND r.status=1 AND r.deleted=0 ORDER BY r.role_name,r.id
            """.formatted(ADMIN_CODES),tenant),
          "grants",db.queryForList("""
            SELECT CAST(r.id AS CHAR) roleId,p.permission_code code
            FROM sys_role r JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id
            WHERE r.tenant_id=? AND r.status=1 AND r.deleted=0
            """,tenant),
          "permissions",db.queryForList("SELECT permission_code code,permission_name name FROM sys_permission ORDER BY permission_code")));
    }

    @PostMapping @Transactional
    public Object create(@Valid @RequestBody RoleInput input){
        long tenant=administrator();
        long id=ids.nextId("sys_role");
        db.update("INSERT INTO sys_role(id,tenant_id,role_code,role_name) VALUES(?,?,?,?)",
            id,tenant,"CUSTOM_"+UUID.randomUUID(),input.name().trim());
        replacePermissions(id,input.permissions());
        return ApiResponse.success(Long.toString(id));
    }

    @PutMapping("/{id}") @Transactional
    public Object update(@PathVariable long id,@Valid @RequestBody RoleInput input){
        long tenant=administrator();
        lockEditable(tenant,id);
        db.update("UPDATE sys_role SET role_name=? WHERE id=? AND tenant_id=?",input.name().trim(),id,tenant);
        replacePermissions(id,input.permissions());
        return ApiResponse.success(true);
    }

    @DeleteMapping("/{id}") @Transactional
    public Object remove(@PathVariable long id){
        long tenant=administrator();
        lockEditable(tenant,id);
        if(db.queryForObject("""
            SELECT COUNT(*) FROM sys_user_role ur JOIN sys_user u ON u.id=ur.user_id AND u.tenant_id=? AND u.deleted=0
            WHERE ur.role_id=?
            """,Integer.class,tenant,id)>0)throw conflict("该角色仍有使用中的用户，请先调整用户角色");
        db.update("UPDATE sys_role SET deleted=1 WHERE id=? AND tenant_id=?",id,tenant);
        return ApiResponse.success(true);
    }

    private void replacePermissions(long id,Set<String> permissions){
        var existing=db.queryForList("SELECT permission_code FROM sys_permission",String.class);
        if(!new HashSet<>(existing).containsAll(permissions))
            throw new BusinessException("ROLE_PERMISSION_INVALID","存在无效的权限项");
        db.update("DELETE FROM sys_role_permission WHERE role_id=?",id);
        if(!permissions.isEmpty())db.batchUpdate("""
            INSERT INTO sys_role_permission(role_id,permission_id)
            SELECT ?,id FROM sys_permission WHERE permission_code=?
            """,permissions.stream().map(code->new Object[]{id,code}).toList());
    }

    private void lockEditable(long tenant,long id){
        var roles=db.queryForList("SELECT role_code FROM sys_role WHERE tenant_id=? AND id=? AND deleted=0 AND status=1 FOR UPDATE",
            String.class,tenant,id);
        if(roles.isEmpty()||isAdministrator(roles.get(0)))throw conflict("角色不存在或属于受保护的系统管理员角色");
    }

    public static boolean isAdministrator(String role){
        return Set.of("ADMIN","ROLE_ADMIN","SPD_ADMIN","SYSTEM_ADMIN").contains(role.toUpperCase(Locale.ROOT));
    }

    private long administrator(){
        var user=auth.currentUser().orElseThrow();
        if(!isAdministrator(user.role())||!MasterAccessPolicy.allowed(db,user.tenantId(),user,"users:assignRole"))
            throw new BusinessException("ROLE_ACCESS_DENIED","只有系统管理员可以管理角色权限",HttpStatus.FORBIDDEN);
        return user.tenantId();
    }

    private BusinessException conflict(String message){
        return new BusinessException("ROLE_CONFLICT",message,HttpStatus.CONFLICT);
    }
}
