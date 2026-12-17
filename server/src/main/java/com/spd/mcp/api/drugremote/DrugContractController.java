package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import org.springframework.web.bind.annotation.*;

/** 合同元数据与下载使用固定路径，不接受客户端文件URL。 */
@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drugs/{drugId}/contracts")
@RequirePermission("drugs:read")
public class DrugContractController {
  private final DrugContractTransport transport;
  public DrugContractController(DrugContractTransport transport){this.transport=transport;}
  @GetMapping public Object list(@PathVariable String instanceId,@PathVariable long drugId){return ApiResponse.success(transport.list(instanceId,drugId));}
  @GetMapping("/{contractId}/content") public org.springframework.http.ResponseEntity<org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody> download(@PathVariable String instanceId,@PathVariable long drugId,@PathVariable long contractId){return transport.download(instanceId,drugId,contractId);}
}
