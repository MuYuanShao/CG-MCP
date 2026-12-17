package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
import com.spd.mcp.api.common.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class UnifiedDrugCatalogControllerTest {
  final ObjectMapper json = new ObjectMapper();
  final DrugRemoteQueryController remote = mock(DrugRemoteQueryController.class);
  final HunanDrugSource source = mock(HunanDrugSource.class);
  final UnifiedDrugCatalogController controller = new UnifiedDrugCatalogController(remote, source, json, mock(DrugCatalogAccess.class));

  void hospitals(String... ids) {
    when(remote.catalogInstances()).thenReturn(ApiResponse.success(Arrays.stream(ids).map(id -> Map.<String,Object>of("id", id)).toList()));
  }
  JsonNode hospitalPage(int from, int size, int total) {
    var result = json.createObjectNode().put("totalElements", total);
    var rows = result.putArray("content");
    for (int i = from; i < Math.min(from + size, total); i++) rows.addObject().put("id", i + 1).put("hospitalDrugCode", "YP" + i);
    return result;
  }
  Object sourcePage(int from, int total) {
    var rows = new ArrayList<Map<String,String>>();
    for (int i = from; i < Math.min(from + 20, total); i++) rows.add(Map.of("platformItemId", "HN" + i, "catalogCategory", "公开目录"));
    return Map.of("content", rows, "totalElements", total);
  }
  JsonNode read(int page, String origin) {
    return json.valueToTree(((ApiResponse<?>) controller.list(page, "", origin)).data());
  }
  @Test void hospitalFilterRestrictsRecordsAndCountsToTheAuthorizedTarget(){
    when(remote.catalogInstances()).thenReturn(ApiResponse.success(List.of(
      Map.of("id","a","name","医院甲"),Map.of("id","b","name","医院乙"))));
    when(remote.unifiedPage("b","",0,100)).thenReturn(hospitalPage(0,100,31));
    var page=json.valueToTree(((ApiResponse<?>)controller.list(1,"","HOSPITAL",DrugCatalogFilters.EMPTY,"b")).data());
    assertEquals(31,page.path("total").asInt());
    assertEquals(11,page.path("records").size());
    assertEquals("医院乙",page.at("/records/0/hospitalName").asText());
    assertEquals(2,page.path("hospitals").size());
    assertEquals("CATALOG_HOSPITAL_UNAVAILABLE",assertThrows(BusinessException.class,()->
      controller.list(0,"","HOSPITAL",DrugCatalogFilters.EMPTY,"private")).getCode());
    verify(remote,never()).unifiedPage(eq("a"),anyString(),anyInt(),anyInt());
    verifyNoInteractions(source);
  }
  @Test void discardsFullCatalogIfAdministratorRoleChangesDuringRead(){
    hospitals("a");when(remote.isCatalogAdministrator()).thenReturn(true,false);
    when(remote.unifiedPage("a","",0,100)).thenReturn(hospitalPage(0,100,1));
    assertEquals("CATALOG_SCOPE_CHANGED",assertThrows(BusinessException.class,()->read(0,"HOSPITAL")).getCode());
  }
  @Test void joinsMultipleHospitalsAndSourceAtTheSamePageBoundary() {
    hospitals("b", "a");
    when(remote.unifiedPage("a", "", 0, 100)).thenReturn(hospitalPage(0, 100, 9));
    when(remote.unifiedPage("b", "", 0, 100)).thenReturn(hospitalPage(0, 100, 3));
    when(source.list(0, "")).thenReturn(sourcePage(0, 31));
    var first = read(0, "ALL");
    assertEquals(43, first.path("total").asInt());
    assertEquals(20, first.path("records").size());
    assertEquals("a", first.at("/records/0/instanceId").asText());
    assertEquals("b", first.at("/records/9/instanceId").asText());
    assertEquals("HN0", first.at("/records/12/values/platformItemId").asText());
    assertEquals("UNKNOWN",first.at("/records/12/values/insuranceMark").asText());
    assertNotEquals(first.at("/records/0/key"), first.at("/records/9/key"));
  }
  @Test void sourceOffsetSpansTwoSourcePagesAfterHospitalRows() {
    hospitals("a");
    when(remote.unifiedPage("a", "", 0, 100)).thenReturn(hospitalPage(0, 100, 9));
    when(source.list(0, "")).thenReturn(sourcePage(0, 45));
    when(source.list(1, "")).thenReturn(sourcePage(20, 45));
    var second = read(1, "ALL");
    assertEquals(20, second.path("records").size());
    assertEquals("HN11", second.at("/records/0/values/platformItemId").asText());
    assertEquals("HN30", second.at("/records/19/values/platformItemId").asText());
    when(source.list(2, "")).thenReturn(sourcePage(40, 45));
    var last = read(2, "ALL");
    assertEquals(14, last.path("records").size());
    assertEquals("HN44", last.at("/records/13/values/platformItemId").asText());
  }
  @Test void hospitalBlockBoundaryAndOutOfRangeDoNotDuplicateRows() {
    hospitals("a");
    when(remote.unifiedPage("a", "", 0, 100)).thenReturn(hospitalPage(0, 100, 107));
    when(remote.unifiedPage("a", "", 1, 100)).thenReturn(hospitalPage(100, 100, 107));
    var page = read(5, "HOSPITAL");
    assertEquals(7, page.path("records").size());
    assertEquals(101, page.at("/records/0/drugId").asInt());
    assertEquals(107, page.at("/records/6/drugId").asInt());
    assertTrue(read(6, "HOSPITAL").path("records").isEmpty());
    verifyNoInteractions(source);
  }
  @Test void publicSourceCanBeReadWithoutAnyHospitalBinding() {
    hospitals();
    when(source.list(0, "")).thenReturn(sourcePage(0, 25));
    when(source.list(1, "")).thenReturn(sourcePage(20, 25));
    assertEquals(25, read(0, "ALL").path("total").asInt());
    assertEquals(5, read(1, "HUNAN").path("records").size());
    verify(remote, never()).unifiedPage(anyString(), anyString(), anyInt(), anyInt());
  }
  @Test void hospitalFailureIsNotPresentedAsACompletePublicOnlyCatalog() {
    hospitals("a");
    when(remote.unifiedPage("a", "", 0, 100)).thenThrow(new BusinessException("SPD_DRUG_UNAVAILABLE", "无法连接SPD药品服务"));
    assertThrows(BusinessException.class, () -> read(0, "ALL"));
    verifyNoInteractions(source);
  }
  @Test void invalidQueryIsRejectedBeforeAnyDataIsRead() {
    assertThrows(BusinessException.class, () -> read(-1, "ALL"));
    assertThrows(BusinessException.class, () -> read(0, "a-hospital-id"));
    assertThrows(BusinessException.class, () -> controller.list(0, "x".repeat(101), "ALL"));
    verifyNoInteractions(remote, source);
  }
  @Test void invalidHospitalPayloadFailsRatherThanDroppingHospitalRows() {
    hospitals("a");
    when(remote.unifiedPage("a", "", 0, 100)).thenReturn(json.createObjectNode());
    assertEquals("CATALOG_RESPONSE_INVALID", assertThrows(BusinessException.class, () -> read(0, "ALL")).getCode());
  }
  @Test void sourcePublicationDuringABoundaryReadRequiresRefresh() {
    hospitals("a");
    when(remote.unifiedPage("a", "", 0, 100)).thenReturn(hospitalPage(0, 100, 9));
    var first=json.valueToTree(sourcePage(0,45)); ((com.fasterxml.jackson.databind.node.ObjectNode)first).put("publishedRunId","old");
    var next=json.valueToTree(sourcePage(20,45)); ((com.fasterxml.jackson.databind.node.ObjectNode)next).put("publishedRunId","new");
    when(source.list(0, "")).thenReturn(first);when(source.list(1, "")).thenReturn(next);
    assertEquals("CATALOG_CHANGED",assertThrows(BusinessException.class,()->read(1,"ALL")).getCode());
  }
  @Test void passesTheSameCombinedFiltersToBothSources() {
    hospitals("a");
    var filters=new DrugCatalogFilters("厂家","批准","医保","片","0.25g","ALL");
    when(remote.filteredPage("a","",0,100,filters)).thenReturn(hospitalPage(0,100,1));
    when(source.list(0,"",filters)).thenReturn(sourcePage(0,2));
    var page=json.valueToTree(((ApiResponse<?>)controller.list(0,"","ALL",filters)).data());
    assertEquals(3,page.path("total").asInt());assertEquals(3,page.path("records").size());
    verify(remote,never()).unifiedPage(anyString(),anyString(),anyInt(),anyInt());
  }
  @Test void referenceStateExcludesHospitalReads() {
    hospitals("a");var filters=new DrugCatalogFilters(null,null,null,null,null,"REFERENCE");
    when(source.list(0,"",filters)).thenReturn(sourcePage(0,2));
    var page=json.valueToTree(((ApiResponse<?>)controller.list(0,"","ALL",filters)).data());
    assertEquals(2,page.path("total").asInt());verify(remote,never()).filteredPage(anyString(),anyString(),anyInt(),anyInt(),any());
  }
  @Test void rejectsInvalidStateAndOverlongFilterTerms() {
    assertThrows(BusinessException.class,()->new DrugCatalogFilters(null,null,null,null,null,"PURCHASABLE").validate());
    assertThrows(BusinessException.class,()->new DrugCatalogFilters("a".repeat(101),null,null,null,null,null).validate());
    assertThrows(BusinessException.class,()->new DrugCatalogFilters(null,null,null,"a".repeat(65),null,null).validate());
  }

 @Test void invalidFirstSourcePageCannotBePresentedAsAnEmptyCatalog(){hospitals();when(source.list(0,"")).thenReturn(Map.of("totalElements",0));assertEquals("CATALOG_RESPONSE_INVALID",assertThrows(BusinessException.class,()->read(0,"HUNAN")).getCode());}
 @Test void missingHospitalRowIdentityIsRejectedRatherThanProducingDrugZero(){hospitals("a");when(remote.unifiedPage("a","",0,100)).thenReturn(json.createObjectNode().put("totalElements",1).set("content",json.createArrayNode().add(json.createObjectNode().put("genericName","无身份数据"))));assertThrows(BusinessException.class,()->read(0,"HOSPITAL"));}
 @Test void sourceRowsCarryTheExactPublicationUsedForSelection(){hospitals();var p=json.valueToTree(sourcePage(0,1));((com.fasterxml.jackson.databind.node.ObjectNode)p).put("publishedRunId","source-version");when(source.list(0,"")).thenReturn(p);var result=read(0,"HUNAN");assertEquals("source-version",result.path("sourcePublishedRunId").asText());assertEquals("source-version",result.at("/records/0/publishedRunId").asText());}
}
