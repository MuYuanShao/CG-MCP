package com.spd.mcp.api.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.common.BusinessException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class HxMaterialCatalogControllerTest {
  private final ObjectMapper json = new ObjectMapper();
  private final HxMaterialCatalogController controller = new HxMaterialCatalogController(null, null, null, json);

  @Test
  void forwardsDocumentedFiltersAndRejectsOversizedPages() {
    assertEquals(Map.of("current", 1L, "size", 20, "mol", "X", "delvEntpName", "配送商"),
        HxMaterialCatalogController.requestData(1, 20, Map.of(
            "mol", " X ", "delvEntpName", "配送商", "secretKey", "ignored", "prodCode", "")));
    assertThrows(BusinessException.class, () -> HxMaterialCatalogController.requestData(1, 101, Map.of()));
  }

  @Test
  void keepsHospitalPriceSeparateAndPreservesMissingFields() throws Exception {
    var page = controller.parsePage(json.readTree("""
        {"success":true,"data":{"current":1,"size":20,"total":16281,"records":[
          {"hospListId":"001","mcsProdCode":"0009","hospPurcpric":"2.30","pubonlnPric":3.5}
        ]}}
        """), 1, 20);
    assertEquals(16281L, page.get("total"));
    var row = (Map<?, ?>) ((List<?>) page.get("records")).get(0);
    assertEquals("0009", row.get("mcsProdCode"));
    assertEquals("2.30", row.get("hospPurcpric"));
    assertEquals("3.5", row.get("pubonlnPric"));
    assertNull(row.get("prodentpName"));
  }

  @Test
  void distinguishesUnauthorizedResponsesFromValidEmptyPages() throws Exception {
    var rejected = json.readTree("""
        {"success":false,"message":"请求头参数信息异常"}
        """);
    assertEquals("HX_AUTH_REJECTED",
        assertThrows(BusinessException.class, () -> controller.parsePage(rejected, 1, 20)).getCode());
    var empty = json.readTree("""
        {"success":true,"data":{"current":1,"size":20,"total":0,"records":[]}}
        """);
    assertEquals(List.of(), controller.parsePage(empty, 1, 20).get("records"));
  }
}
