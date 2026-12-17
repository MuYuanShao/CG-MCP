package com.zlspd.trace.integration.mcp;

import com.zlspd.trace.common.FileStorageService;
import java.io.IOException;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.mockito.Mockito.*;

/** 清理决定单元测试；真实独立事务和存储故障仍需集成验收。 */
class McpContractCleanupQueueTest {
    private final JdbcTemplate db=mock(JdbcTemplate.class);
    private final FileStorageService storage=mock(FileStorageService.class);
    private final McpContractCleanupQueue queue=new McpContractCleanupQueue(db,storage);
    private void job(List<Map<String,Object>> operations){
        when(db.queryForList("SELECT bucket_name,object_key FROM mcp_contract_cleanup WHERE upload_id=? FOR UPDATE","upload-1")).thenReturn(List.of(Map.of("bucket_name","test-bucket","object_key","test-object")));
        when(db.queryForList("SELECT contract_id FROM mcp_contract_upload WHERE id=? FOR UPDATE","upload-1")).thenReturn(operations);
    }
    @Test void committedContractIsNeverDeleted(){job(List.of(Map.of("contract_id",7L)));queue.resolve("upload-1");verifyNoInteractions(storage);verify(db).update("DELETE FROM mcp_contract_cleanup WHERE upload_id=?","upload-1");}
    @Test void rolledBackOperationDeletesOnlyRecordedObject()throws Exception{job(List.of());queue.resolve("upload-1");verify(storage).deleteForCleanup("test-bucket","test-object");verify(db).update("DELETE FROM mcp_contract_cleanup WHERE upload_id=?","upload-1");}
    @Test void failedDeleteRetainsRetryRecord()throws Exception{job(List.of());doThrow(new IOException("test failure")).when(storage).deleteForCleanup("test-bucket","test-object");queue.resolve("upload-1");verify(db).update("UPDATE mcp_contract_cleanup SET attempts=attempts+1,last_error='DELETE_FAILED' WHERE upload_id=?","upload-1");verify(db,never()).update("DELETE FROM mcp_contract_cleanup WHERE upload_id=?","upload-1");}
    @Test void uncertainResultDoesNotDeleteFile(){Map<String,Object> pending=new HashMap<>();pending.put("contract_id",null);job(List.of(pending));queue.resolve("upload-1");verifyNoInteractions(storage);verify(db).update("UPDATE mcp_contract_cleanup SET attempts=attempts+1,last_error='RESULT_UNCERTAIN' WHERE upload_id=?","upload-1");}
}

