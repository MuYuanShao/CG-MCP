package com.spd.mcp.api.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/integration")
@RequirePermission("integration:read")
public class HxMaterialCatalogController {
  private static final String PATH = "/api/open/v1/medins/mcs/query/hospList";
  private static final String TEST_GATEWAY = "http://113.246.57.65:28080/tps-local";
  private static final int MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
  private static final Map<String, Integer> FILTERS = Map.of(
      "prodCode", 100, "mcsProdCode", 100, "prodName", 500, "aprvno", 100,
      "prodSpec", 2000, "mol", 2000, "prodentpName", 255, "delvEntpName", 255);
  private static final List<String> FIELDS = List.of(
      "hospListId", "mcsProdCode", "prodCode", "itemname", "prodName", "mcsMol", "prodSpec",
      "minpacuntName", "aprvno", "regcert", "regcertExpy", "listAttrCode", "listAttrName",
      "pubonlnPric", "hospPurcpric", "delventpName", "prodentpName");
  private final IntegrationRepository instances;
  private final TenantContext tenant;
  private final Environment env;
  private final ObjectMapper json;
  private final HttpClient client = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();

  public HxMaterialCatalogController(IntegrationRepository instances, TenantContext tenant,
      Environment env, ObjectMapper json) {
    this.instances = instances;
    this.tenant = tenant;
    this.env = env;
    this.json = json;
  }

  @GetMapping("/material-catalog/instances")
  public Object availableInstances() {
    long tenantId = tenant.currentTenantId();
    if (!Long.toString(tenantId).equals(env.getProperty("HX_MATERIAL_TENANT_ID"))) {
      return ApiResponse.success(List.of());
    }
    String configured = env.getProperty("HX_MATERIAL_INSTANCE_ID");
    return ApiResponse.success(instances.instances(tenantId).stream()
        .filter(instance -> instance.enabled() && instance.id().equals(configured))
        .map(instance -> Map.of("id", instance.id(), "name", instance.name())).toList());
  }

  @GetMapping("/instances/{id}/material-catalog")
  public Object query(@PathVariable String id, @RequestParam(defaultValue = "1") long current,
      @RequestParam(defaultValue = "20") int size, @RequestParam Map<String, String> params) {
    var instance = instances.instance(tenant.currentTenantId(), id, false);
    if (!instance.enabled() || !id.equals(env.getProperty("HX_MATERIAL_INSTANCE_ID"))
        || !Long.toString(tenant.currentTenantId()).equals(env.getProperty("HX_MATERIAL_TENANT_ID"))) {
      throw new BusinessException("HX_CATALOG_NOT_ENABLED", "该医院未启用耗材目录查询", HttpStatus.FORBIDDEN);
    }
    var payload = requestData(current, size, params);
    String base = config("HX_MATERIAL_BASE_URL").replaceFirst("/+$", "");
    SpdTransport.validateEndpoint(base);
    if (!base.startsWith("https://") && !(TEST_GATEWAY.equals(base)
        && env.getProperty("HX_MATERIAL_ALLOW_HTTP_TEST", Boolean.class, false))) {
      throw new BusinessException("HX_GATEWAY_INVALID", "耗材网关需配置 HTTPS 或明确启用授权的测试网关",
          HttpStatus.SERVICE_UNAVAILABLE);
    }
    String apiKey = config("HX_MATERIAL_API_KEY");
    String secret = config("HX_MATERIAL_SECRET_KEY");
    String timestamp = HxOpenApiSignature.timestamp(Instant.now());
    try {
      var request = HttpRequest.newBuilder(URI.create(base + PATH)).timeout(Duration.ofSeconds(20))
          .header("Content-Type", "application/json").header("Accept", "application/json")
          .header("ApiKey", apiKey).header("secretKey", secret).header("SignType", "SHA256")
          .header("Timestamp", timestamp).header("Sign", HxOpenApiSignature.sign(apiKey, secret, timestamp))
          .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload))).build();
      var response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
      try (var body = response.body()) {
        if (response.statusCode() != 200) {
          throw upstream("HX_HTTP_ERROR", "院方耗材接口返回 HTTP " + response.statusCode());
        }
        byte[] bytes = body.readNBytes(MAX_RESPONSE_BYTES + 1);
        if (bytes.length > MAX_RESPONSE_BYTES) throw upstream("HX_RESPONSE_INVALID", "院方耗材回包超过限制");
        return ApiResponse.success(parsePage(json.readTree(bytes), current, size));
      }
    } catch (InterruptedException ex) {
      Thread.currentThread().interrupt();
      throw new BusinessException("HX_INTERRUPTED", "院方耗材查询已中断", HttpStatus.SERVICE_UNAVAILABLE);
    } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
      throw upstream("HX_RESPONSE_INVALID", "院方耗材回包不是有效 JSON");
    } catch (IOException ex) {
      throw upstream("HX_NETWORK_ERROR", "无法连接院方耗材网关或读取响应");
    }
  }

  static Map<String, Object> requestData(long current, int size, Map<String, String> params) {
    if (current < 1 || size < 1 || size > 100) {
      throw new BusinessException("HX_PAGE_INVALID", "页码至少为 1，每页允许 1 至 100 条");
    }
    var payload = new LinkedHashMap<String, Object>();
    payload.put("current", current);
    payload.put("size", size);
    FILTERS.forEach((name, limit) -> {
      String value = params.getOrDefault(name, "").trim();
      if (value.length() > limit) throw new BusinessException("HX_FILTER_INVALID", name + " 超过长度限制");
      if (!value.isEmpty()) payload.put(name, value);
    });
    return payload;
  }

  Map<String, Object> parsePage(JsonNode response, long current, int size) {
    if (response == null || !response.path("success").isBoolean()) {
      throw upstream("HX_RESPONSE_INVALID", "院方耗材回包缺少业务状态");
    }
    if (!response.path("success").asBoolean()) {
      String message = response.path("message").asText("");
      boolean authFailure = List.of("请求头", "签名", "验签", "密钥", "授权", "权限", "时间戳")
          .stream().anyMatch(message::contains);
      throw upstream(authFailure ? "HX_AUTH_REJECTED" : "HX_QUERY_REJECTED",
          authFailure ? "院方拒绝鉴权，请检查测试凭证、时间及目录授权" : "院方拒绝耗材目录查询");
    }
    JsonNode page = response.path("data");
    JsonNode records = page.path("records");
    if (!page.isObject() || page.path("current").asLong(-1) != current || page.path("size").asInt(-1) != size
        || page.path("total").asLong(-1) < 0 || !records.isArray() || records.size() > size) {
      throw upstream("HX_RESPONSE_INVALID", "院方耗材分页结构无效");
    }
    var rows = new java.util.ArrayList<Map<String, String>>();
    for (JsonNode record : records) {
      if (!record.isObject() || record.path("hospListId").asText("").isBlank()) {
        throw upstream("HX_RESPONSE_INVALID", "院方耗材记录缺少院内目录 ID");
      }
      var row = new LinkedHashMap<String, String>();
      FIELDS.forEach(field -> {
        JsonNode value = record.path(field);
        row.put(field, value.isTextual() || value.isNumber() ? value.asText() : null);
      });
      rows.add(row);
    }
    return Map.of("current", current, "size", size, "total", page.path("total").asLong(), "records", rows);
  }

  private String config(String name) {
    String value = env.getProperty(name);
    if (value == null || value.isBlank()) {
      throw new BusinessException("HX_CONFIG_MISSING", "服务器缺少耗材查询配置 " + name,
          HttpStatus.SERVICE_UNAVAILABLE);
    }
    return value.trim();
  }

  private static BusinessException upstream(String code, String message) {
    return new BusinessException(code, message, HttpStatus.BAD_GATEWAY);
  }
}
