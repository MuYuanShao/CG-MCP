package com.spd.mcp.api.drugremote;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.common.BusinessException;
import java.sql.ResultSet;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ResultSetExtractor;

class DrugSubmissionBatchTest {
  private final JdbcTemplate db = mock(JdbcTemplate.class);
  private final DrugSubmissionTransport transport = mock(DrugSubmissionTransport.class);
  private final ObjectMapper mapper = new ObjectMapper();
  private final DrugSubmissionBatch service = new DrugSubmissionBatch(db, mapper, transport);
  private final DrugOperationJournal.Scope scope = new DrugOperationJournal.Scope(1, "hospital", 2, 3, "client", "http://localhost:8080");
  private ResultSet stored;

  @BeforeEach
  void setup() throws Exception {
    when(transport.scope(eq("hospital"), anyBoolean())).thenReturn(scope);
    stored = mock(ResultSet.class);
    when(stored.next()).thenReturn(true);
    when(stored.getString("revision")).thenReturn("version");
    when(stored.getString("rows_json")).thenReturn("""
        [{"rowNumber":2,"key":"original-key-0001","draft":{"genericName":"TEST"},"state":"uncertain"}]
        """);
    when(db.query(anyString(), org.mockito.ArgumentMatchers.<ResultSetExtractor<DrugSubmissionBatch.Batch>>any(), any(Object[].class)))
        .thenAnswer(call -> call.<ResultSetExtractor<DrugSubmissionBatch.Batch>>getArgument(1).extractData(stored));
    when(db.update(anyString(), any(Object[].class))).thenReturn(1);
  }

  @Test
  void busyLeaseAndStaleVersionNeverReachSpd() throws Exception {
    when(stored.getBoolean("busy")).thenReturn(true);
    assertEquals("DRUG_BATCH_CHANGED", assertThrows(BusinessException.class,
        () -> service.step("hospital", "version", false)).getCode());
    when(stored.getBoolean("busy")).thenReturn(false);
    assertThrows(BusinessException.class, () -> service.step("hospital", "stale", false));
    verify(transport, never()).exchange(anyString(), anyString(), any(), any(), any());
  }

  @Test
  void recoveredUncertainRowLooksUpOriginalKeyWithoutResubmitting() throws Exception {
    when(transport.exchange("hospital", "/by-key/original-key-0001", null, null, scope))
        .thenReturn(mapper.readTree("{\"accepted\":true,\"submissionKey\":\"original-key-0001\"}"));
    var result = service.step("hospital", "version", false);
    assertEquals(DrugSubmissionBatch.State.accepted, result.rows().get(0).state());
    assertEquals("original-key-0001", result.rows().get(0).key());
    verify(transport, never()).exchange(eq("hospital"), eq(""), any(), any(), any());
  }

  @Test
  void unavailableLookupDoesNotResubmitOrResolveTheRow() {
    when(transport.exchange("hospital", "/by-key/original-key-0001", null, null, scope))
        .thenThrow(new BusinessException("SUBMISSION_REMOTE_UNAVAILABLE", "offline", HttpStatus.SERVICE_UNAVAILABLE));
    assertEquals(DrugSubmissionBatch.State.uncertain, service.step("hospital", "version", false).rows().get(0).state());
    verify(transport, never()).exchange(eq("hospital"), eq(""), any(), any(), any());
  }

  @Test
  void explicitNotFoundRetriesTheOriginalKeyAndStoredDraft() throws Exception {
    when(transport.exchange("hospital", "/by-key/original-key-0001", null, null, scope))
        .thenThrow(new BusinessException("SPD_SUBMISSION_404", "missing", HttpStatus.NOT_FOUND));
    when(transport.exchange(eq("hospital"), eq(""), eq("original-key-0001"), any(), eq(scope)))
        .thenReturn(mapper.readTree("{\"accepted\":true,\"submissionKey\":\"original-key-0001\"}"));
    assertEquals(DrugSubmissionBatch.State.accepted, service.step("hospital", "version", false).rows().get(0).state());
    verify(transport).exchange("hospital", "", "original-key-0001", mapper.readTree("{\"genericName\":\"TEST\"}"), scope);
  }

  @Test
  void losingTheAtomicClaimNeverReachesSpd() {
    when(db.update(anyString(), any(Object[].class))).thenReturn(0);
    assertThrows(BusinessException.class, () -> service.step("hospital", "version", false));
    verify(transport, never()).exchange(anyString(), anyString(), any(), any(), any());
  }

  @Test
  void revokedBindingStopsBeforeReadingStoredDrafts() {
    when(transport.scope("hospital", false))
        .thenThrow(new BusinessException("DRUG_ACCESS_DENIED", "denied", HttpStatus.FORBIDDEN));
    assertThrows(BusinessException.class, () -> service.get("hospital"));
    verifyNoInteractions(db);
  }
}
