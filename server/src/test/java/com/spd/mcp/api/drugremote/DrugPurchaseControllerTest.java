package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.common.BusinessException;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** D06浏览器查询不能替换供应商，日期和完整过滤串进入既有签名传输。 */
class DrugPurchaseControllerTest {
 @Test void queryEncodesLiteralKeywordAndCarriesAllFilters(){
  var transport=mock(DrugSubmissionTransport.class);var controller=new DrugPurchaseController(transport,mock(DrugSupplyService.class));
  String route="/query?page=2&size=20&keyword=PO%26supplier%3D99+%25&planDateFrom=2026-11-01&planDateUntil=2026-11-26&replyState=PENDING&supplyState=PARTIALLY_SUPPLIED&inboundState=PENDING";
  when(transport.exchangePurchase("hospital",route,null)).thenReturn(new ObjectMapper().createObjectNode().put("fulfillmentStatisticsAvailable",true));
  controller.query("hospital",2,"PO&supplier=99 %","2026-11-01","2026-11-26","PENDING","PARTIALLY_SUPPLIED","PENDING");
  verify(transport).exchangePurchase("hospital",route,null);
 }
 @Test void invalidDatesAndPagesNeverReachRemote(){
  var transport=mock(DrugSubmissionTransport.class);var controller=new DrugPurchaseController(transport,mock(DrugSupplyService.class));
  for(String day:new String[]{"2026-02-30","2026-1-01","0001-01-01"})assertThrows(BusinessException.class,()->controller.query("hospital",0,"",day,"","","",""));
  assertThrows(BusinessException.class,()->controller.query("hospital",0,"","2026-11-27","2026-11-26","","",""));
  assertThrows(BusinessException.class,()->controller.query("hospital",-1,"","","","","",""));
  assertThrows(BusinessException.class,()->controller.query("hospital",0,"","","","SUPPLIER=99","",""));verifyNoInteractions(transport);
 }
 @Test void itemSearchRequiresAnExplicitSupportFlag(){
  var transport=mock(DrugSubmissionTransport.class);var controller=new DrugPurchaseController(transport,mock(DrugSupplyService.class));
  var data=new ObjectMapper().createObjectNode();
  when(transport.exchangePurchase("hospital","/41?page=1&size=20&itemKeyword=YP%2B%25",null)).thenReturn(data);
  assertEquals("PURCHASE_QUERY_UPGRADE_REQUIRED",assertThrows(BusinessException.class,()->controller.detail("hospital",41,1,"YP+%")).getCode());
  data.put("itemSearchSupported",true);
  assertNotNull(controller.detail("hospital",41,1,"YP+%"));
 }
 @Test void actualPurchaseMvcKeepsLargeOrderAndLineIdsExact()throws Exception{
  var mapper=new ObjectMapper();var transport=mock(DrugSubmissionTransport.class);
  when(transport.exchangePurchase("hospital","/9007199254740993?page=0&size=20",null)).thenReturn(mapper.readTree("{\"order\":{\"id\":9007199254740993},\"items\":[{\"id\":9007199254740995,\"quantity\":2}],\"totalItems\":1}"));
  var mvc=org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(new DrugPurchaseController(transport,mock(DrugSupplyService.class))).setControllerAdvice(new DrugBrowserIdentifiers(mapper)).build();
  var response=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/spd-instances/hospital/drug-purchase-orders/9007199254740993")).andReturn().getResponse();
  assertEquals(200,response.getStatus());var body=mapper.readTree(response.getContentAsString());assertEquals("9007199254740993",body.path("data").path("order").path("id").asText());assertTrue(body.path("data").path("items").get(0).path("id").isTextual());assertTrue(body.path("data").path("items").get(0).path("quantity").isIntegralNumber());
 }
}
