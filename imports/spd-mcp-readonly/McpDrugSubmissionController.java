package com.zlspd.trace.integration.mcp;

import com.zlspd.shared.common.Result;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** 本人资料提交和状态回查，不开放院方待审池及审批写操作。 */
@RestController
@RequestMapping("/api/v1/integration/mcp/drug-submissions")
public class McpDrugSubmissionController {
    private final McpWriteAuthorization write;
    private final McpRequestAuthorization read;
    private final McpDrugSubmissionService service;
    public McpDrugSubmissionController(McpWriteAuthorization write,McpRequestAuthorization read,McpDrugSubmissionService service){this.write=write;this.read=read;this.service=service;}
    @PostMapping public Object submit(HttpServletRequest request,@RequestBody byte[] body){return Result.ok(service.submit(write.authorize(request,body),body));}
    private McpSubmissionOwner owner(HttpServletRequest request){long supplier=read.authorize(request);return new McpSubmissionOwner(request.getHeader("x-mcp-client"),Long.parseLong(request.getHeader("x-mcp-tenant")),Long.parseLong(request.getHeader("x-mcp-user")),supplier);}
    @GetMapping public Object list(HttpServletRequest request,@RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="20") int size){
        var owner=owner(request);if(page<0||page>100000||size<1||size>100)throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"分页参数无效");return Result.ok(service.list(owner,page,size));
    }
    @GetMapping("/by-key/{key}") public Object byKey(HttpServletRequest request,@PathVariable String key){return Result.ok(service.byKey(owner(request),key));}
    @GetMapping("/form-options") public Object options(HttpServletRequest request){owner(request);return Result.ok(service.options());}
    @GetMapping("/{id}") public Object get(HttpServletRequest request,@PathVariable String id){return Result.ok(service.get(owner(request),id));}
    @GetMapping("/{id}/draft") public Object draft(HttpServletRequest request,@PathVariable String id){return Result.ok(service.draft(owner(request),id));}
    @GetMapping("/{id}/history") public Object history(HttpServletRequest request,@PathVariable String id){return Result.ok(service.history(owner(request),id));}
    @PostMapping("/{id}/resubmissions") public Object resubmit(HttpServletRequest request,@PathVariable String id,@RequestBody byte[] body){return Result.ok(service.resubmit(write.authorize(request,body),id,body));}
    @ExceptionHandler(ResponseStatusException.class) public ResponseEntity<Result<Object>> error(ResponseStatusException exception){return ResponseEntity.status(exception.getStatusCode()).body(new Result<>(false,"MCP_"+exception.getStatusCode().value(),exception.getReason(),null));}
}
