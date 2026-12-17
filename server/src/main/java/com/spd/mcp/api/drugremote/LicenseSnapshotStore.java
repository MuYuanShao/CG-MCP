package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Objects;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

final class LicenseSnapshotStore {
  private record Type(String code, String table, boolean supplier) {
    String category() {
      return supplier ? "supplier" : "drug_product";
    }
  }

  private static final List<Type> TYPES = List.of(
      new Type("BUSINESS_LICENSE", "business", true),
      new Type("OPERATION_LICENSE", "operation", true),
      new Type("GSP_CERT", "gsp", true),
      new Type("GMP_CERT", "gmp", true),
      new Type("AUTHORIZATION", "authorization", true),
      new Type("QUALITY_AGREEMENT", "quality_agreement", true),
      new Type("REGISTRATION", "drug_registration", false),
      new Type("IMPORT_REG", "import_registration", false),
      new Type("INSPECTION", "inspection", false),
      new Type("PACKAGE_INSERT", "package_insert", false),
      new Type("BIO_BATCH", "bio_batch", false),
      new Type("SUPPLEMENT", "supplement", false));

  private static final String SNAPSHOT_SCOPE =
      "tenant_id=? AND instance_id=? AND user_id=? AND supplier_id=? AND drug_id=? AND source_key=?";
  private static final String TYPED_SCOPE = """
      tenant_id=? AND spd_instance_id=? AND spd_user_id=? AND spd_supplier_id=?
      AND spd_drug_id=? AND spd_source_key=? AND source_kind='SPD'
      """;

  private final JdbcTemplate db;
  private final ObjectMapper mapper;

  LicenseSnapshotStore(JdbcTemplate db, ObjectMapper mapper) {
    this.db = db;
    this.mapper = mapper;
  }

  void replace(Object[] key, JsonNode current, Timestamp started, List<LicenseApprovalLinker.Link> links) {
    transaction().executeWithoutResult(status -> {
      saveSnapshot(key, current.toString(), started, false);
      Timestamp savedAt = db.queryForObject(
          "SELECT synced_at FROM spd_drug_license_snapshot WHERE " + SNAPSHOT_SCOPE + " FOR UPDATE",
          Timestamp.class, key);
      if (!started.equals(savedAt)) return;
      String payload = db.queryForObject(
          "SELECT payload FROM spd_drug_license_snapshot WHERE " + SNAPSHOT_SCOPE + " FOR UPDATE",
          String.class, key);
      // The snapshot remains the authority if two responses have the same timestamp.
      JsonNode accepted;
      try {
        accepted = mapper.readTree(payload);
      } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
        throw new IllegalStateException("无法读取已保存的 SPD 证照快照", error);
      }
      if (accepted.equals(current)) {
        for (var link : links) {
          db.update("""
              UPDATE %s SET spd_record_id=?
              WHERE tenant_id=? AND id=? AND source_kind='LOCAL' AND spd_record_id IS NULL
                AND spd_instance_id=? AND spd_user_id=? AND spd_supplier_id=? AND spd_drug_id=? AND spd_source_key=?
              """.formatted(link.type().table()), link.remoteId(), key[0], link.localId(), key[1],
              key[2], key[3], link.drugId(), key[5]);
        }
      }
      for (Type type : TYPES) {
        for (JsonNode record : accepted) {
          if (type.code().equals(record.path("licenseType").asText())
              && type.category().equals(record.path("category").asText())) {
            saveRecord(type, key, record, started);
          }
        }
        deleteRows(type, key, "<>", started);
      }
    });
  }

  void revoke(Object[] key, Timestamp started) {
    transaction().executeWithoutResult(status -> {
      // Preserve the revocation version so older in-flight responses cannot restore it.
      saveSnapshot(key, "[]", started, true);
      for (Type type : TYPES) deleteRows(type, key, "<=", started);
    });
  }

  private void saveSnapshot(Object[] key, String payload, Timestamp started, boolean revoke) {
    var args = java.util.Arrays.copyOf(key, key.length + 2);
    args[key.length] = payload;
    args[key.length + 1] = started;
    db.update("""
        INSERT INTO spd_drug_license_snapshot
            (tenant_id, instance_id, user_id, supplier_id, drug_id, source_key, payload, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          payload=IF(VALUES(synced_at)%ssynced_at,VALUES(payload),payload),
          synced_at=GREATEST(synced_at,VALUES(synced_at))
        """.formatted(revoke ? ">=" : ">"), args);
  }

  private void saveRecord(Type type, Object[] key, JsonNode record, Timestamp started) {
    String id = record.path("id").asText();
    if (!id.matches(type.category() + ":[1-9][0-9]*") || id.length() > 64) return;
    LocalDate expiry = date(record, "expiryDate");
    if (type.supplier() ? expiry == null : ((Number) key[4]).longValue() <= 0) return;
    String number = record.path("licenseNo").asText(null);
    if (number != null && number.codePointCount(0, number.length()) > 64) return;
    String attachment = record.path("fileName").asText(null);
    if (attachment != null && attachment.codePointCount(0, attachment.length()) > 128) attachment = null;
    String subject = type.supplier() ? "supplier_id" : "drug_id";
    db.update("""
        INSERT INTO mcp_license_%s
          (tenant_id, source_kind, source_identity, spd_instance_id, spd_user_id, spd_supplier_id,
           spd_drug_id, spd_source_key, spd_record_id, license_no, issue_date, expiry_date,
           attachment_name, synced_at, %s)
        VALUES (?, 'SPD', SHA2(CAST(JSON_ARRAY(?, ?, ?, ?, ?, ?) AS CHAR), 256),
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE license_no=IF(updated_at IS NULL,VALUES(license_no),license_no),
          issue_date=IF(updated_at IS NULL,VALUES(issue_date),issue_date),
          expiry_date=IF(updated_at IS NULL,VALUES(expiry_date),expiry_date),
          attachment_name=IF(updated_at IS NULL,VALUES(attachment_name),attachment_name),
          synced_at=VALUES(synced_at)
        """.formatted(type.table(), subject), key[0], key[1], key[2], key[3], key[4], key[5], id,
        key[1], key[2], key[3], key[4], key[5], id, number, date(record, "issueDate"), expiry,
        attachment, started, key[type.supplier() ? 3 : 4]);
  }

  private void deleteRows(Type type, Object[] key, String comparison, Timestamp timestamp) {
    db.update("DELETE FROM mcp_license_" + type.table() + " WHERE " + TYPED_SCOPE
        + " AND updated_at IS NULL AND synced_at" + comparison + "?", withTimestamp(key, timestamp));
  }

  private static Object[] withTimestamp(Object[] key, Timestamp timestamp) {
    var args = java.util.Arrays.copyOf(key, key.length + 1);
    args[key.length] = timestamp;
    return args;
  }

  private static LocalDate date(JsonNode record, String field) {
    String value = record.path(field).asText(null);
    if (value == null) return null;
    try {
      return LocalDate.parse(value);
    } catch (DateTimeParseException invalid) {
      return null;
    }
  }

  private TransactionTemplate transaction() {
    return new TransactionTemplate(new DataSourceTransactionManager(Objects.requireNonNull(db.getDataSource())));
  }
}
