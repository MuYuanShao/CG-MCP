package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.common.BusinessException;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class LicenseSubmissionWorkflow {
  private static final Logger log = LoggerFactory.getLogger(LicenseSubmissionWorkflow.class);
  static final String LOCKED_STATES = "('QUEUED','SENDING','PENDING','REJECTED')";
  private static final Set<String> DECISIONS = Set.of("PENDING", "APPROVED", "REJECTED");

  private final JdbcTemplate db;
  private final ObjectMapper mapper;
  private final DrugSubmissionTransport transport;

  public LicenseSubmissionWorkflow(JdbcTemplate db, ObjectMapper mapper, DrugSubmissionTransport transport) {
    this.db = db;
    this.mapper = mapper;
    this.transport = transport;
  }

  public record Receipt(String submissionKey, String state, String scheduledAt) {}

  @Transactional
  public Receipt enqueue(DrugOperationJournal.Scope scope, String sourceKey,
      TypedLicenseQueryController.LicenseType type, long id, String revision,
      String key, JsonNode body, String fileRef, Instant requestedTime) {
    var rows = db.queryForList("SELECT CAST(COALESCE(updated_at,synced_at) AS CHAR) revision FROM " + type.table()
        + " WHERE tenant_id=? AND id=? AND deleted=0 AND spd_instance_id=? AND spd_user_id=?"
        + " AND spd_supplier_id=? AND spd_source_key=? FOR UPDATE", scope.tenant(), id,
        scope.instance(), scope.user(), scope.supplier(), sourceKey);
    if (rows.size() != 1 || !revision.equals(rows.get(0).get("revision"))) throw locked();
    var existing = db.queryForList("""
        SELECT submission_key,state,DATE_FORMAT(scheduled_at,'%Y-%m-%dT%H:%i:%sZ') AS scheduled
        FROM mcp_license_submission
        WHERE tenant_id=? AND instance_id=? AND user_id=? AND license_type=? AND license_id=?
        ORDER BY id DESC LIMIT 1 FOR UPDATE
        """, scope.tenant(), scope.instance(), scope.user(), type.name(), id);
    if (!existing.isEmpty()) {
      var latest = existing.get(0);
      String state = latest.get("state").toString();
      if (key.equals(latest.get("submission_key")) && !"FAILED".equals(state)) {
        return new Receipt(key, state, text(latest, "scheduled"));
      }
      if (Set.of("QUEUED", "SENDING", "PENDING", "REJECTED").contains(state)) throw locked();
    }
    Instant now = Instant.now();
    if (requestedTime != null && !requestedTime.isAfter(now)) {
      throw new BusinessException("LICENSE_SCHEDULE_INVALID", "计划发送时间必须晚于当前时间");
    }
    Instant planned = requestedTime == null ? now : requestedTime;
    LocalDateTime scheduled = LocalDateTime.ofInstant(planned, ZoneOffset.UTC);
    db.update("""
        INSERT INTO mcp_license_submission (tenant_id,instance_id,user_id,supplier_id,client_id,api_base_url,
          source_key,license_type,license_id,license_revision,license_no,submission_key,request_payload,
          local_file_ref,state,scheduled_at,next_attempt_at,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'QUEUED',?,?,UTC_TIMESTAMP(6))
        ON DUPLICATE KEY UPDATE state='QUEUED',scheduled_at=VALUES(scheduled_at),next_attempt_at=VALUES(next_attempt_at),
          last_error=NULL,lease_until=NULL,lease_token=NULL
        """, scope.tenant(), scope.instance(), scope.user(), scope.supplier(), scope.client(), scope.base(),
        sourceKey, type.name(), id, revision, body.path("licenseNo").asText(), key, body.toString(),
        fileRef, scheduled, scheduled);
    return new Receipt(key, "QUEUED", planned.toString());
  }

  public void tick() {
    var candidates = db.queryForList("""
        SELECT id FROM mcp_license_submission
        WHERE state IN ('QUEUED','SENDING','PENDING') AND next_attempt_at<=UTC_TIMESTAMP(6)
          AND (lease_until IS NULL OR lease_until<=UTC_TIMESTAMP(6))
        ORDER BY next_attempt_at,id LIMIT 10
        """, Long.class);
    for (long id : candidates) {
      try {
        process(id);
      } catch (RuntimeException error) {
        log.warn("证照任务处理异常，等待租约到期重试。任务 {}", id, error);
      }
    }
  }

  private void process(long id) {
    String lease = UUID.randomUUID().toString();
    int claimed = db.update("""
        UPDATE mcp_license_submission
        SET state=IF(state='PENDING','PENDING','SENDING'),lease_token=?,
          lease_until=TIMESTAMPADD(MINUTE,2,UTC_TIMESTAMP(6))
        WHERE id=? AND state IN ('QUEUED','SENDING','PENDING') AND next_attempt_at<=UTC_TIMESTAMP(6)
          AND (lease_until IS NULL OR lease_until<=UTC_TIMESTAMP(6))
        """, lease, id);
    if (claimed != 1) return;
    var job = db.queryForMap("""
        SELECT tenant_id,instance_id,user_id,supplier_id,client_id,api_base_url,submission_key,state
        FROM mcp_license_submission WHERE id=? AND lease_token=?
        """, id, lease);
    var scope = new DrugOperationJournal.Scope(number(job, "tenant_id"), text(job,"instance_id"),
        number(job,"user_id"), number(job,"supplier_id"), text(job,"client_id"), text(job,"api_base_url"));
    String key = text(job,"submission_key");
    boolean pending = "PENDING".equals(job.get("state"));
    try {
      JsonNode result = transport.scheduledCooperation(scope, "/license-submissions", null, null);
      if (!result.isArray()) throw new IllegalStateException("院方申报列表格式无效");
      for (JsonNode receipt : result) {
        if (key.equals(receipt.path("submissionKey").asText())) {
          saveReceipt(id, lease, key, receipt);
          return;
        }
      }
      if (pending) {
        finish(id, lease, "PENDING", null, "院方暂未返回该申请，请稍后核实", 60);
        return;
      }
      String body = db.queryForObject("SELECT request_payload FROM mcp_license_submission WHERE id=? AND lease_token=?",
          String.class, id, lease);
      var payload = mapper.readTree(body);
      saveReceipt(id, lease, key, transport.scheduledCooperation(scope, "/license-submissions", key, payload));
    } catch (BusinessException error) {
      boolean terminal = !pending && error.getStatus().is4xxClientError() && error.getStatus() != HttpStatus.TOO_MANY_REQUESTS
          && error.getStatus() != HttpStatus.UNAUTHORIZED && error.getStatus() != HttpStatus.FORBIDDEN;
      finish(id, lease, terminal ? "FAILED" : pending ? "PENDING" : "QUEUED", null, error.getMessage(), terminal ? null : 60);
    } catch (Exception error) {
      log.warn("证照任务回执异常，任务 {}", id);
      finish(id, lease, pending ? "PENDING" : "QUEUED", null, "院方回执暂不可用，稍后自动核实", 60);
    }
  }

  private void saveReceipt(long id, String lease, String key, JsonNode receipt) {
    String state = receipt.path("status").asText();
    if (!key.equals(receipt.path("submissionKey").asText()) || !DECISIONS.contains(state)) {
      throw new IllegalStateException("院方证照回执不匹配");
    }
    int changed = finish(id, lease, state, receipt.path("decisionReason").asText(null), null,
        "PENDING".equals(state) ? 30 : null);
    if (changed == 1 && !"PENDING".equals(state)) {
      log.info("证照院方审核结果，任务 {}，申报号 {}，状态 {}", id, key, state);
    }
  }

  private int finish(long id, String lease, String state, String reason, String error, Integer delay) {
    return db.update("""
        UPDATE mcp_license_submission SET state=?,decision_reason=?,last_error=?,lease_until=NULL,lease_token=NULL,
          next_attempt_at=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)),
          request_payload=IF(? IN ('APPROVED','REJECTED'),JSON_REMOVE(request_payload,'$.content'),request_payload)
        WHERE id=? AND lease_token=?
        """, state, limit(reason), limit(error), delay, state, id, lease);
  }

  private static String limit(String text) {
    return text == null || text.length() <= 1000 ? text : text.substring(0, 1000);
  }

  static long number(Map<String,Object> row,String name) { return ((Number) row.get(name)).longValue(); }
  static String text(Map<String,Object> row,String name) { return java.util.Objects.toString(row.get(name),null); }

  static BusinessException locked() {
    return new BusinessException("LICENSE_WORKFLOW_LOCKED", "证照已变化、正在等待院方处理，或需先回滚驳回版本", HttpStatus.CONFLICT);
  }
}
