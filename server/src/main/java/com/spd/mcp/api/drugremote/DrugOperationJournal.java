package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.common.BusinessException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 对接技术记录，仅保存核实原请求所需的元数据。 */
@Service
public class DrugOperationJournal {
  private static final Logger log = LoggerFactory.getLogger(DrugOperationJournal.class);
  private final JdbcTemplate db;

  public DrugOperationJournal(JdbcTemplate db) {
    this.db = db;
  }

  public record Scope(long tenant, String instance, long user, long supplier, String client, String base) {
    static Scope from(long tenant, String instance, Map<String, Object> config) {
      return new Scope(tenant, instance, ((Number) config.get("user_id")).longValue(),
          ((Number) config.get("supplier_id")).longValue(), config.get("client_id").toString(),
          config.get("api_base_url").toString());
    }
  }

  public enum Kind { SUBMISSION, CONTRACT_UPLOAD, RETURN_SIGN, EDIT }
  public record Attempt(Scope scope, Kind kind, String key, String id) {}
  public record Item(String id, String requestKey, Kind kind, Long drugId, boolean accepted,
                     String errorCode, Instant createdAt, Instant updatedAt) {}
  record OwnedOperation(Item item, Scope scope) {}

  private static final String OWNED = """
      FROM spd_drug_operation o
      JOIN sys_user u ON u.tenant_id=o.tenant_id AND u.id=o.user_id AND u.deleted=0 AND u.status=1
      JOIN spd_instance i ON i.tenant_id=o.tenant_id AND i.id=o.instance_id AND i.enabled=1
      JOIN spd_drug_access_config c ON c.tenant_id=o.tenant_id AND c.instance_id=o.instance_id
        AND c.enabled=1 AND BINARY c.client_id=BINARY o.client_id AND BINARY c.api_base_url=BINARY o.api_base_url
      JOIN spd_drug_subject_binding b ON b.tenant_id=o.tenant_id AND b.instance_id=o.instance_id
        AND b.user_id=o.user_id AND b.supplier_id=o.supplier_id AND b.enabled=1
      WHERE o.tenant_id=? AND o.instance_id=? AND u.username=?
        AND o.kind IN ('SUBMISSION','CONTRACT_UPLOAD','EDIT')
      """ + DrugMasterLinks.ACTIVE_HOSPITAL;

  @Transactional
  public Attempt begin(Scope scope, Kind kind, String key, String target, Long drugId) {
    String attemptId = UUID.randomUUID().toString();
    db.update("""
        INSERT INTO spd_drug_operation(id,tenant_id,instance_id,user_id,supplier_id,client_id,api_base_url,
          kind,request_key,target,drug_id,attempt_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id
        """, UUID.randomUUID().toString(), scope.tenant(), scope.instance(), scope.user(), scope.supplier(),
        scope.client(), scope.base(), kind.name(), key, target, drugId, attemptId);
    int updated = db.update("""
        UPDATE spd_drug_operation SET attempt_id=?, updated_at=CURRENT_TIMESTAMP(3),
          error_code=CASE WHEN accepted THEN error_code ELSE NULL END
        WHERE tenant_id=? AND instance_id=? AND user_id=? AND kind=? AND request_key=?
          AND supplier_id=? AND BINARY client_id=BINARY ? AND BINARY api_base_url=BINARY ? AND BINARY target=BINARY ?
        """, attemptId, scope.tenant(), scope.instance(), scope.user(), kind.name(), key,
        scope.supplier(), scope.client(), scope.base(), target);
    if (updated != 1) {
      throw new BusinessException("DRUG_OPERATION_SCOPE_CHANGED", "原请求号对应的医院绑定或操作目标已变化", HttpStatus.CONFLICT);
    }
    return new Attempt(scope, kind, key, attemptId);
  }

  public void failed(Attempt attempt, String code) {
    if (attempt == null) return;
    Scope s = attempt.scope();
    try {
      db.update("""
          UPDATE spd_drug_operation SET error_code=?, updated_at=CURRENT_TIMESTAMP(3)
          WHERE tenant_id=? AND instance_id=? AND user_id=? AND kind=? AND request_key=?
            AND attempt_id=? AND accepted=FALSE
          """, code, s.tenant(), s.instance(), s.user(), attempt.kind().name(), attempt.key(), attempt.id());
    } catch (DataAccessException e) {
      log.warn("Could not update drug operation failure");
    }
  }

  public void accepted(Scope scope, Kind kind, String key, Long drugId) {
    try {
      db.update("""
          UPDATE spd_drug_operation SET accepted=TRUE, error_code=NULL, updated_at=CURRENT_TIMESTAMP(3)
          WHERE tenant_id=? AND instance_id=? AND user_id=? AND kind=? AND request_key=?
            AND supplier_id=? AND BINARY client_id=BINARY ? AND BINARY api_base_url=BINARY ? AND drug_id <=> ?
          """, scope.tenant(), scope.instance(), scope.user(), kind.name(), key,
          scope.supplier(), scope.client(), scope.base(), drugId);
    } catch (DataAccessException e) {
      log.warn("Could not update drug operation acceptance");
    }
  }

  List<OwnedOperation> find(long tenant, String instance, String username, String id, int offset) {
    return db.query("SELECT o.* " + OWNED + """
        AND (? IS NULL OR o.id=?)
        ORDER BY o.created_at DESC, o.id DESC LIMIT 21 OFFSET ?
        """, (rs, index) -> new OwnedOperation(
        new Item(rs.getString("id"), rs.getString("request_key"), Kind.valueOf(rs.getString("kind")),
            rs.getObject("drug_id", Long.class), rs.getBoolean("accepted"), rs.getString("error_code"),
            rs.getTimestamp("created_at").toInstant(), rs.getTimestamp("updated_at").toInstant()),
        new Scope(tenant, instance, rs.getLong("user_id"), rs.getLong("supplier_id"),
            rs.getString("client_id"), rs.getString("api_base_url"))),
        tenant, instance, username, id, id, offset);
  }

  static void requireScope(Scope expected, Scope current) {
    if (expected != null && !expected.equals(current)) {
      throw new BusinessException("DRUG_OPERATION_SCOPE_CHANGED", "原请求绑定已变化", HttpStatus.FORBIDDEN);
    }
  }
}
