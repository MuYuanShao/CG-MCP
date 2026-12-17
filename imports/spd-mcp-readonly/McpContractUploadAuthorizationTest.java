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

/** V3文件签名及类型校验单元测试；测试字节不作为业务文件上传。 */
class McpContractUploadAuthorizationTest {
    private static final String SECRET="test-secret-at-least-thirty-two-bytes";
    private static final byte[] PDF="%PDF-1.7\nTEST-ONLY\n".getBytes(StandardCharsets.US_ASCII);
    private final McpDrugReadRepository repository=mock(McpDrugReadRepository.class);
    private final McpContractUploadAuthorization authorization=new McpContractUploadAuthorization(repository,new MockEnvironment().withProperty("SPD_DRUG_TEST_SECRET",SECRET));
    private MockHttpServletRequest signed(byte[] bytes,String name,String type,String expiry)throws Exception{
        var request=new MockHttpServletRequest("POST","/api/v1/integration/mcp/drugs/49/contracts/uploads");
        String ts=Long.toString(System.currentTimeMillis()/1000),nonce=UUID.randomUUID().toString(),key="test-upload-key-00001";
        String encoded=Base64.getEncoder().encodeToString(name.getBytes(StandardCharsets.UTF_8));
        Map<String,String> headers=new LinkedHashMap<>();headers.put("x-mcp-upload-version","3");headers.put("x-mcp-client","test-client");headers.put("x-mcp-tenant","1");
        headers.put("x-mcp-user","1003");headers.put("x-mcp-supplier","23");headers.put("x-mcp-idempotency-key",key);headers.put("x-mcp-timestamp",ts);headers.put("x-mcp-nonce",nonce);
        headers.put("x-mcp-file-name",encoded);headers.put("x-mcp-file-type",type);headers.put("x-mcp-expiry-date",expiry);headers.forEach(request::addHeader);
        String hash=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        String canonical=String.join("\n","MCP-CONTRACT-V3","POST",request.getRequestURI(),"test-client","1","1003","23",key,hash,encoded,type,expiry,ts,nonce);
        Mac mac=Mac.getInstance("HmacSHA256");mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
        request.addHeader("x-mcp-signature",Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))));
        when(repository.contractUploadBinding("test-client",1,1003)).thenReturn(Optional.of(new Object[]{23L,"SPD_DRUG_TEST_SECRET"}));when(repository.consumeNonce(anyString(),anyString(),anyLong())).thenReturn(true);
        return request;
    }
    @Test void acceptsValidFileAndMetadata()throws Exception{var result=authorization.authorize(signed(PDF,"测试合同.pdf","application/pdf","2027-11-05"),49,PDF);assertThat(result.fileName()).isEqualTo("测试合同.pdf");assertThat(result.fingerprint()).hasSize(64);}
    @Test void rejectsChangedBytes()throws Exception{var request=signed(PDF,"test.pdf","application/pdf","");assertThatThrownBy(()->authorization.authorize(request,49,"changed".getBytes())).isInstanceOf(ResponseStatusException.class);verify(repository,never()).consumeNonce(anyString(),anyString(),anyLong());}
    @Test void rejectsChangedFilename()throws Exception{var request=signed(PDF,"test.pdf","application/pdf","");request.removeHeader("x-mcp-file-name");request.addHeader("x-mcp-file-name",Base64.getEncoder().encodeToString("changed.pdf".getBytes()));assertThatThrownBy(()->authorization.authorize(request,49,PDF)).isInstanceOf(ResponseStatusException.class);}
    @Test void submissionPermissionDoesNotAuthorizeContract()throws Exception{var request=signed(PDF,"test.pdf","application/pdf","");when(repository.contractUploadBinding("test-client",1,1003)).thenReturn(Optional.empty());when(repository.writeBinding("test-client",1,1003)).thenReturn(Optional.of(new Object[]{23L,"SPD_DRUG_TEST_SECRET"}));assertThatThrownBy(()->authorization.authorize(request,49,PDF)).isInstanceOf(ResponseStatusException.class);}
    @Test void rejectsReplay()throws Exception{var request=signed(PDF,"test.pdf","application/pdf","");when(repository.consumeNonce(anyString(),anyString(),anyLong())).thenReturn(false);assertThatThrownBy(()->authorization.authorize(request,49,PDF)).isInstanceOf(ResponseStatusException.class);}
    @Test void rejectsSignedFileWithWrongMagic()throws Exception{byte[] fake="<html>not a PDF</html>".getBytes();var request=signed(fake,"test.pdf","application/pdf","");assertThatThrownBy(()->authorization.authorize(request,49,fake)).isInstanceOfSatisfying(ResponseStatusException.class,error->assertThat(error.getStatusCode().value()).isEqualTo(400));}
    @Test void rejectsInvalidDate()throws Exception{var request=signed(PDF,"test.pdf","application/pdf","2027-02-30");assertThatThrownBy(()->authorization.authorize(request,49,PDF)).isInstanceOfSatisfying(ResponseStatusException.class,error->assertThat(error.getStatusCode().value()).isEqualTo(400));}
}
