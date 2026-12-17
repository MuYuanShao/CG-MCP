package com.zlspd.trace.integration.mcp;

import com.zlspd.trace.common.FileStorageService;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

/** 独立事务登记上传对象；外层回滚或进程退出后仍能找到待清理文件。 */
@Service
public class McpContractCleanupQueue {
    private final JdbcTemplate db;private final FileStorageService storage;
    public McpContractCleanupQueue(JdbcTemplate db,FileStorageService storage){this.db=db;this.storage=storage;}
    @Transactional(propagation=Propagation.REQUIRES_NEW)
    public void plan(String upload,String bucket,String key){db.update("INSERT INTO mcp_contract_cleanup(upload_id,bucket_name,object_key) VALUES(?,?,?)",upload,bucket,key);}
    /** 锁定上传结果后决定保留或删除，不能把仍未提交的正常上传当成孤儿。 */
    @Transactional(propagation=Propagation.REQUIRES_NEW)
    public void resolve(String upload){
        var jobs=db.queryForList("SELECT bucket_name,object_key FROM mcp_contract_cleanup WHERE upload_id=? FOR UPDATE",upload);
        if(jobs.isEmpty())return;
        var operations=db.queryForList("SELECT contract_id FROM mcp_contract_upload WHERE id=? FOR UPDATE",upload);
        if(!operations.isEmpty()){
            if(operations.get(0).get("contract_id")==null){db.update("UPDATE mcp_contract_cleanup SET attempts=attempts+1,last_error='RESULT_UNCERTAIN' WHERE upload_id=?",upload);return;}
            db.update("DELETE FROM mcp_contract_cleanup WHERE upload_id=?",upload);return;
        }
        try{storage.deleteForCleanup(jobs.get(0).get("bucket_name").toString(),jobs.get(0).get("object_key").toString());
            db.update("DELETE FROM mcp_contract_cleanup WHERE upload_id=?",upload);
        }catch(Exception exception){db.update("UPDATE mcp_contract_cleanup SET attempts=attempts+1,last_error='DELETE_FAILED' WHERE upload_id=?",upload);}
    }
    /** 超过重试次数仍保留记录，不静默丢弃失败任务或输出对象键。 */
    public List<String> pending(){return db.queryForList("SELECT upload_id FROM mcp_contract_cleanup WHERE created_at<DATE_SUB(CURRENT_TIMESTAMP,INTERVAL 5 MINUTE) AND attempts<10 ORDER BY created_at LIMIT 20",String.class);}
}
