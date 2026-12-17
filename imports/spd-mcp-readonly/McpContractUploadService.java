package com.zlspd.trace.integration.mcp;

import com.zlspd.trace.drugcatalog.DrugContractService;
import java.io.*;
import java.nio.file.Files;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.support.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

/** 上传复用原合同存储服务，新增归属/幂等及事务完成后的文件核实。 */
@Service
public class McpContractUploadService {
    private final McpContractUploadRepository uploads;private final McpDrugReadRepository drugs;
    private final DrugContractService contracts;private final McpContractCleanupQueue cleanup;
    public McpContractUploadService(McpContractUploadRepository uploads,McpDrugReadRepository drugs,DrugContractService contracts,McpContractCleanupQueue cleanup){this.uploads=uploads;this.drugs=drugs;this.contracts=contracts;this.cleanup=cleanup;}
    // 等待幂等行锁后必须读取另一请求已提交的回执，避免可重复读旧快照误报404。
    @Transactional(rollbackFor=Exception.class,isolation=Isolation.READ_COMMITTED)
    public Map<String,Object> upload(McpContractUploadAuthorization.Subject subject,byte[] bytes) throws IOException {
        if(drugs.detail(subject.owner().supplier(),subject.drugId()).isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"药品不存在或未授权");
        var claim=uploads.claim(subject);
        if(claim.created()){
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization(){
                @Override public void afterCompletion(int status){try{cleanup.resolve(claim.id());}catch(RuntimeException ignored){/* 独立持久任务由恢复工作器重试。 */}}
            });
            var file=new UploadFile(subject.fileName(),subject.contentType(),bytes);
            var contract=contracts.uploadReservedContract(subject.drugId(),file,subject.expiryDate(),(bucket,key)->cleanup.plan(claim.id(),bucket,key));
            uploads.complete(claim,subject,contract.getId());
        }
        return uploads.receipt(subject.owner(),subject.drugId(),subject.key());
    }
    @Transactional(readOnly=true)
    public Map<String,Object> receipt(McpSubmissionOwner owner,long drug,String key){
        if(drugs.detail(owner.supplier(),drug).isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"药品不存在或未授权");
        return uploads.receipt(owner,drug,key);
    }
    /** 原服务使用的Multipart适配对象，文件已在受限边界完成大小和类型检查。 */
    private record UploadFile(String filename,String contentType,byte[] bytes) implements MultipartFile {
        public String getName(){return "file";}public String getOriginalFilename(){return filename;}public String getContentType(){return contentType;}
        public boolean isEmpty(){return bytes.length==0;}public long getSize(){return bytes.length;}public byte[] getBytes(){return bytes.clone();}
        public InputStream getInputStream(){return new ByteArrayInputStream(bytes);}public void transferTo(File destination)throws IOException{Files.write(destination.toPath(),bytes);}
    }
}
