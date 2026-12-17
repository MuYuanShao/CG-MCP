package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.auth.AuthContext;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.core.env.Environment;
import org.springframework.http.*;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/** 固定路径合同代理；授权在请求线程完成，异步传流不依赖ThreadLocal身份。 */
@Service
public class DrugContractTransport {
  private static final long MAX_FILE=20L*1024*1024;
  private final JdbcTemplate db;private final TenantContext tenant;private final AuthContext auth;
  private final Environment env;private final ObjectMapper mapper;
  private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build();
  public DrugContractTransport(JdbcTemplate db,TenantContext tenant,AuthContext auth,Environment env,ObjectMapper mapper){this.db=db;this.tenant=tenant;this.auth=auth;this.env=env;this.mapper=mapper;}

  /** 仅签名管理员预配置实例，药品和合同参数都必须为正整数。 */
  private HttpRequest request(String instance,long drug,Long contract){
    if(drug<1||(contract!=null&&contract<1))throw new BusinessException("CONTRACT_ID_INVALID","药品或合同编号无效");
    var user=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));
    if(!user.permissions().contains("drugs:read"))throw new BusinessException("PERMISSION_DENIED","无药品读取权限",HttpStatus.FORBIDDEN);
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
    try {
      URI target=URI.create(apiBase+"/api/v1/integration/mcp/drugs/"+drug+"/contracts"+(contract==null?"":"/"+contract+"/content"));
      String client=config.get("client_id").toString(),uid=config.get("user_id").toString(),supplier=config.get("supplier_id").toString();
      String ts=Long.toString(System.currentTimeMillis()/1000),nonce=UUID.randomUUID().toString();
      String canonical=String.join("\n","GET",target.getRawPath(),client,Long.toString(tid),uid,supplier,ts,nonce);
      Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
      return HttpRequest.newBuilder(target).timeout(Duration.ofSeconds(15)).header("x-mcp-client",client)
          .header("x-mcp-tenant",Long.toString(tid)).header("x-mcp-user",uid).header("x-mcp-supplier",supplier)
          .header("x-mcp-timestamp",ts).header("x-mcp-nonce",nonce).header("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)))).GET().build();
    }catch(BusinessException exception){throw exception;}
    catch(Exception exception){throw unavailable();}
  }
  private void requireSuccess(int code){
    if(code==200)return;
    throw new BusinessException("SPD_CONTRACT_"+code,code==404?"合同或药品不存在、未授权或文件不可读取":"SPD合同服务拒绝请求或暂不可用",
        code==404?HttpStatus.NOT_FOUND:code==401||code==403?HttpStatus.FORBIDDEN:code==413?HttpStatus.PAYLOAD_TOO_LARGE:HttpStatus.BAD_GATEWAY);
  }
  public JsonNode list(String instance,long drug){
    try{
      var response=DrugBoundedResponse.send(http,request(instance,drug,null));
      requireSuccess(response.statusCode());
      JsonNode envelope=mapper.readTree(response.body());
      if(envelope==null)throw unavailable();
      if(!envelope.path("success").asBoolean()||!envelope.path("data").isArray())throw unavailable();
      return envelope.get("data");
    }catch(InterruptedException exception){Thread.currentThread().interrupt();throw unavailable();}
    catch(IOException exception){throw unavailable();}
  }
  /** 逐块转发并限制长度，完成、失败或客户端断开均关闭上游流。 */
  public ResponseEntity<StreamingResponseBody> download(String instance,long drug,long contract){
    HttpResponse<InputStream> response;
    try {
      response=http.send(request(instance,drug,contract),HttpResponse.BodyHandlers.ofInputStream());
      if(response.statusCode()!=200){
        try(var ignored=response.body()){requireSuccess(response.statusCode());}
      }
    }catch(InterruptedException exception){Thread.currentThread().interrupt();throw unavailable();}
    catch(IOException exception){throw unavailable();}
    long expected=response.headers().firstValueAsLong("content-length").orElse(-1);
    if(expected<0||expected>MAX_FILE){try{response.body().close();}catch(IOException ignored){}throw new BusinessException("CONTRACT_FILE_SIZE_INVALID","文件大小未知或超过下载上限",HttpStatus.PAYLOAD_TOO_LARGE);}
    String name="contract-"+contract+".bin";
    try{String parsed=ContentDisposition.parse(response.headers().firstValue("content-disposition").orElse("")).getFilename();if(parsed!=null&&!parsed.isBlank())name=parsed.replaceAll("[\\p{Cntrl}]","_");}catch(IllegalArgumentException ignored){}
    StreamingResponseBody body=out->{try(var stream=response.body()){
      byte[] buffer=new byte[16384];long count=0;int length;
      while((length=stream.read(buffer))!=-1){count+=length;if(count>MAX_FILE||count>expected)throw new IOException("合同文件超过声明长度");out.write(buffer,0,length);}
      if(count!=expected)throw new IOException("合同文件传输不完整");
    }};
    return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM).contentLength(expected)
        .header(HttpHeaders.CONTENT_DISPOSITION,ContentDisposition.attachment().filename(name,StandardCharsets.UTF_8).build().toString())
        .header(HttpHeaders.CACHE_CONTROL,"no-store").header("X-Content-Type-Options","nosniff").body(body);
  }
  private BusinessException unavailable(){return new BusinessException("SPD_CONTRACT_UNAVAILABLE","无法读取SPD合同服务",HttpStatus.BAD_GATEWAY);}
}
