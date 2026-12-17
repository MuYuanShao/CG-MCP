package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.BusinessException;
import java.util.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

/** 仅接受记录标识；导出时重新读取完整原值及双端授权，不接受浏览器提供的单元格。 */
@RestController @RequestMapping("/api/drug-catalog/export") @RequirePermission("drugs:export")
public class SelectedDrugExportController {
  public record Selection(String source,String instanceId,Long drugId,String platformItemId,String catalogCategory,String publishedRunId){}
  public record Command(List<Selection> selections){}
  private final DrugRemoteQueryController remote;private final HunanDrugSource source;private final com.spd.mcp.api.auth.AuthContext auth;private final DrugCatalogAccess access;
  public SelectedDrugExportController(DrugRemoteQueryController remote,HunanDrugSource source,com.spd.mcp.api.auth.AuthContext auth,DrugCatalogAccess access){this.remote=remote;this.source=source;this.auth=auth;this.access=access;}
  @PostMapping public ResponseEntity<byte[]> export(@RequestBody Command command)throws IOException{
    access.require("drugs:read");access.require("drugs:export");
    var user=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));
    if(!user.permissions().containsAll(Set.of("drugs:read","drugs:export")))throw new BusinessException("PERMISSION_DENIED","无药品目录导出权限",HttpStatus.FORBIDDEN);
    if(command==null||command.selections()==null||command.selections().isEmpty()||command.selections().size()>200)
      throw new BusinessException("DRUG_SELECTION_INVALID","请选择1至200条药品导出");
    var selections=command.selections();var unique=new HashSet<Selection>();var hospitals=new LinkedHashMap<String,List<Long>>();
    for(var s:selections){
      if(s==null||!unique.add(s))throw new BusinessException("DRUG_SELECTION_INVALID","勾选记录重复或无效");
      if("HOSPITAL".equals(s.source())){
        if(s.instanceId()==null||!s.instanceId().matches("[A-Za-z0-9_-]{1,100}")||s.drugId()==null||s.drugId()<1||s.platformItemId()!=null||s.catalogCategory()!=null||s.publishedRunId()!=null)throw invalid();
        hospitals.computeIfAbsent(s.instanceId(),k->new ArrayList<>()).add(s.drugId());
      }else if(!"HUNAN".equals(s.source())||s.instanceId()!=null||s.drugId()!=null||s.platformItemId()==null||s.platformItemId().isBlank()||s.platformItemId().length()>128||s.catalogCategory()==null||s.catalogCategory().length()>128||s.publishedRunId()==null||!s.publishedRunId().matches("[A-Za-z0-9_-]{1,36}"))throw invalid();
    }
    boolean adminScope=remote.isCatalogAdministrator();
    var hospitalRows=new HashMap<String,JsonNode>();
    for(var entry:hospitals.entrySet()){
      for(int i=0;i<entry.getValue().size();i+=100){
        var ids=entry.getValue().subList(i,Math.min(i+100,entry.getValue().size()));
        var data=remote.selectedExport(entry.getKey(),ids);
        if(!data.isArray()||data.size()!=ids.size())throw new BusinessException("DRUG_EXPORT_INCOMPLETE","导出药品已变化或授权不足，请重新查询",HttpStatus.CONFLICT);
        for(var row:data){long id=row.path("id").asLong();if(!ids.contains(id)||hospitalRows.put(entry.getKey()+":"+id,row)!=null)throw invalid();}
      }
    }
    var versions=selections.stream().filter(s->s.source().equals("HUNAN")).map(Selection::publishedRunId).distinct().toList();
    if(versions.size()>1)throw new BusinessException("SOURCE_RECORD_CHANGED","勾选记录跨来源版本，请刷新后重新选择",HttpStatus.CONFLICT);
    String version=versions.isEmpty()?null:versions.get(0);if(version!=null)source.requirePublishedVersion(version);
    var values=new ArrayList<LinkedHashMap<String,String>>();var fields=new LinkedHashSet<String>(List.of("source","instanceId","hospitalDrugCode","platformItemId","genericName","tradeName","dosageForm","specification","manufacturer","approvalNo","insuranceCode","enabled","catalogCategory"));
    for(var s:selections){
      JsonNode record="HUNAN".equals(s.source())?source.selected(s.platformItemId(),s.catalogCategory(),version):hospitalRows.get(s.instanceId()+":"+s.drugId());
      if(record==null||!record.isObject())throw invalid();
      if(s.source().equals("HUNAN")){record=record.deepCopy();((com.fasterxml.jackson.databind.node.ObjectNode)record).put("insuranceMark",record.path("insuranceCode").asText().isBlank()?"UNKNOWN":"INSURANCE");}
      var row=new LinkedHashMap<String,String>();row.put("source",s.source().equals("HUNAN")?"湖南招采":"医院维护");row.put("instanceId",Objects.toString(s.instanceId(),""));
      record.fields().forEachRemaining(f->{if(!Set.of("pendingChanges","approvalStep","catalogReadOnly").contains(f.getKey()))row.put(f.getKey(),f.getValue().isNull()?"":f.getValue().isContainerNode()?f.getValue().toString():f.getValue().asText());});
      fields.addAll(row.keySet());values.add(row);
    }
    byte[] bytes=workbook(new ArrayList<>(fields),values);
    if(version!=null)source.requirePublishedVersion(version);
    access.require("drugs:read");access.require("drugs:export");
    if(adminScope!=remote.isCatalogAdministrator())throw new BusinessException("CATALOG_SCOPE_CHANGED","目录权限已变化，请重新导出",HttpStatus.FORBIDDEN);
    return ResponseEntity.ok().contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).contentLength(bytes.length)
      .header(HttpHeaders.CONTENT_DISPOSITION,ContentDisposition.attachment().filename("勾选药品目录.xlsx",StandardCharsets.UTF_8).build().toString())
      .header(HttpHeaders.CACHE_CONTROL,"no-store").header("X-Content-Type-Options","nosniff").body(bytes);
  }
  private BusinessException invalid(){return new BusinessException("DRUG_SELECTION_INVALID","勾选记录格式无效，请重新选择");}
  static byte[] workbook(List<String> fields,List<? extends Map<String,String>> rows)throws IOException{
    var labels=Map.ofEntries(Map.entry("source","来源"),Map.entry("instanceId","来源实例标识"),Map.entry("hospitalDrugCode","院内药品编码"),Map.entry("platformItemId","交易编码"),Map.entry("genericName","通用名"),Map.entry("tradeName","商品名"),Map.entry("dosageForm","剂型"),Map.entry("specification","规格"),Map.entry("manufacturer","生产厂家"),Map.entry("approvalNo","批准文号"),Map.entry("insuranceCode","医保编码"),Map.entry("enabled","启用标记"),Map.entry("catalogCategory","目录属性"));
    return com.spd.mcp.api.common.TextWorkbook.write("勾选药品目录",
        fields.stream().map(field -> labels.getOrDefault(field, field)).toList(),
        rows.stream().map(row -> fields.stream().map(field -> row.getOrDefault(field, "")).toList()).toList());
  }
}
