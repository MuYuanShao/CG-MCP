package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.common.ApiResponse;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class DrugBrowserIdentifiersTest {
 @Test void browserBoundaryPreservesNestedLongIdentifiersButLeavesMoneyAndOrdinaryIdsAlone()throws Exception{
  var mapper=new ObjectMapper();var data=mapper.readTree("{\"id\":102140196706844728,\"pendingId\":9007199254740992,\"purchasePrice\":0.10,\"rows\":[{\"mappingId\":102140196706844729,\"drugId\":46,\"insuranceCode\":\"00000001\",\"nonInsurance\":false}],\"totalElements\":21}");
  var result=(ApiResponse<?>)new DrugBrowserIdentifiers(mapper).beforeBodyWrite(ApiResponse.success(data),null,null,null,null,null);var tree=mapper.valueToTree(result.data());
  assertEquals("102140196706844728",tree.path("id").textValue());assertEquals("9007199254740992",tree.path("pendingId").textValue());assertEquals("102140196706844729",tree.path("rows").get(0).path("mappingId").textValue());assertTrue(tree.path("rows").get(0).path("drugId").isIntegralNumber());assertTrue(tree.path("purchasePrice").isNumber());assertEquals("00000001",tree.path("rows").get(0).path("insuranceCode").textValue());assertFalse(tree.path("rows").get(0).path("nonInsurance").asBoolean());assertEquals(21,tree.path("totalElements").asInt());
 }
 @Test void failedAndBinaryResponsesAreUntouched()throws Exception{var advice=new DrugBrowserIdentifiers(new ObjectMapper());var error=ApiResponse.error("DENIED","禁止");assertSame(error,advice.beforeBodyWrite(error,null,null,null,null,null));byte[] data={1,2,3};assertSame(data,advice.beforeBodyWrite(data,null,null,null,null,null));assertFalse(advice.supports(new org.springframework.core.MethodParameter(DrugRemoteQueryController.class.getMethod("inventory",String.class,int.class,String.class),-1),null));assertTrue(advice.supports(new org.springframework.core.MethodParameter(DrugRemoteQueryController.class.getMethod("detail",String.class,long.class),-1),null));}
 @Test void actualMvcReceiptAndFormalDetailContainTheExactLongIdAsText()throws Exception{
  var mapper=new ObjectMapper();var transport=org.mockito.Mockito.mock(DrugSubmissionTransport.class);org.mockito.Mockito.when(transport.exchange("hospital","/by-key/d04-browser-long-00001",null,null)).thenReturn(mapper.readTree("{\"accepted\":true,\"formalDrugId\":102140196706844728,\"draft\":{\"supplierId\":102140196706844729},\"revision\":0}"));
  var mvc=org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(new DrugSubmissionController(transport)).setControllerAdvice(new DrugBrowserIdentifiers(mapper)).build();
  var response=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/spd-instances/hospital/drug-submissions/by-key/d04-browser-long-00001")).andReturn().getResponse();assertEquals(200,response.getStatus());var body=mapper.readTree(response.getContentAsString());assertEquals("102140196706844728",body.path("data").path("formalDrugId").textValue());assertEquals("102140196706844729",body.path("data").path("draft").path("supplierId").textValue());assertTrue(body.path("data").path("revision").isIntegralNumber());
 }
}
