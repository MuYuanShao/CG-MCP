package com.zlspd.trace.integration.mcp;

import com.zlspd.trace.common.FileStorageService;
import com.zlspd.trace.common.MinioCircuitBreaker;
import java.io.IOException;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 清理专用删除不能被熔断降级吞掉失败。 */
class McpContractStrictDeleteTest {
    private final FileStorageService remote=mock(FileStorageService.class),local=mock(FileStorageService.class);
    private final MinioCircuitBreaker storage=new MinioCircuitBreaker(remote,local,1,3600);
    @Test void remoteFailureIsNotHiddenByEmptyLocalFallback() throws Exception {
        doThrow(new IOException("test remote unavailable")).when(remote).deleteForCleanup("test","orphan");
        assertThrows(IOException.class,()->storage.deleteForCleanup("test","orphan"));
        verify(local).deleteForCleanup("test","orphan");
    }
    @Test void localFailureAlsoKeepsCleanupPending() throws Exception {
        doThrow(new IOException("test locked file")).when(local).deleteForCleanup("test","orphan");
        assertThrows(IOException.class,()->storage.deleteForCleanup("test","orphan"));
        verify(remote).deleteForCleanup("test","orphan");
    }
    @Test void openCircuitStillChecksBothLocations() throws Exception {
        doThrow(new IOException("test outage")).when(remote).delete("test","other");
        storage.delete("test","other");
        storage.deleteForCleanup("test","orphan");
        verify(remote).deleteForCleanup("test","orphan");verify(local).deleteForCleanup("test","orphan");
    }
}
