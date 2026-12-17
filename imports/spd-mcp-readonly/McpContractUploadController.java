package com.zlspd.trace.integration.mcp;

import com.zlspd.shared.common.Result;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** 上传边界使用原始文件字节；查询结果无需重新发送文件。 */
@RestController
@RequestMapping("/api/v1/integration/mcp/drugs/{drugId}/contracts/uploads")
public class McpContractUploadController {
    private final McpContractUploadAuthorization write;private final McpRequestAuthorization read;private final McpContractUploadService service;
    public McpContractUploadController(McpContractUploadAuthorization write,McpRequestAuthorization read,McpContractUploadService service){this.write=write;this.read=read;this.service=service;}
    @PostMapping public Object upload(HttpServletRequest request,@PathVariable long drugId)throws IOException{
        byte[] bytes=request.getInputStream().readNBytes(McpContractUploadAuthorization.MAX_FILE+1);
        return Result.ok(service.upload(write.authorize(request,drugId,bytes),bytes));
    }
    @GetMapping("/by-key/{key}") public Object receipt(HttpServletRequest request,@PathVariable long drugId,@PathVariable String key){
        long supplier=read.authorize(request);if(!key.matches("[A-Za-z0-9_-]{16,100}"))throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"上传号格式无效");
        var owner=new McpSubmissionOwner(request.getHeader("x-mcp-client"),Long.parseLong(request.getHeader("x-mcp-tenant")),Long.parseLong(request.getHeader("x-mcp-user")),supplier);
        return Result.ok(service.receipt(owner,drugId,key));
    }
    @ExceptionHandler(ResponseStatusException.class) public ResponseEntity<Result<Object>> error(ResponseStatusException exception){return ResponseEntity.status(exception.getStatusCode()).body(new Result<>(false,"MCP_"+exception.getStatusCode().value(),exception.getReason(),null));}
}
