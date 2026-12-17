package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.spd.mcp.api.common.ApiResponse;
import java.math.BigInteger;
import java.util.Set;
import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

/** 仅药品目录/申报读取边界：长标识不经过浏览器的IEEE-754整数舍入。 */
@RestControllerAdvice(assignableTypes={DrugRemoteQueryController.class,DrugSubmissionController.class,
 UnifiedDrugCatalogController.class,DrugOperationController.class,DrugPurchaseController.class})
public class DrugBrowserIdentifiers implements ResponseBodyAdvice<Object> {
 private static final BigInteger MAX_SAFE=BigInteger.valueOf(9007199254740991L);
 private static final Set<String> IDENTIFIERS=Set.of("id","drugId","formalDrugId","pendingId","supplierId",
  "mappingId","replacedBy","applicantId","decidedBy","scheduledSuspendBy");
 private final ObjectMapper mapper;
 public DrugBrowserIdentifiers(ObjectMapper mapper){this.mapper=mapper.copy()
  .setNodeFactory(com.fasterxml.jackson.databind.node.JsonNodeFactory.withExactBigDecimals(true))
  .enable(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);}
 @Override public boolean supports(MethodParameter method,Class<? extends HttpMessageConverter<?>> converter){
  // 同一历史控制器还承载库存/退货查询；其契约不属于本轮药品目录变更。
  return method.getContainingClass()!=DrugRemoteQueryController.class||
   (method.getMethod()!=null&&Set.of("list","detail","metadata","codeMappings","codeMappingHistory","admission").contains(method.getMethod().getName()));
 }
 @Override public Object beforeBodyWrite(Object body,MethodParameter method,MediaType type,
  Class<? extends HttpMessageConverter<?>> converter,ServerHttpRequest request,ServerHttpResponse response){
  if(!(body instanceof ApiResponse<?> envelope)||envelope.data()==null)return body;
  return new ApiResponse<>(envelope.code(),envelope.message(),preserve(mapper.valueToTree(envelope.data())));
 }
 static JsonNode preserve(JsonNode node){
  if(node.isObject()){
   var result=(ObjectNode)node;
   for(var it=result.fields();it.hasNext();){var field=it.next();var value=field.getValue();
    if(IDENTIFIERS.contains(field.getKey())&&value.isIntegralNumber()&&value.bigIntegerValue().abs().compareTo(MAX_SAFE)>0)result.put(field.getKey(),value.asText());
    else preserve(value);
   }
  }else if(node.isArray())node.forEach(DrugBrowserIdentifiers::preserve);
  return node;
 }
}
