package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.tenant.TenantContext;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/drug-supply-inbound-sync")
@RequirePermission("integration:manage")
public class DrugSupplySyncController {
 private final DrugSupplyService service;
 private final TenantContext tenant;

 public DrugSupplySyncController(DrugSupplyService service,TenantContext tenant){
  this.service=service;
  this.tenant=tenant;
 }

 @GetMapping
 public Object paused(@RequestParam(defaultValue="0") int offset){
  return ApiResponse.success(service.pausedInboundSync(tenant.currentTenantId(),offset));
 }

 @PostMapping("/{root}/resume")
 public Object resume(@PathVariable String root){
  service.resumeInboundSync(tenant.currentTenantId(),root);
  return ApiResponse.success(java.util.Map.of("scheduled",true));
 }
}
