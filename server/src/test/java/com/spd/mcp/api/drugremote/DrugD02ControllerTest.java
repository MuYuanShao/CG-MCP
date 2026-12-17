package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.*;
import com.spd.mcp.api.tenant.TenantContext;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class DrugD02ControllerTest {
 @Test void codeHistoryRejectsInvalidBoundsBeforeIdentityOrDatabaseAccess(){
  var db=mock(org.springframework.jdbc.core.JdbcTemplate.class);var auth=mock(AuthContext.class);
  var controller=new DrugRemoteQueryController(db,mock(TenantContext.class),auth,mock(org.springframework.core.env.Environment.class),new ObjectMapper());
  for(int[] values:List.of(new int[]{0,0,20},new int[]{46,-1,20},new int[]{46,100001,20},new int[]{46,0,0},new int[]{46,0,101}))assertThrows(BusinessException.class,()->controller.codeMappingHistory("hospital",values[0],values[1],values[2]));
  verifyNoInteractions(db,auth);
 }
 @Test void codeHistoryRequiresTheCurrentIdentityBeforeReadingAnyBindings(){
  var db=mock(org.springframework.jdbc.core.JdbcTemplate.class);var auth=mock(AuthContext.class);when(auth.currentUser()).thenReturn(Optional.empty());
  var controller=new DrugRemoteQueryController(db,mock(TenantContext.class),auth,mock(org.springframework.core.env.Environment.class),new ObjectMapper());
  assertEquals("AUTH_REQUIRED",assertThrows(BusinessException.class,()->controller.codeMappingHistory("hospital",46,0,20)).getCode());verifyNoInteractions(db);
 }
 @Test void statusAndPagingAreForwardedTogetherAndInvalidStatusNeverReachesSpd(){
  var transport=mock(DrugSubmissionTransport.class);var controller=new DrugSubmissionController(transport);
  controller.list("hospital",3,20,"REJECTED");verify(transport).exchange("hospital","?page=2&size=20&status=REJECTED",null,null);
  clearInvocations(transport);assertThrows(BusinessException.class,()->controller.list("hospital",1,20,"REJECTED&supplier=other"));verifyNoInteractions(transport);
 }
 @Test void editReconciliationRetainsOwnedFieldDifferencesForLaterSessions()throws Exception{
  var transport=mock(DrugSubmissionTransport.class);var journal=mock(DrugOperationJournal.class);var auth=mock(AuthContext.class);var tenant=mock(TenantContext.class);
  when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"owner","owner",Set.of("drugs:read"))));when(tenant.currentTenantId()).thenReturn(1L);
  UUID id=UUID.randomUUID();var scope=new DrugOperationJournal.Scope(1,"hospital",11,101,"client","http://localhost:8080");
  var item=new DrugOperationJournal.Item(id.toString(),"d02-original-edit-00001",DrugOperationJournal.Kind.EDIT,46L,true,null,Instant.now(),Instant.now());
  when(journal.find(1,"hospital","owner",id.toString(),0)).thenReturn(List.of(new DrugOperationJournal.OwnedOperation(item,scope)));
  var receipt=new ObjectMapper().readTree("{\"accepted\":true,\"submissionKey\":\"d02-original-edit-00001\",\"businessStatus\":\"REJECTED\",\"beforeValues\":{\"purchasePrice\":10},\"changes\":{\"purchasePrice\":12},\"decisionDetail\":\"补充资料\"}");
  when(transport.exchange("hospital","/edits/by-key/"+item.requestKey(),null,null,scope)).thenReturn(receipt);
  var controller=new DrugOperationController(journal,transport,mock(DrugContractUploadTransport.class),auth,tenant);
  var response=(ApiResponse<?>)controller.reconcile("hospital",id).getBody();var value=(DrugOperationController.Receipt)response.data();
  assertTrue(value.accepted());assertEquals("REJECTED",value.businessStatus());assertEquals(receipt,value.editDetails());
 }
 @Test void listingOperationsChecksLatestPermissionsBeforeReadingHistory(){
  var transport=mock(DrugSubmissionTransport.class);var journal=mock(DrugOperationJournal.class);
  when(transport.scope("hospital",false)).thenThrow(new BusinessException("DRUG_ACCESS_DENIED","权限已撤销",HttpStatus.FORBIDDEN));
  var controller=new DrugOperationController(journal,transport,mock(DrugContractUploadTransport.class),mock(AuthContext.class),mock(TenantContext.class));
  assertThrows(BusinessException.class,()->controller.list("hospital",1));verifyNoInteractions(journal);
 }
}
