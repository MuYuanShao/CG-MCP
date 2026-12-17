package com.zlspd.trace.integration.mcp;

import com.zlspd.trace.common.*;
import com.zlspd.trace.config.MinioProperties;
import io.minio.MinioClient;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;

/** 显式启用的本机真实MySQL/MinIO故障恢复验收；仅写专用测试对象与技术队列。 */
@EnabledIfEnvironmentVariable(named="MCP_CONTRACT_STORAGE_LIVE",matches="true")
class McpContractCleanupLiveTest {
    private McpContractCleanupQueue proxy(JdbcTemplate db,FileStorageService storage,DataSourceTransactionManager tx){
        var factory=new ProxyFactory(new McpContractCleanupQueue(db,storage));factory.setProxyTargetClass(true);
        factory.addAdvice(new TransactionInterceptor(tx,new AnnotationTransactionAttributeSource()));
        return (McpContractCleanupQueue)factory.getProxy();
    }
    @Test void realRollbackFailureAndRecoveryPreserveCommittedContract() throws Exception {
        var ds=new DriverManagerDataSource("jdbc:mysql://127.0.0.1:3306/zlspd?useUnicode=true&characterEncoding=UTF-8","pengrui",System.getenv("MYSQL_PWD"));
        var db=new JdbcTemplate(ds);var tx=new DataSourceTransactionManager(ds);
        String id=UUID.randomUUID().toString(),key="mcp-cleanup-test/"+id+"-invalid-test.pdf",bucket="spd-contracts";
        var properties=new MinioProperties();
        var client=MinioClient.builder().endpoint("http://127.0.0.1:9000").credentials(System.getenv("MCP_TEST_MINIO_USER"),System.getenv("MCP_TEST_MINIO_PASSWORD")).build();
        var remote=new MinioFileStorageService(client,properties);
        var localDir=Paths.get("build","mcp-contract-cleanup-live",id);var local=new LocalFileStorageService(localDir.toString());
        var good=proxy(db,new MinioCircuitBreaker(remote,local),tx);
        var badClient=MinioClient.builder().endpoint("http://127.0.0.1:9000").credentials("test-invalid-cleanup-user",UUID.randomUUID().toString()).build();
        var bad=proxy(db,new MinioCircuitBreaker(new MinioFileStorageService(badClient,properties),local),tx);
        byte[] sample=Files.readAllBytes(Path.of(System.getenv("MCP_TEST_SPECIMEN")));
        var file=new MockMultipartFile("file","invalid-test.pdf","application/pdf",sample);
        try {
            assertThrows(IllegalStateException.class,()->new TransactionTemplate(tx).execute(status->{
                db.update("INSERT INTO mcp_contract_upload(id,client_id,cg_tenant_id,cg_user_id,supplier_id,drug_id,upload_key,request_sha256) VALUES(?,'cg-mcp-local',1,1003,23,49,?,?)",id,id,"0".repeat(64));
                good.plan(id,bucket,key);
                try { remote.upload(bucket,key,file);local.upload(bucket,key,file); }catch(Exception e){throw new IllegalStateException(e);}
                throw new IllegalStateException("仅供联调：模拟上传后数据库回滚");
            }));
            assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM mcp_contract_upload WHERE id=?",Integer.class,id));
            assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM mcp_contract_cleanup WHERE upload_id=?",Integer.class,id));
            assertTrue(remote.exists(bucket,key));
            bad.resolve(id);
            assertEquals("DELETE_FAILED",db.queryForObject("SELECT last_error FROM mcp_contract_cleanup WHERE upload_id=?",String.class,id));
            assertTrue(remote.exists(bucket,key));
            assertFalse(local.exists(bucket,key));
            good.resolve(id);
            assertFalse(remote.exists(bucket,key));assertFalse(local.exists(bucket,key));
            assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM mcp_contract_cleanup WHERE upload_id=?",Integer.class,id));
            long contract=Long.parseLong(System.getenv("MCP_TEST_COMMITTED_CONTRACT"));
            var committed=db.queryForMap("SELECT u.id,c.file_path,c.file_name FROM mcp_contract_upload u JOIN drug_contract c ON c.id=u.contract_id WHERE c.id=? AND u.client_id='cg-mcp-local' AND u.cg_user_id=1003",contract);
            assertTrue(committed.get("file_name").toString().startsWith("testMCP-"));
            String committedId=committed.get("id").toString(),committedKey=committed.get("file_path").toString();
            byte[] before;try(var stream=remote.download(bucket,committedKey)){before=MessageDigest.getInstance("SHA-256").digest(stream.readAllBytes());}
            good.plan(committedId,bucket,committedKey);good.resolve(committedId);
            try(var stream=remote.download(bucket,committedKey)){assertArrayEquals(before,MessageDigest.getInstance("SHA-256").digest(stream.readAllBytes()));}
            assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM mcp_contract_cleanup WHERE upload_id=?",Integer.class,committedId));
        } finally {
            remote.deleteForCleanup(bucket,key);local.deleteForCleanup(bucket,key);
            db.update("DELETE FROM mcp_contract_cleanup WHERE upload_id=?",id);
            client.close();badClient.close();
        }
    }
}
