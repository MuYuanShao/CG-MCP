package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.license.LicenseFileStorage;
import com.spd.mcp.api.masterdata.MasterAccessPolicy;
import com.spd.mcp.api.tenant.TenantContext;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.format.annotation.DateTimeFormat;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/licenses/typed/{type}/drafts")
@RequirePermission("drugs:submit")
public class TypedLicenseDraftController {
  private static final int MAX_PDF = 10 * 1024 * 1024;
  private static final String OWNED_SCOPE = """
      WHERE l.tenant_id=? AND l.deleted=0 AND l.spd_instance_id=?
        AND l.spd_user_id=? AND l.spd_supplier_id=? AND l.spd_source_key=?
        AND (l.source_kind='LOCAL' OR (l.source_kind='SPD' AND EXISTS (
          SELECT 1 FROM spd_drug_license_snapshot s
          WHERE s.tenant_id=l.tenant_id AND s.instance_id=l.spd_instance_id
            AND s.user_id=l.spd_user_id AND s.supplier_id=l.spd_supplier_id
            AND s.drug_id=l.spd_drug_id AND s.source_key=l.spd_source_key AND s.synced_at=l.synced_at
        )))
      """;
  private static final String WORKFLOW_UNLOCKED = """
      AND NOT EXISTS (SELECT 1 FROM mcp_license_submission job
        WHERE job.tenant_id=l.tenant_id AND job.instance_id=l.spd_instance_id
          AND job.user_id=l.spd_user_id AND job.license_type=? AND job.license_id=l.id
          AND job.state IN
      """ + LicenseSubmissionWorkflow.LOCKED_STATES + ")";
  private static final String REVISION = "CAST(COALESCE(l.updated_at,l.synced_at) AS CHAR)";

  private record Scope(long tenant, String instance, long user, long supplier, String source) {}
  private record Stored(long id, long drug, String licenseNo, LocalDate issueDate, LocalDate expiryDate,
      String file, String fileName, String revision, String remoteId, boolean canSubmit, String sourceKind) {}
  public record Draft(String instanceId, Long drugId, String licenseNo, LocalDate issueDate, LocalDate expiryDate,
      String revision) {}

  private final JdbcTemplate db;
  private final TenantContext tenant;
  private final AuthContext auth;
  private final DrugRemoteQueryController remote;
  private final DrugSubmissionTransport transport;
  private final LicenseSubmissionWorkflow workflow;
  private final ObjectMapper mapper;
  private final LicenseFileStorage uploads;
  private final Path root;

  public TypedLicenseDraftController(JdbcTemplate db, TenantContext tenant, AuthContext auth,
      DrugRemoteQueryController remote, DrugSubmissionTransport transport, LicenseSubmissionWorkflow workflow, ObjectMapper mapper,
      LicenseFileStorage uploads, @Value("${app.upload.license-dir:uploads/licenses}") String root) {
    this.db = db;
    this.tenant = tenant;
    this.auth = auth;
    this.remote = remote;
    this.transport = transport;
    this.workflow = workflow;
    this.mapper = mapper;
    this.uploads = uploads;
    this.root = Path.of(root).toAbsolutePath().normalize();
  }

  @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  public ApiResponse<SavedDraft> create(@PathVariable String type, @RequestPart Draft draft,
      @RequestPart("file") MultipartFile file) throws IOException {
    var kind = supported(type);
    var binding = remote.subjectConfig(draft.instanceId());
    Scope scope = scope(draft.instanceId(), binding);
    validate(draft, kind);
    long drug = kind.enterprise() ? 0 : draft.drugId();
    String drugLabel = null;
    if (drug > 0) {
      var detail = remote.licenseDrug(scope.instance(), drug, binding);
      drugLabel = java.util.stream.Stream.of("genericName", "specification", "hospitalDrugCode")
          .map(field -> detail.path(field).asText("")).filter(value -> !value.isBlank())
          .collect(java.util.stream.Collectors.joining(" · "));
    }
    String path = upload(file);
    String identity = UUID.randomUUID().toString();
    String subjectColumn = kind.enterprise() ? "supplier_id" : "drug_id";
    db.update("""
        INSERT INTO %s (tenant_id, source_kind, source_identity, spd_instance_id, spd_user_id,
          spd_supplier_id, spd_drug_id, spd_source_key, license_no, issue_date, expiry_date,
          attachment_name, file_path, file_size, content_type, related_product, created_at, updated_at, %s)
        VALUES (?, 'LOCAL', SHA2(?,256), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(6), CURRENT_TIMESTAMP(6), ?)
        """.formatted(kind.table(), subjectColumn), scope.tenant(), identity,
        scope.instance(), scope.user(), scope.supplier(), drug, scope.source(), draft.licenseNo().trim(),
        draft.issueDate(), draft.expiryDate(), file.getOriginalFilename(), path, file.getSize(), MediaType.APPLICATION_PDF_VALUE, drugLabel,
        kind.enterprise() ? scope.supplier() : drug);
    return ApiResponse.success(savedDraft(kind, scope, "l.source_identity=SHA2(?,256)", identity));
  }

  @PutMapping(path = "/{id}", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  public ApiResponse<SavedDraft> edit(@PathVariable String type, @PathVariable long id,
      @RequestPart Draft draft, @RequestPart(value = "file", required = false) MultipartFile file) throws IOException {
    var kind = supported(type);
    Scope scope = scope(draft.instanceId(), remote.subjectConfig(draft.instanceId()));
    validate(draft, kind);
    Stored saved = find(kind, scope, id);
    if (saved.drug() != Objects.requireNonNullElse(draft.drugId(), 0L)) throw invalid("证照的归属对象不可更改");
    requireRevision(draft.revision(), saved);
    String path = file == null ? saved.file() : upload(file);
    String name = file == null ? saved.fileName() : file.getOriginalFilename();
    int changed = db.update("UPDATE " + kind.table() + " l" + """
         SET license_no=?, issue_date=?, expiry_date=?, file_path=?, attachment_name=?,
             file_size=COALESCE(?,file_size), content_type=COALESCE(?,content_type),
             updated_at=GREATEST(CURRENT_TIMESTAMP(6), TIMESTAMPADD(MICROSECOND,1,COALESCE(updated_at,synced_at)))
        """ + OWNED_SCOPE + " AND l.id=? AND " + REVISION + "=?" + WORKFLOW_UNLOCKED, draft.licenseNo().trim(),
        draft.issueDate(), draft.expiryDate(), path, name, file == null ? null : file.getSize(),
        file == null ? null : MediaType.APPLICATION_PDF_VALUE, scope.tenant(), scope.instance(), scope.user(),
        scope.supplier(), scope.source(), id, saved.revision(), kind.name());
    if (changed != 1) throw conflict();
    return ApiResponse.success(savedDraft(kind, scope, "l.id=?", id));
  }

  @DeleteMapping("/{id}")
  public ApiResponse<Map<String, Boolean>> delete(@PathVariable String type, @PathVariable long id,
      @RequestParam String instanceId, @RequestParam String revision) {
    var kind = supported(type);
    Scope scope = scope(instanceId, remote.subjectConfig(instanceId));
    int changed = db.update("UPDATE " + kind.table() + " l SET deleted=1, updated_at=CURRENT_TIMESTAMP(6) "
        + OWNED_SCOPE + " AND l.id=? AND " + REVISION + "=?" + WORKFLOW_UNLOCKED, scope.tenant(), scope.instance(),
        scope.user(), scope.supplier(), scope.source(), id, revision, kind.name());
    if (changed != 1) throw conflict();
    return done();
  }

  @PostMapping("/{id}/submit")
  public ApiResponse<?> submit(@PathVariable String type, @PathVariable long id, @RequestParam String instanceId,
      @RequestParam String revision,
      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME)
      OffsetDateTime scheduledAt) throws Exception {
    var kind = supported(type);
    Scope scope = scope(instanceId, remote.subjectConfig(instanceId));
    Stored saved = find(kind, scope, id);
    requireRevision(revision, saved);
    if (saved.expiryDate() == null) throw invalid("院方申报接口要求填写到期日期");
    var approvedScope = transport.cooperationScope(instanceId, true);
    if (approvedScope.tenant() != scope.tenant() || approvedScope.user() != scope.user()
        || approvedScope.supplier() != scope.supplier()
        || !remote.snapshotSourceKey(Map.of("api_base_url", approvedScope.base(), "client_id", approvedScope.client()))
            .equals(scope.source())) throw conflict();
    if (!saved.canSubmit()) throw invalid("请编辑并保存要提交的证照资料");
    byte[] content = saved.file() != null ? readPdf(saved.file()) : readSpdPdf(scope, saved);
    String name = saved.fileName();
    if (name == null || !name.toLowerCase(java.util.Locale.ROOT).endsWith(".pdf")) {
      throw invalid("请先上传 PDF 附件再提交院方");
    }
    var body = mapper.createObjectNode();
    if (kind.enterprise()) body.putNull("drugId");
    else body.put("drugId", Long.toString(saved.drug()));
    body.put("licenseType", kind.spdCode()).put("licenseNo", saved.licenseNo())
        .put("issueDate", Objects.toString(saved.issueDate(), null))
        .put("expiryDate", saved.expiryDate().toString()).put("fileName", name)
        .put("content", Base64.getEncoder().encodeToString(content));
    String identity = kind.name() + ":" + saved.id() + ":" + saved.revision() + ":" + scope.source();
    String key = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
        .digest(identity.getBytes(StandardCharsets.UTF_8)));
    var receipt = workflow.enqueue(approvedScope, scope.source(), kind, id, revision, key, body, saved.file(),
        scheduledAt == null ? null : scheduledAt.toInstant());
    return ApiResponse.success(receipt);
  }

  @PostMapping("/{id}/rollback")
  @Transactional(rollbackFor = Exception.class)
  public ApiResponse<Map<String, Boolean>> rollback(@PathVariable String type, @PathVariable long id,
      @RequestParam String instanceId, @RequestParam String submissionKey) throws IOException {
    var kind = supported(type);
    Scope scope = scope(instanceId, remote.subjectConfig(instanceId));
    if (alreadyRolledBack(kind, scope, id, submissionKey)) return done();
    Stored saved = find(kind, scope, id, true);
    var failures = db.queryForList("""
        SELECT id,license_revision FROM mcp_license_submission
        WHERE tenant_id=? AND instance_id=? AND user_id=? AND supplier_id=? AND source_key=?
          AND license_type=? AND license_id=? AND submission_key=? AND state='REJECTED' FOR UPDATE
        """, scope.tenant(), instanceId, scope.user(), scope.supplier(), scope.source(), kind.name(), id, submissionKey);
    if (failures.size() != 1 || !saved.revision().equals(failures.get(0).get("license_revision"))) throw conflict();

    com.fasterxml.jackson.databind.JsonNode baseline = null;
    String baselinePath = null;
    boolean remoteBaseline = "SPD".equals(saved.sourceKind());
    if (remoteBaseline) {
      var snapshots = db.queryForList("""
          SELECT payload FROM spd_drug_license_snapshot
          WHERE tenant_id=? AND instance_id=? AND user_id=? AND supplier_id=? AND drug_id=? AND source_key=?
          """, String.class, scope.tenant(), instanceId, scope.user(), scope.supplier(), saved.drug(), scope.source());
      if (snapshots.size() == 1) {
        for (var item : mapper.readTree(snapshots.get(0))) {
          if (Objects.equals(saved.remoteId(), item.path("id").asText(null))) {
            baseline = item;
            break;
          }
        }
      }
      if (baseline == null) throw invalid("未找到院方原证照版本，请先同步后重试回滚");
    } else {
      var approved = db.queryForList("""
          SELECT request_payload,local_file_ref FROM mcp_license_submission
          WHERE tenant_id=? AND instance_id=? AND user_id=? AND supplier_id=? AND source_key=?
            AND license_type=? AND license_id=? AND state='APPROVED'
          ORDER BY id DESC LIMIT 1
          """, scope.tenant(), instanceId, scope.user(), scope.supplier(), scope.source(), kind.name(), id);
      if (!approved.isEmpty()) {
        baseline = mapper.readTree(approved.get(0).get("request_payload").toString());
        baselinePath = Objects.toString(approved.get(0).get("local_file_ref"), null);
      }
    }
    int changed;
    if (baseline == null) {
      changed = db.update("UPDATE " + kind.table() + " l SET deleted=1,updated_at=CURRENT_TIMESTAMP(6) "
          + OWNED_SCOPE + " AND l.id=?", scope.tenant(), instanceId, scope.user(), scope.supplier(), scope.source(), id);
    } else {
      changed = db.update("UPDATE " + kind.table() + " l SET license_no=?,issue_date=?,expiry_date=?,"
          + " attachment_name=?,file_path=?,file_size=NULL,content_type=?,"
          + " updated_at=" + (remoteBaseline ? "NULL " : "CURRENT_TIMESTAMP(6) ")
          + OWNED_SCOPE + " AND l.id=?", baseline.path("licenseNo").asText(null),
          baseline.path("issueDate").asText(null), baseline.path("expiryDate").asText(null),
          baseline.path("fileName").asText(null), baselinePath,
          baselinePath == null ? null : MediaType.APPLICATION_PDF_VALUE,
          scope.tenant(), instanceId, scope.user(), scope.supplier(), scope.source(), id);
    }
    if (changed != 1) throw conflict();
    String restored = baseline == null ? null : db.queryForObject(
        "SELECT " + REVISION + " FROM " + kind.table() + " l WHERE l.tenant_id=? AND l.id=?",
        String.class, scope.tenant(), id);
    db.update("""
        UPDATE mcp_license_submission SET state='ROLLED_BACK',rolled_back_at=UTC_TIMESTAMP(6),restored_revision=?
        WHERE id=?
        """, restored, failures.get(0).get("id"));
    return done();
  }

  private boolean alreadyRolledBack(TypedLicenseQueryController.LicenseType kind, Scope scope, long id,
      String submissionKey) {
    Integer count = db.queryForObject("""
        SELECT COUNT(*) FROM mcp_license_submission
        WHERE tenant_id=? AND instance_id=? AND user_id=? AND supplier_id=? AND source_key=?
          AND license_type=? AND license_id=? AND submission_key=? AND state='ROLLED_BACK'
        """, Integer.class, scope.tenant(), scope.instance(), scope.user(), scope.supplier(), scope.source(),
        kind.name(), id, submissionKey);
    return count != null && count == 1;
  }

  private Scope scope(String instance, Map<String, Object> binding) {
    var user = auth.currentUser().orElseThrow(() -> invalid("请先登录"));
    long tenantId = tenant.currentTenantId();
    if (!MasterAccessPolicy.allowed(db, tenantId, user, "drugs:submit")
        || !MasterAccessPolicy.allowed(db, tenantId, user, "drugs:read")) {
      throw new BusinessException("LICENSE_WRITE_DENIED", "当前账号无证照维护权限", HttpStatus.FORBIDDEN);
    }
    return new Scope(tenantId, instance, ((Number) binding.get("user_id")).longValue(),
        ((Number) binding.get("supplier_id")).longValue(), remote.snapshotSourceKey(binding));
  }

  private Stored find(TypedLicenseQueryController.LicenseType type, Scope scope, long id) {
    return find(type, scope, id, false);
  }

  private Stored find(TypedLicenseQueryController.LicenseType type, Scope scope, long id, boolean lock) {
    var rows = db.query("SELECT l.id, l.spd_drug_id, l.license_no, l.issue_date, l.expiry_date,"
        + " l.file_path, l.attachment_name, " + REVISION + " AS revision, l.spd_record_id,"
        + " (l.source_kind='LOCAL' OR l.updated_at IS NOT NULL) AS can_submit, l.source_kind FROM "
        + type.table() + " l " + OWNED_SCOPE + " AND l.id=?" + (lock ? " FOR UPDATE" : ""),
        (row, index) -> new Stored(row.getLong(1), row.getLong(2), row.getString(3),
            row.getObject(4, LocalDate.class), row.getObject(5, LocalDate.class), row.getString(6),
            row.getString(7), row.getString(8), row.getString(9), row.getBoolean(10), row.getString(11)), scope.tenant(), scope.instance(), scope.user(),
        scope.supplier(), scope.source(), id);
    if (rows.size() != 1) throw new BusinessException("LICENSE_DRAFT_NOT_FOUND", "证照资料不存在或无权维护", HttpStatus.NOT_FOUND);
    return rows.get(0);
  }

  private static void validate(Draft draft, TypedLicenseQueryController.LicenseType type) {
    if (draft.licenseNo() == null || draft.licenseNo().isBlank() || draft.licenseNo().trim().length() > 64) {
      throw invalid("请输入不超过 64 字的证照编号");
    }
    if (type.enterprise() && (draft.expiryDate() == null || draft.drugId() != null)
        || !type.enterprise() && (draft.drugId() == null || draft.drugId() < 1)) {
      throw invalid("企业证照需填写到期日，药品资质需选择授权品规");
    }
    if (draft.issueDate() != null && draft.expiryDate() != null && draft.issueDate().isAfter(draft.expiryDate())) {
      throw invalid("签发日期不能晚于到期日期");
    }
  }

  private String upload(MultipartFile file) throws IOException {
    String name = file.getOriginalFilename();
    if (name == null || name.length() > 128 || !name.toLowerCase(java.util.Locale.ROOT).endsWith(".pdf")
        || name.indexOf('/') >= 0 || name.indexOf(92) >= 0 || name.chars().anyMatch(Character::isISOControl)
        || file.getSize() > MAX_PDF || !MediaType.APPLICATION_PDF_VALUE.equals(file.getContentType())) {
      throw invalid("请上传不超过 10 MiB 的 PDF 文件，文件名最多 128 字");
    }
    try (var input = file.getInputStream()) {
      if (!"%PDF-".equals(new String(input.readNBytes(5), StandardCharsets.US_ASCII))) {
        throw invalid("附件不是有效的 PDF 文件");
      }
    }
    return uploads.upload(file).fileUrl();
  }

  private byte[] readSpdPdf(Scope scope, Stored saved) {
    String remoteId = saved.remoteId();
    if (saved.fileName() == null || !saved.fileName().toLowerCase(java.util.Locale.ROOT).endsWith(".pdf")
        || remoteId == null || !remoteId.matches("(supplier|drug_product):[1-9][0-9]{0,18}")) {
      throw invalid("原附件不是 PDF，请编辑并上传 PDF 附件后再提交");
    }
    String[] ref = remoteId.split(":", 2);
    var reply = remote.scopedLicenseFile(scope.instance(), saved.drug(), ref[0], Long.parseLong(ref[1]),
        scope.user(), scope.supplier(), scope.source()).data();
    if (!MediaType.APPLICATION_PDF_VALUE.equals(reply.path("contentType").asText())) {
      throw invalid("原附件不是 PDF，请编辑并上传 PDF 附件后再提交");
    }
    try {
      byte[] bytes = Base64.getDecoder().decode(reply.path("content").asText());
      if (bytes.length > MAX_PDF || bytes.length < 5
          || !"%PDF-".equals(new String(bytes, 0, 5, StandardCharsets.US_ASCII))) {
        throw invalid("院方附件不是有效的 PDF，请上传替换附件");
      }
      return bytes;
    } catch (IllegalArgumentException invalidContent) {
      throw invalid("院方附件无法读取，请上传替换附件");
    }
  }

  private byte[] readPdf(String reference) throws IOException {
    if (reference == null || !reference.matches("/uploads/licenses/[0-9a-fA-F-]{36}\\.pdf")) {
      throw invalid("证照需要上传 PDF 附件");
    }
    Path file = root.resolve(reference.substring("/uploads/licenses/".length()));
    if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) throw invalid("证照附件已丢失，请重新上传");
    try (var input = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
      byte[] bytes = input.readNBytes(MAX_PDF + 1);
      if (bytes.length < 5 || bytes.length > MAX_PDF) throw invalid("证照附件为空或超过 10 MiB");
      return bytes;
    }
  }

  private static TypedLicenseQueryController.LicenseType supported(String type) {
    var parsed = TypedLicenseQueryController.parseType(type);
    if (parsed.spdCode() == null) throw invalid("该类型暂无 SPD 药品系统申报接口");
    return parsed;
  }

  private static void requireRevision(String revision, Stored saved) {
    if (!Objects.equals(revision, saved.revision())) throw conflict();
  }

  private static BusinessException conflict() {
    return new BusinessException("LICENSE_DRAFT_CHANGED", "证照资料已变化，请重新查询", HttpStatus.CONFLICT);
  }

  private static BusinessException invalid(String message) {
    return new BusinessException("LICENSE_DRAFT_INVALID", message);
  }

  public record SavedDraft(long id, String revision) {}

  private SavedDraft savedDraft(TypedLicenseQueryController.LicenseType kind, Scope scope,
      String condition, Object value) {
    return db.queryForObject("SELECT l.id," + REVISION + " FROM " + kind.table() + " l " + OWNED_SCOPE
        + " AND " + condition, (row, index) -> new SavedDraft(row.getLong(1), row.getString(2)),
        scope.tenant(), scope.instance(), scope.user(), scope.supplier(), scope.source(), value);
  }

  private static ApiResponse<Map<String, Boolean>> done() {
    return ApiResponse.success(Map.of("success", true));
  }
}
