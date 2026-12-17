package com.zlspd.trace.integration.mcp;

import com.zlspd.shared.common.Result;
import com.zlspd.trace.common.FileStorageService;
import com.zlspd.trace.config.MinioProperties;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** 自身合同只读门面，存储与文件仍在SPD，下载必须逐次校验签名和范围。 */
@RestController
@RequestMapping("/api/v1/integration/mcp/drugs/{drugId}/contracts")
public class McpDrugContractController {
    private final McpRequestAuthorization authorization;
    private final McpDrugReadRepository drugs;
    private final McpDrugContractRepository contracts;
    private final FileStorageService storage;
    private final MinioProperties minio;
    public McpDrugContractController(McpRequestAuthorization authorization,McpDrugReadRepository drugs,McpDrugContractRepository contracts,FileStorageService storage,MinioProperties minio){
        this.authorization=authorization;this.drugs=drugs;this.contracts=contracts;this.storage=storage;this.minio=minio;
    }
    /** 药品不可见时直接404，不能据合同空列表推断其他供应商的药品。 */
    private McpSubmissionOwner owner(HttpServletRequest request,long drugId){
        long supplier=authorization.authorize(request);
        if(drugId<1||drugs.detail(supplier,drugId).isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"药品不存在或未授权");
        return new McpSubmissionOwner(request.getHeader("x-mcp-client"),Long.parseLong(request.getHeader("x-mcp-tenant")),Long.parseLong(request.getHeader("x-mcp-user")),supplier);
    }
    @GetMapping public Object list(HttpServletRequest request,@PathVariable long drugId){return Result.ok(contracts.list(owner(request,drugId),drugId));}
    /** 附件强制下载，不把未知文件当成可执行的浏览器内联内容。 */
    @GetMapping("/{contractId}/content")
    public ResponseEntity<InputStreamResource> download(HttpServletRequest request,@PathVariable long drugId,@PathVariable long contractId){
        var file=contracts.file(owner(request,drugId),drugId,contractId);
        try{
            var stream=storage.download(minio.getBuckets().getOrDefault("contracts","spd-contracts"),file.objectKey());
            return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM).contentLength(file.size())
                .header(HttpHeaders.CONTENT_DISPOSITION,ContentDisposition.attachment().filename(file.fileName().replaceAll("[\\p{Cntrl}]","_"),StandardCharsets.UTF_8).build().toString())
                .header(HttpHeaders.CACHE_CONTROL,"no-store").header("X-Content-Type-Options","nosniff").body(new InputStreamResource(stream));
        }catch(IOException exception){throw new ResponseStatusException(HttpStatus.NOT_FOUND,"合同文件暂不可读取");}
    }
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Result<Object>> error(ResponseStatusException exception){return ResponseEntity.status(exception.getStatusCode()).body(new Result<>(false,"MCP_"+exception.getStatusCode().value(),exception.getReason(),null));}
}
