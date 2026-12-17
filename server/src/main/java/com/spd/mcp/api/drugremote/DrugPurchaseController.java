package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import org.springframework.web.bind.annotation.*;

/** SPD-Z 药品采购单单独读取，不和 MCP 商品采购单混用。 */
@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drug-purchase-orders")
@RequirePermission("drugs:read")
public class DrugPurchaseController {
  private final DrugSubmissionTransport transport;
  private final DrugSupplyService supply;

  public DrugPurchaseController(DrugSubmissionTransport transport, DrugSupplyService supply) {
    this.transport = transport;
    this.supply = supply;
  }

  @GetMapping
  public Object list(@PathVariable String instanceId, @RequestParam(defaultValue = "0") int page) {
    return ApiResponse.success(transport.exchangePurchase(instanceId, paging(page), null));
  }

  /** D06只传查询条件；供应商身份由当前医院绑定决定，不能由浏览器替换。 */
  @GetMapping("/query")
  public Object query(@PathVariable String instanceId,@RequestParam(defaultValue="0")int page,
      @RequestParam(defaultValue="")String keyword,@RequestParam(defaultValue="")String planDateFrom,
      @RequestParam(defaultValue="")String planDateUntil,@RequestParam(defaultValue="")String replyState,
      @RequestParam(defaultValue="")String supplyState,@RequestParam(defaultValue="")String inboundState){
    paging(page);
    validateKeyword(keyword);
    try{
      java.time.LocalDate start=planDateFrom.isBlank()?null:java.time.LocalDate.parse(planDateFrom);
      java.time.LocalDate end=planDateUntil.isBlank()?null:java.time.LocalDate.parse(planDateUntil);
      if(start!=null&&(!start.toString().equals(planDateFrom)||start.getYear()<1000||start.getYear()>9999)
          ||end!=null&&(!end.toString().equals(planDateUntil)||end.getYear()<1000||end.getYear()>9999)
          ||start!=null&&end!=null&&start.isAfter(end))throw new IllegalArgumentException();
    }catch(Exception invalid){throw new BusinessException("PURCHASE_DATE_INVALID","请填写有效且起止顺序正确的计划日期");}
    if(!replyState.matches("[A-Z_]{0,32}")||!supplyState.matches("[A-Z_]{0,32}")||!inboundState.matches("[A-Z_]{0,32}"))
      throw new BusinessException("PURCHASE_QUERY_INVALID","采购状态筛选无效");
    String suffix="/query"+paging(page)+"&keyword="+encode(keyword)+"&planDateFrom="+encode(planDateFrom)+"&planDateUntil="+encode(planDateUntil)+"&replyState="+encode(replyState);
    if (!supplyState.isEmpty()) suffix += "&supplyState=" + encode(supplyState);
    if (!inboundState.isEmpty()) suffix += "&inboundState=" + encode(inboundState);
    JsonNode result = transport.exchangePurchase(instanceId,suffix,null);
    if ((!supplyState.isEmpty() || !inboundState.isEmpty()) && !result.path("fulfillmentStatisticsAvailable").asBoolean()) {
      throw new BusinessException("PURCHASE_QUERY_UPGRADE_REQUIRED", "院方服务尚未支持此履约筛选",
          org.springframework.http.HttpStatus.BAD_GATEWAY);
    }
    return ApiResponse.success(result);
  }

  private String encode(String value){return java.net.URLEncoder.encode(value,java.nio.charset.StandardCharsets.UTF_8);}

  @GetMapping("/{id}")
  public Object detail(@PathVariable String instanceId, @PathVariable long id, @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "") String itemKeyword) {
    validateKeyword(itemKeyword);
    String suffix = "/" + id + paging(page) + (itemKeyword.isBlank() ? "" : "&itemKeyword=" + encode(itemKeyword));
    JsonNode result = transport.exchangePurchase(instanceId, suffix, null);
    if (!itemKeyword.isBlank() && !result.path("itemSearchSupported").asBoolean()) {
      throw new BusinessException("PURCHASE_QUERY_UPGRADE_REQUIRED", "院方服务尚未支持明细搜索",
          org.springframework.http.HttpStatus.BAD_GATEWAY);
    }
    return ApiResponse.success(result);
  }

  @GetMapping("/supply-orders")
  public Object supplyOrders(@PathVariable String instanceId, @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "") String keyword, @RequestParam(defaultValue = "") String documentState) {
    paging(page);
    validateKeyword(keyword);
    return ApiResponse.success(supply.list(instanceId, page, keyword.trim(), documentState));
  }

  private static void validateKeyword(String value) {
    if (value.length() > 200 || value.chars().anyMatch(Character::isISOControl))
      throw new BusinessException("PURCHASE_QUERY_INVALID", "查询关键词无效");
  }

  /** 沿用当前医院和供应商绑定读取验收结果，不接收浏览器传入的供应商身份。 */
  @GetMapping("/{id}/acceptance")
  public Object acceptance(@PathVariable String instanceId, @PathVariable long id,
      @RequestParam(defaultValue = "0") int page) {
    return ApiResponse.success(transport.exchangePurchase(instanceId, "/" + id + "/acceptance" + paging(page), null));
  }

  @PostMapping("/{id}/decision")
  @RequirePermission("drugs:purchase:reply")
  public Object decide(@PathVariable String instanceId, @PathVariable long id, @RequestBody JsonNode decision) {
    if (decision == null || !decision.isObject() || decision.toString().length() > 1500) {
      throw new BusinessException("PURCHASE_REPLY_INVALID", "采购单回复格式无效");
    }
    return ApiResponse.success(transport.exchangePurchase(instanceId, "/" + id + "/decision", decision));
  }

  @PostMapping("/{id}/shipment")
  @RequirePermission("drugs:purchase:ship")
  public Object ship(@PathVariable String instanceId, @PathVariable long id, @RequestBody JsonNode shipment) {
    if (shipment == null || !shipment.isObject() || shipment.toString().length() > 1000) {
      throw new BusinessException("PURCHASE_SHIPMENT_INVALID", "发货资料格式无效");
    }
    return ApiResponse.success(transport.exchangePurchase(instanceId, "/" + id + "/shipment", shipment));
  }

  private String paging(int page) {
    if (page < 0 || page > 10000) throw new BusinessException("PURCHASE_PAGE_INVALID", "分页参数无效");
    return "?page=" + page + "&size=20";
  }
}
