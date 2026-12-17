package com.spd.mcp.api.drugremote;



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


/** 固定路径授权目录导出代理，不解析药品业务或生成另一份本地目录。 */
@Service
public class DrugExportTransport {
  private static final int MAX_FILE=10*1024*1024;
  private final JdbcTemplate db;private final TenantContext tenant;private final AuthContext auth;
  private final Environment env;
  private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build();
  public DrugExportTransport(JdbcTemplate db,TenantContext tenant,AuthContext auth,Environment env){this.db=db;this.tenant=tenant;this.auth=auth;this.env=env;}

  /** 本地独立权限、启用实例与本人绑定通过后，签名固定导出路径及完整筛选串。 */
  private HttpResponse<byte[]> request(String instance,String keyword,String dosage,String category){
    if(keyword==null||dosage==null||category==null||keyword.length()>100||dosage.length()>64||category.length()>32)throw new BusinessException("DRUG_EXPORT_FILTER_INVALID","导出筛选条件无效");
    var user=auth.currentUser().orElseThrow(()->new BusinessException("AUTH_REQUIRED","请先登录",HttpStatus.UNAUTHORIZED));
    if(!user.permissions().contains("drugs:read")||!user.permissions().contains("drugs:export"))throw new BusinessException("PERMISSION_DENIED","无药品目录导出权限",HttpStatus.FORBIDDEN);
    long tid=tenant.currentTenantId();
    var rows=db.queryForList("""
        SELECT c.api_base_url,c.client_id,c.secret_env,b.user_id,b.supplier_id FROM spd_drug_access_config c
        JOIN spd_instance i ON i.tenant_id=c.tenant_id AND i.id=c.instance_id
        JOIN spd_drug_subject_binding b ON b.tenant_id=c.tenant_id AND b.instance_id=c.instance_id
        JOIN sys_user u ON u.tenant_id=b.tenant_id AND u.id=b.user_id
        WHERE c.tenant_id=? AND c.instance_id=? AND u.username=? AND u.deleted=0 AND u.status=1
        AND c.enabled=1 AND i.enabled=1 AND b.enabled=1
        """+DrugMasterLinks.ACTIVE_HOSPITAL,tid,instance,user.username());
    if(rows.size()!=1)throw new BusinessException("DRUG_EXPORT_ACCESS_DENIED","该医院未配置本人药品访问绑定",HttpStatus.FORBIDDEN);
    var config=rows.get(0);
    String apiBase=DrugApiAddress.requireAllowed(config.get("api_base_url").toString(),env);
    String secret=env.getProperty(config.get("secret_env").toString());
    if(secret==null||secret.length()<32)throw new BusinessException("DRUG_SECRET_MISSING","医院接入凭证未配置",HttpStatus.SERVICE_UNAVAILABLE);
    try {
      URI target=URI.create(apiBase+"/api/v1/integration/mcp/drugs/export?keyword="+encode(keyword)+"&dosageForm="+encode(dosage)+"&productCategory="+encode(category));
      String client=config.get("client_id").toString(),uid=config.get("user_id").toString(),supplier=config.get("supplier_id").toString();
      String ts=Long.toString(System.currentTimeMillis()/1000),nonce=UUID.randomUUID().toString();
      String canonical=String.join("\n","GET",target.getRawPath()+"?"+target.getRawQuery(),client,Long.toString(tid),uid,supplier,ts,nonce);
      Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
      var request=HttpRequest.newBuilder(target).timeout(Duration.ofSeconds(15)).header("x-mcp-client",client)
          .header("x-mcp-tenant",Long.toString(tid)).header("x-mcp-user",uid).header("x-mcp-supplier",supplier)
          .header("x-mcp-timestamp",ts).header("x-mcp-nonce",nonce).header("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)))).GET().build();
      return DrugBoundedResponse.send(http,request,MAX_FILE,info->{
        int code=info.statusCode();
        if(code!=200)throw new BusinessException("SPD_DRUG_EXPORT_"+code,code==413?"导出超过上限，请缩小筛选范围":"SPD目录导出被拒绝或暂不可用",
            code==404?HttpStatus.NOT_FOUND:code==401||code==403?HttpStatus.FORBIDDEN:code==413?HttpStatus.PAYLOAD_TOO_LARGE:code==400?HttpStatus.BAD_REQUEST:HttpStatus.BAD_GATEWAY);
        long length=info.headers().firstValueAsLong("content-length").orElse(-1);
        if(length<0||length>MAX_FILE)throw new BusinessException("DRUG_EXPORT_SIZE_INVALID","导出文件大小未知或超过10MiB",HttpStatus.PAYLOAD_TOO_LARGE);
      });
    }catch(BusinessException exception){throw exception;}
    catch(InterruptedException exception){Thread.currentThread().interrupt();throw unavailable();}
    catch(Exception exception){throw unavailable();}
  }
  private static String encode(String value){return java.net.URLEncoder.encode(value,StandardCharsets.UTF_8);}
  public ResponseEntity<byte[]> download(String instance,String keyword,String dosage,String category){
    var response=request(instance,keyword,dosage,category);
    try{
      long length=response.headers().firstValueAsLong("content-length").orElse(-1);
      byte[] bytes=response.body();
      if(bytes.length!=length||bytes.length<4||bytes[0]!='P'||bytes[1]!='K'
          ||!response.headers().firstValue("content-type").orElse("").startsWith("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))throw unavailable();
      return ResponseEntity.ok().contentLength(bytes.length).contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
        .header(HttpHeaders.CONTENT_DISPOSITION,ContentDisposition.attachment().filename("授权药品目录.xlsx",StandardCharsets.UTF_8).build().toString())
        .header(HttpHeaders.CACHE_CONTROL,"no-store").header("X-Content-Type-Options","nosniff").body(bytes);
    }catch(BusinessException exception){throw exception;}catch(Exception exception){throw unavailable();}
  }
  private BusinessException unavailable(){return new BusinessException("SPD_DRUG_EXPORT_UNAVAILABLE","无法完整读取SPD导出文件",HttpStatus.BAD_GATEWAY);}
}
