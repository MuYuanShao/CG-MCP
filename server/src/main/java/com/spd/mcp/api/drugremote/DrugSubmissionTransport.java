package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.BinaryNode;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** 资料提交专用远程适配，POST不自动重试，所有未知结果保留原提交号核实。 */
@Service
public class DrugSubmissionTransport {
  private final JdbcTemplate db;
  private final TenantContext tenant;
  private final AuthContext auth;
  private final Environment env;
  private final ObjectMapper mapper;
  private final DrugOperationJournal journal;
  private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build();
  public DrugSubmissionTransport(JdbcTemplate db,TenantContext tenant,AuthContext auth,Environment env,ObjectMapper mapper,DrugOperationJournal journal){this.db=db;this.tenant=tenant;this.auth=auth;this.env=env;this.mapper=mapper;this.journal=journal;}

  public JsonNode exchange(String instance,String suffix,String key,JsonNode draft){
    return exchange(instance,suffix,key,draft,null);
  }

  /** 合作申请复用签名和白名单，使用独立业务路径，不混入药品申报日志。 */
  JsonNode exchangeCooperation(String instance,String suffix,String key,JsonNode body){return exchange(instance,"/cooperation"+suffix,key,body);}
  DrugOperationJournal.Scope cooperationScope(String instance,boolean write){var result=scope(instance,write);requireCooperationPermission(result,write);return result;}
  com.fasterxml.jackson.databind.node.ObjectNode cooperationAdministrator(){
    var user=auth.currentUser().orElseThrow(()->new BusinessException("COOPERATION_ADMIN_REQUIRED","请先登录",HttpStatus.FORBIDDEN));
    long tenantId=tenant.currentTenantId();
    if(!com.spd.mcp.api.masterdata.MasterAccessPolicy.allowed(db,tenantId,user,"integration:manage"))
      throw new BusinessException("COOPERATION_ADMIN_REQUIRED","仅管理员可以代办合作申请",HttpStatus.FORBIDDEN);
    var administrators=db.queryForList("""
      SELECT u.id FROM sys_user u WHERE u.tenant_id=? AND u.username=? AND u.status=1 AND u.deleted=0
      AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id
        WHERE ur.user_id=u.id AND r.status=1 AND r.deleted=0
        AND UPPER(r.role_code) IN ('ADMIN','ROLE_ADMIN','SPD_ADMIN','SYSTEM_ADMIN'))
      """,Long.class,tenantId,user.username());
    if(administrators.size()!=1)
      throw new BusinessException("COOPERATION_ADMIN_REQUIRED","仅管理员可以代办合作申请",HttpStatus.FORBIDDEN);
    return mapper.createObjectNode().put("userId",Long.toString(administrators.get(0))).put("username",user.username());
  }

  DrugOperationJournal.Scope delegatedCooperationScope(String instance,long supplier,boolean write){
    var rows=db.queryForList("""
      SELECT c.api_base_url,c.client_id,b.user_id,b.supplier_id
      FROM spd_drug_access_config c JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
      JOIN spd_drug_supplier_mapping m ON m.tenant_id=c.tenant_id AND m.instance_id=c.instance_id
      JOIN spd_drug_subject_binding b ON b.tenant_id=m.tenant_id AND b.instance_id=m.instance_id AND b.supplier_id=m.remote_supplier_id
      JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
      WHERE c.tenant_id=? AND c.instance_id=? AND m.local_supplier_id=? AND u.supplier_id=m.local_supplier_id
        AND c.enabled=1 AND i.enabled=1 AND b.enabled=1 AND u.status=1 AND u.deleted=0
      """+DrugMasterLinks.ACTIVE_HOSPITAL+currentPermission("drugs:read")+currentPermission(write?"drugs:submit":null)
      +" ORDER BY b.user_id LIMIT 1",tenant.currentTenantId(),instance,supplier);
    if(rows.isEmpty())throw new BusinessException("COOPERATION_SUBJECT_UNAVAILABLE","该企业未配置本院启用的申报授权账号",HttpStatus.FORBIDDEN);
    return DrugOperationJournal.Scope.from(tenant.currentTenantId(),instance,rows.get(0));
  }

  void verifyStoredCooperation(DrugOperationJournal.Scope expected){
    var rows=db.queryForList("""
      SELECT c.api_base_url,c.client_id,b.user_id,b.supplier_id FROM spd_drug_access_config c
      JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
      JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id
      JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
      WHERE c.tenant_id=? AND c.instance_id=? AND b.user_id=? AND c.enabled=1 AND i.enabled=1 AND b.enabled=1 AND u.status=1 AND u.deleted=0
      """+DrugMasterLinks.ACTIVE_HOSPITAL,expected.tenant(),expected.instance(),expected.user());
    if(rows.size()!=1)throw new BusinessException("COOPERATION_RECONCILE_DENIED","原医院、账号或身份绑定已停用",HttpStatus.FORBIDDEN);
    var current=DrugOperationJournal.Scope.from(expected.tenant(),expected.instance(),rows.get(0));DrugOperationJournal.requireScope(expected,current);requireCooperationPermission(current,false);requireCooperationPermission(current,true);
  }
  private void requireCooperationPermission(DrugOperationJournal.Scope scope,boolean write){
    String permission=write?"drugs:submit":"drugs:read";
    var users=db.queryForList("""
      SELECT u.id FROM sys_user u WHERE u.tenant_id=? AND u.id=? AND u.status=1 AND u.deleted=0
      AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0
       JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id WHERE ur.user_id=u.id AND p.permission_code=?)
      """,Long.class,scope.tenant(),scope.user(),permission);
    if(users.size()!=1)throw new BusinessException("COOPERATION_PERMISSION_REVOKED","原账号或合作申请权限已变化，请刷新后核实",HttpStatus.FORBIDDEN);
  }

  /** 后台仅回查原申请，逐次核验原用户、企业、角色和医院，不冒用管理员也不自动重发POST。 */
  JsonNode scheduledCooperation(DrugOperationJournal.Scope expected,String key){
    return scheduledCooperation(expected,"/by-key/"+key,null,null);
  }
  JsonNode scheduledCooperation(DrugOperationJournal.Scope expected,String suffix,String key,JsonNode body){
    var rows=db.queryForList("""
      SELECT c.api_base_url,c.client_id,c.secret_env,b.user_id,b.supplier_id
      FROM spd_drug_access_config c JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
      JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id
      JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
      WHERE c.tenant_id=? AND c.instance_id=? AND b.user_id=? AND u.deleted=0 AND u.status=1
        AND c.enabled=1 AND i.enabled=1 AND b.enabled=1
        AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0
          JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id
          WHERE ur.user_id=u.id AND p.permission_code='drugs:read')
      """+DrugMasterLinks.ACTIVE_HOSPITAL,expected.tenant(),expected.instance(),expected.user());
    if(rows.size()!=1)throw new BusinessException("COOPERATION_RECONCILE_DENIED","原账号、医院或读取权限已停用，合作回查暂停",HttpStatus.FORBIDDEN);
    var current=DrugOperationJournal.Scope.from(expected.tenant(),expected.instance(),rows.get(0));DrugOperationJournal.requireScope(expected,current);
    requireCooperationPermission(current,body!=null);
    return exchange(expected.instance(),"/cooperation"+suffix,key,body,expected,false,false,new Access(current,rows.get(0).get("secret_env").toString()));
  }

  JsonNode preview(String instance, byte[] bytes) {
    return exchange(instance, "/batch-preview", UUID.randomUUID().toString(), BinaryNode.valueOf(bytes), null);
  }

  private record Access(DrugOperationJournal.Scope scope, String secretEnv) {}

  DrugOperationJournal.Scope scope(String instance, boolean write) {
    return access(instance, write).scope();
  }

  private Access access(String instance, boolean write) {
    return access(instance, write?"drugs:submit":null, false);
  }

  private Access access(String instance, String writePermission, boolean purchase) {
    var user=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));
    if(!user.permissions().contains("drugs:read")
        ||(writePermission!=null&&!user.permissions().contains(writePermission)))
      throw new BusinessException("PERMISSION_DENIED",purchase?"无当前药品业务操作权限":"无资料提交或查询权限",HttpStatus.FORBIDDEN);
    long tid=tenant.currentTenantId();
    var rows=db.queryForList("""
        SELECT c.api_base_url,c.client_id,c.secret_env,b.user_id,b.supplier_id FROM spd_drug_access_config c
        JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
        JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id
        JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
        WHERE c.tenant_id=? AND c.instance_id=? AND u.username=? AND u.deleted=0 AND u.status=1
        AND c.enabled=1 AND b.enabled=1 AND i.enabled=1
        """+DrugMasterLinks.ACTIVE_HOSPITAL+currentPermission("drugs:read")+currentPermission(writePermission)
        +("drugs:returns:sign".equals(writePermission)?DrugReturnPermission.CURRENT_USER:""),tid,instance,user.username());
    if(rows.size()!=1)throw new BusinessException("DRUG_ACCESS_DENIED","drugs:returns:sign".equals(writePermission)?"当前医院的签收绑定或权限不可用，请核对后重试":"该医院未配置本人药品访问绑定",HttpStatus.FORBIDDEN);
    var config=rows.get(0);
    return new Access(DrugOperationJournal.Scope.from(tid,instance,config),(String)config.get("secret_env"));
  }

  /** 固定权限白名单，逐次核验数据库角色，撤权后旧JWT不能继续读写。 */
  private static String currentPermission(String permission) {
    if(permission==null)return "";
    String code=switch(permission){
      case "drugs:read","drugs:submit","drugs:contracts:upload","drugs:purchase:reply","drugs:purchase:ship","drugs:returns:sign","drugs:finance:read","drugs:finance:confirm","drugs:finance:invoice" -> permission;
      default -> throw new IllegalArgumentException("Unsupported drug permission");
    };
    return " AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0"
        +" JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id WHERE ur.user_id=u.id AND p.permission_code='"+code+"')";
  }

  JsonNode exchange(String instance,String suffix,String key,JsonNode draft,DrugOperationJournal.Scope expectedScope){
    return exchange(instance,suffix,key,draft,expectedScope,false,false);
  }

  JsonNode exchangePurchase(String instance,String suffix,JsonNode decision){
    return exchange(instance,suffix,decision==null?null:UUID.randomUUID().toString(),decision,null,true,false);
  }

  JsonNode confirmPurchaseForSupply(DrugOperationJournal.Scope expected, String purchase, String requestKey, JsonNode decision) {
    return exchange(expected.instance(), "/" + purchase + "/decision", requestKey, decision, expected, true, false);
  }

  /** D07草稿和正式供货沿用采购发货权限，仍逐次核对当前数据库角色和本人医院绑定。 */
  DrugOperationJournal.Scope supplyScope(String instance,boolean write){return access(instance,write?"drugs:purchase:ship":null,true).scope();}
  JsonNode exchangeSupply(DrugOperationJournal.Scope scope,String suffix,String key,JsonNode body){
    return exchange(scope.instance(),suffix,key,body,scope,true,false);
  }
  /** 持久供货任务只使用冻结时的操作者身份；绑定/地址/角色变更后暂停，不冒用管理员。 */
  JsonNode scheduledSupply(DrugOperationJournal.Scope expected,String suffix,String key,JsonNode body){
    var rows=db.queryForList("""
      SELECT c.api_base_url,c.client_id,c.secret_env,b.user_id,b.supplier_id FROM spd_drug_access_config c
      JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
      JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id
      JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
      WHERE c.tenant_id=? AND c.instance_id=? AND b.user_id=? AND c.enabled=1 AND i.enabled=1 AND b.enabled=1 AND u.status=1 AND u.deleted=0
      """+DrugMasterLinks.ACTIVE_HOSPITAL+currentPermission("drugs:read")+currentPermission(body==null?null:"drugs:purchase:ship"),expected.tenant(),expected.instance(),expected.user());
    if(rows.size()!=1)throw new BusinessException("SUPPLY_ACTOR_UNAVAILABLE","原供货操作人的医院绑定或当前权限已变化，投递暂停",HttpStatus.FORBIDDEN);
    var current=DrugOperationJournal.Scope.from(expected.tenant(),expected.instance(),rows.get(0));DrugOperationJournal.requireScope(expected,current);
    return exchange(expected.instance(),suffix,key,body,expected,true,false,new Access(current,rows.get(0).get("secret_env").toString()));
  }

  JsonNode exchangeReturnSign(String instance,long id,String key,JsonNode confirmation){
    if(id<1)throw new BusinessException("RETURN_ID_INVALID","退货单编号无效");
    return exchange(instance,"/"+id+"/sign",key,confirmation,null,false,true);
  }

  private JsonNode financeResponse(HttpRequest request) throws java.io.IOException,InterruptedException {
    var response=DrugBoundedResponse.send(http,request,12*1024*1024,ignored->{});
    byte[] bytes=response.body();
    JsonNode result=null;
    try{result=bytes.length==0?null:mapper.readTree(bytes);}catch(Exception ignored){}
    int status=response.statusCode();
    if(status!=200){
      HttpStatus mapped=HttpStatus.resolve(status);
      if(status>=400&&status<500&&mapped!=null){
        if(status==401)mapped=HttpStatus.FORBIDDEN;
        String message=result!=null&&result.path("message").isTextual()?result.get("message").asText():"结算或发票操作未完成";
        throw new BusinessException("SPD_FINANCE_"+status,message,mapped);
      }
      throw financeFailure();
    }
    if(result==null||!result.path("success").asBoolean()||!result.hasNonNull("data"))throw financeFailure();
    return result.get("data");
  }
  private BusinessException financeFailure(){
    return new BusinessException("FINANCE_RESULT_UNCERTAIN","结算或发票操作结果待核实，请刷新核对单据状态",HttpStatus.SERVICE_UNAVAILABLE);
  }

  JsonNode exchangeFinance(String instance,String key,JsonNode body) {
    access(instance,"drugs:finance:read",true);
    return exchange(instance,"/finance",key,body,null,true,false);
  }

  JsonNode exchangeReturnDecision(String instance,long id,String key,JsonNode decision) {
    return exchange(instance,"/"+id+"/decision",key,decision,null,false,true);
  }

  JsonNode exchangeReturnBatchSign(String instance,long id,String key,JsonNode confirmation) {
    return exchange(instance,"/"+id+"/sign-batches",key,confirmation,null,false,true);
  }

  /**
   * 合同随申报上传：文件与资料分别以 multipart 发送，不再 Base64 内嵌。
   * 优点是不在大附件上做两次编码，签名仍覆盖资料摘要、文件摘要与全部合同元数据。
   */
  JsonNode exchangeContractMultipart(String instance,String suffix,String key,byte[] draft,byte[] file,
      String fileName,String contentType,String expiryDate,String returnDeadline,Integer nearExpiryReturnMonths,
      DrugOperationJournal.Scope expectedScope){
    if(draft==null||draft.length==0||draft.length>262144)
      throw new BusinessException("SUBMISSION_TOO_LARGE","提交资料超过大小限制",HttpStatus.PAYLOAD_TOO_LARGE);
    if(file==null||file.length==0||file.length>10L*1024*1024)
      throw new BusinessException("CONTRACT_SIZE_INVALID","合同文件为空或超过10MiB",HttpStatus.PAYLOAD_TOO_LARGE);
    if(key==null||!key.matches("[A-Za-z0-9_-]{16,100}"))
      throw new BusinessException("SUBMISSION_KEY_INVALID","提交号格式无效");
    access(instance,"drugs:contracts:upload",false);
    var access=access(instance,"drugs:submit",false);
    var scope=access.scope();
    DrugOperationJournal.requireScope(expectedScope,scope);
    long tid=scope.tenant();
    String apiBase=DrugApiAddress.requireAllowed(scope.base(),env);
    String secret=env.getProperty(access.secretEnv());
    if(secret==null||secret.length()<32)throw new BusinessException("DRUG_SECRET_MISSING","医院接入凭证未配置",HttpStatus.SERVICE_UNAVAILABLE);
    String query="expiryDate="+expiryDate
        +(returnDeadline==null||returnDeadline.isEmpty()?"":"&returnDeadline="+returnDeadline)
        +(nearExpiryReturnMonths==null?"":"&nearExpiryReturnMonths="+nearExpiryReturnMonths);
    String boundary="----MCPCONTRACT"+UUID.randomUUID().toString().replace("-","");
    DrugOperationJournal.Attempt attempt=null;
    try{
      URI target=URI.create(apiBase+"/api/v1/integration/mcp/drug-submissions"+suffix+"?"+query);
      String signedTarget=target.getRawPath()+"?"+target.getRawQuery();
      String client=scope.client(),uid=Long.toString(scope.user()),supplier=Long.toString(scope.supplier());
      String ts=Long.toString(System.currentTimeMillis()/1000),nonce=UUID.randomUUID().toString();
      String encoded=Base64.getEncoder().encodeToString(fileName.getBytes(StandardCharsets.UTF_8));
      String canonical=String.join("\n","MCP-WRITE-V3","POST",signedTarget,client,Long.toString(tid),uid,supplier,
          key,sha256Hex(draft),sha256Hex(file),encoded,contentType,ts,nonce);
      Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
      var request=HttpRequest.newBuilder(target).timeout(Duration.ofSeconds(120))
          .header("x-mcp-client",client).header("x-mcp-tenant",Long.toString(tid)).header("x-mcp-user",uid)
          .header("x-mcp-supplier",supplier).header("x-mcp-timestamp",ts).header("x-mcp-nonce",nonce)
          .header("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))))
          .header("x-mcp-write-version","3").header("x-mcp-idempotency-key",key)
          .header("x-mcp-file-name",encoded).header("x-mcp-file-type",contentType)
          .header("Content-Type","multipart/form-data; boundary="+boundary)
          .POST(HttpRequest.BodyPublishers.ofByteArray(multipartBody(boundary,draft,file)));
      attempt=journal.begin(scope,DrugOperationJournal.Kind.SUBMISSION,key,suffix,null);
      var response=DrugBoundedResponse.send(http,request.build());
      byte[] result=response.body();
      if(response.statusCode()!=200){
        int status=response.statusCode();
        HttpStatus mapped=HttpStatus.resolve(status);
        if(status<400||status>=500||mapped==null)throw failure(true);
        if(status==401)mapped=HttpStatus.FORBIDDEN;
        String message="SPD拒绝资料请求";
        try{JsonNode error=mapper.readTree(result);if(error!=null&&error.path("message").isTextual())message=error.get("message").asText();}catch(Exception ignored){}
        throw new BusinessException("SPD_SUBMISSION_"+status,message,mapped);
      }
      JsonNode envelope=mapper.readTree(result);
      if(!envelope.path("success").asBoolean()||!envelope.hasNonNull("data"))throw failure(true);
      JsonNode data=envelope.get("data");
      if(!data.path("accepted").isBoolean()||!data.path("submissionKey").isTextual()
          ||!key.equals(data.path("submissionKey").textValue())||!data.path("accepted").booleanValue())throw failure(true);
      journal.accepted(scope,DrugOperationJournal.Kind.SUBMISSION,key,null);
      return data;
    }catch(BusinessException exception){
      journal.failed(attempt,exception.getCode());
      throw exception;
    }catch(InterruptedException exception){
      Thread.currentThread().interrupt();
      var error=failure(true);
      journal.failed(attempt,error.getCode());
      throw error;
    }catch(Exception exception){
      var error=failure(true);
      journal.failed(attempt,error.getCode());
      throw error;
    }
  }

  private static String sha256Hex(byte[] bytes){
    try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}
    catch(java.security.NoSuchAlgorithmException exception){throw new IllegalStateException(exception);}
  }

  /** 最小 multipart 组装：只含 draft 与 file 两段，边界由调用方签名覆盖。 */
  private static byte[] multipartBody(String boundary,byte[] draft,byte[] file){
    var out=new java.io.ByteArrayOutputStream(draft.length+file.length+512);
    try{
      out.write(("--"+boundary+"\r\nContent-Disposition: form-data; name=\"draft\"\r\nContent-Type: application/octet-stream\r\n\r\n").getBytes(StandardCharsets.UTF_8));
      out.write(draft);
      out.write(("\r\n--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"file\"\r\nContent-Type: application/octet-stream\r\n\r\n").getBytes(StandardCharsets.UTF_8));
      out.write(file);
      out.write(("\r\n--"+boundary+"--\r\n").getBytes(StandardCharsets.UTF_8));
    }catch(java.io.IOException exception){
      throw new IllegalStateException(exception);
    }
    return out.toByteArray();
  }

  private JsonNode exchange(String instance,String suffix,String key,JsonNode draft,DrugOperationJournal.Scope expectedScope,boolean purchase,boolean returnSign){
    return exchange(instance,suffix,key,draft,expectedScope,purchase,returnSign,null);
  }

  /** 后台任务按保存的技术身份重新核验当前用户/角色/医院，不设置或冒用HTTP登录上下文。 */
  JsonNode scheduledExchange(DrugOperationJournal.Scope expected,String key,JsonNode draft) {
    boolean write=draft!=null;
    var rows=db.queryForList("""
      SELECT c.api_base_url,c.client_id,c.secret_env,b.user_id,b.supplier_id
      FROM spd_drug_access_config c JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
      JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id
      JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
      WHERE c.tenant_id=? AND c.instance_id=? AND b.user_id=? AND u.deleted=0 AND u.status=1
        AND c.enabled=1 AND i.enabled=1 AND b.enabled=1
        AND EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0
          JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id
          WHERE ur.user_id=u.id AND p.permission_code='drugs:read')
        AND (?=FALSE OR EXISTS(SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.tenant_id=u.tenant_id AND r.status=1 AND r.deleted=0
          JOIN sys_role_permission rp ON rp.role_id=r.id JOIN sys_permission p ON p.id=rp.permission_id
          WHERE ur.user_id=u.id AND p.permission_code='drugs:submit'))
      """+DrugMasterLinks.ACTIVE_HOSPITAL,expected.tenant(),expected.instance(),expected.user(),write);
    if(rows.size()!=1)throw new BusinessException("DRUG_ACCESS_DENIED","当前账号或医院已停用、撤权，定时任务暂停",HttpStatus.FORBIDDEN);
    var current=DrugOperationJournal.Scope.from(expected.tenant(),expected.instance(),rows.get(0));
    DrugOperationJournal.requireScope(expected,current);
    return exchange(expected.instance(),write?"":"/by-key/"+key,key,draft,expected,false,false,new Access(current,rows.get(0).get("secret_env").toString()));
  }

  private JsonNode exchange(String instance,String suffix,String key,JsonNode draft,DrugOperationJournal.Scope expectedScope,boolean purchase,boolean returnSign,Access scheduledAccess){
    boolean write=draft!=null;
    boolean cooperation=suffix.equals("/cooperation")||suffix.startsWith("/cooperation/");
    if(cooperation)suffix=suffix.substring("/cooperation".length());
    boolean submission=!cooperation&&!purchase&&!returnSign&&write&&!"/batch-preview".equals(suffix);
    if(write&&(key==null||!key.matches("[A-Za-z0-9_-]{16,100}")))throw new BusinessException(returnSign?"RETURN_SIGN_KEY_INVALID":"SUBMISSION_KEY_INVALID",returnSign?"签收请求号格式无效":"提交号格式无效");
    boolean finance=purchase && "/finance".equals(suffix) && write;
    if(finance && key.length()>64)throw new BusinessException("SUBMISSION_KEY_INVALID","结算请求号格式无效");
    String writePermission = finance ? switch(draft.path("action").asText()) {
      case "list","detail","file" -> "drugs:finance:read";
      case "agree","withdraw","dispute" -> "drugs:finance:confirm";
      case "create","resubmit" -> "drugs:finance:invoice";
      default -> throw new BusinessException("INVALID","结算操作无效");
    } : !write ? null : returnSign ? "drugs:returns:sign" : !purchase ? "drugs:submit"
        : suffix.endsWith("/shipment") || suffix.contains("/supplies") ? "drugs:purchase:ship" : "drugs:purchase:reply";
    boolean withContract = write && submission && suffix.endsWith("/with-contract");
    if (withContract) access(instance,"drugs:contracts:upload",false);
    var access=scheduledAccess==null?access(instance,writePermission,purchase||returnSign):scheduledAccess;
    var scope=access.scope();
    if(cooperation)requireCooperationPermission(scope,write);
    DrugOperationJournal.requireScope(expectedScope,scope);
    long tid=scope.tenant();
    String apiBase=DrugApiAddress.requireAllowed(scope.base(),env);
    String secret=env.getProperty(access.secretEnv());
    if(secret==null||secret.length()<32)throw new BusinessException("DRUG_SECRET_MISSING","医院接入凭证未配置",HttpStatus.SERVICE_UNAVAILABLE);
    DrugOperationJournal.Attempt attempt=null;
    var operationKind=returnSign?DrugOperationJournal.Kind.RETURN_SIGN:suffix.startsWith("/edits/")?DrugOperationJournal.Kind.EDIT:DrugOperationJournal.Kind.SUBMISSION;
    try {
      byte[] body=write?mapper.writeValueAsBytes(draft):new byte[0];
      if(body.length>((finance||cooperation||withContract)?15*1024*1024:262144))throw new BusinessException("SUBMISSION_TOO_LARGE","提交资料超过大小限制",HttpStatus.PAYLOAD_TOO_LARGE);
      URI target=URI.create(apiBase+"/api/v1/integration/mcp/"+(cooperation?"cooperation":returnSign?"drugs/returns":purchase?"purchase-orders":"drug-submissions")+suffix);
      String method=write?"POST":"GET",client=scope.client(),uid=Long.toString(scope.user()),supplier=Long.toString(scope.supplier());
      String ts=Long.toString(System.currentTimeMillis()/1000),nonce=UUID.randomUUID().toString();
      String path=target.getRawPath()+(target.getRawQuery()==null?"":"?"+target.getRawQuery());
      String canonical=write?String.join("\n","MCP-WRITE-V2",method,path,client,Long.toString(tid),uid,supplier,key,
          HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body)),ts,nonce)
          :String.join("\n",method,path,client,Long.toString(tid),uid,supplier,ts,nonce);
      Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
      // 随申报上传的合同以 Base64 内嵌，body 最大 15 MiB；固定 15 秒会把大附件一律判成“结果待核实”。
      var builder=HttpRequest.newBuilder(target).timeout(Duration.ofSeconds((finance||withContract)?120:15))
          .header("x-mcp-client",client).header("x-mcp-tenant",Long.toString(tid)).header("x-mcp-user",uid)
          .header("x-mcp-supplier",supplier).header("x-mcp-timestamp",ts).header("x-mcp-nonce",nonce)
          .header("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))));
      if(write)builder.header("x-mcp-write-version","2").header("x-mcp-idempotency-key",key).header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofByteArray(body));
      else builder.GET();
      if(submission||(returnSign&&write)) attempt=journal.begin(scope,operationKind,key,suffix,null);
      if(finance) return financeResponse(builder.build());
      var response=DrugBoundedResponse.send(http,builder.build());
      byte[] result=response.body();
      if(response.statusCode()!=200){
        int status=response.statusCode();
        HttpStatus mapped=HttpStatus.resolve(status);
        if(status<400||status>=500||mapped==null)throw failure(submission);
        if(status==401)mapped=HttpStatus.FORBIDDEN;
        String message=returnSign?"SPD-Z 拒绝了退货签收请求":purchase?"SPD-Z 拒绝了采购单请求":status==404?"尚未查到该提交，或本人无权访问":"SPD拒绝资料请求";
        JsonNode error=null;
        try{error=mapper.copy().setNodeFactory(com.fasterxml.jackson.databind.node.JsonNodeFactory.withExactBigDecimals(true)).enable(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).readTree(result);if(error!=null&&error.path("message").isTextual())message=error.get("message").asText();}catch(Exception ignored){}
        if(status==404&&!write&&((suffix.startsWith("/by-key/")&&!DrugContractRules.notFound(error,"尚未查到该提交号",message))
            ||(suffix.startsWith("/edits/by-key/")&&!DrugContractRules.notFound(error,"尚未查到修改申请",message))))throw failure(false);
        throw new BusinessException((returnSign?"SPD_RETURN_SIGN_":purchase?"SPD_PURCHASE_":"SPD_SUBMISSION_")+status,message,mapped);
      }
      JsonNode envelope=mapper.copy().setNodeFactory(com.fasterxml.jackson.databind.node.JsonNodeFactory.withExactBigDecimals(true)).enable(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).readTree(result);
      if(!envelope.path("success").asBoolean()||!envelope.hasNonNull("data"))throw failure(submission);
      JsonNode data=envelope.get("data");
      String receiptKey=cooperation?null:submission?key:suffix.startsWith("/by-key/")?suffix.substring(8):suffix.startsWith("/edits/by-key/")?suffix.substring(14):null;
      if(receiptKey!=null){
        var accepted=data.path("accepted");
        var receivedKey=data.path("submissionKey");
        if(!accepted.isBoolean()||!receivedKey.isTextual()||!receiptKey.equals(receivedKey.textValue())
            ||(submission&&!accepted.booleanValue()))throw failure(submission);
        if(operationKind==DrugOperationJournal.Kind.EDIT&&accepted.booleanValue()
            &&(!data.path("drugId").isIntegralNumber()||data.path("drugId").asLong()<1
              ||!Set.of("PENDING","APPROVED","REJECTED").contains(data.path("businessStatus").asText())
              ||(submission&&data.path("drugId").asLong()!=Long.parseLong(suffix.substring("/edits/".length())))))throw failure(submission);
        if(accepted.booleanValue())journal.accepted(scope,operationKind,receiptKey,null);
      }
      boolean batchSign = returnSign && suffix.endsWith("/sign-batches");
      boolean decision = returnSign && suffix.endsWith("/decision");
      var recordedAt = data.path(batchSign || decision ? "recordedAt" : "signedAt");
      if(returnSign && (!data.path("accepted").isBoolean() || !data.path("accepted").booleanValue()
          || !key.equals(data.path("requestKey").asText())
          || !(decision ? Set.of(draft.path("decision").asText()) : batchSign ? Set.of("PARTIAL","DISPUTED","SIGNED") : Set.of("SIGNED")).contains(data.path("status").asText())
          || !recordedAt.isTextual() || recordedAt.asText().isBlank()
          || !data.path("returnId").isIntegralNumber() || data.path("returnId").asLong()!=Long.parseLong(suffix.split("/")[1])))
        throw returnSignFailure();
      if(returnSign)journal.accepted(scope,operationKind,key,null);
      return data;
    }catch(BusinessException exception){
      journal.failed(attempt,exception.getCode());
      if(finance && exception.getStatus().is5xxServerError())throw financeFailure();
      if(cooperation && exception.getStatus().is5xxServerError())throw cooperationFailure(write);
      if(returnSign && exception.getStatus().is5xxServerError())throw returnSignFailure();
      if(purchase && exception.getStatus().is5xxServerError()) throw purchaseFailure(write);
      throw exception;
    }catch(InterruptedException exception){
      Thread.currentThread().interrupt();
      var error=finance?financeFailure():cooperation?cooperationFailure(write):returnSign?returnSignFailure():purchase?purchaseFailure(write):failure(submission);
      journal.failed(attempt,error.getCode());
      throw error;
    }catch(Exception exception){
      var error=finance?financeFailure():cooperation?cooperationFailure(write):returnSign?returnSignFailure():purchase?purchaseFailure(write):failure(submission);
      journal.failed(attempt,error.getCode());
      throw error;
    }
  }
  private BusinessException returnSignFailure(){
    return new BusinessException("RETURN_SIGN_RESULT_UNCERTAIN","签收结果待核实，请刷新退货单查看；未确认时保留原请求重试",HttpStatus.SERVICE_UNAVAILABLE);
  }
  private BusinessException cooperationFailure(boolean write){return new BusinessException(write?"COOPERATION_RESULT_UNCERTAIN":"COOPERATION_REMOTE_UNAVAILABLE",write?"合作申请提交结果待核实，请保留原申请号查询或重试":"暂时无法查询院方合作审批，请稍后核实",HttpStatus.SERVICE_UNAVAILABLE);}
  private BusinessException purchaseFailure(boolean write){
    return new BusinessException("SPD_PURCHASE_UNAVAILABLE",write?"操作结果待核实，请刷新此订单查看":"暂时无法查询 SPD-Z 药品订单",
        HttpStatus.SERVICE_UNAVAILABLE);
  }
  private BusinessException failure(boolean write){return new BusinessException(write?"SUBMISSION_RESULT_UNCERTAIN":"SUBMISSION_REMOTE_UNAVAILABLE",
      write?"提交结果待核实，请保留原提交号查询，勿重复新建":"无法连接SPD资料服务",HttpStatus.SERVICE_UNAVAILABLE);}
}
