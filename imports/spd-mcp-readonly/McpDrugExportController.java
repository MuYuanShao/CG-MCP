package com.zlspd.trace.integration.mcp;

import com.zlspd.shared.common.Result;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** 有独立导出授权的受限文件入口，不能复用院方全院导出接口。 */
@RestController
@RequestMapping("/api/v1/integration/mcp/drugs/export")
public class McpDrugExportController {
    private final McpRequestAuthorization authorization;private final McpDrugExportService service;
    public McpDrugExportController(McpRequestAuthorization authorization,McpDrugExportService service){this.authorization=authorization;this.service=service;}
    @GetMapping
    public ResponseEntity<byte[]> export(HttpServletRequest request,@RequestParam(defaultValue="") String keyword,
        @RequestParam(defaultValue="") String dosageForm,@RequestParam(defaultValue="") String productCategory) throws IOException {
        long supplier=authorization.authorize(request);
        var owner=new McpSubmissionOwner(request.getHeader("x-mcp-client"),Long.parseLong(request.getHeader("x-mcp-tenant")),Long.parseLong(request.getHeader("x-mcp-user")),supplier);
        byte[] bytes=service.export(owner,keyword,dosageForm,productCategory);
        return ResponseEntity.ok().contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).contentLength(bytes.length)
            .header(HttpHeaders.CONTENT_DISPOSITION,ContentDisposition.attachment().filename("授权药品目录.xlsx",StandardCharsets.UTF_8).build().toString())
            .header(HttpHeaders.CACHE_CONTROL,"no-store").header("X-Content-Type-Options","nosniff").body(bytes);
    }
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Result<Object>> error(ResponseStatusException error){return ResponseEntity.status(error.getStatusCode()).body(new Result<>(false,"MCP_"+error.getStatusCode().value(),error.getReason(),null));}
}
