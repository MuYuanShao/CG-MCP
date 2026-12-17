package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drugs/finance")
@RequirePermission("drugs:finance:read")
public class DrugFinanceController {
  private final DrugSubmissionTransport transport;
  public DrugFinanceController(DrugSubmissionTransport transport){this.transport=transport;}

  @PostMapping
  public Object exchange(@PathVariable String instanceId,@RequestHeader("Idempotency-Key") String key,
                         @RequestBody JsonNode body){
    return ApiResponse.success(transport.exchangeFinance(instanceId,key,body));
  }
}