package com.spd.mcp.api.masterdata;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.hospital.*;
import com.spd.mcp.api.supplier.*;
import com.spd.mcp.api.tenant.TenantContext;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

/** 编码仅为格式与事务测试样本，不表示存在对应的真实登记机构。 */
class InstitutionIdentityTest {
 final ObjectMapper mapper=new ObjectMapper();JdbcTemplate db;MasterIdentityService service;AuthContext auth;
 @BeforeEach void setup(){db=mock(JdbcTemplate.class);auth=mock(AuthContext.class);service=new MasterIdentityService(db,mapper,auth);}
 ObjectNode body(String kind,String code){
  ObjectNode value=mapper.createObjectNode();value.put("name","编码格式样本机构");
  ObjectNode identity=value.putObject("identity");identity.put("revision",0);identity.put(kind.equals("hospital")?"insuranceCode":"creditCode",code);return value;
 }
 ObjectNode prepare(String kind,ObjectNode value){return service.prepareWrite(1,kind,null,value);}
 void existing(String kind,String official,boolean test){
  when(db.queryForList(contains(" AS code,"),eq(1L),eq(7L))).thenReturn(List.of(Map.of("code","LEGACY-INTERNAL","name","编码格式样本机构")));
  ObjectNode identity=mapper.createObjectNode();identity.put(kind.equals("hospital")?"insuranceCode":"creditCode",official);identity.put("testInstitution",test);identity.put("verificationStatus","UNVERIFIED");
  when(db.queryForList(startsWith("SELECT profile_json"),eq(1L),eq(kind),eq(7L))).thenReturn(List.of(Map.of("profile_json",identity.toString(),"revision",1L,"updated_at","2026-11-24")));
 }
 @Test void missingIdentityOrOfficialCodeCannotCreateAFormalInstitution(){
  assertThrows(BusinessException.class,()->prepare("hospital",mapper.createObjectNode().put("code","LOCAL-1").put("name","医院")));
  for(String kind:List.of("hospital","supplier"))assertThrows(BusinessException.class,()->prepare(kind,body(kind,"")));
  verifyNoInteractions(db);
 }
 @Test void formalHospitalCodeIsNormalizedAndUsedAsTheNewInstitutionCode(){
  ObjectNode result=prepare("hospital",body("hospital"," h43010000001 "));
  assertEquals("H43010000001",result.path("code").asText());assertEquals("H43010000001",result.path("identity").path("insuranceCode").asText());
 }
 @Test void internalCodeCannotReplaceOrDifferFromOfficialCode(){
  assertThrows(BusinessException.class,()->prepare("hospital",body("hospital","LOCAL-1")));
  ObjectNode value=body("hospital","H43010000001");value.put("code","INTERNAL-1");assertThrows(BusinessException.class,()->prepare("hospital",value));
 }
 @Test void supplierCreditCodeRequiresCorrectAlphabetLengthAndCheckDigit(){
  assertEquals("914301000000000000",prepare("supplier",body("supplier","914301000000000000")).path("code").asText());
  for(String code:List.of("914301000000000001","TEST-CREDIT","91430100000000000I"))assertThrows(BusinessException.class,()->prepare("supplier",body("supplier",code)));
 }
 @Test void testingExceptionRequiresExplicitFlagNameAndExplanation(){
  ObjectNode value=body("supplier","");((ObjectNode)value.get("identity")).put("testInstitution",true);
  assertThrows(BusinessException.class,()->prepare("supplier",value));value.put("name","仅供测试的供应商");
  assertThrows(BusinessException.class,()->prepare("supplier",value));((ObjectNode)value.get("identity")).put("verificationNote","仅供本机测试，不能作为正式企业身份");
  ObjectNode result=prepare("supplier",value);assertTrue(result.path("code").asText().startsWith("TEST-S-"));assertEquals("UNVERIFIED",result.path("identity").path("verificationStatus").asText());
 }
 @Test void testHospitalCannotUseFabricatedOfficialCode(){
  ObjectNode value=body("hospital","H43010000001");value.put("name","测试医院");((ObjectNode)value.get("identity")).put("testInstitution",true).put("verificationNote","仅供本机测试，不是真实医保机构");
  assertThrows(BusinessException.class,()->prepare("hospital",value));
 }
 @Test void supplementingLegacyIdentityPreservesTheExistingInternalCode(){
  existing("hospital","",false);ObjectNode value=body("hospital","H43010000001");((ObjectNode)value.get("identity")).put("revision",1);
  assertEquals("LEGACY-INTERNAL",service.prepareWrite(1,"hospital",7L,value).path("code").asText());
 }
 @Test void formalIdentityCannotBeReplacedOrDowngradedToTesting(){
  existing("hospital","H43010000001",false);ObjectNode value=body("hospital","H43010000002");
  assertThrows(BusinessException.class,()->service.prepareWrite(1,"hospital",7L,value));
  value.put("name","测试医院");((ObjectNode)value.get("identity")).put("testInstitution",true).put("insuranceCode","").put("verificationNote","仅供本机测试，禁止伪装正式机构");
  assertThrows(BusinessException.class,()->service.prepareWrite(1,"hospital",7L,value));
 }
 @Test void testHistoryCannotBeConvertedToAFormalInstitution(){
  existing("hospital","",true);assertThrows(BusinessException.class,()->service.prepareWrite(1,"hospital",7L,body("hospital","H43010000001")));
 }
 @Test void suppliersCannotCreateEvenIfTheySubmitValidInstitutionCodes(){
  when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"testMCP","supplier",Set.of("drugs:read"))));
  var hospitals=mock(HospitalService.class);var suppliers=mock(SupplierService.class);
  try(var factory=jakarta.validation.Validation.buildDefaultValidatorFactory()){
   var controller=new MasterDataController(hospitals,suppliers,service,new TenantContext(1),auth,db,mapper,factory.getValidator());
   assertThrows(BusinessException.class,()->controller.createHospital(body("hospital","H43010000001")));
   assertThrows(BusinessException.class,()->controller.createSupplier(body("supplier","914301000000000000")));
   verifyNoInteractions(hospitals,suppliers,db);
  }
 }
 @Test void legacyWriteRoutesUseTheSameMasterIdentityValidation(){
  var master=mock(MasterDataController.class);var hospitals=mock(HospitalService.class);var suppliers=mock(SupplierService.class);
  ObjectNode value=body("hospital","");var oldHospital=new HospitalController(hospitals,master);var oldSupplier=new SupplierController(suppliers,master);
  oldHospital.create(value);oldHospital.update(7,value);oldSupplier.create(value);oldSupplier.update(7,value);
  verify(master).createHospital(value);verify(master).updateHospital(7,value);verify(master).createSupplier(value);verify(master).updateSupplier(7,value);
  verifyNoInteractions(hospitals,suppliers);
 }
}
