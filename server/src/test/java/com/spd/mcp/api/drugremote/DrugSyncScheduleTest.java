package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.ObjectMapper;import com.spd.mcp.api.common.BusinessException;
import java.util.*;import java.sql.Timestamp;import java.time.Instant;
import org.junit.jupiter.api.Test;import org.springframework.jdbc.core.JdbcTemplate;
import static org.mockito.Mockito.*;import static org.assertj.core.api.Assertions.*;
class DrugSyncScheduleTest {
 private final ObjectMapper mapper=new ObjectMapper();
 private Map<String,Object> job(){var r=new HashMap<String,Object>();r.put("id","job");r.put("tenant_id",1L);r.put("instance_id","hospital");r.put("user_id",2L);r.put("supplier_id",3L);r.put("client_id","client");r.put("api_base_url","http://localhost:8080");r.put("request_key","original-request-key");r.put("draft_json","{\"genericName\":\"test\"}");return r;}
 @Test void readsExistingAcceptedResultBeforeAttemptingAnyWrite()throws Exception{
  var db=mock(JdbcTemplate.class);var transport=mock(DrugSubmissionTransport.class);
  when(db.queryForList(startsWith("SELECT * FROM spd_drug_sync_job"))).thenReturn(List.of(job()));
  when(db.update(startsWith("UPDATE spd_drug_sync_job SET state='RUNNING'"),any(),eq("job"))).thenReturn(1);
  when(transport.scheduledExchange(any(),eq("original-request-key"),isNull())).thenReturn(mapper.readTree("{\"accepted\":true,\"submissionKey\":\"original-request-key\",\"businessStatus\":\"IMPORTED\"}"));
  new DrugSyncSchedule(db,transport,mapper).tick();
  verify(transport,times(1)).scheduledExchange(any(),anyString(),isNull());verify(transport,never()).scheduledExchange(any(),anyString(),notNull());
  verify(db).update(startsWith("UPDATE spd_drug_sync_job SET state=?,receipt_json"),eq("IMPORTED"),anyString(),any(Timestamp.class),eq("job"),any(Timestamp.class));
 }
 @Test void lostResponseRetainsOriginalKeyAndDoesNotBlindlySubmitAgain(){
  var db=mock(JdbcTemplate.class);var transport=mock(DrugSubmissionTransport.class);
  when(db.queryForList(startsWith("SELECT * FROM spd_drug_sync_job"))).thenReturn(List.of(job()));
  when(db.update(startsWith("UPDATE spd_drug_sync_job SET state='RUNNING'"),any(),eq("job"))).thenReturn(1);
  when(transport.scheduledExchange(any(),eq("original-request-key"),isNull())).thenThrow(new BusinessException("REMOTE_TIMEOUT","timeout",org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE));
  new DrugSyncSchedule(db,transport,mapper).tick();verify(transport,never()).scheduledExchange(any(),anyString(),notNull());
  verify(db).update(startsWith("UPDATE spd_drug_sync_job SET state=?,error_code"),eq("UNCERTAIN"),eq("REMOTE_TIMEOUT"),any(Timestamp.class),eq("job"),any(Timestamp.class));
 }
 @Test void rejectsInvalidIntervalsAndPastRescheduleBeforeWriting(){var db=mock(JdbcTemplate.class);var transport=mock(DrugSubmissionTransport.class);var service=new DrugSyncSchedule(db,transport,mapper);assertThatThrownBy(()->service.saveSettings("hospital",new DrugSyncSchedule.Settings(0,1))).isInstanceOf(BusinessException.class);assertThatThrownBy(()->service.change("hospital","job",Instant.now().minusSeconds(60),false)).isInstanceOf(BusinessException.class);verifyNoInteractions(db);}
 @Test void anotherWorkerCannotClaimOrCallProvider(){var db=mock(JdbcTemplate.class);var transport=mock(DrugSubmissionTransport.class);when(db.queryForList(startsWith("SELECT * FROM spd_drug_sync_job"))).thenReturn(List.of(job()));new DrugSyncSchedule(db,transport,mapper).tick();verifyNoInteractions(transport);}
 @Test void exhaustedApprovalPollPausesWithoutSubmittingAgain(){
  var db=mock(JdbcTemplate.class);var transport=mock(DrugSubmissionTransport.class);
  var row=job();row.put("consecutive_failures",5);row.put("receipt_json","previously accepted");
  when(db.queryForList(startsWith("SELECT * FROM spd_drug_sync_job"))).thenReturn(List.of(row));
  when(db.update(startsWith("UPDATE spd_drug_sync_job SET state='RUNNING'"),any(),eq("job"))).thenReturn(1);
  when(transport.scheduledExchange(any(),eq("original-request-key"),isNull())).thenThrow(new BusinessException("REMOTE_TIMEOUT","timeout",org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE));
  new DrugSyncSchedule(db,transport,mapper).tick();
  verify(transport,never()).scheduledExchange(any(),anyString(),notNull());
  verify(db).update(startsWith("UPDATE spd_drug_sync_job SET state=?,error_code"),eq("BLOCKED"),eq("SYNC_RETRY_EXHAUSTED"),any(Timestamp.class),eq("job"),any(Timestamp.class));
 }
}
