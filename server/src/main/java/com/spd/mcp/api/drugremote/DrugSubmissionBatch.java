package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.common.BusinessException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Stores a single batch per active supplier binding. One request advances at most one row. */
@Service
public class DrugSubmissionBatch {
  enum State { queued, uncertain, accepted, rejected, cancelled }
  record Draft(int rowNumber, JsonNode draft) {}
  record Row(int rowNumber, String key, JsonNode draft, State state, String message) {
    Row withState(State next, String detail) {
      return new Row(rowNumber, key, draft, next, detail);
    }

    boolean done() {
      return state == State.accepted || state == State.rejected || state == State.cancelled;
    }
  }
  record Batch(String revision, List<Row> rows, boolean busy) {}

  private final JdbcTemplate db;
  private final ObjectMapper mapper;
  private final DrugSubmissionTransport transport;

  DrugSubmissionBatch(JdbcTemplate db, ObjectMapper mapper, DrugSubmissionTransport transport) {
    this.db = db;
    this.mapper = mapper;
    this.transport = transport;
  }

  Batch get(String instance) {
    return load(scopeKey(transport.scope(instance, false)));
  }

  Batch prepare(String instance, List<Draft> drafts) {
    String scope = scopeKey(transport.scope(instance, true));
    if (drafts == null || drafts.isEmpty() || drafts.size() > 100) throw invalid();
    var rowNumbers = new HashSet<Integer>();
    var rows = new ArrayList<Row>();
    for (Draft input : drafts) {
      if (input == null || input.rowNumber() < 2 || !rowNumbers.add(input.rowNumber())
          || input.draft() == null || !input.draft().isObject()
          || !input.draft().path("genericName").isTextual()
          || json(input.draft()).getBytes(StandardCharsets.UTF_8).length > 4096) throw invalid();
      rows.add(new Row(input.rowNumber(), revision(), input.draft(), State.queued, null));
    }
    rows.sort(java.util.Comparator.comparingInt(Row::rowNumber));
    String version = revision();
    db.update("""
        INSERT INTO spd_drug_submission_batch(scope_key, revision, rows_json) VALUES(?,?,?)
        ON DUPLICATE KEY UPDATE scope_key=scope_key
        """, scope, version, json(rows));
    Batch saved = load(scope);
    if (!version.equals(saved.revision())) throw conflict();
    return saved;
  }

  Batch step(String instance, String expected, boolean lookupOnly) {
    var binding = transport.scope(instance, !lookupOnly);
    String scope = scopeKey(binding);
    Batch batch = current(scope, expected);
    Row row = batch.rows().stream()
        .filter(item -> lookupOnly ? item.state() == State.uncertain : !item.done())
        .findFirst().orElse(null);
    if (row == null) return batch;

    String lease = revision();
    // Both remote calls have 15-second deadlines. A crashed process leaves the original key recoverable.
    int claimed = db.update("""
        UPDATE spd_drug_submission_batch
        SET revision=?, lease_until=TIMESTAMPADD(SECOND,90,CURRENT_TIMESTAMP(3)), rows_json=?
        WHERE scope_key=? AND revision=? AND (lease_until IS NULL OR lease_until<=CURRENT_TIMESTAMP(3))
        """, lease, json(replace(batch.rows(), row.withState(State.uncertain, null))), scope, expected);
    if (claimed != 1) throw conflict();

    Row result = row.withState(State.uncertain, null);
    String finished = revision();
    List<Row> updated;
    try {
      result = process(instance, binding, row, lookupOnly, scope, lease);
    } finally {
      updated = replace(batch.rows(), result);
      // A stale worker may not overwrite a newer claim or result.
      int saved = db.update("""
          UPDATE spd_drug_submission_batch SET revision=?, lease_until=NULL, rows_json=?
          WHERE scope_key=? AND revision=?
          """, finished, json(updated), scope, lease);
      if (saved != 1) throw conflict();
    }
    return new Batch(finished, updated, false);
  }

  private Row process(String instance, DrugOperationJournal.Scope binding, Row row, boolean lookupOnly,
      String scope, String lease) {
    try {
      JsonNode receipt = null;
      if (row.state() == State.uncertain) {
        try {
          receipt = transport.exchange(instance, "/by-key/" + row.key(), null, null, binding);
          if (receipt == null) return row.withState(State.uncertain, "SPD 回执无法核实");
        } catch (BusinessException error) {
          if (!"SPD_SUBMISSION_404".equals(error.getCode())) throw error;
          if (lookupOnly) return row.withState(State.uncertain, "暂未查到原号回执。该行仍待核实。");
        }
      }
      if (receipt == null) {
        int renewed = db.update("""
            UPDATE spd_drug_submission_batch SET lease_until=TIMESTAMPADD(SECOND,90,CURRENT_TIMESTAMP(3))
            WHERE scope_key=? AND revision=? AND lease_until>CURRENT_TIMESTAMP(3)
            """, scope, lease);
        if (renewed != 1) throw conflict();
        receipt = transport.exchange(instance, "", row.key(), row.draft(), binding);
      }
      if (receipt != null && receipt.path("accepted").isBoolean() && receipt.path("accepted").booleanValue()
          && row.key().equals(receipt.path("submissionKey").asText())) {
        return row.withState(State.accepted, null);
      }
      return row.withState(State.uncertain, "SPD 尚未确认该行受理");
    } catch (BusinessException error) {
      boolean refused = row.state() == State.queued
          && List.of("SPD_SUBMISSION_400", "SPD_SUBMISSION_413", "SUBMISSION_TOO_LARGE").contains(error.getCode());
      return row.withState(refused ? State.rejected : State.uncertain, error.getMessage());
    }
  }

  Batch cancel(String instance, String expected) {
    String scope = scopeKey(transport.scope(instance, false));
    Batch batch = current(scope, expected);
    if (batch.rows().stream().noneMatch(Row::done)
        || batch.rows().stream().anyMatch(row -> row.state() == State.uncertain)) throw conflict();
    var rows = batch.rows().stream().map(row ->
        row.state() == State.queued ? row.withState(State.cancelled, null) : row).toList();
    String version = revision();
    if (db.update("""
        UPDATE spd_drug_submission_batch SET rows_json=?, revision=?, lease_until=NULL
        WHERE scope_key=? AND revision=? AND (lease_until IS NULL OR lease_until<=CURRENT_TIMESTAMP(3))
        """, json(rows), version, scope, expected) != 1) throw conflict();
    return new Batch(version, rows, false);
  }

  Batch clear(String instance, String expected) {
    String scope = scopeKey(transport.scope(instance, false));
    Batch batch = current(scope, expected);
    if (!batch.rows().stream().allMatch(Row::done)
        && !batch.rows().stream().allMatch(row -> row.state() == State.queued)) throw conflict();
    if (db.update("""
        DELETE FROM spd_drug_submission_batch
        WHERE scope_key=? AND revision=? AND (lease_until IS NULL OR lease_until<=CURRENT_TIMESTAMP(3))
        """, scope, expected) != 1) throw conflict();
    return new Batch(null, List.of(), false);
  }

  private Batch current(String scope, String expected) {
    Batch batch = load(scope);
    if (expected == null || !expected.equals(batch.revision()) || batch.busy()) throw conflict();
    return batch;
  }

  private Batch load(String scope) {
    return db.query("""
        SELECT revision, rows_json, COALESCE(lease_until>CURRENT_TIMESTAMP(3),FALSE) AS busy
        FROM spd_drug_submission_batch WHERE scope_key=?
        """, rs -> rs.next() ? new Batch(rs.getString("revision"), readRows(rs.getString("rows_json")),
        rs.getBoolean("busy")) : new Batch(null, List.of(), false), scope);
  }

  private List<Row> readRows(String json) {
    try {
      return mapper.readValue(json, new TypeReference<List<Row>>() {});
    } catch (JsonProcessingException error) {
      throw new IllegalStateException("Could not read the stored drug batch", error);
    }
  }

  private String json(Object value) {
    try {
      return mapper.writeValueAsString(value);
    } catch (JsonProcessingException error) {
      throw new IllegalStateException("Could not encode the drug batch", error);
    }
  }

  private String scopeKey(DrugOperationJournal.Scope binding) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
          .digest(json(binding).getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException error) {
      throw new IllegalStateException(error);
    }
  }

  private static List<Row> replace(List<Row> rows, Row result) {
    return rows.stream().map(row -> row.key().equals(result.key()) ? result : row).toList();
  }

  private static String revision() {
    return UUID.randomUUID().toString();
  }

  private static BusinessException invalid() {
    return new BusinessException("DRUG_BATCH_INVALID", "批次行数或资料格式无效");
  }

  private static BusinessException conflict() {
    return new BusinessException("DRUG_BATCH_CHANGED", "批次正在处理或已更新，请刷新进度后继续", HttpStatus.CONFLICT);
  }
}
