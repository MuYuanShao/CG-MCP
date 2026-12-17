package com.zlspd.trace.integration.mcp;

import jakarta.servlet.http.HttpServletRequest;
import java.nio.*;
import java.nio.charset.*;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** 合同V3签名覆盖文件字节摘要及元数据，不复用资料JSON签名。 */
@Service
public class McpContractUploadAuthorization {
    public static final int MAX_FILE=10*1024*1024;
    private final McpDrugReadRepository repository;private final Environment environment;
    public McpContractUploadAuthorization(McpDrugReadRepository repository,Environment environment){this.repository=repository;this.environment=environment;}
    public record Subject(McpSubmissionOwner owner,long drugId,String key,String fingerprint,String fileSha256,String fileName,String contentType,String expiryDate) {}

    /** 正文为实际文件字节；文件名使用UTF8的标准Base64头，禁止路径及控制字符。 */
    public Subject authorize(HttpServletRequest request,long drugId,byte[] bytes){
        try{
            if(!"POST".equals(request.getMethod())||!"3".equals(request.getHeader("x-mcp-upload-version")))throw denied();
            if(bytes==null||bytes.length==0||bytes.length>MAX_FILE)throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"合同文件为空或超过10MiB");
            String client=request.getHeader("x-mcp-client"),tenant=request.getHeader("x-mcp-tenant"),user=request.getHeader("x-mcp-user"),supplier=request.getHeader("x-mcp-supplier");
            String key=request.getHeader("x-mcp-idempotency-key"),ts=request.getHeader("x-mcp-timestamp"),nonce=request.getHeader("x-mcp-nonce");
            String encoded=request.getHeader("x-mcp-file-name"),type=request.getHeader("x-mcp-file-type"),expiry=Objects.requireNonNullElse(request.getHeader("x-mcp-expiry-date"),"");
            if(client==null||client.length()>100||key==null||!key.matches("[A-Za-z0-9_-]{16,100}")||nonce==null||!nonce.matches("[A-Za-z0-9-]{16,64}")||encoded==null||encoded.length()>800)throw denied();
            long tid=Long.parseLong(tenant),uid=Long.parseLong(user),sid=Long.parseLong(supplier),timestamp=Long.parseLong(ts),now=System.currentTimeMillis()/1000;
            if(drugId<1||tid<1||uid<1||sid<1||timestamp<now-120||timestamp>now+120)throw denied();
            Object[] binding=repository.contractUploadBinding(client,tid,uid).orElseThrow(McpContractUploadAuthorization::denied);
            if(((Number)binding[0]).longValue()!=sid)throw denied();
            String secret=environment.getProperty(binding[1].toString());if(secret==null||secret.length()<32)throw denied();
            String hash=hex(bytes),target=request.getRequestURI()+(request.getQueryString()==null?"":"?"+request.getQueryString());
            String metadata=String.join("\n",target,client,tenant,user,supplier,key,hash,encoded,Objects.requireNonNull(type),expiry);
            String canonical=String.join("\n","MCP-CONTRACT-V3","POST",metadata,ts,nonce);
            Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            if(!MessageDigest.isEqual(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)),Base64.getDecoder().decode(request.getHeader("x-mcp-signature"))))throw denied();
            String name=StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(Base64.getDecoder().decode(encoded))).toString();
            if(name.isBlank()||name.length()>200||name.matches(".*[\\p{Cntrl}/\\\\].*"))throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"合同文件名无效");
            try{if(!expiry.isEmpty()&&(!expiry.matches("\\d{4}-\\d{2}-\\d{2}")||!LocalDate.parse(expiry).toString().equals(expiry)))throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"合同有效期无效");}
            catch(java.time.DateTimeException exception){throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"合同有效期无效");}
            validateType(name,type,bytes);
            if(!repository.consumeNonce(client,nonce,timestamp))throw denied();
            return new Subject(new McpSubmissionOwner(client,tid,uid,sid),drugId,key,hex(metadata.getBytes(StandardCharsets.UTF_8)),hash,name,type,expiry);
        }catch(ResponseStatusException exception){throw exception;}
        catch(Exception exception){throw denied();}
    }
    /** 仅接受PDF/PNG/JPEG且扩展名、MIME和文件头一致，不声称进行了恶意文件扫描。 */
    private void validateType(String name,String type,byte[] bytes){
        String lower=name.toLowerCase(Locale.ROOT);boolean valid=false;
        if("application/pdf".equals(type)&&lower.endsWith(".pdf"))valid=bytes.length>=5&&new String(bytes,0,5,StandardCharsets.US_ASCII).equals("%PDF-");
        if("image/png".equals(type)&&lower.endsWith(".png"))valid=bytes.length>=8&&Arrays.equals(Arrays.copyOf(bytes,8),new byte[]{(byte)137,80,78,71,13,10,26,10});
        if("image/jpeg".equals(type)&&(lower.endsWith(".jpg")||lower.endsWith(".jpeg")))valid=bytes.length>=3&&(bytes[0]&255)==255&&(bytes[1]&255)==216&&(bytes[2]&255)==255;
        if(!valid)throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"仅支持文件头与类型一致的PDF、PNG或JPEG合同");
    }
    private static String hex(byte[] bytes) throws java.security.NoSuchAlgorithmException{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}
    private static ResponseStatusException denied(){return new ResponseStatusException(HttpStatus.FORBIDDEN,"合同上传授权无效");}
}
