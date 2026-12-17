package com.spd.mcp.api.drugremote;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import org.springframework.web.bind.annotation.*;
/** 本人合作申请及院方结果回查，不接受远端企业ID或上游地址。 */
@RestController @RequestMapping("/api/spd-instances/{instanceId}/cooperation") @RequirePermission("drugs:read")
public class SupplierCooperationController {
 private final SupplierCooperationService service;
 public SupplierCooperationController(SupplierCooperationService service){this.service=service;}
 @PostMapping(consumes=org.springframework.http.MediaType.APPLICATION_JSON_VALUE) @RequirePermission("drugs:submit") public Object submit(@PathVariable String instanceId,@RequestHeader(value="Idempotency-Key",required=false)String key,@RequestBody SupplierCooperationService.Application body){return ApiResponse.success(service.submit(instanceId,key,body));}
 @PostMapping(consumes=org.springframework.http.MediaType.MULTIPART_FORM_DATA_VALUE)
 @RequirePermission("drugs:submit")
 public Object submitWithAgreement(@PathVariable String instanceId,
     @RequestHeader(value="Idempotency-Key",required=false) String key,
     @RequestPart SupplierCooperationService.Application application,
     @RequestPart(required=false) org.springframework.web.multipart.MultipartFile agreement,
     @RequestParam(defaultValue="false") boolean delegated) {
  return ApiResponse.success(service.submit(instanceId,key,application,agreement,delegated));
 }
 @GetMapping("/state") public Object state(@PathVariable String instanceId,@RequestParam(required=false) Long supplierId){return ApiResponse.success(service.state(instanceId,supplierId));}
 @GetMapping("/identity-check") public Object identity(@PathVariable String instanceId,@RequestParam(required=false) Long supplierId){return ApiResponse.success(service.checkIdentity(instanceId,supplierId));}
 @GetMapping public Object list(@PathVariable String instanceId,@RequestParam(required=false) Long supplierId){return ApiResponse.success(service.list(instanceId,supplierId));}
 @PostMapping("/by-key/{key}/refresh") public Object refresh(@PathVariable String instanceId,@PathVariable String key,@RequestParam(required=false) Long supplierId){return ApiResponse.success(service.refresh(instanceId,key,supplierId));}
}
