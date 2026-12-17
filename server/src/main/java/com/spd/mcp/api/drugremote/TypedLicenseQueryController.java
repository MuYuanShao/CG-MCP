package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.common.PageResult;
import com.spd.mcp.api.common.TextWorkbook;
import com.spd.mcp.api.license.LegacyLicenseAccess;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import com.spd.mcp.api.masterdata.MasterAccessPolicy;
import com.spd.mcp.api.tenant.TenantContext;
import java.sql.Date;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.PathVariable;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/licenses")
public class TypedLicenseQueryController {
  private static final String LEGACY_REVIEW = "LEGACY_REVIEW";
  private static final String LEGACY_REVIEW_SCOPE = """
      FROM mcp_license_migration_review review
      JOIN biz_license legacy ON legacy.tenant_id=review.tenant_id AND legacy.id=review.legacy_id
      LEFT JOIN biz_hospital hospital ON hospital.tenant_id=legacy.tenant_id AND hospital.id=legacy.hospital_id
      LEFT JOIN biz_product product ON product.tenant_id=legacy.tenant_id AND product.id=legacy.product_id
        AND product.deleted=0
      WHERE review.tenant_id=? AND review.source_kind='LOCAL' AND legacy.deleted=0
      """;

  enum LicenseType {
    BUSINESS("营业执照"),
    OPERATION("经营许可证"),
    GSP("GSP 证书"),
    GMP("GMP 证书"),
    AUTHORIZATION("授权书"),
    QUALITY_AGREEMENT("质量协议"),
    MANUFACTURING("生产许可证"),
    MANUFACTURER_AUTHORIZATION("厂家授权书"),
    LEGAL_REPRESENTATIVE_AUTHORIZATION("法人代表人授权书"),
    LEGAL_REPRESENTATIVE_ID("法定代表人身份证"),
    AUTHORIZED_PERSON_ID("被授权人身份证"),
    DRUG_REGISTRATION("药品注册证书"),
    IMPORT_REGISTRATION("进口注册证"),
    INSPECTION("检验报告"),
    PACKAGE_INSERT("说明书"),
    BIO_BATCH("生物制品批签发"),
    SUPPLEMENT("补充批件"),
    DEVICE_REGISTRATION("医疗器械注册证"),
    CONTRACT("合同"),
    TEMPORARY_PURCHASE("临采申请单"),
    EMERGENCY_PURCHASE("紧急采购单"),
    NEGOTIATION("议价表");

    private final String displayName;

    LicenseType(String displayName) {
      this.displayName = displayName;
    }

    String spdCode() {
      return switch (this) {
        case BUSINESS -> "BUSINESS_LICENSE";
        case OPERATION -> "OPERATION_LICENSE";
        case GSP -> "GSP_CERT";
        case GMP -> "GMP_CERT";
        case DRUG_REGISTRATION -> "REGISTRATION";
        case IMPORT_REGISTRATION -> "IMPORT_REG";
        case AUTHORIZATION, QUALITY_AGREEMENT, INSPECTION, PACKAGE_INSERT, BIO_BATCH, SUPPLEMENT -> name();
        default -> null;
      };
    }

    boolean enterprise() {
      return ordinal() <= QUALITY_AGREEMENT.ordinal();
    }

    String table() {
      return "mcp_license_" + name().toLowerCase(Locale.ROOT);
    }
  }

  public record LicenseRow(long id, String licenseNo, String licenseName, Long hospitalId,
      String hospitalName, Long supplierId, Long drugId, Long productId, String relatedProduct,
      LocalDate issueDate, LocalDate expiryDate, String attachmentName, Integer status, String remark, boolean hasAttachment,
      String instanceId, String drugRef, String supplierName, boolean editable, String revision, boolean canSubmit) {}

  private final JdbcTemplate db;
  private final TenantContext tenant;
  private final AuthContext auth;
  private final DrugRemoteQueryController remote;

  @Value("${app.upload.license-dir:uploads/licenses}")
  private String attachmentDirectory;

  private record QueryScope(String from, StringBuilder where, ArrayList<Object> args) {}
  private record Attachment(String source, String instance, Long user, Long supplier, Long drug,
      String sourceKey, String remoteId, String path) {}

  public TypedLicenseQueryController(JdbcTemplate db, TenantContext tenant, AuthContext auth,
      DrugRemoteQueryController remote) {
    this.db = db;
    this.tenant = tenant;
    this.auth = auth;
    this.remote = remote;
  }

  @GetMapping("/typed")
  @Transactional(readOnly = true)
  public ApiResponse<PageResult<LicenseRow>> search(
      @RequestParam(required = false) String type,
      @RequestParam(required = false) Long hospitalId,
      @RequestParam(required = false) Long supplierId,
      @RequestParam(required = false) Long drugId,
      @RequestParam(required = false) Long productId,
      @RequestParam(required = false) String licenseNo,
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "25") int size,
      @RequestParam(defaultValue = "") String view) {
    if (page < 1 || size < 1 || size > 100) {
      throw new BusinessException("LICENSE_PAGE_INVALID", "页码须从 1 开始，每页最多 100 条");
    }
    return searchFiltered(type, hospitalId, supplierId, drugId, productId, licenseNo, page, size, false, view);
  }

  @GetMapping("/typed/export")
  @Transactional(readOnly = true)
  public ResponseEntity<byte[]> export(
      @RequestParam(required = false) String type,
      @RequestParam(required = false) Long hospitalId,
      @RequestParam(required = false) Long supplierId,
      @RequestParam(required = false) Long drugId,
      @RequestParam(required = false) Long productId,
      @RequestParam(required = false) String licenseNo, @RequestParam(defaultValue = "") String view) throws IOException {
    var result = searchFiltered(type, hospitalId, supplierId, drugId, productId, licenseNo, 1, 5000, true, view).data();
    boolean review = isLegacyReview(type);
    String typeName = review || result.records().isEmpty() ? "" : parseType(type).displayName;
    List<String> headers = new ArrayList<>(List.of("证照编号", "证照类型", "医院", "供应商 ID",
        "品规或商品", "签发日期", "到期日期", "附件"));
    if (review) headers.add("复核原因");
    var rows = result.records().stream().map(row -> {
      List<String> values = new ArrayList<>(List.of(
          Objects.toString(row.licenseNo(), ""), review ? Objects.toString(row.licenseName(), "") : typeName,
          Objects.toString(row.hospitalName(), Objects.toString(row.hospitalId(), "")),
          Objects.toString(row.supplierId(), ""),
          Objects.toString(row.relatedProduct(), Objects.toString(row.drugId(), Objects.toString(row.productId(), ""))),
          Objects.toString(row.issueDate(), ""), Objects.toString(row.expiryDate(), ""),
          Objects.toString(row.attachmentName(), "")));
      if (review) values.add(Objects.toString(row.remark(), ""));
      return values;
    }).toList();
    byte[] bytes = TextWorkbook.write("证照查询结果", headers, rows);
    return ResponseEntity.ok()
        .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
        .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
            .filename("证照查询结果.xlsx", StandardCharsets.UTF_8).build().toString())
        .header(HttpHeaders.CACHE_CONTROL, "no-store")
        .body(bytes);
  }

  public ApiResponse<PageResult<LicenseRow>> search(String type, Long hospitalId, Long supplierId,
      Long drugId, Long productId, String licenseNo, int page, int size) {
    return search(type,hospitalId,supplierId,drugId,productId,licenseNo,page,size,"");
  }

  public ResponseEntity<byte[]> export(String type, Long hospitalId, Long supplierId,
      Long drugId, Long productId, String licenseNo) throws IOException {
    return export(type,hospitalId,supplierId,drugId,productId,licenseNo,"");
  }

  private ApiResponse<PageResult<LicenseRow>> searchFiltered(String type, Long hospitalId, Long supplierId,
      Long drugId, Long productId, String licenseNo, int page, int size, boolean exporting, String view) {
    if (!Set.of("", "catalog", "drafts").contains(view)) throw new BusinessException("LICENSE_VIEW_INVALID", "证照视图无效");
    if (type == null || type.isBlank() || "ALL".equalsIgnoreCase(type.trim()) || "全部".equals(type.trim())) {
      return empty(page, size);
    }
    if (isLegacyReview(type)) {
      long tenantId = LegacyLicenseAccess.require(auth, "licenses:view");
      if (view.equals("drafts") || supplierId != null || drugId != null) return empty(page, size);
      return searchLegacyReview(tenantId, hospitalId, productId, licenseNo, page, size, exporting);
    }
    LicenseType licenseType = parseType(type);
    QueryScope scope = queryScope(licenseType);
    if (scope == null) return empty(page, size);
    var where = scope.where();
    var args = scope.args();
    String from = scope.from();
    appendId(where, args, "COALESCE(l.hospital_id, hm.hospital_id)", hospitalId);
    appendId(where, args, "l.spd_supplier_id", supplierId);
    appendId(where, args, "l.spd_drug_id", drugId);
    appendId(where, args, "l.product_id", productId);
    if (licenseNo != null && !licenseNo.isBlank()) {
      where.append(" AND LOCATE(?, l.license_no) > 0");
      args.add(licenseNo.trim());
    }

    if (!view.isEmpty()) {
      String currentSubmission = """
          FROM mcp_license_submission job WHERE job.tenant_id=l.tenant_id
            AND job.instance_id=l.spd_instance_id AND job.user_id=l.spd_user_id
            AND job.supplier_id=l.spd_supplier_id AND job.source_key=l.spd_source_key
            AND job.license_type=? AND job.license_id=l.id
            AND job.license_revision=CAST(COALESCE(l.updated_at,l.synced_at) AS CHAR)
          """;
      if (view.equals("catalog")) {
        where.append(" AND ((l.source_kind='SPD' AND l.updated_at IS NULL)"
            + " OR (l.source_kind='LOCAL' AND l.spd_instance_id IS NULL)"
            + " OR EXISTS (SELECT 1 " + currentSubmission + " AND job.state='APPROVED'))");
      } else {
        where.append(" AND l.spd_instance_id IS NOT NULL AND l.updated_at IS NOT NULL"
            + " AND NOT EXISTS (SELECT 1 " + currentSubmission + " AND job.state NOT IN ('FAILED','ROLLED_BACK'))");
      }
      args.add(licenseType.name());
    }

    Long total = db.queryForObject("SELECT COUNT(*)" + from + where, Long.class, args.toArray());
    if (total == null || total == 0) return empty(page, size);
    if (exporting && total > size) {
      throw new BusinessException("LICENSE_EXPORT_TOO_LARGE", "导出最多 5000 条，请缩小查询范围");
    }
    args.add(size);
    args.add((page - 1L) * size);
    var records = db.query("""
        SELECT l.id, l.license_no, NULLIF(TRIM(l.license_name), '') AS license_name, COALESCE(l.hospital_id, hm.hospital_id) AS hospital_id,
               COALESCE(l.hospital_name, h.hospital_name, instance.name) AS hospital_name, l.spd_supplier_id, l.spd_drug_id,
               l.product_id,
               COALESCE(NULLIF(NULLIF(l.related_product, ''), '-'),
                 NULLIF(CONCAT_WS(' · ', product.product_name, NULLIF(product.spec, ''), product.product_code), ''))
                 AS related_product,
               l.issue_date, l.expiry_date, l.attachment_name,
               l.legacy_status, l.remark, l.spd_instance_id, CAST(l.spd_drug_id AS CHAR) AS drug_ref,
               supplier.supplier_name, l.source_kind, CAST(COALESCE(l.updated_at, l.synced_at) AS CHAR) AS revision,
               (l.source_kind = 'LOCAL' OR l.updated_at IS NOT NULL) AS can_submit,
               (NULLIF(l.attachment_name, '') IS NOT NULL OR NULLIF(l.file_path, '') IS NOT NULL) AS has_attachment
        """ + from + where + " ORDER BY l.id DESC LIMIT ? OFFSET ?", (rs, row) -> new LicenseRow(
        rs.getLong("id"), rs.getString("license_no"),
        Objects.toString(rs.getString("license_name"), licenseType.displayName),
        rs.getObject("hospital_id", Long.class), rs.getString("hospital_name"),
        rs.getObject("spd_supplier_id", Long.class), rs.getObject("spd_drug_id", Long.class),
        rs.getObject("product_id", Long.class), rs.getString("related_product"),
        localDate(rs.getDate("issue_date")), localDate(rs.getDate("expiry_date")),
        rs.getString("attachment_name"), rs.getObject("legacy_status", Integer.class), rs.getString("remark"), rs.getBoolean("has_attachment"), rs.getString("spd_instance_id"), rs.getString("drug_ref"),
        rs.getString("supplier_name"), licenseType.spdCode() != null && rs.getString("spd_instance_id") != null,
        rs.getString("revision"), rs.getBoolean("can_submit")),
        args.toArray());
    return ApiResponse.success(new PageResult<>(records, total, page, size));
  }

  private ApiResponse<PageResult<LicenseRow>> searchLegacyReview(long tenantId, Long hospitalId,
      Long productId, String licenseNo, int page, int size, boolean exporting) {
    var scope = new StringBuilder(LEGACY_REVIEW_SCOPE);
    var args = new ArrayList<Object>();
    args.add(tenantId);
    appendId(scope, args, "legacy.hospital_id", hospitalId);
    appendId(scope, args, "legacy.product_id", productId);
    if (licenseNo != null && !licenseNo.isBlank()) {
      scope.append(" AND LOCATE(?,legacy.license_code)>0");
      args.add(licenseNo.trim());
    }
    Long total = db.queryForObject("SELECT COUNT(*) " + scope, Long.class, args.toArray());
    if (total == null || total == 0) return empty(page, size);
    if (exporting && total > size) {
      throw new BusinessException("LICENSE_EXPORT_TOO_LARGE", "导出最多 5000 条，请缩小查询范围");
    }
    args.add(size);
    args.add((page - 1L) * size);
    var records = db.query("""
        SELECT legacy.id, legacy.license_code, COALESCE(review.original_type,legacy.license_type) AS original_type,
          legacy.hospital_id, COALESCE(NULLIF(legacy.hospital_name,''),hospital.hospital_name) AS hospital_name,
          legacy.product_id, COALESCE(NULLIF(legacy.related_product,''),product.product_name) AS related_product,
          legacy.issue_date, legacy.expiry_date, legacy.status, review.reason,
          (legacy.file_url LIKE '/uploads/licenses/%') AS has_attachment
        """ + scope + " ORDER BY legacy.id DESC LIMIT ? OFFSET ?", (row, index) -> new LicenseRow(
        row.getLong("id"), row.getString("license_code"), row.getString("original_type"),
        row.getObject("hospital_id", Long.class), row.getString("hospital_name"),
        null, null, row.getObject("product_id", Long.class), row.getString("related_product"),
        localDate(row.getDate("issue_date")), localDate(row.getDate("expiry_date")),
        null, row.getObject("status", Integer.class), legacyReason(row.getString("reason")),
        row.getBoolean("has_attachment"), null, null, null, false, null, false), args.toArray());
    return ApiResponse.success(new PageResult<>(records, total, page, size));
  }

  @GetMapping("/typed/{type}/{id}/attachment")
  public ResponseEntity<Object> attachment(@PathVariable String type, @PathVariable long id) throws IOException {
    if (isLegacyReview(type)) {
      long tenantId = LegacyLicenseAccess.require(auth, "licenses:view");
      if (id < 1) throw missingAttachment();
      var paths = db.queryForList("SELECT legacy.file_url " + LEGACY_REVIEW_SCOPE + " AND legacy.id=?",
          String.class, tenantId, id);
      if (paths.size() != 1) throw missingAttachment();
      return attachmentResponse(ApiResponse.success(readLocalAttachment(paths.get(0))));
    }
    QueryScope scope = queryScope(parseType(type));
    if (scope == null || id < 1) throw missingAttachment();
    scope.args().add(id);
    var matches = db.query("""
        SELECT l.source_kind, l.spd_instance_id, l.spd_user_id, l.spd_supplier_id, l.spd_drug_id,
               l.spd_source_key, l.spd_record_id, l.file_path
        """ + scope.from() + scope.where() + " AND l.id = ?", (row, index) -> new Attachment(
        row.getString("source_kind"), row.getString("spd_instance_id"), row.getObject("spd_user_id", Long.class),
        row.getObject("spd_supplier_id", Long.class), row.getObject("spd_drug_id", Long.class),
        row.getString("spd_source_key"), row.getString("spd_record_id"), row.getString("file_path")),
        scope.args().toArray());
    if (matches.size() != 1) throw missingAttachment();
    Attachment file = matches.get(0);
    if ("SPD".equals(file.source()) && file.path() == null) {
      if (file.remoteId() == null || !file.remoteId().matches("(supplier|drug_product):[1-9][0-9]{0,18}")) {
        throw missingAttachment();
      }
      String[] remoteId = file.remoteId().split(":", 2);
      final long idAtHospital;
      try {
        idAtHospital = Long.parseLong(remoteId[1]);
      } catch (NumberFormatException invalid) {
        throw missingAttachment();
      }
      return attachmentResponse(remote.scopedLicenseFile(file.instance(), file.drug(), remoteId[0], idAtHospital,
          file.user(), file.supplier(), file.sourceKey()));
    }
    return attachmentResponse(ApiResponse.success(readLocalAttachment(file.path())));
  }

  private static ResponseEntity<Object> attachmentResponse(Object body) {
    return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store").body(body);
  }

  private Map<String, String> readLocalAttachment(String reference) throws IOException {
    if (reference == null || !reference.matches("/uploads/licenses/[0-9a-fA-F-]{36}\\.(pdf|png|jpe?g|gif|webp)")) {
      throw missingAttachment();
    }
    Path root = Path.of(attachmentDirectory).toAbsolutePath().normalize();
    Path file = root.resolve(reference.substring("/uploads/licenses/".length()));
    if (!Files.isRegularFile(file, java.nio.file.LinkOption.NOFOLLOW_LINKS)) throw missingAttachment();
    final int maxBytes = 10 * 1024 * 1024;
    byte[] bytes;
    try (var input = Files.newInputStream(file, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
      bytes = input.readNBytes(maxBytes + 1);
    }
    if (bytes.length == 0 || bytes.length > maxBytes) throw missingAttachment();
    String contentType = switch (reference.substring(reference.lastIndexOf('.') + 1)) {
      case "pdf" -> "application/pdf";
      case "png" -> "image/png";
      case "gif" -> "image/gif";
      case "webp" -> "image/webp";
      default -> "image/jpeg";
    };
    return Map.of("contentType", contentType, "content", Base64.getEncoder().encodeToString(bytes));
  }

  private static BusinessException missingAttachment() {
    return new BusinessException("LICENSE_ATTACHMENT_NOT_FOUND", "证照附件不存在或无权查看", HttpStatus.NOT_FOUND);
  }

  private static boolean isLegacyReview(String type) {
    return type != null && LEGACY_REVIEW.equalsIgnoreCase(type.trim());
  }

  private static String legacyReason(String reason) {
    return switch (reason) {
      case "SUPPLIER_SCOPE_UNVERIFIED" -> "历史记录的供应商归属待核实";
      case "SUPPLIER_EXPIRY_MISSING" -> "历史记录缺少到期日期";
      case "LICENSE_NUMBER_TOO_LONG" -> "原证照编号超出分类表长度限制";
      case "REGISTRATION_SCOPE_UNVERIFIED" -> "历史注册证关联的品规待核实";
      default -> "历史证照类型或来源待核实";
    };
  }

  static LicenseType parseType(String type) {
    final LicenseType licenseType;
    try {
      licenseType = LicenseType.valueOf(type.trim().toUpperCase(Locale.ROOT));
    } catch (IllegalArgumentException invalidType) {
      throw new BusinessException("LICENSE_TYPE_INVALID", "请选择有效的证照类型");
    }

    return licenseType;
  }

  private QueryScope queryScope(LicenseType licenseType) {
    var user = auth.currentUser().orElseThrow(() ->
        new BusinessException("AUTH_REQUIRED", "请先登录", HttpStatus.UNAUTHORIZED));
    long tenantId = tenant.currentTenantId();
    boolean manageLocal = MasterAccessPolicy.allowed(db, tenantId, user, "integration:manage");
    boolean readSpd = MasterAccessPolicy.allowed(db, tenantId, user, "drugs:read");

    var args = new ArrayList<Object>();
    args.add(tenantId);
    var allowedSources = new ArrayList<String>();
    if (manageLocal) allowedSources.add("(l.source_kind = 'LOCAL' AND l.spd_instance_id IS NULL)");
    if (readSpd) {
      for (Map<String, Object> binding : activeBindings(tenantId, user.username())) {
        allowedSources.add("""
            (l.spd_instance_id = ? AND l.spd_user_id = ?
             AND l.spd_supplier_id = ? AND l.spd_source_key = ?
             AND (l.source_kind = 'LOCAL' OR EXISTS (SELECT 1 FROM spd_drug_license_snapshot snapshot
               WHERE snapshot.tenant_id = l.tenant_id AND snapshot.instance_id = l.spd_instance_id
                 AND snapshot.user_id = l.spd_user_id AND snapshot.supplier_id = l.spd_supplier_id
                 AND snapshot.drug_id = l.spd_drug_id AND snapshot.source_key = l.spd_source_key
                 AND snapshot.synced_at = l.synced_at)))
            """);
        args.add(binding.get("instance_id"));
        args.add(binding.get("user_id"));
        args.add(binding.get("supplier_id"));
        args.add(remote.snapshotSourceKey(binding));
      }
    }
    if (allowedSources.isEmpty()) return null;

    String from = " FROM " + licenseType.table() + " l LEFT JOIN spd_drug_hospital_mapping hm"
        + " ON hm.tenant_id = l.tenant_id AND hm.instance_id = l.spd_instance_id"
        + " LEFT JOIN biz_hospital h ON h.tenant_id = l.tenant_id AND h.id = hm.hospital_id"
        + " LEFT JOIN spd_drug_supplier_mapping sm ON sm.tenant_id = l.tenant_id"
        + " AND sm.instance_id = l.spd_instance_id AND sm.remote_supplier_id = l.spd_supplier_id"
        + " LEFT JOIN biz_supplier supplier ON supplier.tenant_id = sm.tenant_id AND supplier.id = sm.local_supplier_id"
        + " LEFT JOIN spd_instance instance ON instance.tenant_id = l.tenant_id AND instance.id = l.spd_instance_id"
        + " LEFT JOIN biz_product product ON product.tenant_id = l.tenant_id AND product.id = l.product_id"
        + " AND product.deleted = 0";
    var where = new StringBuilder(" WHERE l.tenant_id = ? AND l.deleted = 0 AND (")
        .append(String.join(" OR ", allowedSources)).append(")");
    // Report and export each proven pair through the original MCP record and workflow identity.
    where.append("""
        AND (l.source_kind <> 'SPD' OR NOT EXISTS (
          SELECT 1 FROM %s linked
          WHERE linked.tenant_id=l.tenant_id AND linked.source_kind='LOCAL'
            AND linked.spd_instance_id=l.spd_instance_id AND linked.spd_user_id=l.spd_user_id
            AND linked.spd_supplier_id=l.spd_supplier_id AND linked.spd_source_key=l.spd_source_key
            AND linked.spd_record_id=l.spd_record_id
        ))
        """.formatted(licenseType.table()));
    return new QueryScope(from, where, args);
  }

  private List<Map<String, Object>> activeBindings(long tenantId, String username) {
    return db.queryForList("""
        SELECT c.instance_id, c.api_base_url, c.client_id, b.user_id, b.supplier_id
        FROM spd_drug_access_config c
        JOIN spd_instance i ON i.tenant_id = c.tenant_id AND i.id = c.instance_id
        JOIN spd_drug_subject_binding b ON b.tenant_id = c.tenant_id AND b.instance_id = c.instance_id
        JOIN sys_user u ON u.tenant_id = b.tenant_id AND u.id = b.user_id
        WHERE c.tenant_id = ? AND u.username = ? AND u.deleted = 0 AND u.status = 1
          AND c.enabled = 1 AND i.enabled = 1 AND b.enabled = 1
        """ + DrugMasterLinks.ACTIVE_HOSPITAL, tenantId, username);
  }

  private static void appendId(StringBuilder where, List<Object> args, String column, Long value) {
    if (value == null) return;
    where.append(" AND ").append(column).append(" = ?");
    args.add(value);
  }

  private static LocalDate localDate(Date value) {
    return value == null ? null : value.toLocalDate();
  }

  private static ApiResponse<PageResult<LicenseRow>> empty(int page, int size) {
    return ApiResponse.success(new PageResult<>(List.of(), 0, page, size));
  }
}
