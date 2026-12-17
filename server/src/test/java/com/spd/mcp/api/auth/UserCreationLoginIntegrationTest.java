package com.spd.mcp.api.auth;

import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.common.DbIdGenerator;
import com.spd.mcp.api.tenant.TenantContext;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@EnabledIfEnvironmentVariable(named="MCP_MASTER_TEST_DB",matches="mcp_master_[a-f0-9]{8}")
class UserCreationLoginIntegrationTest {
    @Test
    void enabledUserWithUnicodeCredentialsCanLogInUsingStoredPassword() {
        String database=System.getenv("MCP_MASTER_TEST_DB");
        int port=Integer.parseInt(System.getenv().getOrDefault("MCP_MASTER_TEST_PORT","3307"));
        var source=new DriverManagerDataSource("jdbc:mysql://127.0.0.1:"+port+"/"+database+"?characterEncoding=utf8",
            System.getenv("MCP_MASTER_TEST_USER"),System.getenv("MCP_MASTER_TEST_PASSWORD"));
        var db=new JdbcTemplate(source);
        assertEquals(database,db.queryForObject("SELECT DATABASE()",String.class));
        db.execute("CREATE TABLE biz_supplier(id BIGINT PRIMARY KEY,tenant_id BIGINT,deleted INT)");
        db.execute("""
            CREATE TABLE sys_user(id BIGINT PRIMARY KEY,tenant_id BIGINT,username VARCHAR(50),password_hash VARCHAR(255),
            real_name VARCHAR(50),phone VARCHAR(20),email VARCHAR(120),remark VARCHAR(500),supplier_id BIGINT,status INT,deleted INT DEFAULT 0)
            """);
        db.execute("CREATE TABLE sys_role(id BIGINT PRIMARY KEY,tenant_id BIGINT,role_code VARCHAR(50),role_name VARCHAR(100),status INT DEFAULT 1,deleted INT DEFAULT 0,UNIQUE(tenant_id,role_code))");
        db.execute("CREATE TABLE sys_user_role(user_id BIGINT,role_id BIGINT,PRIMARY KEY(user_id,role_id))");
        db.execute("CREATE TABLE sys_role_permission(role_id BIGINT,permission_id BIGINT)");
        db.execute("CREATE TABLE sys_permission(id BIGINT PRIMARY KEY,permission_code VARCHAR(100),permission_name VARCHAR(100))");
        db.execute("""
            CREATE TABLE sys_user_session(id BIGINT PRIMARY KEY,tenant_id BIGINT,user_id BIGINT,
              refresh_token_hash VARCHAR(255),expires_at DATETIME,revoked INT DEFAULT 0,updated_time DATETIME)
            """);
        new org.springframework.jdbc.datasource.init.ResourceDatabasePopulator(
            new org.springframework.core.io.ClassPathResource("db/migration/V61__account_auth_version.sql")).execute(source);
        db.execute("CREATE TABLE spd_instance(tenant_id BIGINT,id VARCHAR(36))");
        db.execute("CREATE TABLE spd_drug_supplier_mapping(tenant_id BIGINT,instance_id VARCHAR(36),local_supplier_id BIGINT,remote_supplier_id BIGINT)");
        db.execute("CREATE TABLE spd_drug_hospital_mapping(tenant_id BIGINT,instance_id VARCHAR(36))");
        db.execute("CREATE TABLE spd_drug_subject_binding(tenant_id BIGINT,instance_id VARCHAR(36),user_id BIGINT,supplier_id BIGINT,enabled INT,PRIMARY KEY(tenant_id,instance_id,user_id))");
        db.update("INSERT INTO biz_supplier VALUES(9,1,0)");
        db.update("INSERT INTO spd_instance VALUES(1,'test-hospital')");
        db.update("INSERT INTO spd_drug_hospital_mapping VALUES(1,'test-hospital')");
        db.update("INSERT INTO spd_drug_supplier_mapping VALUES(1,'test-hospital',9,29)");

        var context=new AuthContext();
        context.setCurrentUser(new AuthenticatedUser(1L,"test-admin","admin",Set.of("users:create")));
        var ids=mock(DbIdGenerator.class);
        when(ids.nextId("sys_user")).thenReturn(10L,13L);
        when(ids.nextId("sys_role")).thenReturn(11L,21L);
        when(ids.nextId("sys_user_session")).thenReturn(12L,14L,15L);
        var passwords=new PasswordHasher();
        var sessions=new SessionRepository(db);
        var controller=new UserManagementController(db,context,ids,passwords,sessions);
        var accounts=new AuthRepository(db);
        var tokens=new AuthTokenService("test-only-session-signing-secret-for-integration",3600,604800);
        var auth=new AuthService(tokens,accounts,sessions,passwords,new TenantContext(1L),ids);
        String username="测试中文用户";
        String password=" Test!口令123 ";
        try {
            controller.add(new UserManagementController.NewUser(username,password,
                new UserManagementController.Profile("测试用户","13800000000","","",9L,1)));
            var saved=accounts.findActiveUser(1,username).orElseThrow();
            assertNotEquals(password,saved.passwordHash());
            assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM spd_drug_subject_binding WHERE user_id=10 AND supplier_id=29 AND enabled=1",Integer.class));
            assertThrows(BusinessException.class,()->auth.login(new LoginRequest(username,password.trim())));
            var session=auth.login(new LoginRequest(username,password));
            assertEquals(username,tokens.verifyAccount(session.response().token(),accounts).username());
            assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM sys_user_session WHERE user_id=10",Integer.class));
            assertThrows(BusinessException.class,()->auth.refresh(session.refreshToken(),"13"));
            assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM sys_user_session WHERE user_id=10 AND revoked=0",Integer.class));
            var backfill=new org.springframework.jdbc.datasource.init.ResourceDatabasePopulator(
                new org.springframework.core.io.ClassPathResource("db/migration/V57__inherit_supplier_account_bindings.sql"));
            db.update("UPDATE spd_drug_subject_binding SET enabled=0 WHERE user_id=10");
            backfill.execute(source);
            assertEquals(0,db.queryForObject("SELECT enabled FROM spd_drug_subject_binding WHERE user_id=10",Integer.class));
            db.update("DELETE FROM spd_drug_subject_binding WHERE user_id=10");
            backfill.execute(source);
            backfill.execute(source);
            assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM spd_drug_subject_binding WHERE user_id=10 AND supplier_id=29 AND enabled=1",Integer.class));
            db.update("INSERT INTO sys_user(id,tenant_id,username,status) VALUES(1,1,'test-admin',1)");
            db.update("INSERT INTO sys_role(id,tenant_id,role_code,role_name) VALUES(1,1,'admin','管理员')");
            db.update("INSERT INTO sys_user_role VALUES(1,1)");
            db.update("INSERT INTO sys_permission(id,permission_code) VALUES(1,'users:assignRole'),(2,'drugs:read'),(3,'drugs:submit')");
            db.update("INSERT INTO sys_role_permission VALUES(1,1)");
            context.setCurrentUser(new AuthenticatedUser(1L,"test-admin","admin",Set.of("users:create","users:assignRole")));
            var roleManager=new RoleManagementController(db,context,ids);
            roleManager.create(new RoleManagementController.RoleInput("证照申报员",Set.of("drugs:read","drugs:submit")));
            controller.add(new UserManagementController.NewUser("测试申报用户",password,
                new UserManagementController.Profile("测试申报用户","13800000001","","",9L,1),"21"));
            var assigned=auth.login(new LoginRequest("测试申报用户",password)).response();
            assertEquals(Set.of("drugs:read","drugs:submit"),assigned.permissions());
            roleManager.update(21,new RoleManagementController.RoleInput("证照查询员",Set.of("drugs:read")));
            assertEquals(Set.of("drugs:read"),tokens.verifyAccount(assigned.token(),accounts).permissions());

            db.update("INSERT INTO biz_supplier VALUES(19,1,0)");
            db.update("INSERT INTO spd_instance VALUES(1,'manual-disabled')");
            db.update("INSERT INTO spd_drug_hospital_mapping VALUES(1,'manual-disabled')");
            db.update("""
                INSERT INTO spd_drug_supplier_mapping VALUES
                  (1,'test-hospital',19,39),(1,'manual-disabled',9,49),(1,'manual-disabled',19,59)
                """);
            db.update("INSERT INTO spd_drug_subject_binding VALUES(1,'manual-disabled',10,49,0)");
            context.setCurrentUser(new AuthenticatedUser(1L,"test-admin","admin",Set.of("users:edit")));
            var transaction = new org.springframework.transaction.support.TransactionTemplate(
                new org.springframework.jdbc.datasource.DataSourceTransactionManager(source));
            transaction.executeWithoutResult(status -> controller.update(10L,
                new UserManagementController.Profile("测试用户","13800000000","","",19L,1)));

            assertEquals(39L,db.queryForObject("""
                SELECT supplier_id FROM spd_drug_subject_binding
                WHERE user_id=10 AND instance_id='test-hospital' AND enabled=1
                """,Long.class));
            assertEquals(49L,db.queryForObject("""
                SELECT supplier_id FROM spd_drug_subject_binding
                WHERE user_id=10 AND instance_id='manual-disabled' AND enabled=0
                """,Long.class));
            assertEquals(saved.passwordHash(),accounts.findActiveUser(1,username).orElseThrow().passwordHash());
            assertThrows(BusinessException.class,()->tokens.verifyAccount(session.response().token(),accounts));
            assertThrows(BusinessException.class,()->auth.refresh(session.refreshToken(),"10"));
            var renewed=auth.login(new LoginRequest(username,password));
            assertEquals(username,tokens.verifyAccount(renewed.response().token(),accounts).username());
        } finally {
            context.clear();
        }
    }
}
