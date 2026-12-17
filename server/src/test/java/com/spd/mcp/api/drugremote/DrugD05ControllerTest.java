package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
class DrugD05ControllerTest {
 @Test void catalogAdministratorCannotBorrowSupplierAdmissionWithoutABinding(){
  var db=mock(JdbcTemplate.class);var auth=mock(AuthContext.class);var tenant=mock(TenantContext.class);when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1002L,"root","admin",Set.of("drugs:read","integration:manage"))));when(tenant.currentTenantId()).thenReturn(1L);
  var controller=new DrugRemoteQueryController(db,tenant,auth,new MockEnvironment(),new ObjectMapper());var error=assertThrows(BusinessException.class,()->controller.admission("hospital",49));assertEquals("DRUG_ACCESS_DENIED",error.getCode());verify(db).queryForList(contains("spd_drug_subject_binding"),eq(1L),eq("hospital"),eq("root"));
 }
 @Test void invalidDrugNeverResolvesAUserOrQueriesAnyDatabase(){
  var db=mock(JdbcTemplate.class);var auth=mock(AuthContext.class);var controller=new DrugRemoteQueryController(db,mock(TenantContext.class),auth,new MockEnvironment(),new ObjectMapper());assertThrows(BusinessException.class,()->controller.admission("hospital",0));verifyNoInteractions(db,auth);
 }
 @Test void currentAuthenticationIsRequiredForAdmission(){
  var db=mock(JdbcTemplate.class);var auth=mock(AuthContext.class);when(auth.currentUser()).thenReturn(Optional.empty());var controller=new DrugRemoteQueryController(db,mock(TenantContext.class),auth,new MockEnvironment(),new ObjectMapper());assertThrows(BusinessException.class,()->controller.admission("hospital",49));verifyNoInteractions(db);
 }
}
