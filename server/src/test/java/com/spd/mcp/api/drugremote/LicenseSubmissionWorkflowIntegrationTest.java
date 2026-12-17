package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.sql.Timestamp;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpServer;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.AuthenticatedUser;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.license.LicenseController;
import com.spd.mcp.api.license.LicenseFileStorage;
import com.spd.mcp.api.license.LicenseService;
import com.spd.mcp.api.tenant.TenantContext;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.support.TransactionTemplate;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@EnabledIfEnvironmentVariable(named = "MCP_LICENSE_TEST_DB", matches = "mcp_license_test_[a-f0-9]{8}")
class LicenseSubmissionWorkflowIntegrationTest {
  private static final String INSTANCE = "TEST-hospital";
  private static final String SOURCE = "a".repeat(64);
  private static final String KEY = "b".repeat(64);
  private static final String NEXT = "c".repeat(64);
  private static final TypedLicenseQueryController.LicenseType TYPE = TypedLicenseQueryController.LicenseType.BUSINESS;
  private static final DrugOperationJournal.Scope SCOPE =
      new DrugOperationJournal.Scope(1, INSTANCE, 10, 12, "TEST-client", "http://127.0.0.1:9999");

  @TempDir Path uploadDirectory;
  private final ObjectMapper mapper = new ObjectMapper();
  private JdbcTemplate db;
  private TransactionTemplate tx;
  private DrugSubmissionTransport transport;
  private LicenseSubmissionWorkflow workflow;
  private TypedLicenseDraftController controller;
  private AuthContext auth;
  private TenantContext tenant;

  @BeforeEach
  void setup() {
    String name = System.getenv("MCP_LICENSE_TEST_DB");
    int port = Integer.parseInt(System.getenv("MCP_LICENSE_TEST_PORT"));
    var source = new DriverManagerDataSource("jdbc:mysql://127.0.0.1:" + port + "/" + name
        + "?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC", "root", "");
    db = new JdbcTemplate(source);
    assertEquals(name, db.queryForObject("SELECT DATABASE()", String.class));
    Integer tables = db.queryForObject("""
        SELECT COUNT(*) FROM information_schema.tables
        WHERE table_schema=DATABASE() AND table_name='mcp_license_submission'
        """, Integer.class);
    if (tables == 0) {
      db.execute("""
          CREATE TABLE biz_license(id BIGINT, tenant_id BIGINT, license_type VARCHAR(80), hospital_id BIGINT,
            hospital_name VARCHAR(255), product_id BIGINT, related_product VARCHAR(500), license_code VARCHAR(80),
            license_name VARCHAR(255), issue_date DATE, expiry_date DATE, file_url VARCHAR(500), status TINYINT,
            remark VARCHAR(500), deleted TINYINT, created_time DATETIME, updated_time DATETIME)
          """);
      new ResourceDatabasePopulator(
          new ClassPathResource("db/migration/V58__spd_drug_license_snapshot.sql"),
          new ClassPathResource("db/migration/V59__split_license_types.sql"),
          new ClassPathResource("db/migration/V60__license_submission_workflow.sql")).execute(source);
      db.execute("CREATE TABLE spd_instance(id VARCHAR(36),tenant_id BIGINT,name VARCHAR(100))");
      db.execute("CREATE TABLE spd_drug_access_config(tenant_id BIGINT,instance_id VARCHAR(36),"
          + "api_base_url VARCHAR(500),client_id VARCHAR(100),secret_env VARCHAR(100),enabled INT)");
      db.execute("CREATE TABLE spd_drug_subject_binding(tenant_id BIGINT,instance_id VARCHAR(36),"
          + "user_id BIGINT,supplier_id BIGINT,enabled INT)");
      db.execute("CREATE TABLE spd_drug_hospital_mapping(tenant_id BIGINT,instance_id VARCHAR(36),hospital_id BIGINT)");
      db.execute("CREATE TABLE biz_hospital(tenant_id BIGINT,id BIGINT,deleted INT,status INT,hospital_name VARCHAR(100))");
      db.execute("CREATE TABLE spd_drug_supplier_mapping(tenant_id BIGINT,instance_id VARCHAR(36),remote_supplier_id BIGINT,local_supplier_id BIGINT)");
      db.execute("CREATE TABLE biz_supplier(tenant_id BIGINT,id BIGINT,supplier_name VARCHAR(100))");
      db.execute("CREATE TABLE biz_product(tenant_id BIGINT,id BIGINT,product_name VARCHAR(100),"
          + "spec VARCHAR(100),product_code VARCHAR(100),deleted INT)");
      db.execute("ALTER TABLE spd_instance ADD COLUMN enabled INT NOT NULL DEFAULT 1");
      db.update("INSERT INTO spd_instance(id,tenant_id,name) VALUES(?,1,'测试医院')", INSTANCE);
      db.execute("CREATE TABLE sys_user(id BIGINT,tenant_id BIGINT,username VARCHAR(50),status INT,deleted INT)");
      db.execute("CREATE TABLE sys_user_role(user_id BIGINT, role_id BIGINT)");
      db.execute("CREATE TABLE sys_role(id BIGINT,tenant_id BIGINT,status INT,deleted INT)");
      db.execute("CREATE TABLE sys_role_permission(role_id BIGINT,permission_id BIGINT)");
      db.execute("CREATE TABLE sys_permission(id BIGINT, permission_code VARCHAR(50))");
      db.update("INSERT INTO sys_user VALUES (10,1,'TEST-user',1,0),(20,1,'TEST-other',1,0)");
      db.update("INSERT INTO sys_user_role VALUES (10,1),(20,1)");
      db.update("INSERT INTO sys_role VALUES (1,1,1,0)");
      db.update("INSERT INTO sys_role_permission VALUES (1,1),(1,2)");
      db.update("INSERT INTO sys_permission VALUES (1,'drugs:read'),(2,'drugs:submit')");
    }
    for (String table : List.of("mcp_license_submission", "mcp_license_business", "spd_drug_license_snapshot",
        "spd_drug_access_config", "spd_drug_subject_binding")) {
      db.update("DELETE FROM " + table);
    }
    db.update("""
        INSERT INTO mcp_license_business (id,tenant_id,source_kind,source_identity,spd_instance_id,
          spd_user_id,spd_supplier_id,spd_drug_id,spd_source_key,license_no,expiry_date,attachment_name,
          file_path,supplier_id,updated_at)
        VALUES(1,1,'LOCAL',?, ?,10,12,0,?,'TEST-1','2035-01-01','test.pdf','/uploads/licenses/test.pdf',
          12,'2026-12-02 08:00:00.000001')
        """, SOURCE, INSTANCE, SOURCE);

    tx = new TransactionTemplate(new DataSourceTransactionManager(source));
    auth = mock(AuthContext.class);
    when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L, "TEST-user", "supplier",
        Set.of("drugs:read", "drugs:submit"))));
    tenant = new TenantContext(1L);
    var remote = mock(DrugRemoteQueryController.class);
    var binding = Map.<String, Object>of("user_id", 10L, "supplier_id", 12L);
    when(remote.subjectConfig(INSTANCE)).thenReturn(binding);
    when(remote.snapshotSourceKey(binding)).thenReturn(SOURCE);
    transport = mock(DrugSubmissionTransport.class);
    workflow = new LicenseSubmissionWorkflow(db, mapper, transport);
    controller = new TypedLicenseDraftController(db, tenant, auth, remote, transport, workflow,
        mapper, new LicenseFileStorage(uploadDirectory.toString()), uploadDirectory.toString());
  }

  @Test
  void legacyExportAndBatchUpdateRejectUsersWithoutTenantWideLicenseAccess() throws Exception {
    var service = mock(LicenseService.class);
    var legacy = new LicenseController(service, auth, new LicenseFileStorage(uploadDirectory.toString()));
    assertEquals(HttpStatus.FORBIDDEN, assertThrows(BusinessException.class,
        () -> legacy.export(null, null, null, null, null, null)).getStatus());
    when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L, "operator", "supplier_member",
        Set.of("licenses:view", "licenses:edit"))));
    assertEquals(HttpStatus.FORBIDDEN, assertThrows(BusinessException.class,
        () -> legacy.updateBatch(new LicenseController.BatchUpdate(List.of(1L), null, "updated"))).getStatus());
    when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L, "admin", "admin", Set.of("licenses:view"))));
    assertEquals(HttpStatus.FORBIDDEN, assertThrows(BusinessException.class,
        () -> legacy.updateBatch(new LicenseController.BatchUpdate(List.of(1L), null, "updated"))).getStatus());
    verifyNoInteractions(service);
    when(service.search(any())).thenReturn(List.of());
    assertEquals(HttpStatus.OK, legacy.export(null, null, null, null, null, null).getStatusCode());
  }

  @Test
  void historicalReviewKeepsLegacyScopeReadOnlyAndProtectsAttachments() throws Exception {
    String file = "fccc7feb-70c2-4b74-b094-63b5a9a5fc81.pdf";
    String reference = "/uploads/licenses/" + file;
    Files.writeString(uploadDirectory.resolve(file), "%PDF-1.7 Test");
    db.update("""
        INSERT INTO biz_license(id,tenant_id,license_type,license_code,hospital_id,product_id,file_url,deleted)
        VALUES (61,1,'营业执照','TEST-LEGACY-61',55,42,?,0),
               (62,2,'营业执照','TEST-LEGACY-62',55,42,?,0),
               (63,1,'营业执照','TEST-LEGACY-63',55,42,?,1),
               (64,1,'营业执照','TEST-LEGACY-64',55,42,?,0)
        """, reference, reference, reference, reference);
    db.update("""
        INSERT INTO mcp_license_migration_review(tenant_id,source_kind,source_identity,legacy_id,original_type,reason)
        VALUES (1,'LOCAL',SHA2('61',256),61,'营业执照','SUPPLIER_SCOPE_UNVERIFIED'),
               (2,'LOCAL',SHA2('62',256),62,'营业执照','SUPPLIER_SCOPE_UNVERIFIED'),
               (1,'LOCAL',SHA2('63',256),63,'营业执照','SUPPLIER_SCOPE_UNVERIFIED')
        """);
    var typed = new TypedLicenseQueryController(db, tenant, auth, mock(DrugRemoteQueryController.class));
    org.springframework.test.util.ReflectionTestUtils.setField(typed, "attachmentDirectory", uploadDirectory.toString());
    try {
      assertEquals(HttpStatus.FORBIDDEN, assertThrows(BusinessException.class,
          () -> typed.search("LEGACY_REVIEW", null, null, null, null, null, 1, 25)).getStatus());
      assertEquals(HttpStatus.FORBIDDEN,
          assertThrows(BusinessException.class, () -> typed.attachment("LEGACY_REVIEW", 61)).getStatus());

      when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L, "admin", "admin", Set.of("licenses:view"))));
      var result = typed.search("LEGACY_REVIEW", 55L, null, null, 42L, "TEST-LEGACY", 1, 25).data();
      assertEquals(1, result.total());
      var row = result.records().get(0);
      assertEquals("营业执照", row.licenseName());
      assertEquals("历史记录的供应商归属待核实", row.remark());
      assertTrue(row.hasAttachment());
      assertFalse(row.editable());
      assertFalse(row.canSubmit());
      assertEquals(HttpStatus.OK, typed.attachment("LEGACY_REVIEW", 61).getStatusCode());
      assertEquals(HttpStatus.OK, typed.export("LEGACY_REVIEW", 55L, null, null, null, "TEST-LEGACY-61").getStatusCode());
      for (long id : List.of(62L, 63L, 64L)) {
        assertEquals(HttpStatus.NOT_FOUND,
            assertThrows(BusinessException.class, () -> typed.attachment("LEGACY_REVIEW", id)).getStatus());
      }
    } finally {
      db.update("DELETE FROM mcp_license_migration_review WHERE legacy_id BETWEEN 61 AND 63");
      db.update("DELETE FROM biz_license WHERE id BETWEEN 61 AND 64");
    }
  }

  @Test
  void futureScheduleSurvivesWorkerRestartAndRejectionPersistsUntilRollback() throws Exception {
    String revision = revision();
    Instant future = Instant.now().truncatedTo(ChronoUnit.SECONDS).plus(1, ChronoUnit.DAYS);
    enqueue(KEY, revision, "TEST-1", future);
    assertEquals(future.toString(), db.queryForObject("""
        SELECT DATE_FORMAT(scheduled_at,'%Y-%m-%dT%H:%i:%sZ')
        FROM mcp_license_submission WHERE submission_key=?
        """, String.class, KEY));
    workflow.tick();
    verifyNoInteractions(transport);
    assertEquals("QUEUED", state(KEY));

    assertThrows(BusinessException.class, () -> controller.edit(TYPE.name(), 1,
        new TypedLicenseDraftController.Draft(INSTANCE, null, "LOCKED", null,
            LocalDate.of(2035, 1, 1), revision), null));

    when(transport.scheduledCooperation(SCOPE, "/license-submissions", null, null))
        .thenReturn(mapper.createArrayNode(), mapper.createArrayNode().add(receipt(KEY, "REJECTED")));
    when(transport.scheduledCooperation(eq(SCOPE), eq("/license-submissions"), eq(KEY), any()))
        .thenReturn(receipt(KEY, "PENDING"));
    due(KEY);
    new LicenseSubmissionWorkflow(db, mapper, transport).tick();
    assertEquals("PENDING", state(KEY));
    due(KEY);
    workflow.tick();
    assertEquals("REJECTED", state(KEY));
    var history = new LicenseWorkflowController(db, tenant, auth);
    assertTrue(history.statuses().toString().contains("附件不清晰"));
    assertEquals("REJECTED", state(KEY));

    when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L, "TEST-other", "supplier",
        Set.of("drugs:read", "drugs:submit"))));
    assertFalse(history.statuses().toString().contains(KEY));
    when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L, "TEST-user", "supplier",
        Set.of("drugs:read", "drugs:submit"))));
    rollback(KEY);
    assertEquals("ROLLED_BACK", state(KEY));
    rollback(KEY);
    assertEquals(1, db.queryForObject("SELECT deleted FROM mcp_license_business WHERE id=1", Integer.class));
    verify(transport, times(1)).scheduledCooperation(eq(SCOPE), eq("/license-submissions"), eq(KEY), any());
  }

  @Test
  void lostReceiptReconcilesOriginalKeyAndRollingBackRestoresPriorApproval() throws Exception {
    enqueue(KEY, revision(), "TEST-1", null);
    var approved = receipt(KEY, "APPROVED");
    when(transport.scheduledCooperation(SCOPE, "/license-submissions", null, null))
        .thenReturn(mapper.createArrayNode(), mapper.createArrayNode().add(approved),
            mapper.createArrayNode().add(approved));
    when(transport.scheduledCooperation(eq(SCOPE), eq("/license-submissions"), eq(KEY), any()))
        .thenThrow(new BusinessException("LOST", "模拟回执丢失", HttpStatus.BAD_GATEWAY));
    workflow.tick();
    assertEquals("QUEUED", state(KEY));
    due(KEY);
    workflow.tick();
    assertEquals("APPROVED", state(KEY));
    verify(transport, times(1)).scheduledCooperation(eq(SCOPE), eq("/license-submissions"), eq(KEY), any());

    db.update("""
        UPDATE mcp_license_business SET license_no='TEST-2', attachment_name='new.pdf',
          file_path='/uploads/licenses/new.pdf',updated_at='2026-12-02 09:00:00.000001' WHERE id=1
        """);
    enqueue(NEXT, revision(), "TEST-2", null);
    when(transport.scheduledCooperation(eq(SCOPE), eq("/license-submissions"), eq(NEXT), any()))
        .thenReturn(receipt(NEXT, "REJECTED"));
    workflow.tick();
    assertEquals("REJECTED", state(NEXT));
    rollback(NEXT);
    assertEquals("ROLLED_BACK", state(NEXT));
    assertEquals(revision(), db.queryForObject("SELECT restored_revision FROM mcp_license_submission WHERE submission_key=?",
        String.class, NEXT));
    assertEquals("TEST-1", db.queryForObject("SELECT license_no FROM mcp_license_business WHERE id=1", String.class));
    assertEquals("test.pdf", db.queryForObject("SELECT attachment_name FROM mcp_license_business WHERE id=1", String.class));
  }

  @Test
  void rejectedEditOfSyncedCertificateRestoresSpdSnapshot() {
    db.update("""
        UPDATE mcp_license_business SET source_kind='SPD',spd_record_id='supplier:77',
          synced_at='2026-12-02 07:00:00',license_no='EDIT-1' WHERE id=1
        """);
    db.update("""
        INSERT INTO spd_drug_license_snapshot
        VALUES(1,?,10,12,0,?,JSON_ARRAY(JSON_OBJECT(
          'id','supplier:77','licenseType','BUSINESS_LICENSE','licenseNo','SPD-77',
          'issueDate','2025-01-01','expiryDate','2034-01-01','fileName','original.jpg')),
          '2026-12-02 07:00:00')
        """, INSTANCE, SOURCE);
    enqueue(KEY, revision(), "EDIT-1", null);
    when(transport.scheduledCooperation(SCOPE, "/license-submissions", null, null))
        .thenReturn(mapper.createArrayNode().add(receipt(KEY, "REJECTED")));
    workflow.tick();
    assertEquals("REJECTED", state(KEY));
    rollback(KEY);
    assertEquals("ROLLED_BACK", state(KEY));
    var row = db.queryForMap("SELECT license_no,attachment_name,file_path,updated_at FROM mcp_license_business WHERE id=1");
    assertEquals("SPD-77", row.get("license_no"));
    assertEquals("original.jpg", row.get("attachment_name"));
    assertNull(row.get("file_path"));
    assertNull(row.get("updated_at"));
  }

  @Test
  void scheduledWorkerUsesSignedSpdTransportAndReconcilesApproval() throws Exception {
    String secret = "TEST-ONLY-license-transport-secret-with-at-least-32-bytes";
    var signedPost = new AtomicInteger();
    var approved = new AtomicBoolean();
    HttpServer spd = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    String endpoint = "/api/v1/integration/mcp/cooperation/license-submissions";
    spd.createContext(endpoint, request -> {
      try {
        var headers = request.getRequestHeaders();
        byte[] body = request.getRequestBody().readAllBytes();
        boolean post = request.getRequestMethod().equals("POST");
        String tail = String.join("\n", headers.getFirst("x-mcp-timestamp"), headers.getFirst("x-mcp-nonce"));
        String shared = String.join("\n", endpoint, "TEST-client", "1", "10", "12");
        String canonical = post
            ? String.join("\n", "MCP-WRITE-V2", "POST", shared, KEY,
                HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body)), tail)
            : String.join("\n", "GET", shared, tail);
        var mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String expected = Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)));
        boolean valid = expected.equals(headers.getFirst("x-mcp-signature"))
            && (!post || KEY.equals(headers.getFirst("x-mcp-idempotency-key"))
                && "BUSINESS_LICENSE".equals(mapper.readTree(body).path("licenseType").asText()));
        if (!valid) {
          request.sendResponseHeaders(403, -1);
          return;
        }
        if (post) signedPost.incrementAndGet();
        var data = post ? receipt(KEY, "PENDING") : approved.get()
            ? mapper.createArrayNode().add(receipt(KEY, "APPROVED")) : mapper.createArrayNode();
        byte[] response = mapper.writeValueAsBytes(Map.of("success", true, "data", data));
        request.sendResponseHeaders(200, response.length);
        request.getResponseBody().write(response);
      } catch (Exception failure) {
        request.sendResponseHeaders(500, -1);
      } finally {
        request.close();
      }
    });
    spd.start();
    try {
      String base = "http://127.0.0.1:" + spd.getAddress().getPort();
      var scope = new DrugOperationJournal.Scope(1, INSTANCE, 10, 12, "TEST-client", base);
      db.update("INSERT INTO spd_drug_access_config VALUES(1,?,?,'TEST-client','TEST_LICENSE_SECRET',1)", INSTANCE, base);
      db.update("INSERT INTO spd_drug_subject_binding VALUES(1,?,10,12,1)", INSTANCE);
      var env = new MockEnvironment().withProperty(DrugApiAddress.PROPERTY, base)
          .withProperty("TEST_LICENSE_SECRET", secret);
      var signedTransport = new DrugSubmissionTransport(db, tenant, auth, env, mapper, new DrugOperationJournal(db));
      var worker = new LicenseSubmissionWorkflow(db, mapper, signedTransport);
      ObjectNode payload = mapper.createObjectNode().put("licenseType", "BUSINESS_LICENSE").put("licenseNo", "TEST-1");
      tx.executeWithoutResult(status -> worker.enqueue(scope, SOURCE, TYPE, 1, revision(), KEY, payload, null, null));
      worker.tick();
      assertEquals(1, signedPost.get());
      assertEquals("PENDING", state(KEY));
      approved.set(true);
      due(KEY);
      worker.tick();
      assertEquals(1, signedPost.get());
      assertEquals("APPROVED", state(KEY));
    } finally {
      spd.stop(0);
    }
  }

  @Test
  void linksOnlyUniqueApprovedCertificateWithIdenticalPdfAndKeepsTheOriginalId() throws Exception {
    String filename = "01234567-89ab-cdef-0123-456789abcdef.pdf";
    byte[] original = "%PDF-1.4 TEST-ONLY certificate".getBytes(StandardCharsets.UTF_8);
    Files.write(uploadDirectory.resolve(filename), original);
    var body = mapper.createObjectNode().putNull("drugId").put("licenseType", "BUSINESS_LICENSE")
        .put("licenseNo", "TEST-1").put("issueDate", "2025-01-01").put("expiryDate", "2035-01-01")
        .put("fileName", "test.pdf");
    tx.executeWithoutResult(status -> workflow.enqueue(SCOPE, SOURCE, TYPE, 1, revision(), KEY, body,
        "/uploads/licenses/" + filename, null));
    db.update("UPDATE mcp_license_submission SET state='APPROVED' WHERE submission_key=?", KEY);

    db.update("INSERT INTO spd_drug_access_config VALUES(1,?,?,'TEST-client','TEST_LICENSE_SECRET',1)",
        INSTANCE, SCOPE.base());
    db.update("INSERT INTO spd_drug_subject_binding VALUES(1,?,10,12,1)", INSTANCE);
    var remote = mock(DrugRemoteQueryController.class);
    when(remote.snapshotSourceKey(anyMap())).thenReturn(SOURCE);
    var query = new TypedLicenseQueryController(db, tenant, auth, remote);
    var snapshot = mapper.createArrayNode().add(body.deepCopy().put("id", "supplier:77").put("category", "supplier"));
    Object[] key = {1L, INSTANCE, 10L, 12L, 0L, SOURCE};
    var linker = new LicenseApprovalLinker(db, uploadDirectory.toString());
    var store = new LicenseSnapshotStore(db, mapper);

    var mismatched = linker.find(key, snapshot, (category, id) ->
        mapper.createObjectNode().put("contentType", "application/pdf").put("content", "JVBQRg=="));
    assertTrue(mismatched.isEmpty());
    store.replace(key, snapshot, Timestamp.valueOf("2026-12-02 08:00:00.000010"), mismatched);
    assertEquals(2, query.search(TYPE.name(), null, null, null, null, "TEST-1", 1, 25).data().total());

    var links = linker.find(key, snapshot, (category, id) -> {
      assertEquals("supplier", category);
      assertEquals(77L, id);
      return mapper.createObjectNode().put("contentType", "application/pdf")
          .put("content", Base64.getEncoder().encodeToString(original));
    });
    assertEquals(1, links.size());
    store.replace(key, snapshot, Timestamp.valueOf("2026-12-02 08:00:00.000020"), links);
    var rows = query.search(TYPE.name(), null, null, null, null, "TEST-1", 1, 25).data();
    assertEquals(1, rows.total());
    assertEquals(1, rows.records().get(0).id());
    assertEquals("supplier:77", db.queryForObject(
        "SELECT spd_record_id FROM mcp_license_business WHERE id=1", String.class));
  }

  private void enqueue(String key, String revision, String number, Instant time) {
    ObjectNode body = mapper.createObjectNode().putNull("drugId").put("licenseType", "BUSINESS_LICENSE")
        .put("licenseNo", number).put("issueDate", "2025-01-01").put("expiryDate", "2035-01-01")
        .put("fileName", "test.pdf").put("content", "JVBQRi0=");
    tx.executeWithoutResult(status -> assertEquals("QUEUED",
        workflow.enqueue(SCOPE, SOURCE, TYPE, 1, revision, key, body, "/uploads/licenses/test.pdf", time).state()));
  }

  private void rollback(String key) {
    tx.executeWithoutResult(status -> {
      try {
        controller.rollback(TYPE.name(), 1, INSTANCE, key);
      } catch (Exception error) {
        throw new IllegalStateException(error);
      }
    });
  }

  private String state(String key) {
    return db.queryForObject("SELECT state FROM mcp_license_submission WHERE submission_key=?", String.class, key);
  }

  private String revision() {
    return db.queryForObject("SELECT CAST(updated_at AS CHAR) FROM mcp_license_business WHERE id=1", String.class);
  }

  private void due(String key) {
    db.update("UPDATE mcp_license_submission SET next_attempt_at=TIMESTAMPADD(SECOND,-1,UTC_TIMESTAMP(6))"
        + " WHERE submission_key=?", key);
  }

  private ObjectNode receipt(String key, String state) {
    return mapper.createObjectNode().put("submissionKey",key).put("status",state).put("decisionReason", "附件不清晰");
  }
}
