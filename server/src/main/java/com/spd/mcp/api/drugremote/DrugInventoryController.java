package com.spd.mcp.api.drugremote;

import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.common.TextWorkbook;
import com.spd.mcp.api.tenant.TenantContext;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/spd-instances/{instanceId}/drugs/inventory/ledger")
@RequirePermission("drugs:read")
public class DrugInventoryController {
  private final DrugRemoteQueryController remote;
  private final DrugInventoryLedger ledger;
  private final TenantContext tenant;
  private final AuthContext auth;

  public DrugInventoryController(DrugRemoteQueryController remote,DrugInventoryLedger ledger,TenantContext tenant,AuthContext auth){
    this.remote=remote;this.ledger=ledger;this.tenant=tenant;this.auth=auth;
  }

  private DrugInventoryLedger.Scope scope(String instance,Map<String,Object> config){
    return new DrugInventoryLedger.Scope(tenant.currentTenantId(),instance,
      ((Number)config.get("supplier_id")).longValue(),remote.snapshotSourceKey(config));
  }

  private DrugInventoryLedger.Scope authorize(String instance,boolean export){
    var config=remote.subjectConfig(instance);
    var capabilities=remote.fetch(instance,"/capabilities",config);
    if(!capabilities.path("read").asBoolean(false) || export && (!capabilities.path("export").asBoolean(false)
        || auth.currentUser().filter(u->u.permissions().containsAll(Set.of("drugs:read","drugs:export"))).isEmpty()))
      throw new BusinessException("STOCK_DENIED","当前账号未获院方库存查询或导出授权",HttpStatus.FORBIDDEN);
    return scope(instance,config);
  }

  @PostMapping("/sync")
  public Object sync(@PathVariable String instanceId){
    var config=remote.subjectConfig(instanceId);
    var s=scope(instanceId,config);
    ledger.sync(s,((Number)config.get("user_id")).longValue(),()->{
      var data=remote.fetch(instanceId,"/inventory/snapshot",config);
      if(!config.equals(remote.subjectConfig(instanceId)))
        throw new BusinessException("STOCK_CHANGED","医院授权发生变化，请刷新重试");
      return data;
    });
    return ApiResponse.success(true);
  }

  @GetMapping("/sync/{id}/differences")
  public Object differences(@PathVariable String instanceId,@PathVariable long id,@RequestParam(defaultValue="0") int page){
    return ApiResponse.success(ledger.differences(authorize(instanceId,false),id,page));
  }

  @GetMapping("/batch/{id}")
  public Object detail(@PathVariable String instanceId,@PathVariable long id){
    return ApiResponse.success(ledger.detail(authorize(instanceId,false),id));
  }

  @GetMapping
  public Object list(@PathVariable String instanceId,@RequestParam(defaultValue="batch") String view,
      @RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="") String keyword,
      @RequestParam(defaultValue="") String batchNo,@RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryFrom,
      @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryTo,@RequestParam(required=false) Long drugId){
    return ApiResponse.success(ledger.list(authorize(instanceId,false),
      new DrugInventoryLedger.Filter(view,page,keyword,batchNo,expiryFrom,expiryTo,drugId),false));
  }

  @GetMapping("/export")
  @RequirePermission("drugs:export")
  public ResponseEntity<byte[]> export(@PathVariable String instanceId,@RequestParam(defaultValue="batch") String view,
      @RequestParam(defaultValue="") String keyword,@RequestParam(defaultValue="") String batchNo,
      @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryFrom,@RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryTo) throws java.io.IOException {
    if(!Set.of("batch","summary","expiry","deadline","missing").contains(view))throw new BusinessException("FILTER","请选择库存汇总或批次库存");
    var result=ledger.list(authorize(instanceId,true),new DrugInventoryLedger.Filter(view,0,keyword,batchNo,expiryFrom,expiryTo,null),true);
    boolean summary=view.equals("summary");
    var headers=new ArrayList<>(List.of("院内编码","药品名称","规格","厂家","采购单位",summary?"批次数":"批号",summary?"最近效期":"有效期","整包装在库","拆零包装","调拨在途"));
    var keys=new ArrayList<>(List.of("drugCode","drugName","spec","manufacturer","unit",summary?"batches":"batchNo","expiryDate","wholeQuantity","splitPackageCount","inTransitQuantity"));
    if(!summary){
      headers.addAll(List.of("合同有效期","提前月数","近效期最迟申请日（须合同有效）","普通退换货截止日"));
      keys.addAll(List.of("contractExpiry","returnMonths","nearDeadline","ordinaryDeadline"));
    }
    var rows=new ArrayList<List<String>>();
    for(Object item:(List<?>)result.get("rows")){
      var row=(Map<?,?>)item;
      rows.add(keys.stream().map(k->Objects.toString(row.get(k),"")).toList());
    }
    String title=summary?"库存汇总":"批次库存";
    return ResponseEntity.ok().cacheControl(CacheControl.noStore())
      .header(HttpHeaders.CONTENT_DISPOSITION,ContentDisposition.attachment().filename(title+".xlsx",StandardCharsets.UTF_8).build().toString())
      .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
      .body(TextWorkbook.write(title,headers,rows));
  }
}
