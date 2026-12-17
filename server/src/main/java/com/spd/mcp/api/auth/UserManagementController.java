package com.spd.mcp.api.auth;

import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.common.DbIdGenerator;
import com.spd.mcp.api.drugremote.SupplierAccountBindings;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/users")
public class UserManagementController {
  private final JdbcTemplate db;
  private final AuthContext auth;
  private final DbIdGenerator ids;
  private final PasswordHasher passwords;
  private final SessionRepository sessions;

  public UserManagementController(JdbcTemplate db, AuthContext auth, DbIdGenerator ids,
      PasswordHasher passwords, SessionRepository sessions) {
    this.db = db;
    this.auth = auth;
    this.ids = ids;
    this.passwords = passwords;
    this.sessions = sessions;
  }

  public record Profile(@NotBlank @Size(max=50) String realName, @NotBlank @Pattern(regexp="1[3-9][0-9]{9}",message="手机号格式不正确") String phone,
      @Email @Size(max=120) String email, @Size(max=500) String remark, @NotNull @Positive Long supplierId, @Min(0) @Max(2) Integer status,
      @Pattern(regexp="[1-9][0-9]{0,18}") String roleId) {
    public Profile(String realName,String phone,String email,String remark,Long supplierId,Integer status){
      this(realName,phone,email,remark,supplierId,status,null);
    }
  }
  public record NewUser(@NotBlank @Size(max=50) String username, @NotBlank @Size(min=8,max=128) String password,
      @Valid @NotNull Profile profile, @Pattern(regexp="[1-9][0-9]{0,18}") String roleId) {
    public NewUser(String username,String password,Profile profile){this(username,password,profile,null);}
  }
  public record Password(@NotBlank @Size(min=8,max=128) String password) {}
  public record Selection(@NotEmpty @Size(max=500) List<@NotNull @Positive Long> ids) {}
  public record Batch(@NotEmpty @Size(max=500) List<@NotNull @Valid NewUser> users) {}

  private AuthenticatedUser actor() { return auth.currentUser().orElseThrow(); }
  private long tenant() { return actor().tenantId(); }
  private BusinessException denied() { return new BusinessException("PERMISSION_DENIED","无权管理该账号",HttpStatus.FORBIDDEN); }
  private Long scope() {
    var user = actor();
    if (Collections.disjoint(user.permissions(), Set.of("users:create","users:edit","users:delete","users:resetPassword"))) throw denied();
    if (Set.of("ADMIN","SPD_ADMIN","ROLE_ADMIN","SYSTEM_ADMIN").contains(user.role().toUpperCase(Locale.ROOT))) return null;
    Long supplier = db.queryForObject("SELECT supplier_id FROM sys_user WHERE tenant_id=? AND username=? AND deleted=0 AND status=1",
        Long.class,tenant(),user.username());
    if (supplier == null) throw denied();
    return supplier;
  }
  @GetMapping
  public Object list() {
    Long scope = scope();
    return ApiResponse.success(db.queryForList("""
      SELECT u.id,u.username,u.real_name AS realName,u.phone,u.email,u.remark,u.status,u.supplier_id AS supplierId,s.supplier_name AS supplierName
      FROM sys_user u LEFT JOIN biz_supplier s ON s.id=u.supplier_id AND s.tenant_id=u.tenant_id AND s.deleted=0
      WHERE u.tenant_id=? AND u.deleted=0 AND (? IS NULL OR u.supplier_id=?) ORDER BY u.id
      """,tenant(),scope,scope));
  }
  @GetMapping("/suppliers")
  public Object suppliers() {
    Long scope=scope();
    return ApiResponse.success(db.queryForList("SELECT id,supplier_name AS name FROM biz_supplier WHERE tenant_id=? AND deleted=0 AND (? IS NULL OR id=?) ORDER BY supplier_name",tenant(),scope,scope));
  }
  private void checkSupplier(long supplier) {
    Long scope=scope();
    if (scope!=null && scope!=supplier) throw denied();
    if(db.queryForList("SELECT id FROM biz_supplier WHERE tenant_id=? AND id=? AND deleted=0 FOR UPDATE",tenant(),supplier).isEmpty())
      throw new BusinessException("INVALID_SUPPLIER","所属供应商不存在");
  }
  private Map<String,Object> target(long id) {
    Long scope=scope();
    var rows=db.queryForList("SELECT username,supplier_id FROM sys_user WHERE tenant_id=? AND id=? AND deleted=0 AND (? IS NULL OR supplier_id=?) FOR UPDATE",tenant(),id,scope,scope);
    if(rows.isEmpty()) throw denied();
    if(scope!=null && db.queryForObject("SELECT COUNT(*) FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id WHERE ur.user_id=? AND UPPER(r.role_code) IN ('ADMIN','ROLE_ADMIN','SYSTEM_ADMIN','SPD_ADMIN')",Integer.class,id)>0) throw denied();
    return rows.get(0);
  }
  private long create(NewUser user) {
    var p=user.profile();
    checkSupplier(p.supplierId());
    String username=user.username().trim();
    if(db.queryForObject("SELECT COUNT(*) FROM sys_user WHERE tenant_id=? AND username=?",Integer.class,tenant(),username)>0)
      throw new BusinessException("USERNAME_EXISTS","用户名已存在："+username);
    long id=ids.nextId("sys_user");
    db.update("INSERT INTO sys_user(id,tenant_id,username,password_hash,real_name,phone,email,remark,supplier_id,status) VALUES(?,?,?,?,?,?,?,?,?,?)",
      id,tenant(),username,passwords.hash(user.password()),p.realName().trim(),p.phone(),p.email(),p.remark(),p.supplierId(),p.status()==null?1:p.status());
    if(user.roleId()==null){
      var roles=db.queryForList("SELECT id FROM sys_role WHERE tenant_id=? AND role_code='supplier_member'",Long.class,tenant());
      if(roles.isEmpty()) db.update("INSERT INTO sys_role(id,tenant_id,role_code,role_name) VALUES(?,?,'supplier_member','供应商用户') ON DUPLICATE KEY UPDATE role_name=role_name",ids.nextId("sys_role"),tenant());
      if(db.update("INSERT INTO sys_user_role(user_id,role_id) SELECT ?,id FROM sys_role WHERE tenant_id=? AND role_code='supplier_member' AND status=1 AND deleted=0",id,tenant())!=1)
        throw new BusinessException("USER_ROLE_INVALID","默认供应商角色不可用");
    }else{
      assignRole(id,user.roleId());
    }
    SupplierAccountBindings.inherit(db,tenant(),p.supplierId(),null,id);
    return id;
  }
  @GetMapping("/roles")
  public Object roleOptions(){
    if(!actor().permissions().contains("users:create")&&!actor().permissions().contains("users:edit"))throw denied();
    if(!canAssignRole())return ApiResponse.success(List.of());
    return ApiResponse.success(db.queryForList("""
      SELECT CAST(id AS CHAR) id,role_name name FROM sys_role
      WHERE tenant_id=? AND deleted=0 AND status=1 AND UPPER(role_code) NOT IN (%s) ORDER BY role_name,id
      """.formatted(RoleManagementController.ADMIN_CODES),tenant()));
  }

  private boolean canAssignRole(){
    return RoleManagementController.isAdministrator(actor().role())
      && com.spd.mcp.api.masterdata.MasterAccessPolicy.allowed(db,tenant(),actor(),"users:assignRole");
  }

  private void assignRole(long user,String roleId){
    if(!canAssignRole())throw denied();
    long id;
    try{id=Long.parseLong(roleId);}catch(NumberFormatException e){throw new BusinessException("USER_ROLE_INVALID","角色编号无效");}
    var role=db.queryForList("SELECT role_code FROM sys_role WHERE id=? AND tenant_id=? AND status=1 AND deleted=0 FOR UPDATE",
      String.class,id,tenant());
    if(role.isEmpty()||RoleManagementController.isAdministrator(role.get(0)))
      throw new BusinessException("USER_ROLE_INVALID","只能选择本租户启用的业务角色");
    db.update("INSERT INTO sys_user_role(user_id,role_id) VALUES(?,?)",user,id);
  }

  @PostMapping @Transactional @RequirePermission("users:create")
  public Object add(@Valid @RequestBody NewUser user) { return ApiResponse.success(create(user)); }

  @PostMapping("/import") @Transactional @RequirePermission("users:create")
  public Object importUsers(@Valid @RequestBody Batch batch) {
    batch.users().forEach(this::create);
    return ApiResponse.success(batch.users().size());
  }
  @PutMapping("/{id}") @Transactional @RequirePermission("users:edit")
  public Object update(@PathVariable long id,@Valid @RequestBody Profile p) {
    checkSupplier(p.supplierId());
    var old=target(id);
    if(actor().username().equals(old.get("username")) && p.status()!=null && p.status()!=1) throw denied();
    Number oldSupplier = (Number) old.get("supplier_id");
    boolean supplierChanged = oldSupplier == null || oldSupplier.longValue() != p.supplierId();
    boolean revokeSessions = supplierChanged || p.roleId() != null || (p.status() != null && p.status() != 1);
    if (supplierChanged) {
      // Remove active bindings of the old supplier so overlapping hospitals can inherit
      // the new association. Rows an administrator had already disabled still block inheritance.
      db.update("DELETE FROM spd_drug_subject_binding WHERE tenant_id=? AND user_id=? AND enabled=1", tenant(), id);
    }
    db.update("""
      UPDATE sys_user SET real_name=?, phone=?, email=?, remark=?, supplier_id=?, status=COALESCE(?,status),
        auth_version=auth_version+? WHERE tenant_id=? AND id=?
      """, p.realName().trim(), p.phone(), p.email(), p.remark(), p.supplierId(), p.status(),
      revokeSessions ? 1 : 0, tenant(), id);
    if(p.roleId()!=null){
      if(!canAssignRole()||db.queryForObject("""
        SELECT COUNT(*) FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id
        WHERE ur.user_id=? AND r.tenant_id=? AND UPPER(r.role_code) IN (%s)
        """.formatted(RoleManagementController.ADMIN_CODES),Integer.class,id)>0)throw denied();
      db.update("DELETE FROM sys_user_role WHERE user_id=?",id);
      assignRole(id,p.roleId());
    }
    SupplierAccountBindings.inherit(db,tenant(),p.supplierId(),null,id);
    if(revokeSessions) sessions.revokeUserSessions(tenant(),id);
    return ApiResponse.success(true);
  }
  @DeleteMapping @Transactional @RequirePermission("users:delete")
  public Object remove(@Valid @RequestBody Selection selection) {
    for(long id:new TreeSet<>(selection.ids())) {
      if(actor().username().equals(target(id).get("username"))) throw new BusinessException("SELF_DELETE","不能删除当前登录账号");
      db.update("UPDATE sys_user SET deleted=1,status=0 WHERE tenant_id=? AND id=?",tenant(),id);
      sessions.revokeUserSessions(tenant(),id);
    }
    return ApiResponse.success(true);
  }
  @PutMapping("/{id}/password") @Transactional @RequirePermission("users:resetPassword")
  public Object reset(@PathVariable long id,@Valid @RequestBody Password input) {
    target(id);
    db.update("UPDATE sys_user SET password_hash=?,auth_version=auth_version+1 WHERE tenant_id=? AND id=?",
      passwords.hash(input.password()),tenant(),id);
    sessions.revokeUserSessions(tenant(),id);
    return ApiResponse.success(true);
  }
}
