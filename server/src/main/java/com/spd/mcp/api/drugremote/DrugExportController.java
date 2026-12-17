package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.RequirePermission;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** 当前用户授权范围导出，远端文件只在受限请求内存中转发。 */
@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drugs/export")
@RequirePermission("drugs:export")
public class DrugExportController {
    private final DrugExportTransport transport;
    public DrugExportController(DrugExportTransport transport){this.transport=transport;}
    @GetMapping public ResponseEntity<byte[]> download(@PathVariable String instanceId,@RequestParam(defaultValue="") String keyword,
        @RequestParam(defaultValue="") String dosageForm,@RequestParam(defaultValue="") String productCategory){return transport.download(instanceId,keyword,dosageForm,productCategory);}
}
