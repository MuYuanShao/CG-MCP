package com.zlspd.trace.integration.mcp;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 写签名的安全单元测试；测试替身只用于授权依赖，不提供业务API数据。 */
class McpWriteAuthorizationTest {
    private static final String SECRET="test-only-secret-at-least-thirty-two-bytes";
    private static final byte[] BODY="{\"genericName\":\"TEST-ONLY\"}".getBytes(StandardCharsets.UTF_8);
    private final McpDrugReadRepository repository=mock(McpDrugReadRepository.class);
    private final McpWriteAuthorization authorization=new McpWriteAuthorization(repository,new MockEnvironment().withProperty("SPD_DRUG_TEST_SECRET",SECRET));

    /** 生成真实HMAC测试请求，而不是绕过签名验证。 */
    private MockHttpServletRequest signed() throws Exception {
        String timestamp=Long.toString(System.currentTimeMillis()/1000),nonce=UUID.randomUUID().toString(),key="test-idempotency-key-0001";
        var request=new MockHttpServletRequest("POST","/api/v1/integration/mcp/drug-submissions");
        for(var entry:Map.of("x-mcp-write-version","2","x-mcp-client","test-client","x-mcp-tenant","1","x-mcp-user","1003",
            "x-mcp-supplier","23","x-mcp-idempotency-key",key,"x-mcp-timestamp",timestamp,"x-mcp-nonce",nonce).entrySet())request.addHeader(entry.getKey(),entry.getValue());
        String digest=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(BODY));
        String canonical=String.join("\n","MCP-WRITE-V2","POST",request.getRequestURI(),"test-client","1","1003","23",key,digest,timestamp,nonce);
        Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
        request.addHeader("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))));
        when(repository.writeBinding("test-client",1,1003)).thenReturn(Optional.of(new Object[]{23L,"SPD_DRUG_TEST_SECRET"}));
        when(repository.consumeNonce(eq("test-client"),anyString(),anyLong())).thenReturn(true);
        return request;
    }

    @Test void acceptsValidSignedBody() throws Exception {var subject=authorization.authorize(signed(),BODY);assertThat(subject.supplierId()).isEqualTo(23);assertThat(subject.submissionKey()).isEqualTo("test-idempotency-key-0001");}
    @Test void rejectsBodyTampering() throws Exception {var request=signed();assertThatThrownBy(()->authorization.authorize(request,"changed".getBytes(StandardCharsets.UTF_8))).isInstanceOf(ResponseStatusException.class);verify(repository,never()).consumeNonce(anyString(),anyString(),anyLong());}
    @Test void rejectsIdempotencyKeyTampering() throws Exception {var request=signed();request.removeHeader("x-mcp-idempotency-key");request.addHeader("x-mcp-idempotency-key","different-idempotency-key");assertThatThrownBy(()->authorization.authorize(request,BODY)).isInstanceOf(ResponseStatusException.class);verify(repository,never()).consumeNonce(anyString(),anyString(),anyLong());}
    @Test void rejectsReadOnlyIdentity() throws Exception {var request=signed();when(repository.writeBinding("test-client",1,1003)).thenReturn(Optional.empty());assertThatThrownBy(()->authorization.authorize(request,BODY)).isInstanceOf(ResponseStatusException.class);}
    @Test void rejectsReplay() throws Exception {var request=signed();when(repository.consumeNonce(anyString(),anyString(),anyLong())).thenReturn(false);assertThatThrownBy(()->authorization.authorize(request,BODY)).isInstanceOf(ResponseStatusException.class);}
    @Test void rejectsLegacySignatureVersion() throws Exception {var request=signed();request.removeHeader("x-mcp-write-version");assertThatThrownBy(()->authorization.authorize(request,BODY)).isInstanceOf(ResponseStatusException.class);}
}
