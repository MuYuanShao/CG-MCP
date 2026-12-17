package com.spd.mcp.api.drugremote;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import org.springframework.web.bind.annotation.*;

/** D07草稿、提交、原号核实和历史入口；不接收企业或采购价覆盖参数。 */
@RestController @RequestMapping("/api/spd-instances/{instance}/drug-purchase-orders/{po}/supply-tree") @RequirePermission("drugs:read")
public class DrugSupplyController {
 private final DrugSupplyService service;
 public DrugSupplyController(DrugSupplyService service){this.service=service;}
 @GetMapping public Object read(@PathVariable String instance,@PathVariable String po){return ApiResponse.success(service.read(instance,po));}
 @PostMapping @RequirePermission("drugs:purchase:ship") public Object create(@PathVariable String instance,@PathVariable String po){return ApiResponse.success(service.create(instance,po));}
 @PostMapping("/accept-and-create")
 @RequirePermission("drugs:purchase:reply")
 public Object acceptAndCreate(@PathVariable String instance,@PathVariable String po){
  return ApiResponse.success(service.acceptAndCreate(instance,po));
 }
 @PostMapping("/{node}/split-preview")
 @RequirePermission("drugs:purchase:ship")
 public Object splitPreview(@PathVariable String instance,@PathVariable String po,@PathVariable String node,@RequestBody byte[] body){
  return ApiResponse.success(service.splitPreview(instance,po,node,DrugJsonBody.read(body)));
 }
 @PostMapping("/{node}/draft") @RequirePermission("drugs:purchase:ship") public Object save(@PathVariable String instance,@PathVariable String po,@PathVariable String node,@RequestBody byte[] body){return ApiResponse.success(service.save(instance,po,node,DrugJsonBody.read(body)));}
 @PostMapping("/{node}/submit") @RequirePermission("drugs:purchase:ship") public Object submit(@PathVariable String instance,@PathVariable String po,@PathVariable String node,@RequestBody byte[] body){return ApiResponse.success(service.submit(instance,po,node,DrugJsonBody.read(body)));}
 @GetMapping("/{node}/files") public Object files(@PathVariable String instance,@PathVariable String po,@PathVariable String node){return ApiResponse.success(service.files(instance,po,node));}
 @GetMapping("/{node}/confirmations")
 public Object confirmations(@PathVariable String instance,@PathVariable String po,@PathVariable String node){
  return ApiResponse.success(service.confirmations(instance,po,node));
 }
 @GetMapping("/{node}/files/{file}") public Object file(@PathVariable String instance,@PathVariable String po,@PathVariable String node,@PathVariable String file){return ApiResponse.success(service.file(instance,po,node,file));}
 @PostMapping("/{node}/files") @RequirePermission("drugs:purchase:ship") public Object upload(@PathVariable String instance,@PathVariable String po,@PathVariable String node,@RequestBody byte[] body){return ApiResponse.success(service.upload(instance,po,node,DrugJsonBody.read(body)));}
 @PostMapping("/{node}/refresh") public Object refresh(@PathVariable String instance,@PathVariable String po,@PathVariable String node){return ApiResponse.success(service.refresh(instance,po,node));}
 @PostMapping("/{node}/retry") @RequirePermission("drugs:purchase:ship")
 public Object retry(@PathVariable String instance,@PathVariable String po,@PathVariable String node){return ApiResponse.success(service.retryBlocked(instance,po,node));}
 @GetMapping("/history") public Object history(@PathVariable String instance,@PathVariable String po,@RequestParam(defaultValue="0")int page){return ApiResponse.success(service.history(instance,po,page));}
}
