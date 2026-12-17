package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.spd.mcp.api.common.BusinessException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.web.MockMultipartFile;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 随申报上传合同与独立上传共用同一套门禁，非法附件不得进入签名转发。 */
class DrugSubmissionContractTest {
  private static final String KEY="test-key-000000001";
  private final DrugSubmissionTransport transport=mock(DrugSubmissionTransport.class);
  private final DrugSubmissionController controller=new DrugSubmissionController(transport);
  private static String future(){return LocalDate.now().plusYears(1).toString();}
  private static byte[] pdf(){return "%PDF-1.7 test".getBytes(StandardCharsets.US_ASCII);}
  private static MockMultipartFile file(String name,String type,byte[] bytes){return new MockMultipartFile("file",name,type,bytes);}
  private static final String DRAFT="{\"genericName\":\"TEST\"}";

  @Test void rejectsContentThatDoesNotMatchItsDeclaredType(){
    assertThatThrownBy(()->controller.submitWithContract("hospital",KEY,DRAFT,
        file("合同.pdf","application/pdf","<html>alert(1)</html>".getBytes(StandardCharsets.UTF_8)),future(),"",null))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("CONTRACT_FILE_INVALID"));
    assertThatThrownBy(()->controller.submitWithContract("hospital",KEY,DRAFT,
        file("合同.pdf","text/html",pdf()),future(),"",null))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("CONTRACT_FILE_INVALID"));
    verifyNoInteractions(transport);
  }

  @Test void rejectsAPathInTheFileName(){
    assertThatThrownBy(()->controller.submitWithContract("hospital",KEY,DRAFT,
        file("../合同.pdf","application/pdf",pdf()),future(),"",null))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("CONTRACT_FILE_INVALID"));
    verifyNoInteractions(transport);
  }

  @Test void rejectsAPastExpiryOrAnOversizedFile(){
    assertThatThrownBy(()->controller.submitWithContract("hospital",KEY,DRAFT,
        file("合同.pdf","application/pdf",pdf()),"2020-01-01","",null))
        .isInstanceOfSatisfying(BusinessException.class,error->assertThat(error.getCode()).isEqualTo("CONTRACT_EXPIRY_INVALID"));
    assertThatThrownBy(()->controller.submitWithContract("hospital",KEY,DRAFT,
        file("合同.pdf","application/pdf",new byte[10*1024*1024+1]),future(),"",null))
        .isInstanceOfSatisfying(BusinessException.class,error->{
          assertThat(error.getCode()).isEqualTo("CONTRACT_SIZE_INVALID");
          assertThat(error.getStatus().value()).isEqualTo(413);
        });
    verifyNoInteractions(transport);
  }

  @Test void forwardsTheValidatedEnvelopeWithOneKey()throws Exception{
    when(transport.exchange(eq("hospital"),eq("/with-contract"),eq(KEY),any()))
        .thenReturn(new ObjectMapper().createObjectNode().put("accepted",true));
    controller.submitWithContract("hospital",KEY,DRAFT,
        file("合同.pdf","application/pdf",pdf()),future(),"2027-06-30",6);
    var envelope=ArgumentCaptor.forClass(JsonNode.class);
    verify(transport).exchange(eq("hospital"),eq("/with-contract"),eq(KEY),envelope.capture());
    JsonNode contract=envelope.getValue().path("contract");
    assertThat(contract.path("fileName").asText()).isEqualTo("合同.pdf");
    assertThat(contract.path("contentType").asText()).isEqualTo("application/pdf");
    assertThat(contract.path("expiryDate").asText()).isEqualTo(future());
    assertThat(contract.path("returnDeadline").asText()).isEqualTo("2027-06-30");
    assertThat(contract.path("nearExpiryReturnMonths").asInt()).isEqualTo(6);
    assertThat(contract.path("file").asText()).isEqualTo(java.util.Base64.getEncoder().encodeToString(pdf()));
  }
}
