package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.spd.mcp.api.common.BusinessException;
import org.springframework.http.HttpStatus;

/** 药品写请求在代理解析前拒绝重复键，金额按十进制节点保留；不修改全站Jackson配置。 */
final class DrugJsonBody {
 private static final ObjectMapper JSON=new ObjectMapper().enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
     .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
     .setNodeFactory(JsonNodeFactory.withExactBigDecimals(true));
 private DrugJsonBody(){}
 static JsonNode read(byte[] bytes){
  if(bytes==null||bytes.length==0)throw new BusinessException("SUBMISSION_INVALID","药品资料不能为空");
  if(bytes.length>262144)throw new BusinessException("SUBMISSION_TOO_LARGE","提交资料超过大小限制",HttpStatus.PAYLOAD_TOO_LARGE);
  try{JsonNode node=JSON.readTree(bytes);if(node==null||!node.isObject())throw new IllegalArgumentException();return node;}
  catch(Exception e){throw new BusinessException("SUBMISSION_INVALID","药品资料JSON无效、存在重复字段或尾随内容");}
 }
}
