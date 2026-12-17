package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

/** 上传与查询固定合同路径，读取权限不能隐式授予上传。 */
@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drugs/{drugId}/contracts/uploads")
@RequirePermission("drugs:read")
public class DrugContractUploadController {
  private final DrugContractUploadTransport transport;
  public DrugContractUploadController(DrugContractUploadTransport transport){this.transport=transport;}
  @PostMapping(consumes="multipart/form-data") @RequirePermission("drugs:contracts:upload")
  public Object upload(@PathVariable String instanceId,@PathVariable long drugId,@RequestHeader(value="Idempotency-Key",required=false) String key,
      @RequestParam("file") MultipartFile file,@RequestParam(defaultValue="") String expiryDate,
      @RequestParam(defaultValue="") String returnDeadline, @RequestParam(required=false) Integer nearExpiryReturnMonths){return ApiResponse.success(transport.exchange(instanceId,drugId,key,file,expiryDate,returnDeadline,nearExpiryReturnMonths,null));}
  @GetMapping("/by-key/{key}") public Object receipt(@PathVariable String instanceId,@PathVariable long drugId,@PathVariable String key){return ApiResponse.success(transport.exchange(instanceId,drugId,key,null,null));}
}
