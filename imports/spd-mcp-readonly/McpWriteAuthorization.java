package com.zlspd.trace.integration.mcp;

import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** 独立V2写授权，明确绑定正文与幂等键，不兼容只读签名降级。 */
@Service
public class McpWriteAuthorization {
    private final McpDrugReadRepository repository;
    private final Environment environment;
    public McpWriteAuthorization(McpDrugReadRepository repository,Environment environment){
        this.repository=repository;this.environment=environment;
    }

    /** 只由签名验证成功后构造的外部申请人上下文，不代表SPD管理员。 */
    public record Subject(String clientId,long tenantId,long userId,long supplierId,String submissionKey,String bodySha256) {
        /** 外部来源申请人引用，不与SPD院内数字用户ID混同。 */
        public String applicantReference(){
            try{return "mcp_"+HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(
                (clientId+"\n"+tenantId+"\n"+userId).getBytes(StandardCharsets.UTF_8))).substring(0,24);}
            catch(java.security.NoSuchAlgorithmException exception){throw new IllegalStateException(exception);}
        }
    }

    /** 必须传入Controller实际读取的原始正文，不得从反序列化对象重新计算摘要。 */
    public Subject authorize(HttpServletRequest request,byte[] body){
        try {
            if(!"POST".equals(request.getMethod())||!"2".equals(request.getHeader("x-mcp-write-version")))throw denied();
            if(body==null||body.length==0||body.length>262144)throw denied();
            String client=request.getHeader("x-mcp-client"),tenant=request.getHeader("x-mcp-tenant"),user=request.getHeader("x-mcp-user");
            String supplier=request.getHeader("x-mcp-supplier"),timestamp=request.getHeader("x-mcp-timestamp"),nonce=request.getHeader("x-mcp-nonce");
            String key=request.getHeader("x-mcp-idempotency-key");
            if(client==null||client.length()>100||nonce==null||!nonce.matches("[A-Za-z0-9-]{16,64}")
                ||key==null||!key.matches("[A-Za-z0-9_-]{16,100}"))throw denied();
            long now=System.currentTimeMillis()/1000,ts=Long.parseLong(timestamp),tid=Long.parseLong(tenant),uid=Long.parseLong(user),sid=Long.parseLong(supplier);
            if(tid<1||uid<1||sid<1||ts<now-120||ts>now+120)throw denied();
            Object[] binding=repository.writeBinding(client,tid,uid).orElseThrow(McpWriteAuthorization::denied);
            if(((Number)binding[0]).longValue()!=sid)throw denied();
            String secret=environment.getProperty((String)binding[1]);
            if(secret==null||secret.length()<32)throw denied();
            String digest=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body));
            String target=request.getRequestURI()+(request.getQueryString()==null?"":"?"+request.getQueryString());
            String canonical=String.join("\n","MCP-WRITE-V2","POST",target,client,tenant,user,supplier,key,digest,timestamp,nonce);
            Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            byte[] signature=Base64.getDecoder().decode(request.getHeader("x-mcp-signature"));
            if(!MessageDigest.isEqual(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)),signature))throw denied();
            if(!repository.consumeNonce(client,nonce,ts))throw denied();
            return new Subject(client,tid,uid,sid,key,digest);
        }catch(ResponseStatusException exception){throw exception;}
        catch(Exception exception){throw denied();}
    }

    /** 不向调用方区分密钥、绑定或写权限的存在性。 */
    private static ResponseStatusException denied(){return new ResponseStatusException(HttpStatus.FORBIDDEN,"资料提交授权无效");}
}
