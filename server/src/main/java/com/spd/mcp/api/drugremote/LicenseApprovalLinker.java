package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.spd.mcp.api.common.BusinessException;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.function.BiFunction;
import org.springframework.jdbc.core.JdbcTemplate;

/** Link an approved MCP draft to its formal SPD record only with scoped, exact evidence. */
final class LicenseApprovalLinker {
  private static final int MAX_PDF_BYTES = 10 * 1024 * 1024;

  record Link(TypedLicenseQueryController.LicenseType type, long localId, long drugId, String remoteId) {}
  private record LocalRecord(TypedLicenseQueryController.LicenseType type, long id) {}

  private final JdbcTemplate db;
  private final Path root;

  LicenseApprovalLinker(JdbcTemplate db, String uploadDirectory) {
    this.db = db;
    this.root = Path.of(uploadDirectory).toAbsolutePath().normalize();
  }

  List<Link> find(Object[] key, JsonNode current, BiFunction<String, Long, JsonNode> download) {
    var proven = new ArrayList<Link>();
    var counts = new HashMap<LocalRecord, Integer>();
    for (JsonNode item : current) {
      String code = item.path("licenseType").asText();
      String category = item.path("category").asText();
      String remoteId = item.path("id").asText();
      String number = item.path("licenseNo").asText(null);
      String filename = item.path("fileName").asText(null);
      if (!List.of("supplier", "drug_product").contains(category) || number == null || filename == null
          || !remoteId.matches(category + ":[1-9][0-9]{0,18}")) continue;
      var type = java.util.Arrays.stream(TypedLicenseQueryController.LicenseType.values())
          .filter(candidate -> code.equals(candidate.spdCode())
              && candidate.enterprise() == "supplier".equals(category))
          .findFirst().orElse(null);
      if (type == null) continue;
      long drugId = type.enterprise() ? 0 : ((Number) key[4]).longValue();
      if (!type.enterprise() && drugId <= 0) continue;

      // The approval record retains the original metadata and immutable file reference.
      // Binding scope and type are checked before looking at the contents of either file.
      var matches = db.queryForList("""
          SELECT l.id,l.spd_record_id,job.local_file_ref
          FROM %s l JOIN mcp_license_submission job
            ON job.tenant_id=l.tenant_id AND job.instance_id=l.spd_instance_id
            AND job.user_id=l.spd_user_id AND job.supplier_id=l.spd_supplier_id
            AND job.source_key=l.spd_source_key AND job.license_id=l.id
          WHERE l.tenant_id=? AND l.source_kind='LOCAL' AND l.spd_instance_id=? AND l.spd_user_id=?
            AND l.spd_supplier_id=? AND l.spd_drug_id=? AND l.spd_source_key=?
            AND job.license_type=? AND job.state='APPROVED'
            AND BINARY job.license_no = BINARY ?
            AND JSON_VALUE(job.request_payload,'$.issueDate') <=> ?
            AND JSON_VALUE(job.request_payload,'$.expiryDate') <=> ?
            AND BINARY JSON_VALUE(job.request_payload,'$.fileName') = BINARY ?
            AND NOT EXISTS (SELECT 1 FROM mcp_license_submission newer
              WHERE newer.tenant_id=job.tenant_id AND newer.instance_id=job.instance_id
                AND newer.user_id=job.user_id AND newer.license_type=job.license_type
                AND newer.license_id=job.license_id AND newer.state='APPROVED' AND newer.id>job.id)
          ORDER BY l.id LIMIT 2
          """.formatted(type.table()), key[0], key[1], key[2], key[3], drugId, key[5], type.name(),
          number, item.path("issueDate").asText(null), item.path("expiryDate").asText(null), filename);
      if (matches.size() != 1) continue;
      long localId = ((Number) matches.get(0).get("id")).longValue();
      // Keep an existing proven identity stable. It is never linked to a second remote record.
      if (matches.get(0).get("spd_record_id") != null) continue;
      if (!samePdf((String) matches.get(0).get("local_file_ref"), category, remoteId, download)) continue;
      proven.add(new Link(type, localId, drugId, remoteId));
      counts.merge(new LocalRecord(type, localId), 1, Integer::sum);
    }
    return proven.stream().filter(link -> counts.get(new LocalRecord(link.type(), link.localId())) == 1).toList();
  }

  private boolean samePdf(String reference, String category, String remoteId, BiFunction<String, Long, JsonNode> download) {
    if (reference == null || !reference.matches("/uploads/licenses/[0-9a-fA-F-]{36}\\.pdf")) return false;
    Path path = root.resolve(reference.substring("/uploads/licenses/".length()));
    if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) return false;
    try (var input = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS)) {
      byte[] local = input.readNBytes(MAX_PDF_BYTES + 1);
      if (local.length == 0 || local.length > MAX_PDF_BYTES) return false;
      long id = Long.parseLong(remoteId.substring(remoteId.indexOf(':') + 1));
      JsonNode remote = download.apply(category, id);
      if (!"application/pdf".equals(remote.path("contentType").asText())) return false;
      byte[] content = Base64.getDecoder().decode(remote.path("content").asText());
      return MessageDigest.isEqual(local, content);
    } catch (IOException | IllegalArgumentException | BusinessException unavailable) {
      // A missing or unavailable file is insufficient evidence for merging records.
      return false;
    }
  }
}
