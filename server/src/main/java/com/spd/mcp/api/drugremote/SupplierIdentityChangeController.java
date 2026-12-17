package com.spd.mcp.api.drugremote;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

/** 企业级申请记录；管理员可回查，提交仍须本企业当前账号及逐院身份绑定。 */
@RestController @RequestMapping("/api/master-data/suppliers/{supplier}/identity-changes") @RequirePermission("drugs:read")
public class SupplierIdentityChangeController {
 private final SupplierIdentityChangeService service;
 public SupplierIdentityChangeController(SupplierIdentityChangeService service){this.service=service;}
 @GetMapping("/options") public Object options(@PathVariable long supplier){return ApiResponse.success(service.options(supplier));}
 @GetMapping public Object list(@PathVariable long supplier){return ApiResponse.success(service.list(supplier));}
 @PostMapping @RequirePermission("drugs:submit") public Object submit(@PathVariable long supplier,@RequestHeader(value="Idempotency-Key",required=false)String key,@RequestBody SupplierIdentityChangeService.Application body){return ApiResponse.success(service.submit(supplier,key,body));}
 @PostMapping("/{id}/refresh") public Object refresh(@PathVariable long supplier,@PathVariable String id){return ApiResponse.success(service.refresh(supplier,id));}
 @PostMapping("/{id}/retry") @RequirePermission("drugs:submit") public Object retry(@PathVariable long supplier,@PathVariable String id){return ApiResponse.success(service.retry(supplier,id));}
 @PostMapping("/{id}/cancel") @RequirePermission("drugs:submit") public Object cancel(@PathVariable long supplier,@PathVariable String id,@RequestBody Map<String,String> body){return ApiResponse.success(service.cancel(supplier,id,body.get("reason")));}
}
