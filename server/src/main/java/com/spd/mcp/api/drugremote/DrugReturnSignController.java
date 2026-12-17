package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drugs/returns/{id}")
@RequirePermission("drugs:read")
public class DrugReturnSignController {
  private final DrugSubmissionTransport transport;
  private final ObjectMapper mapper;
  public DrugReturnSignController(DrugSubmissionTransport transport,ObjectMapper mapper){this.transport=transport;this.mapper=mapper;}
  public record Confirm(@AssertTrue(message="请核对实物并确认整单签收") boolean confirm) {}
  @PostMapping("/decision") @RequirePermission("drugs:returns:sign")
  public Object decide(@PathVariable String instanceId, @PathVariable long id,
      @RequestHeader("Idempotency-Key") String key, @RequestBody JsonNode request) {
    String decision = request.path("decision").asText("");
    String reason = request.path("reason").asText("").strip();
    if (id < 1 || !java.util.Set.of("AGREED","DECLINED").contains(decision)
        || reason.length() > 500 || ("DECLINED".equals(decision) && reason.isBlank()))
      throw new BusinessException("RETURN_DECISION_INVALID","请核对退货决定和驳回原因");
    var body = mapper.createObjectNode().put("decision",decision).put("reason",reason);
    return ApiResponse.success(transport.exchangeReturnDecision(instanceId,id,key,body));
  }
  @PostMapping("/sign") @RequirePermission("drugs:returns:sign")
  public Object sign(@PathVariable String instanceId,@PathVariable long id,
      @RequestHeader(value="Idempotency-Key",required=false) String key,@Valid @RequestBody Confirm request) {
    if(id<1)throw new BusinessException("RETURN_ID_INVALID","退货单编号无效");
    return ApiResponse.success(transport.exchangeReturnSign(instanceId,id,key,mapper.createObjectNode().put("confirm",true)));
  }
  @PostMapping("/sign-batches") @RequirePermission("drugs:returns:sign")
  public Object signBatches(@PathVariable String instanceId, @PathVariable long id,
      @RequestHeader("Idempotency-Key") String key, @RequestBody JsonNode request) {
    if (id < 1 || !request.isObject() || !request.path("lines").isArray()
        || request.path("lines").isEmpty() || request.path("lines").size() > 200)
      throw new BusinessException("RETURN_BATCH_INVALID", "请填写本次签收或异常批次");
    return ApiResponse.success(transport.exchangeReturnBatchSign(instanceId,id,key,request));
  }
}
