package com.spd.mcp.api.drugremote;
import com.spd.mcp.api.common.BusinessException;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
class DrugJsonBodyTest {
 @ParameterizedTest @ValueSource(strings={"{\"purchasePrice\":1,\"purchasePrice\":2}","{\"draft\":{\"vbp\":true,\"vbp\":false}}","{} {}","[]","null"," ","{\"price\":NaN}"})
 void rejectsAmbiguousOrInvalidBodiesBeforeCallingSpd(String body){
  var transport=mock(DrugSubmissionTransport.class);var controller=new DrugSubmissionController(transport);
  assertThrows(BusinessException.class,()->controller.submit("hospital","original-request-00001",body.getBytes(StandardCharsets.UTF_8)));verifyNoInteractions(transport);
 }
 @Test void preservesDecimalScaleFalseZeroAndLeadingZeroCodes(){
  var body=DrugJsonBody.read("{\"purchasePrice\":0.1000,\"listingPricePrep\":99999999.9999,\"vbp\":false,\"retailPrice\":0,\"approvalNo\":\"00001234\"}".getBytes(StandardCharsets.UTF_8));
  assertEquals("0.1000",body.get("purchasePrice").asText());assertEquals("99999999.9999",body.get("listingPricePrep").asText());assertFalse(body.path("vbp").asBoolean());assertEquals(0,body.path("retailPrice").asInt());assertEquals("00001234",body.path("approvalNo").asText());
 }
 @Test void sizeLimitIsCheckedBeforeParsing(){var error=assertThrows(BusinessException.class,()->DrugJsonBody.read(new byte[262145]));assertEquals(413,error.getStatus().value());}
 @Test void editAndResubmissionRejectDuplicateFieldsToo(){
  var transport=mock(DrugSubmissionTransport.class);var controller=new DrugSubmissionController(transport);byte[] invalid="{\"changes\":{},\"changes\":{}}".getBytes(StandardCharsets.UTF_8);
  assertThrows(BusinessException.class,()->controller.edit("hospital",1,"original-request-00001",invalid));assertThrows(BusinessException.class,()->controller.resubmit("hospital","submission-1","original-request-00001",invalid));verifyNoInteractions(transport);
 }
}
