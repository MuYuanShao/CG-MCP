package com.spd.mcp.api.drugremote;
import com.spd.mcp.api.auth.RequirePermission;import com.spd.mcp.api.common.ApiResponse;
import java.util.Map;import org.springframework.web.bind.annotation.*;
@RestController @RequestMapping("/api/drug-sources/hunan") @RequirePermission("drugs:read")
public class HunanDrugSourceController {
 private final HunanDrugSource source;private final DrugCatalogAccess access;
 public HunanDrugSourceController(HunanDrugSource source,DrugCatalogAccess access){this.source=source;this.access=access;}
 public record Config(boolean enabled,int intervalSeconds){}
 @GetMapping public Object list(@RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="") String keyword){access.require("drugs:read");return ApiResponse.success(source.list(page,keyword));}
 @GetMapping("/by-code") public Object byCode(@RequestParam String code){access.require("drugs:read");return ApiResponse.success(source.findByPlatformItemId(code));}
 @GetMapping("/status") public Object status(){access.require("drugs:read");return ApiResponse.success(source.status());}
 @PutMapping("/settings") @RequirePermission("integration:manage") public Object settings(@RequestBody Config config){access.require("drugs:read");access.require("integration:manage");source.configure(config.enabled(),config.intervalSeconds());return ApiResponse.success(Map.of("saved",true));}
 @PostMapping("/sync") @RequirePermission("integration:manage") public Object start(){access.require("drugs:read");access.require("integration:manage");source.start();return ApiResponse.success(Map.of("scheduled",true));}
}
