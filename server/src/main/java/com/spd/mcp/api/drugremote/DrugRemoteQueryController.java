package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.auth.RequirePermission;
import com.spd.mcp.api.common.ApiResponse;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.core.env.Environment;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

/** 远程只读查询适配，不持久化药品数据或接受浏览器自报供应商身份。 */
@RestController
@RequestMapping("/api/spd-instances")
@RequirePermission("drugs:read")
public class DrugRemoteQueryController {
  private final JdbcTemplate db;
  private final TenantContext tenant;
  private final AuthContext auth;
  private final Environment env;
  private final ObjectMapper mapper;
  private final LicenseSnapshotStore licenseSnapshots;
  @org.springframework.beans.factory.annotation.Value("${app.upload.license-dir:uploads/licenses}")
  private String licenseUploadDirectory = "uploads/licenses";
  private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
      .followRedirects(HttpClient.Redirect.NEVER).build();

  public DrugRemoteQueryController(JdbcTemplate db,TenantContext tenant,AuthContext auth,Environment env,ObjectMapper mapper){
    this.db=db;this.tenant=tenant;this.auth=auth;this.env=env;this.mapper=mapper;
    this.licenseSnapshots=new LicenseSnapshotStore(db,mapper);
  }

  /** 正式目录按实时管理员只读授权或供应商绑定分别查询。 */
  JsonNode unifiedPage(String instance,String keyword,int page,int size){
    return fetchCatalog(instance,"?page="+page+"&size="+size+"&keyword="+URLEncoder.encode(keyword,StandardCharsets.UTF_8));
  }
  JsonNode selectedExport(String instance,List<Long> ids){
    return fetchCatalog(instance,"/export/selected?ids="+ids.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(",")));
  }
  JsonNode filteredPage(String instance,String keyword,int page,int size,DrugCatalogFilters filters){
    StringBuilder query=new StringBuilder("?page="+page+"&size="+size+"&keyword="+URLEncoder.encode(keyword,StandardCharsets.UTF_8)+"&catalogFilterVersion=1");
    filters.parameters().forEach((name,value)->query.append('&').append(name).append('=').append(URLEncoder.encode(value,StandardCharsets.UTF_8)));
    JsonNode result=fetchCatalog(instance,query.toString());
    if(result.path("catalogFilterVersion").asInt()!=1)throw new BusinessException("SPD_CATALOG_FILTER_UNSUPPORTED","医院服务尚未加载扩展筛选，请更新并重启SPD-Z trace-service",HttpStatus.BAD_GATEWAY);
    return result;
  }
  boolean isCatalogAdministrator(){return adminUserId(false).isPresent();}
  private Optional<Long> adminUserId(boolean export){
    var user=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));
    return DrugCatalogAdminPermission.userId(db,tenant.currentTenantId(),user,export);
  }
  /** 仅目录汇总使用；申报、采购、附件和库存仍调用原供应商实例列表。 */
  Object catalogInstances(){
    if(!isCatalogAdministrator())return instances();
    return ApiResponse.success(db.queryForList("""
      SELECT i.id,COALESCE(h.hospital_name,i.name) AS name FROM spd_instance i
      JOIN spd_drug_access_config c ON c.tenant_id=i.tenant_id AND c.instance_id=i.id
      LEFT JOIN spd_drug_hospital_mapping hm ON hm.tenant_id=i.tenant_id AND hm.instance_id=i.id
      LEFT JOIN biz_hospital h ON h.tenant_id=hm.tenant_id AND h.id=hm.hospital_id
      WHERE i.tenant_id=? AND i.enabled=1 AND c.enabled=1
      """+DrugMasterLinks.ACTIVE_HOSPITAL,tenant.currentTenantId()));
  }

  @GetMapping("/drug-authorized")
  public Object instances(){
    String username=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED)).username();
    return ApiResponse.success(db.queryForList("""
        SELECT i.id,COALESCE(h.hospital_name,i.name) AS name FROM spd_instance i
        LEFT JOIN spd_drug_hospital_mapping hm ON hm.tenant_id=i.tenant_id AND hm.instance_id=i.id
        LEFT JOIN biz_hospital h ON h.tenant_id=hm.tenant_id AND h.id=hm.hospital_id
        JOIN spd_drug_subject_binding b
        ON b.tenant_id=i.tenant_id AND b.instance_id=i.id
        JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
        JOIN spd_drug_access_config c ON c.tenant_id=i.tenant_id AND c.instance_id=i.id
        WHERE i.tenant_id=? AND u.username=? AND u.deleted=0 AND u.status=1
        AND i.enabled=1 AND b.enabled=1 AND c.enabled=1
        """+DrugMasterLinks.ACTIVE_HOSPITAL,tenant.currentTenantId(),username));
  }

  @GetMapping("/{instanceId}/drugs")
  public Object list(@PathVariable String instanceId,@RequestParam(defaultValue="") String keyword,
      @RequestParam(defaultValue="") String dosageForm,@RequestParam(defaultValue="") String productCategory,
      @RequestParam(defaultValue="1") int current,@RequestParam(defaultValue="20") int pageSize){
    if(current<1||current>100001||pageSize<1||pageSize>100||keyword.length()>100||dosageForm.length()>64||productCategory.length()>32)
      throw new BusinessException("DRUG_QUERY_INVALID","分页或搜索条件无效");
    JsonNode data=fetchCatalog(instanceId,"?page="+(current-1)+"&size="+pageSize+"&keyword="+URLEncoder.encode(keyword,StandardCharsets.UTF_8)
        +"&dosageForm="+URLEncoder.encode(dosageForm,StandardCharsets.UTF_8)+"&productCategory="+URLEncoder.encode(productCategory,StandardCharsets.UTF_8));
    return ApiResponse.success(Map.of("records",data.path("content"),"total",data.path("totalElements").asLong(),"current",current,"pageSize",pageSize));
  }

  @GetMapping("/{instanceId}/license-sync-drugs")
  public Object licenseSyncDrugs(@PathVariable String instanceId,
      @RequestParam(defaultValue = "") String keyword, @RequestParam(defaultValue = "1") int page) {
    if (page < 1 || page > 100001) {
      throw new BusinessException("DRUG_QUERY_INVALID", "页码无效");
    }
    JsonNode data = fetch(instanceId, supplierPage(page - 1, keyword));
    return ApiResponse.success(Map.of("records", data.path("content"),
        "total", data.path("totalElements").asLong(), "current", page, "pageSize", 20));
  }

  @GetMapping("/{instanceId}/license-sync-drugs/{id}")
  public Object licenseDrug(@PathVariable String instanceId, @PathVariable long id) {
    if (id < 1) throw new BusinessException("DRUG_ID_INVALID", "药品ID无效");
    return ApiResponse.success(licenseDrug(instanceId, id, subjectConfig(instanceId)));
  }

  JsonNode licenseDrug(String instance, long id, Map<String, Object> config) {
    return fetch(instance, "/" + id, config);
  }

  @GetMapping("/{instanceId}/drugs/metadata")
  public Object metadata(@PathVariable String instanceId){return ApiResponse.success(fetch(instanceId,"/metadata"));}

  @GetMapping("/{instanceId}/drugs/{drugId}")
  public Object detail(@PathVariable String instanceId,@PathVariable long drugId){
    if(drugId<1)throw new BusinessException("DRUG_ID_INVALID","药品ID无效");
    return ApiResponse.success(fetchCatalog(instanceId,"/"+drugId));
  }

  /** 页面能力只取双端授权交集，字段缺失或上游异常不推定允许。 */
  @GetMapping("/{instanceId}/drug-capabilities")
  public org.springframework.http.ResponseEntity<Object> capabilities(@PathVariable String instanceId){
    var user=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));
    if(!user.permissions().contains("drugs:read"))throw new BusinessException("PERMISSION_DENIED","无药品读取权限",HttpStatus.FORBIDDEN);
    JsonNode remote=fetch(instanceId,"/capabilities");
    for(String name:List.of("read","submit","contractUpload","export"))
      if(!remote.path(name).isBoolean())throw new BusinessException("SPD_DRUG_CAPABILITIES_INVALID","医院可用功能响应无效",HttpStatus.BAD_GATEWAY);
    boolean read=remote.get("read").booleanValue();
    return org.springframework.http.ResponseEntity.ok().header("Cache-Control","no-store").body(ApiResponse.success(Map.of(
        "read",read,"submit",read&&remote.get("submit").booleanValue()&&user.permissions().contains("drugs:submit"),
        "contractUpload",read&&remote.get("contractUpload").booleanValue()&&user.permissions().contains("drugs:contracts:upload"),
        "export",read&&remote.get("export").booleanValue()&&user.permissions().contains("drugs:export"),
        "returnSign",read&&remote.path("returnSign").isBoolean()&&remote.path("returnSign").booleanValue()&&user.permissions().contains("drugs:returns:sign")
            &&DrugReturnPermission.allowed(db,tenant.currentTenantId(),user.username()))));
  }

  /** 编码透传仍经过同一个实例、用户及供应商绑定授权过程。 */
  @GetMapping("/{instanceId}/drugs/{drugId}/code-mappings")
  public Object codeMappings(@PathVariable String instanceId,@PathVariable long drugId){
    if(drugId<1)throw new BusinessException("DRUG_ID_INVALID","药品ID无效");
    return ApiResponse.success(fetchCatalog(instanceId,"/"+drugId+"/code-mappings"));
  }
  @GetMapping("/{instanceId}/drugs/{drugId}/code-mappings/history")
  public Object codeMappingHistory(@PathVariable String instanceId,@PathVariable long drugId,@RequestParam(defaultValue="0")int page,@RequestParam(defaultValue="20")int size){
    if(drugId<1||page<0||page>100000||size<1||size>100)throw new BusinessException("DRUG_QUERY_INVALID","药品编号或编码历史分页无效");
    return ApiResponse.success(fetchCatalog(instanceId,"/"+drugId+"/code-mappings/history?page="+page+"&size="+size));
  }
  @GetMapping("/{instanceId}/drugs/{drugId}/admission")
  public Object admission(@PathVariable String instanceId,@PathVariable long drugId){
    if(drugId<1)throw new BusinessException("DRUG_ID_INVALID","药品编号无效");
    return ApiResponse.success(fetch(instanceId,"/"+drugId+"/admission"));
  }

  @GetMapping("/{instanceId}/drugs/{drugId}/admission/licenses")
  public Object admissionLicenses(@PathVariable String instanceId,@PathVariable long drugId,
      @RequestParam(defaultValue="0") int page){
    if(drugId<1||page<0||page>100000)throw new BusinessException("DRUG_QUERY_INVALID","药品编号或证照历史页码无效");
    return ApiResponse.success(fetch(instanceId,"/"+drugId+"/admission/licenses?page="+page));
  }

  @GetMapping("/{instanceId}/drugs/{drugId}/license-file")
  public Object licenseFile(@PathVariable String instanceId,@PathVariable long drugId,
      @RequestParam String category,@RequestParam long id){
    if(drugId<0||id<1||!Set.of("supplier","drug_product").contains(category)||(drugId==0&&!category.equals("supplier")))
      throw new BusinessException("DRUG_QUERY_INVALID","证照编号或分类无效");
    return ApiResponse.success(fetch(instanceId,"/"+drugId+"/admission/license-file?category="+category+"&id="+id));
  }

  ApiResponse<JsonNode> scopedLicenseFile(String instance, long drugId, String category, long id,
      long userId, long supplierId, String sourceKey) {
    var config = subjectConfig(instance);
    if (((Number) config.get("user_id")).longValue() != userId
        || ((Number) config.get("supplier_id")).longValue() != supplierId
        || !snapshotSourceKey(config).equals(sourceKey)) {
      throw new BusinessException("DRUG_ACCESS_DENIED", "医院接入授权已变化，请重新查询", HttpStatus.FORBIDDEN);
    }
    return ApiResponse.success(fetch(instance, "/" + drugId + "/admission/license-file?category="
        + category + "&id=" + id, config));
  }

  @GetMapping("/{instanceId}/drugs/{drugId}/license-snapshot")
  public Object licenseSnapshot(@PathVariable String instanceId,@PathVariable long drugId){
    var key=licenseSnapshotKey(instanceId,drugId,subjectConfig(instanceId));
    return ApiResponse.success(readLicenseSnapshot(key));
  }

  @PostMapping("/{instanceId}/drugs/{drugId}/license-snapshot")
  public Object syncLicenseSnapshot(@PathVariable String instanceId,@PathVariable long drugId){
    var config=subjectConfig(instanceId);
    var key=licenseSnapshotKey(instanceId,drugId,config);
    var started=db.queryForObject("SELECT CURRENT_TIMESTAMP(6)",java.sql.Timestamp.class);
    JsonNode current;
    try {
      current=fetch(instanceId,"/"+drugId+"/admission/licenses?page=0",config).path("current");
    } catch(BusinessException ex){
      if(Set.of("SPD_DRUG_REMOTE_401","SPD_DRUG_REMOTE_403","SPD_DRUG_REMOTE_404").contains(ex.getCode())){
        licenseSnapshots.revoke(key, started);
      }
      throw ex;
    }
    if(!current.isArray())throw new BusinessException("SPD_LICENSE_SNAPSHOT_UNSUPPORTED","院方接口未返回正式证照清单，请更新SPD服务",HttpStatus.BAD_GATEWAY);
    if(!config.equals(subjectConfig(instanceId)))throw new BusinessException("DRUG_ACCESS_DENIED","医院接入授权已变化，请重试",HttpStatus.FORBIDDEN);
    var links = new LicenseApprovalLinker(db, licenseUploadDirectory).find(key, current, (category, id) ->
        fetch(instanceId, "/" + drugId + "/admission/license-file?category=" + category + "&id=" + id, config));
    if(!config.equals(subjectConfig(instanceId)))throw new BusinessException("DRUG_ACCESS_DENIED","医院接入授权已变化，请重试",HttpStatus.FORBIDDEN);
    licenseSnapshots.replace(key, current, started, links);
    return ApiResponse.success(readLicenseSnapshot(key));
  }

  private Object[] licenseSnapshotKey(String instance,long drugId,Map<String,Object> config){
    if(drugId<0)throw new BusinessException("DRUG_ID_INVALID","药品编号无效");
    return new Object[]{tenant.currentTenantId(),instance,config.get("user_id"),config.get("supplier_id"),drugId,
        snapshotSourceKey(config)};
  }

  String snapshotSourceKey(Map<String,Object> config){
    try {
      byte[] identity=mapper.writeValueAsBytes(List.of(config.get("api_base_url"),config.get("client_id")));
      return HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(identity));
    } catch(java.security.NoSuchAlgorithmException|com.fasterxml.jackson.core.JsonProcessingException ex){
      throw new IllegalStateException("Cannot identify SPD certificate source",ex);
    }
  }

  private Object readLicenseSnapshot(Object[] key){
    var snapshots=db.queryForList("""
        SELECT payload,CAST(synced_at AS CHAR) syncedAt FROM spd_drug_license_snapshot
        WHERE tenant_id=? AND instance_id=? AND user_id=? AND supplier_id=? AND drug_id=? AND source_key=?
        """,key);
    if(snapshots.isEmpty())return Map.of("current",List.of());
    var row=snapshots.get(0);
    try {
      return Map.of("current",mapper.readTree(row.get("payload").toString()),"syncedAt",row.get("syncedAt"));
    } catch(com.fasterxml.jackson.core.JsonProcessingException ex){
      throw new IllegalStateException("证照副本无法读取",ex);
    }
  }

  /** 每次请求从服务端绑定解析身份，签名绑定完整查询串并禁止自动重定向。 */
  /** 库存和退货继续复用逐请求双端绑定签名，不接受调用方指定供应商。 */
  @GetMapping("/{instanceId}/drugs/inventory")
  public Object inventory(@PathVariable String instanceId,@RequestParam(defaultValue="0") int page,
      @RequestParam(defaultValue="") String keyword,@RequestParam(required=false) String batchNo,
      @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryFrom,
      @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryTo) {
    var data=fetch(instanceId,"/inventory"+inventoryQuery(page,keyword,batchNo,expiryFrom,expiryTo));
    if((batchNo!=null||expiryFrom!=null||expiryTo!=null)&&data.path("stockFilterVersion").asInt()<1)
      throw new BusinessException("SPD_STOCK_FILTER_UNSUPPORTED","院方版本尚不支持批号精确匹配或效期筛选",HttpStatus.BAD_GATEWAY);
    return ApiResponse.success(data);
  }

  @GetMapping("/{instanceId}/drugs/inventory/batch")
  public Object inventoryBatch(@PathVariable String instanceId,@RequestParam long drugId,
      @RequestParam(required=false) String batchNo,
      @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryDate) {
    if(drugId<1)throw new BusinessException("DRUG_QUERY_INVALID","药品编号无效");
    return ApiResponse.success(fetch(instanceId,"/inventory/batch?drugId="+drugId
        +inventoryBatchParameter(batchNo)+(expiryDate==null?"":"&expiryDate="+expiryDate)));
  }

  @GetMapping("/{instanceId}/drugs/inventory/expiry-alerts")
  public Object inventoryExpiryAlerts(@PathVariable String instanceId,@RequestParam(defaultValue="0") int page,
      @RequestParam(defaultValue="") String keyword,@RequestParam(required=false) String batchNo,
      @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryFrom,
      @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryTo,
      @RequestParam(defaultValue="ALL") String status) {
    if(!Set.of("ALL","EXPIRED","NEAR_EXPIRY").contains(status))
      throw new BusinessException("DRUG_QUERY_INVALID","效期提醒状态无效");
    return ApiResponse.success(fetch(instanceId,"/inventory/expiry-alerts"
        +inventoryQuery(page,keyword,batchNo,expiryFrom,expiryTo)+"&status="+status));
  }

  @GetMapping("/{instanceId}/drugs/inventory/export")
  @RequirePermission("drugs:export")
  public ResponseEntity<byte[]> inventoryExport(@PathVariable String instanceId,
      @RequestParam(defaultValue="") String keyword,@RequestParam(required=false) String batchNo,
      @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryFrom,
      @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate expiryTo) throws java.io.IOException {
    if(auth.currentUser().filter(user->user.permissions().containsAll(Set.of("drugs:read","drugs:export"))).isEmpty())
      throw new BusinessException("PERMISSION_DENIED","无药品库存导出权限",HttpStatus.FORBIDDEN);
    var data=fetch(instanceId,"/inventory/export"+inventoryQuery(0,keyword,batchNo,expiryFrom,expiryTo));
    if(!data.isArray())throw new BusinessException("SPD_DRUG_RESPONSE_INVALID","SPD库存导出响应无效",HttpStatus.BAD_GATEWAY);
    var fields=List.of("drugCode","drugName","spec","batchNo","expiryDate","wholeQuantity","splitPackageCount","inTransitQuantity");
    var headers=List.of("药品编码","药品名称","规格","批号","有效期","整包装在库","拆零包装","调拨在途");
    var rows=new ArrayList<List<String>>();
    for(var row:data)rows.add(fields.stream().map(field->row.path(field).asText("")).toList());
    var bytes=com.spd.mcp.api.common.TextWorkbook.write("自供院内库存",headers,rows);
    return ResponseEntity.ok().contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
        .header(HttpHeaders.CONTENT_DISPOSITION,ContentDisposition.attachment().filename("自供院内库存.xlsx",StandardCharsets.UTF_8).build().toString())
        .header(HttpHeaders.CACHE_CONTROL,"no-store").body(bytes);
  }

  private String inventoryQuery(int page,String keyword,String batchNo,LocalDate expiryFrom,LocalDate expiryTo) {
    if(expiryFrom!=null&&expiryTo!=null&&expiryFrom.isAfter(expiryTo))
      throw new BusinessException("DRUG_QUERY_INVALID","效期开始日期不能晚于结束日期");
    return supplierPage(page,keyword)+inventoryBatchParameter(batchNo)
        +(expiryFrom==null?"":"&expiryFrom="+expiryFrom)+(expiryTo==null?"":"&expiryTo="+expiryTo);
  }

  private String inventoryBatchParameter(String batchNo) {
    if(batchNo==null)return "";
    if(batchNo.length()>100)throw new BusinessException("DRUG_QUERY_INVALID","批号不能超过100字");
    return "&batchNo="+URLEncoder.encode(batchNo,StandardCharsets.UTF_8);
  }
  @GetMapping("/{instanceId}/drugs/returns")
  public Object supplierReturns(@PathVariable String instanceId,@RequestParam(defaultValue="0") int page,
      @RequestParam(defaultValue="") String keyword) {
    return ApiResponse.success(fetch(instanceId,"/returns"+supplierPage(page,keyword)));
  }
  @GetMapping("/{instanceId}/drugs/returns/{id}")
  public Object supplierReturn(@PathVariable String instanceId,@PathVariable long id,@RequestParam(defaultValue="0") int page) {
    if(id<1)throw new BusinessException("DRUG_QUERY_INVALID","退货单编号无效");
    return ApiResponse.success(fetch(instanceId,"/returns/"+id+supplierPage(page,"")));
  }
  private String supplierPage(int page,String keyword) {
    if(page<0||page>100000||keyword==null||keyword.length()>100)throw new BusinessException("DRUG_QUERY_INVALID","分页或搜索条件无效");
    return "?page="+page+"&size=20&keyword="+URLEncoder.encode(keyword,StandardCharsets.UTF_8);
  }

  private JsonNode fetchCatalog(String instance,String suffix){
    var admin=adminUserId(false);
    if(admin.isEmpty())return fetch(instance,suffix);
    boolean export=suffix.startsWith("/export/selected?");
    if(export&&adminUserId(true).isEmpty())throw new BusinessException("PERMISSION_DENIED","当前管理员无目录导出权限",HttpStatus.FORBIDDEN);
    long tenantId=tenant.currentTenantId(),userId=admin.get();
    var configs=db.queryForList("""
      SELECT c.api_base_url,c.client_id,c.secret_env FROM spd_drug_access_config c
      JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
      WHERE c.tenant_id=? AND c.instance_id=? AND c.enabled=1 AND i.enabled=1
      """+DrugMasterLinks.ACTIVE_HOSPITAL,tenantId,instance);
    if(configs.size()!=1)throw new BusinessException("DRUG_ACCESS_DENIED","未配置或未授权该医院的药品管理读取",HttpStatus.FORBIDDEN);
    var config=configs.get(0);String base=DrugApiAddress.requireAllowed(config.get("api_base_url").toString(),env);
    String secret=env.getProperty(config.get("secret_env").toString());
    if(secret==null||secret.length()<32)throw new BusinessException("DRUG_SECRET_MISSING","药品接入凭证未配置",HttpStatus.SERVICE_UNAVAILABLE);
    try{
      URI target=URI.create(base+"/api/v1/integration/mcp/catalog-admin/drugs"+suffix);
      String path=target.getRawPath()+(target.getRawQuery()==null?"":"?"+target.getRawQuery());
      String client=config.get("client_id").toString(),time=Long.toString(System.currentTimeMillis()/1000),nonce=UUID.randomUUID().toString();
      String canonical=String.join("\n","MCP-CATALOG-ADMIN-V1","GET",path,client,Long.toString(tenantId),Long.toString(userId),time,nonce);
      Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
      var request=HttpRequest.newBuilder(target).timeout(Duration.ofSeconds(10)).header("x-mcp-client",client)
        .header("x-mcp-tenant",Long.toString(tenantId)).header("x-mcp-user",Long.toString(userId))
        .header("x-mcp-timestamp",time).header("x-mcp-nonce",nonce)
        .header("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)))).GET().build();
      var response=DrugBoundedResponse.send(http,request);
      if(response.statusCode()!=200)throw new BusinessException("SPD_CATALOG_ADMIN_"+response.statusCode(),
        response.statusCode()==401||response.statusCode()==403?"SPD-Z尚未授权当前管理员读取本院完整目录，请由院方管理员配置管理读取授权":"院方管理目录读取失败，请核对医院服务",
        response.statusCode()==404?HttpStatus.NOT_FOUND:response.statusCode()==401||response.statusCode()==403?HttpStatus.FORBIDDEN:HttpStatus.BAD_GATEWAY);
      var body=mapper.copy().setNodeFactory(com.fasterxml.jackson.databind.node.JsonNodeFactory.withExactBigDecimals(true)).enable(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).readTree(response.body());if(!body.path("success").asBoolean()||!body.hasNonNull("data"))throw new BusinessException("SPD_CATALOG_ADMIN_RESPONSE_INVALID","院方管理目录响应无效",HttpStatus.BAD_GATEWAY);
      if(!adminUserId(export).filter(id->id==userId).isPresent())throw new BusinessException("PERMISSION_DENIED","管理员目录权限已变化，请重新登录",HttpStatus.FORBIDDEN);
      return body.get("data");
    }catch(BusinessException e){throw e;}catch(InterruptedException e){Thread.currentThread().interrupt();throw new BusinessException("SPD_DRUG_INTERRUPTED","药品查询已中断",HttpStatus.SERVICE_UNAVAILABLE);}
    catch(Exception e){throw new BusinessException("SPD_CATALOG_ADMIN_UNAVAILABLE","无法读取院方管理目录",HttpStatus.BAD_GATEWAY);}
  }

  private JsonNode fetch(String instance,String suffix){
    return fetch(instance,suffix,subjectConfig(instance));
  }

  Map<String,Object> subjectConfig(String instance){
    long tenantId=tenant.currentTenantId();
    String username=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED)).username();
    var configs=db.queryForList("""
        SELECT c.api_base_url,c.client_id,c.secret_env,b.user_id,b.supplier_id FROM spd_drug_access_config c
        JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
        JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id
        JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
        WHERE c.tenant_id=? AND c.instance_id=? AND u.username=? AND u.deleted=0 AND u.status=1
        AND c.enabled=1 AND i.enabled=1 AND b.enabled=1
        """+DrugMasterLinks.ACTIVE_HOSPITAL,tenantId,instance,username);
    if(configs.size()!=1)throw new BusinessException("DRUG_ACCESS_DENIED","未配置或未授权该医院的药品访问",HttpStatus.FORBIDDEN);
    return configs.get(0);
  }

  JsonNode fetch(String instance,String suffix,Map<String,Object> config){
    return fetchForTenant(tenant.currentTenantId(),suffix,config);
  }

  JsonNode fetchForTenant(long tenantId,String suffix,Map<String,Object> config){
    String apiBase=DrugApiAddress.requireAllowed(config.get("api_base_url").toString(),env);
    String secret=env.getProperty((String)config.get("secret_env"));
    if(secret==null||secret.length()<32)throw new BusinessException("DRUG_SECRET_MISSING","药品接入凭证未配置",HttpStatus.SERVICE_UNAVAILABLE);
    try {
      URI target=URI.create(apiBase+"/api/v1/integration/mcp/drugs"+suffix);
      String client=(String)config.get("client_id"),user=config.get("user_id").toString();
      String supplier=config.get("supplier_id").toString();
      String timestamp=Long.toString(System.currentTimeMillis()/1000),nonce=UUID.randomUUID().toString();
      String path=target.getRawPath()+(target.getRawQuery()==null?"":"?"+target.getRawQuery());
      String canonical=String.join("\n","GET",path,client,Long.toString(tenantId),user,supplier,timestamp,nonce);
      Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
      var request=HttpRequest.newBuilder(target).timeout(Duration.ofSeconds(10))
          .header("x-mcp-client",client).header("x-mcp-tenant",Long.toString(tenantId)).header("x-mcp-user",user)
          .header("x-mcp-supplier",supplier)
          .header("x-mcp-timestamp",timestamp).header("x-mcp-nonce",nonce)
          .header("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)))).GET().build();
      boolean preview=suffix.contains("/admission/license-file?");
      boolean snapshot=suffix.equals("/inventory/snapshot");
      boolean stockExport=suffix.startsWith("/inventory/export?")||snapshot;
      if(snapshot){
        var response=DrugBoundedResponse.send(http,request,16*1024*1024,ignored -> {});
        if(response.statusCode()==413)throw new BusinessException("STOCK_LIMIT","院方库存来源超过同步上限，请联系管理员分批处理");
        if(response.statusCode()==404)throw new BusinessException("STOCK_VERSION","院方尚未启用库存快照接口，请联系管理员升级院端服务");
        if(response.statusCode()!=200)throw new BusinessException("STOCK_SYNC","院方未返回库存，请核对授权和服务状态");
        var body=mapper.readTree(response.body());
        if(!body.path("success").asBoolean())throw new BusinessException("STOCK_SYNC","院方库存查询失败，请稍后重试");
        return body.path("data");
      }
      var response=preview?DrugBoundedResponse.send(http,request,14*1024*1024,ignored -> {})
          :stockExport?DrugBoundedResponse.send(http,request,8*1024*1024,ignored -> {}):DrugBoundedResponse.send(http,request);
      if(stockExport&&response.statusCode()==413)
        throw new BusinessException("DRUG_STOCK_EXPORT_LIMIT","批次超过 2000 条，请缩小筛选范围后导出",HttpStatus.PAYLOAD_TOO_LARGE);
      if(preview&&Set.of(413,415).contains(response.statusCode()))
        throw new BusinessException("SPD_LICENSE_PREVIEW_UNSUPPORTED","仅支持预览不超过 10 MiB 的 JPG、PNG 和 PDF",
            HttpStatus.valueOf(response.statusCode()));
      if(response.statusCode()!=200){
        HttpStatus status=response.statusCode()==404?HttpStatus.NOT_FOUND:
            response.statusCode()==401||response.statusCode()==403?HttpStatus.FORBIDDEN:HttpStatus.BAD_GATEWAY;
        throw new BusinessException("SPD_DRUG_REMOTE_"+response.statusCode(),suffix.contains("/admission/licen") ? switch(response.statusCode()){
          case 401,403 -> "SPD 未授权当前账号读取证照，请核对接入授权与供应商绑定";
          case 404 -> "院方证照或附件不存在、当前账号未获授权，或 SPD 尚未加载新版接口";
          default -> "SPD 证照接口调用失败（HTTP "+response.statusCode()+"），请核对院方服务版本及运行日志";
        } : status==HttpStatus.NOT_FOUND
            ? (suffix.startsWith("/inventory/batch?")?"库存批次不存在或未授权":"药品不存在或未授权")
            : "SPD药品服务拒绝请求或暂不可用",status);
      }
      JsonNode body=mapper.copy().setNodeFactory(com.fasterxml.jackson.databind.node.JsonNodeFactory.withExactBigDecimals(true)).enable(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).readTree(response.body());
      if(!body.path("success").asBoolean()||!body.hasNonNull("data"))throw new BusinessException("SPD_DRUG_RESPONSE_INVALID","SPD药品响应无效",HttpStatus.BAD_GATEWAY);
      return body.get("data");
    }catch(DrugBoundedResponse.TooLargeException ex){throw new BusinessException("SPD_DRUG_RESPONSE_TOO_LARGE","SPD药品响应超过大小限制",HttpStatus.BAD_GATEWAY);}
    catch(BusinessException ex){throw ex;}
    catch(InterruptedException ex){Thread.currentThread().interrupt();throw new BusinessException("SPD_DRUG_INTERRUPTED","药品查询已中断",HttpStatus.SERVICE_UNAVAILABLE);}
    catch(Exception ex){throw new BusinessException("SPD_DRUG_UNAVAILABLE","无法连接SPD药品服务",HttpStatus.BAD_GATEWAY);}
  }
}
