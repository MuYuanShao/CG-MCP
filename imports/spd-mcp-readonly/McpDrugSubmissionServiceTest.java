package com.zlspd.trace.integration.mcp;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.zlspd.shared.domain.DrugDict;
import com.zlspd.shared.domain.DrugDictPending;
import com.zlspd.trace.drugcatalog.DrugCatalogService;
import jakarta.validation.Validation;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 资料白名单和幂等分支的单元测试；数据库事务验收另行进行。 */
class McpDrugSubmissionServiceTest {
    private final McpDrugSubmissionRepository repository=mock(McpDrugSubmissionRepository.class);
    private final DrugCatalogService catalog=mock(DrugCatalogService.class);
    private final org.camunda.bpm.engine.RuntimeService runtime=mock(org.camunda.bpm.engine.RuntimeService.class);
    private final McpDrugSubmissionService service=new McpDrugSubmissionService(repository,catalog,new ObjectMapper(),Validation.buildDefaultValidatorFactory().getValidator(),runtime,mock(org.camunda.bpm.engine.HistoryService.class));
    private final McpWriteAuthorization.Subject subject=new McpWriteAuthorization.Subject("test-client",1,1003,23,"test-key-00000001","a".repeat(64));
    private byte[] body(String extra){return ("{\"genericName\":\"TEST-ONLY\",\"specification\":\"TEST\",\"manufacturer\":\"TEST\",\"purchasePrice\":1"+extra+"}").getBytes(StandardCharsets.UTF_8);}

    @Test void rejectsBrowserSupplierOverride(){
        assertThatThrownBy(()->service.submit(subject,body(",\"supplierId\":24"))).isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(repository,catalog);
    }
    @Test void rejectsBrowserApprovalStatus(){
        assertThatThrownBy(()->service.submit(subject,body(",\"status\":\"APPROVED\""))).isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(repository,catalog);
    }
    @Test void reusesRecordedReceiptWithoutCreatingAnotherPending(){
        when(repository.claim(subject)).thenReturn(new McpDrugSubmissionRepository.Claim("submission-1",20L,false));
        when(repository.get(McpSubmissionOwner.from(subject),"submission-1")).thenReturn(Map.of("id","submission-1","accepted",true));
        assertThat(service.submit(subject,body(""))).containsEntry("id","submission-1");
        verifyNoInteractions(catalog);verify(repository,never()).complete(any(),anyLong(),anyString());
    }
    @Test void usesVerifiedSupplierAndExternalApplicant(){
        var claim=new McpDrugSubmissionRepository.Claim("submission-2",null,true);
        when(repository.claim(subject)).thenReturn(claim);
        DrugDictPending pending=new DrugDictPending();pending.setId(21L);
        when(catalog.createExternalDrug(any(DrugDict.class),eq(subject))).thenReturn(pending);
        when(repository.get(McpSubmissionOwner.from(subject),"submission-2")).thenReturn(Map.of("id","submission-2"));
        service.submit(subject,body(""));
        var drug=ArgumentCaptor.forClass(DrugDict.class);verify(catalog).createExternalDrug(drug.capture(),eq(subject));
        assertThat(drug.getValue().getSupplierId()).isEqualTo(23L);
        assertThat(subject.applicantReference()).startsWith("mcp_").hasSize(28);
        verify(repository).complete(claim,21L,subject.bodySha256());
    }

    @Test void rejectsMissingRevisionBeforeResubmission(){
        byte[] bytes=("{\"draft\":"+new String(body(""),StandardCharsets.UTF_8)+"}").getBytes(StandardCharsets.UTF_8);
        assertThatThrownBy(()->service.resubmit(subject,"parent-1",bytes)).isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(repository,catalog,runtime);
    }
    @Test void replayedResubmissionDoesNotRestartWorkflow(){
        byte[] bytes=("{\"expectedRevision\":0,\"draft\":"+new String(body(""),StandardCharsets.UTF_8)+"}").getBytes(StandardCharsets.UTF_8);
        when(repository.claim(subject,"parent-1")).thenReturn(new McpDrugSubmissionRepository.Claim("child-1",22L,false));
        when(repository.get(McpSubmissionOwner.from(subject),"child-1")).thenReturn(Map.of("id","child-1"));
        assertThat(service.resubmit(subject,"parent-1",bytes)).containsEntry("id","child-1");
        verifyNoInteractions(catalog,runtime);verify(repository,never()).lockRejected(any(),anyString(),anyLong());
    }
    @Test void cannotResubmitWhenOriginalWorkflowStillExists(){
        byte[] bytes=("{\"expectedRevision\":0,\"draft\":"+new String(body(""),StandardCharsets.UTF_8)+"}").getBytes(StandardCharsets.UTF_8);
        when(repository.claim(subject,"parent-1")).thenReturn(new McpDrugSubmissionRepository.Claim("child-2",null,true));
        when(repository.lockRejected(McpSubmissionOwner.from(subject),"parent-1",0)).thenReturn(20L);
        var query=mock(org.camunda.bpm.engine.runtime.ProcessInstanceQuery.class);
        when(runtime.createProcessInstanceQuery()).thenReturn(query);when(query.processInstanceBusinessKey("DRUG-20")).thenReturn(query);when(query.count()).thenReturn(1L);
        assertThatThrownBy(()->service.resubmit(subject,"parent-1",bytes)).isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(catalog);
    }
}
