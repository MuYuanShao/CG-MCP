package com.zlspd.trace.integration.mcp;

import com.zlspd.trace.common.FileStorageService;
import com.zlspd.trace.config.MinioProperties;
import java.io.ByteArrayInputStream;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 文件权限边界的隔离测试，不替代真实SPD存储联调。 */
class McpDrugContractControllerTest {
    private final McpRequestAuthorization authorization=mock(McpRequestAuthorization.class);
    private final McpDrugReadRepository drugs=mock(McpDrugReadRepository.class);
    private final McpDrugContractRepository contracts=mock(McpDrugContractRepository.class);
    private final FileStorageService storage=mock(FileStorageService.class);
    private final MinioProperties minio=mock(MinioProperties.class);
    private final McpDrugContractController controller=new McpDrugContractController(authorization,drugs,contracts,storage,minio);
    private MockHttpServletRequest request(){
        var request=new MockHttpServletRequest();request.addHeader("x-mcp-client","test-client");request.addHeader("x-mcp-tenant","1");request.addHeader("x-mcp-user","1003");
        when(authorization.authorize(request)).thenReturn(23L);return request;
    }
    @Test void hiddenDrugNeverReadsContractsOrStorage(){
        var request=request();when(drugs.detail(23,1)).thenReturn(Optional.empty());
        assertThatThrownBy(()->controller.download(request,1,7)).isInstanceOfSatisfying(ResponseStatusException.class,error->assertThat(error.getStatusCode().value()).isEqualTo(404));
        verifyNoInteractions(contracts,storage);
    }
    @Test void unownedContractNeverReadsStorage(){
        var request=request();when(drugs.detail(23,49)).thenReturn(Optional.of(Map.of("id",49)));
        when(contracts.file(new McpSubmissionOwner("test-client",1,1003,23),49,7)).thenThrow(new ResponseStatusException(HttpStatus.NOT_FOUND));
        assertThatThrownBy(()->controller.download(request,49,7)).isInstanceOf(ResponseStatusException.class);verifyNoInteractions(storage);
    }
    @Test void ownedFileDownloadsAsAttachmentWithoutStorageUrl() throws Exception {
        var request=request();when(drugs.detail(23,49)).thenReturn(Optional.of(Map.of("id",49)));
        when(contracts.file(new McpSubmissionOwner("test-client",1,1003,23),49,7)).thenReturn(new McpDrugContractRepository.StoredFile("test-contract.pdf","private/object/key",4));
        when(minio.getBuckets()).thenReturn(Map.of("contracts","test-bucket"));when(storage.download("test-bucket","private/object/key")).thenReturn(new ByteArrayInputStream(new byte[]{1,2,3,4}));
        var response=controller.download(request,49,7);
        assertThat(response.getHeaders().getContentDisposition().getType()).isEqualTo("attachment");
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(response.getHeaders().toString()).doesNotContain("private/object/key");
        try(var stream=response.getBody().getInputStream()){assertThat(stream.readAllBytes()).hasSize(4);}
    }
}
