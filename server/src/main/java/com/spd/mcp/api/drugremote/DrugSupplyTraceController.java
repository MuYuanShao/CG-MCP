package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/spd-instances/{instance}/supply-trace")
@RequirePermission("drugs:read")
public class DrugSupplyTraceController {
    private final DrugSupplyService service;

    public DrugSupplyTraceController(DrugSupplyService service) {
        this.service = service;
    }

    @GetMapping("/{supplyId}")
    public Object lookup(@PathVariable String instance, @PathVariable String supplyId,
                         @RequestParam(defaultValue = "0") int page) {
        return ApiResponse.success(service.traceCodes(instance, supplyId, page));
    }
}
