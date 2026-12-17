package com.zlspd.trace.integration.mcp;

import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** 只读服务间签名授权，密钥不进入浏览器，不信任X-User-Id。 */
@Service
public class McpRequestAuthorization {
    private final McpDrugReadRepository repo;
    private final Environment env;
    public McpRequestAuthorization(McpDrugReadRepository repo,Environment env){this.repo=repo;this.env=env;}

    /** 签名绑定方法、完整路径、身份、时效及一次性请求号。 */
    public long authorize(HttpServletRequest request) {
        try {
            String client=request.getHeader("x-mcp-client"), nonce=request.getHeader("x-mcp-nonce");
            String ts=request.getHeader("x-mcp-timestamp"),tenant=request.getHeader("x-mcp-tenant"),user=request.getHeader("x-mcp-user");
            if(client==null||client.length()>100||nonce==null||!nonce.matches("[A-Za-z0-9-]{16,64}")) throw denied();
            long timestamp=Long.parseLong(ts),now=System.currentTimeMillis()/1000;
            if(timestamp<now-120||timestamp>now+120) throw denied();
            Object[] binding=repo.binding(client,Long.parseLong(tenant),Long.parseLong(user)).orElseThrow(McpRequestAuthorization::denied);
            // 双端绑定必须一致，客户端不能凭签名切换到未授权的供应商。
            String supplier=request.getHeader("x-mcp-supplier");
            if(Long.parseLong(supplier)!=((Number)binding[0]).longValue()) throw denied();
            String secret=env.getProperty((String)binding[1]);
            if(secret==null||secret.length()<32) throw denied();
            String target=request.getRequestURI()+(request.getQueryString()==null?"":"?"+request.getQueryString());
            String canonical=String.join("\n",request.getMethod(),target,client,tenant,user,supplier,ts,nonce);
            Mac mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            byte[] supplied=Base64.getDecoder().decode(request.getHeader("x-mcp-signature"));
            if(!MessageDigest.isEqual(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)),supplied)) throw denied();
            if(!repo.consumeNonce(client,nonce,timestamp)) throw denied();
            return ((Number)binding[0]).longValue();
        } catch(ResponseStatusException ex){throw ex;}
        catch(Exception ex){throw denied();}
    }

    /** 统一拒绝无效身份，避免泄露绑定与密钥存在性。 */
    private static ResponseStatusException denied(){return new ResponseStatusException(HttpStatus.UNAUTHORIZED,"MCP授权无效或已过期");}
}
