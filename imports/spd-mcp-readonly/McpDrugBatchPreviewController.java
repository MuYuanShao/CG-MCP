package com.zlspd.trace.integration.mcp;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.zlspd.shared.common.Result;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** 预检与单条提交使用同一个签名授权。 */
@RestController
@RequestMapping("/api/v1/integration/mcp/drug-submissions/batch-preview")
public class McpDrugBatchPreviewController {
    private final McpWriteAuthorization authorization;
    private final McpDrugBatchPreview preview;
    private final ObjectMapper json;

    public McpDrugBatchPreviewController(McpWriteAuthorization authorization, McpDrugBatchPreview preview, ObjectMapper json) {
        this.authorization = authorization;
        this.preview = preview;
        this.json = json;
    }

    @PostMapping(consumes = "application/json")
    public Object check(HttpServletRequest request) throws IOException {
        byte[] body = request.getInputStream().readNBytes(262145);
        if (body.length > 262144) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "预检请求过大");
        authorization.authorize(request, body);
        byte[] workbook;
        try {
            var node = json.readTree(body);
            if (node == null || !node.isTextual()) throw new IOException();
            workbook = node.binaryValue();
        } catch (IOException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "预检文件格式无效");
        }
        return Result.ok(Map.of("rows", preview.preview(workbook)));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Result<Object>> error(ResponseStatusException exception) {
        return ResponseEntity.status(exception.getStatusCode()).body(new Result<>(
                false, "MCP_" + exception.getStatusCode().value(), exception.getReason(), null));
    }
}
