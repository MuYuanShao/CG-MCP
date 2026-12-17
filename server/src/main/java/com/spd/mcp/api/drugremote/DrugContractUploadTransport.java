package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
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
import org.springframework.web.multipart.MultipartFile;

/** MCP文件上传适配，原文件只在请求内存中转发，不保存另一份合同业务文件。 */
@Service
public class DrugContractUploadTransport {
  private final JdbcTemplate db;private final TenantContext tenant;private final AuthContext auth;private final Environment env;private final ObjectMapper mapper;
  private final DrugOperationJournal journal;
  private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build();
  public DrugContractUploadTransport(JdbcTemplate db,TenantContext tenant,AuthContext auth,Environment env,ObjectMapper mapper,DrugOperationJournal journal){this.db=db;this.tenant=tenant;this.auth=auth;this.env=env;this.mapper=mapper;this.journal=journal;}
  public JsonNode exchange(String instance,long drug,String key,MultipartFile file,String expiry){
    return exchange(instance,drug,key,file,expiry,null);
  }

  JsonNode exchange(String instance,long drug,String key,MultipartFile file,String expiry,DrugOperationJournal.Scope expectedScope){
    return exchange(instance,drug,key,file,expiry,"",null,expectedScope);
  }

  JsonNode exchange(String instance,long drug,String key,MultipartFile file,String expiry,String returnDeadline, Integer nearExpiryReturnMonths,
      DrugOperationJournal.Scope expectedScope){
    boolean write=file!=null;
    DrugContractRules.requireNearExpiryMonths(nearExpiryReturnMonths);
    if(write)DrugContractRules.requireDeadline(returnDeadline);
    if(drug<1||key==null||!key.matches("[A-Za-z0-9_-]{16,100}"))throw new BusinessException("CONTRACT_UPLOAD_INVALID","药品或上传号无效");
    var user=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));
    if(!user.permissions().contains("drugs:read")||(write&&!user.permissions().contains("drugs:contracts:upload")))throw new BusinessException("PERMISSION_DENIED","无合同上传或读取权限",HttpStatus.FORBIDDEN);
    if(write)DrugContractRules.requireSize(file);
    long tid=tenant.currentTenantId();
    var rows=db.queryForList("""
        SELECT c.api_base_url,c.client_id,c.secret_env,b.user_id,b.supplier_id FROM spd_drug_access_config c
        JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
        JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id
        JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
        WHERE c.tenant_id=? AND c.instance_id=? AND u.username=? AND u.deleted=0 AND u.status=1
        AND c.enabled=1 AND i.enabled=1 AND b.enabled=1
        """+DrugMasterLinks.ACTIVE_HOSPITAL,tid,instance,user.username());
    if(rows.size()!=1)throw new BusinessException("CONTRACT_ACCESS_DENIED","该医院未配置本人药品访问绑定",HttpStatus.FORBIDDEN);
    var config=rows.get(0);
    String apiBase=DrugApiAddress.requireAllowed(config.get("api_base_url").toString(),env);
    String secret=env.getProperty(config.get("secret_env").toString());
    if(secret==null||secret.length()<32)throw new BusinessException("DRUG_SECRET_MISSING","医院接入凭证未配置",HttpStatus.SERVICE_UNAVAILABLE);
    byte[] bytes=new byte[0];String name="",type="";
    if(write){
      name=DrugContractRules.requireName(file);type=DrugContractRules.requireType(file);expiry=DrugContractRules.requireExpiry(expiry);
      try{bytes=file.getBytes();}catch(java.io.IOException ex){throw new BusinessException("CONTRACT_FILE_UNREADABLE","无法读取待上传文件");}
      DrugContractRules.requireDecodedSize(bytes);
      DrugContractRules.requireContent(bytes,type);
    }
    var scope=DrugOperationJournal.Scope.from(tid,instance,config);
    DrugOperationJournal.requireScope(expectedScope,scope);
    DrugOperationJournal.Attempt attempt=null;
    var operationKind=DrugOperationJournal.Kind.CONTRACT_UPLOAD;
    try{
      var query = new StringJoiner("&");
      if (!returnDeadline.isEmpty()) query.add("returnDeadline=" + returnDeadline);
      if (nearExpiryReturnMonths != null) query.add("nearExpiryReturnMonths=" + nearExpiryReturnMonths);
      String suffix = write ? (query.length() == 0 ? "" : "?" + query) : "/by-key/" + key;
      URI target=URI.create(apiBase+"/api/v1/integration/mcp/drugs/"+drug+"/contracts/uploads"+suffix);
      String signedTarget=target.getRawPath()+(target.getRawQuery()==null?"":"?"+target.getRawQuery());
      String client=config.get("client_id").toString(),uid=config.get("user_id").toString(),supplier=config.get("supplier_id").toString();
      String ts=Long.toString(System.currentTimeMillis()/1000),nonce=UUID.randomUUID().toString();
      String encoded=Base64.getEncoder().encodeToString(name.getBytes(StandardCharsets.UTF_8));
      String canonical=write?String.join("\n","MCP-CONTRACT-V3","POST",signedTarget,client,Long.toString(tid),uid,supplier,key,
          HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)),encoded,type,expiry,ts,nonce)
          :String.join("\n","GET",target.getRawPath(),client,Long.toString(tid),uid,supplier,ts,nonce);
      Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
      var request=HttpRequest.newBuilder(target).timeout(Duration.ofSeconds(30)).header("x-mcp-client",client).header("x-mcp-tenant",Long.toString(tid))
          .header("x-mcp-user",uid).header("x-mcp-supplier",supplier).header("x-mcp-timestamp",ts).header("x-mcp-nonce",nonce)
          .header("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))));
      if(write)request.header("x-mcp-upload-version","3").header("x-mcp-idempotency-key",key).header("x-mcp-file-name",encoded)
          .header("x-mcp-file-type",type).header("x-mcp-expiry-date",expiry).header("Content-Type","application/octet-stream").POST(HttpRequest.BodyPublishers.ofByteArray(bytes));
      else request.GET();
      if(write) attempt=journal.begin(scope,operationKind,key,Long.toString(drug),drug);
      var response=DrugBoundedResponse.send(http,request.build());
      byte[] result=response.body();
      if(response.statusCode()!=200){int code=response.statusCode();
        HttpStatus status=HttpStatus.resolve(code);
        if(code<400||code>=500||status==null)throw failure(write);
        if(code==401)status=HttpStatus.FORBIDDEN;
        JsonNode error=null;String message="SPD拒绝合同请求";
        try{error=mapper.readTree(result);if(error!=null&&error.path("message").isTextual())message=error.get("message").asText();}catch(Exception ignored){}
        if(code==404&&!write&&!DrugContractRules.notFound(error,"暂未查到本人上传结果",message))throw failure(false);
        throw new BusinessException("SPD_CONTRACT_UPLOAD_"+code,message,status);
      }
      JsonNode envelope=mapper.readTree(result);if(!envelope.path("success").asBoolean()||!envelope.hasNonNull("data"))throw failure(write);
      JsonNode data=envelope.get("data");
      var accepted=data.path("accepted");
      var receivedKey=data.path("uploadKey");
      if(!accepted.isBoolean()||!receivedKey.isTextual()||!key.equals(receivedKey.textValue())
          ||(write&&!accepted.booleanValue()))throw failure(write);
      if(accepted.booleanValue())journal.accepted(scope,operationKind,key,drug);
      return data;
    }catch(BusinessException exception){
      journal.failed(attempt,exception.getCode());
      throw exception;
    }catch(InterruptedException exception){
      Thread.currentThread().interrupt();
      var error=failure(write);
      journal.failed(attempt,error.getCode());
      throw error;
    }catch(Exception exception){
      var error=failure(write);
      journal.failed(attempt,error.getCode());
      throw error;
    }
  }
  private BusinessException failure(boolean write){return new BusinessException(write?"CONTRACT_UPLOAD_RESULT_UNCERTAIN":"CONTRACT_UPLOAD_LOOKUP_FAILED",write?"上传结果待核实，请保留原上传号查询，勿重复新建":"无法查询SPD上传结果",HttpStatus.SERVICE_UNAVAILABLE);}
}
