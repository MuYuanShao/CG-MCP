package com.spd.mcp.api.drugremote;
import com.spd.mcp.api.auth.RequirePermission;import com.spd.mcp.api.common.*;
import com.fasterxml.jackson.databind.*;import java.util.*;
import org.springframework.web.bind.annotation.*;

/** 统一列表不以医院分组；院方记录仍逐实例执行原用户/供应商签名授权。 */
@RestController @RequestMapping("/api/drug-catalog") @RequirePermission("drugs:read")
public class UnifiedDrugCatalogController {
 private final DrugRemoteQueryController remote;private final HunanDrugSource source;private final ObjectMapper mapper;private final DrugCatalogAccess access;
 public UnifiedDrugCatalogController(DrugRemoteQueryController remote,HunanDrugSource source,ObjectMapper mapper,DrugCatalogAccess access){this.remote=remote;this.source=source;this.mapper=mapper;this.access=access;}
 public Object list(int page,String keyword,String origin){return list(page,keyword,origin,DrugCatalogFilters.EMPTY);}
 public Object list(int page,String keyword,String origin,DrugCatalogFilters filters){return list(page,keyword,origin,filters,"");}
 @GetMapping public Object list(@RequestParam(defaultValue="0")int page,@RequestParam(defaultValue="")String keyword,@RequestParam(defaultValue="ALL")String origin,@ModelAttribute DrugCatalogFilters filters,@RequestParam(defaultValue="")String hospitalId){
  access.require("drugs:read");filters.validate();
  if(page<0||page>100000||keyword.length()>100||!Set.of("ALL","HUNAN","HOSPITAL").contains(origin))throw new BusinessException("CATALOG_QUERY_INVALID","目录查询条件无效");
  boolean adminScope=remote.isCatalogAdministrator();
  @SuppressWarnings("unchecked") var instances=(List<Map<String,Object>>)((ApiResponse<?>)remote.catalogInstances()).data();
  instances=new ArrayList<>(instances);instances.sort(Comparator.comparing(i->i.get("id").toString()));
  var hospitals=instances.stream().map(instance->Map.of(
   "id",instance.get("id").toString(),"name",Objects.toString(instance.get("hospitalName"),Objects.toString(instance.get("name"),instance.get("id").toString())))).toList();
  if(!hospitalId.isEmpty()){
   if(!"HOSPITAL".equals(origin)||hospitalId.length()>100)throw new BusinessException("CATALOG_QUERY_INVALID","请在医院维护来源下选择医院");
   instances.removeIf(instance->!hospitalId.equals(instance.get("id").toString()));
   if(instances.isEmpty())throw new BusinessException("CATALOG_HOSPITAL_UNAVAILABLE","医院不存在或当前账号未获目录授权",org.springframework.http.HttpStatus.FORBIDDEN);
  }
  List<Map<String,Object>> rows=new ArrayList<>();long skip=(long)page*20,totalHospital=0;int needed=20;
  for(var hospital:origin.equals("HUNAN")||filters.state().equals("REFERENCE")?List.<Map<String,Object>>of():instances){
   String id=hospital.get("id").toString();var first=hospitalPage(id,keyword,0,filters);validate(first);long count=first.path("totalElements").asLong();totalHospital+=count;
   if(skip>=count){skip-=count;continue;}
   while(needed>0&&skip<count){int block=(int)(skip/100);var data=block==0?first:hospitalPage(id,keyword,block,filters);
    validate(data);if(data.path("totalElements").asLong()!=count)throw new BusinessException("CATALOG_CHANGED","医院目录已更新，请刷新");
    int offset=(int)(skip%100);var content=data.path("content");int take=Math.min(needed,content.size()-offset);
    if(take<=0)throw new BusinessException("CATALOG_CHANGED","目录在读取过程中发生变化，请刷新");
    for(int i=0;i<take;i++){var value=content.get(offset+i);var record=row("HOSPITAL",id,value.path("id").asLong(),value);record.put("hospitalName",Objects.toString(hospital.get("hospitalName"),Objects.toString(hospital.get("name"),id)));rows.add(record);}
    skip+=take;needed-=take;
   }
   skip=0;
  }
  JsonNode firstSource=origin.equals("HOSPITAL")?mapper.createObjectNode().put("totalElements",0):sourcePage(0,keyword,filters);long totalSource=0;
  if(!origin.equals("HOSPITAL")){validate(firstSource);totalSource=firstSource.path("totalElements").asLong();}
  while(needed>0&&skip<totalSource){int block=(int)(skip/20),offset=(int)(skip%20);var data=block==0?firstSource:sourcePage(block,keyword,filters);
   validate(data);if(!data.path("publishedRunId").asText().equals(firstSource.path("publishedRunId").asText()))throw new BusinessException("CATALOG_CHANGED","来源目录已更新，请刷新");
   var content=data.path("content");int take=Math.min(needed,content.size()-offset);if(take<=0)throw new BusinessException("CATALOG_CHANGED","来源目录已更新，请刷新");
   for(int i=0;i<take;i++)rows.add(sourceRow(content.get(offset+i),firstSource.path("publishedRunId").asText()));skip+=take;needed-=take;
  }
  access.require("drugs:read");if(adminScope!=remote.isCatalogAdministrator())throw new BusinessException("CATALOG_SCOPE_CHANGED","目录权限已变化，请重新查询",org.springframework.http.HttpStatus.FORBIDDEN);
  return ApiResponse.success(Map.of("records",rows,"total",totalHospital+totalSource,"hospitalRecords",totalHospital,"hunanRecords",totalSource,"page",page,"pageSize",20,"sourcePublishedRunId",firstSource.path("publishedRunId").asText(),"hospitalScope",adminScope?"ADMIN":"SUPPLIER","hospitals",hospitals));
 }
 private JsonNode hospitalPage(String instance,String keyword,int page,DrugCatalogFilters filters){return filters.isEmpty()?remote.unifiedPage(instance,keyword,page,100):remote.filteredPage(instance,keyword,page,100,filters);}
 private JsonNode sourcePage(int page,String keyword,DrugCatalogFilters filters){return mapper.valueToTree(filters.isEmpty()?source.list(page,keyword):source.list(page,keyword,filters));}
 private void validate(JsonNode page){
  if(page==null||!page.path("content").isArray()||!page.path("totalElements").isIntegralNumber()||!page.path("totalElements").canConvertToLong()||page.path("totalElements").asLong()<0)
   throw new BusinessException("CATALOG_RESPONSE_INVALID","目录数据不完整，请刷新重试",org.springframework.http.HttpStatus.BAD_GATEWAY);
 }
 private Map<String,Object> sourceRow(JsonNode value,String version){var result=row("HUNAN",null,null,value);result.put("publishedRunId",version);return result;}
 private Map<String,Object> row(String source,String instance,Long id,JsonNode value){
  if(!value.isObject()||(source.equals("HOSPITAL")&&(!value.path("id").isIntegralNumber()||value.path("id").asLong()<1))||(source.equals("HUNAN")&&(!value.path("platformItemId").isTextual()||value.path("platformItemId").asText().isBlank()||!value.path("catalogCategory").isTextual())))throw new BusinessException("CATALOG_RESPONSE_INVALID","目录记录身份不完整，请刷新重试",org.springframework.http.HttpStatus.BAD_GATEWAY);
  if(source.equals("HUNAN")){value=value.deepCopy();((com.fasterxml.jackson.databind.node.ObjectNode)value).put("insuranceMark",value.path("insuranceCode").asText().isBlank()?"UNKNOWN":"INSURANCE");}
  Map<String,Object> row=new LinkedHashMap<>();row.put("source",source);row.put("instanceId",instance);row.put("drugId",id);row.put("values",value);
  row.put("key",source.equals("HOSPITAL")?instance+":"+id:"hunan:"+value.path("platformItemId").asText()+":"+value.path("catalogCategory").asText());return row;
 }
}
