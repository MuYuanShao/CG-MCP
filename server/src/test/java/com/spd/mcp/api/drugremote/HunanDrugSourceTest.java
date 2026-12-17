package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.ObjectMapper;import org.junit.jupiter.api.Test;import org.springframework.jdbc.core.JdbcTemplate;import org.springframework.transaction.PlatformTransactionManager;
import static org.mockito.Mockito.*;import static org.junit.jupiter.api.Assertions.*;
class HunanDrugSourceTest {
 @Test void knownSourceFailuresHaveActionableReasonsAndSuccessHasNoError(){assertNull(HunanDrugSource.errorLabel(""));assertTrue(HunanDrugSource.errorLabel("SOURCE_TOTAL_CHANGED").contains("保留原完整目录"));assertTrue(HunanDrugSource.errorLabel("SOURCE_SCHEMA_CHANGED").contains("字段"));}
 @Test void unknownHistoricalFailureStillHasAnActionableMessage(){assertTrue(HunanDrugSource.errorLabel("IllegalStateException").contains("核实来源"));}
 @Test void scheduleRangeIsValidatedBeforeChangingTheDatabase(){var db=mock(JdbcTemplate.class);var source=new HunanDrugSource(db,mock(HunanPublicDrugClient.class),new ObjectMapper(),mock(PlatformTransactionManager.class));assertThrows(com.spd.mcp.api.common.BusinessException.class,()->source.configure(true,3599));assertThrows(com.spd.mcp.api.common.BusinessException.class,()->source.configure(true,2592001));verifyNoInteractions(db);}
}
