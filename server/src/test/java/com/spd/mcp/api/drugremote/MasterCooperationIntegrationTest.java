package com.spd.mcp.api.drugremote;
import com.fasterxml.jackson.databind.*;
import com.spd.mcp.api.auth.*;
import com.spd.mcp.api.masterdata.*;
import com.spd.mcp.api.tenant.TenantContext;
import com.spd.mcp.api.common.BusinessException;
import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 明确SQL样本、真实独立MySQL、签名HTTP测试接收端；不触碰共享业务库。 */
@EnabledIfEnvironmentVariable(named="MCP_MASTER_TEST_DB",matches="mcp_master_[a-f0-9]{8}")
class MasterCooperationIntegrationTest {
 JdbcTemplate db;ObjectMapper mapper=new ObjectMapper();AuthContext auth;MasterIdentityService identities;SupplierCooperationService service;TransactionTemplate tx;HttpServer server;
 String state="PENDING";boolean unavailable;int failureStatus=503;JsonNode received;String base;int postCount;
 static final String SECRET="TEST-ONLY-master-cooperation-secret-over-32-bytes";
 @BeforeEach void setup()throws Exception{
  String name=System.getenv("MCP_MASTER_TEST_DB");assertNotNull(name,"需要独立 MySQL 测试库");assertTrue(name.matches("mcp_master_[a-f0-9]{8}"));int port=Integer.getInteger("mcp.master.test.port",3307);var ds=new DriverManagerDataSource("jdbc:mysql://127.0.0.1:"+port+"/"+name+"?useSSL=false&allowPublicKeyRetrieval=true&characterEncoding=utf8",System.getenv("MCP_MASTER_TEST_USER"),System.getenv("MCP_MASTER_TEST_PASSWORD"));db=new JdbcTemplate(ds);assertEquals(name,db.queryForObject("SELECT DATABASE()",String.class));
  new ResourceDatabasePopulator(new ClassPathResource("sql/master-cooperation-fixture.sql")).execute(ds);
  if(db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='master_identity'",Integer.class)==0)new ResourceDatabasePopulator(new ClassPathResource("db/migration/V44__hospital_supplier_identity_cooperation.sql")).execute(ds);
  if(db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='supplier_identity_change'",Integer.class)==0)new ResourceDatabasePopulator(new ClassPathResource("db/migration/V45__d00_supplier_identity_change.sql")).execute(ds);
  if(db.queryForObject("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='supplier_cooperation_request' AND column_name='poll_failures'",Integer.class)==0)new ResourceDatabasePopulator(new ClassPathResource("db/migration/V51__cooperation_poll_retry.sql")).execute(ds);
  for(String table:List.of("supplier_identity_change_event","supplier_identity_change_target","supplier_identity_change","supplier_cooperation_request","master_identity_history","master_identity","biz_supplier_hospital","biz_hospital","biz_supplier","spd_drug_access_config","spd_drug_subject_binding","spd_drug_hospital_mapping","spd_drug_supplier_mapping","sys_user","spd_instance","sys_user_role","sys_role","sys_role_permission","sys_permission"))db.update("DELETE FROM "+table);
  auth=mock(AuthContext.class);when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"TEST-owner","supplier",Set.of("drugs:read","drugs:submit","integration:manage"))));
  tx=new TransactionTemplate(new DataSourceTransactionManager(ds));identities=new MasterIdentityService(db,mapper,auth);
  server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);server.createContext("/api/v1/integration/mcp/cooperation",exchange->{try{
   byte[] body=exchange.getRequestBody().readAllBytes();boolean post=exchange.getRequestMethod().equals("POST");String key=post?exchange.getRequestHeaders().getFirst("x-mcp-idempotency-key"):exchange.getRequestURI().getPath().substring(exchange.getRequestURI().getPath().lastIndexOf('/')+1);
   String ts=exchange.getRequestHeaders().getFirst("x-mcp-timestamp"),nonce=exchange.getRequestHeaders().getFirst("x-mcp-nonce");String canonical=post?String.join("\n","MCP-WRITE-V2","POST",exchange.getRequestURI().toString(),"TEST-client","1","11","101",key,HunanChangePublisher.hash(body),ts,nonce):String.join("\n","GET",exchange.getRequestURI().toString(),"TEST-client","1","11","101",ts,nonce);
   var mac=javax.crypto.Mac.getInstance("HmacSHA256");mac.init(new javax.crypto.spec.SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));assertEquals(Base64.getEncoder().encodeToString(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8))),exchange.getRequestHeaders().getFirst("x-mcp-signature"));
   if(post){postCount++;received=mapper.readTree(body);}var returned=received.deepCopy();if(returned.path("agreement") instanceof com.fasterxml.jackson.databind.node.ObjectNode agreement)agreement.remove("content");byte[] response=mapper.writeValueAsBytes(Map.of("success",!unavailable,"data",Map.of("accepted",true,"submissionKey",key,"supplierId",101,"status",state,"command",returned,"verificationStatus",switch(state){case "APPROVED" -> "VERIFIED";case "REJECTED" -> "FAILED";default -> "UNVERIFIED";})));exchange.sendResponseHeaders(unavailable?failureStatus:200,response.length);exchange.getResponseBody().write(response);
  }catch(Exception e){throw new RuntimeException(e);}finally{exchange.close();}});server.start();base="http://127.0.0.1:"+server.getAddress().getPort();
  db.update("INSERT INTO biz_hospital VALUES(1,1,'TEST-HOSPITAL','仅供测试医院',1,0),(2,1,'TEST-OTHER','隔离医院',1,0)");db.update("INSERT INTO biz_supplier VALUES(1,1,'TEST-SUP','仅供测试供应商',1,0),(2,1,'TEST-OTHER-SUP','隔离供应商',1,0)");db.update("INSERT INTO sys_user(id,tenant_id,username,status,deleted) VALUES(11,1,'TEST-owner',1,0)");db.update("INSERT INTO spd_instance VALUES('test-hospital',1,1)");db.update("INSERT INTO spd_drug_access_config VALUES(1,'test-hospital',?,'TEST-client','TEST_SECRET',1)",base);db.update("INSERT INTO spd_drug_subject_binding VALUES(1,'test-hospital',11,101,1)");db.update("INSERT INTO spd_drug_hospital_mapping VALUES(1,'test-hospital',1)");db.update("INSERT INTO spd_drug_supplier_mapping VALUES(1,'test-hospital',1,101)");
  tx.executeWithoutResult(s->{identities.save(1,"hospital",1,mapper.valueToTree(Map.of("revision",0,"testInstitution",true,"verificationStatus","UNVERIFIED")));identities.save(1,"supplier",1,mapper.valueToTree(Map.of("revision",0,"creditCode","TEST-ONLY-SUPPLIER")));});
  db.update("INSERT INTO sys_role VALUES(1,1,1,0,'supplier')");db.update("INSERT INTO sys_permission VALUES(1,'drugs:read'),(2,'drugs:submit'),(3,'integration:manage')");db.update("INSERT INTO sys_role_permission VALUES(1,1),(1,2),(1,3)");db.update("INSERT INTO sys_user_role VALUES(11,1)");
  TenantContext tenant=mock(TenantContext.class);when(tenant.currentTenantId()).thenReturn(1L);var env=new MockEnvironment().withProperty(DrugApiAddress.PROPERTY,base).withProperty("TEST_SECRET",SECRET);
  var transport=new DrugSubmissionTransport(db,tenant,auth,env,mapper,new DrugOperationJournal(db));service=new SupplierCooperationService(db,mapper,transport,identities,new DataSourceTransactionManager(ds));
 }
 @AfterEach void stop(){if(server!=null)server.stop(0);}
 @Test void d02ImmediateDrugAccessRejectsRevokedDatabasePermissionsDespiteOldClaims(){
  TenantContext tenant=mock(TenantContext.class);when(tenant.currentTenantId()).thenReturn(1L);
  var transport=new DrugSubmissionTransport(db,tenant,auth,new MockEnvironment(),mapper,mock(DrugOperationJournal.class));
  assertEquals(101,transport.scope("test-hospital",true).supplier());
  db.update("DELETE FROM sys_role_permission WHERE permission_id=2");
  assertThrows(BusinessException.class,()->transport.scope("test-hospital",true));
  assertEquals(101,transport.scope("test-hospital",false).supplier());
  db.update("DELETE FROM sys_role_permission WHERE permission_id=1");
  assertThrows(BusinessException.class,()->transport.scope("test-hospital",false));
 }
 @Test void formalInstitutionCodeUniquenessRollsBackTheEntireNewMasterTransaction(){
  for(String kind:List.of("hospital","supplier")){
   String code=kind.equals("hospital")?"H43010000001":"914301000000000000";
   var body=mapper.createObjectNode().put("name","编码格式测试样本");body.putObject("identity").put("revision",0).put(kind.equals("hospital")?"insuranceCode":"creditCode",code);
   tx.executeWithoutResult(s->{var normalized=identities.prepareWrite(1,kind,2L,body);assertTrue(normalized.path("code").asText().startsWith("TEST-OTHER"));identities.save(1,kind,2,normalized.get("identity"));});
   String table=kind.equals("hospital")?"biz_hospital":"biz_supplier";
   assertThrows(BusinessException.class,()->tx.executeWithoutResult(s->{
    db.update("INSERT INTO "+table+" VALUES(3,1,'TEST-DUPLICATE','同码重复测试机构',1,0)");
    var normalized=identities.prepareWrite(1,kind,null,body);assertEquals(code,normalized.path("code").asText());identities.save(1,kind,3,normalized.get("identity"));
   }));
   assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM "+table+" WHERE id=3",Integer.class));
   assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM master_identity WHERE entity_kind=? AND official_code=?",Integer.class,kind,code));
   assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM master_identity_history WHERE entity_kind=? AND entity_id=3",Integer.class,kind));
  }
 }
 @Test void explicitTestingSupplierIsAuditedWithoutClaimingAnOfficialCode(){
  var body=mapper.createObjectNode().put("name","仅供测试供应商");body.putObject("identity").put("revision",0).put("testInstitution",true).put("creditCode","TEST-ONLY-CREDIT").put("verificationNote","仅供本机联调测试，不能作为正式企业身份");
  tx.executeWithoutResult(s->{var normalized=identities.prepareWrite(1,"supplier",2L,body);identities.save(1,"supplier",2,normalized.get("identity"));});
  assertTrue(identities.read(1,"supplier",2).path("testInstitution").asBoolean());
  assertNull(db.queryForObject("SELECT official_code FROM master_identity WHERE entity_kind='supplier' AND entity_id=2",String.class));
  assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM master_identity_history WHERE entity_kind='supplier' AND entity_id=2",Integer.class));
 }
 String key(){return UUID.randomUUID().toString();}
 org.springframework.mock.web.MockMultipartFile agreement(){
  return new org.springframework.mock.web.MockMultipartFile("agreement","agreement.pdf","application/pdf","%PDF-1.4".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
 }
 SupplierCooperationService.Application application(){return new SupplierCooperationService.Application(1,1,"仅供本机联调验证的供应商医院合作申请");}
 @Test void duplicateOfficialCodeDoesNotOverwriteAnotherHospital(){tx.executeWithoutResult(s->identities.save(1,"hospital",1,mapper.valueToTree(Map.of("revision",1,"insuranceCode","TEST-IDENTITY-A"))));assertThrows(BusinessException.class,()->tx.executeWithoutResult(s->identities.save(1,"hospital",2,mapper.valueToTree(Map.of("revision",0,"insuranceCode","TEST-IDENTITY-A")))));assertEquals("TEST-IDENTITY-A",identities.read(1,"hospital",1).path("insuranceCode").asText());assertEquals(0,identities.read(1,"hospital",2).path("revision").asInt());}
 @Test void staleVersionAndFakeVerifiedTestHospitalAreRejected(){assertThrows(BusinessException.class,()->tx.executeWithoutResult(s->identities.save(1,"hospital",1,mapper.valueToTree(Map.of("revision",0)))));assertThrows(BusinessException.class,()->tx.executeWithoutResult(s->identities.save(1,"hospital",1,mapper.valueToTree(Map.of("revision",1,"testInstitution",true,"insuranceCode","FAKE-CODE")))));assertEquals(1,identities.read(1,"hospital",1).path("revision").asInt());}
 @Test void administratorCanSubmitAndRefreshWithTheirOwnActorRecorded(){
  String key=key();
  assertThrows(BusinessException.class,()->service.submit("test-hospital",key,application(),agreement(),true));
  db.update("UPDATE sys_user SET supplier_id=1 WHERE id=11");
  db.update("INSERT INTO sys_user(id,tenant_id,username,status,deleted) VALUES(12,1,'TEST-admin',1,0)");
  db.update("INSERT INTO sys_role VALUES(2,1,1,0,'admin')");
  db.update("INSERT INTO sys_user_role VALUES(12,2)");
  db.update("INSERT INTO sys_role_permission VALUES(2,3)");
  when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"TEST-admin","admin",Set.of("integration:manage","drugs:read","drugs:submit"))));
  service.submit("test-hospital",key,application(),agreement(),true);
  assertEquals("12",received.path("operator").path("userId").asText());
  assertEquals("TEST-admin",received.path("operator").path("username").asText());
  assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital",Integer.class));
  state="APPROVED";
  service.refresh("test-hospital",key,1L);
  assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital WHERE supplier_id=1 AND hospital_id=1",Integer.class));
 }
 @Test void newApplicationRequiresAgreementButRetryCanReuseStoredAgreement(){
  String key=key();
  assertThrows(BusinessException.class,()->service.submit("test-hospital",key,application()));
  assertEquals(0,postCount);
  service.submit("test-hospital",key,application(),agreement());
  assertEquals("agreement.pdf",received.path("agreement").path("name").asText());
  assertEquals("UNVERIFIED",db.queryForObject("SELECT JSON_UNQUOTE(JSON_EXTRACT(receipt_json,'$.verificationStatus')) FROM supplier_cooperation_request",String.class));
  assertEquals(0,db.queryForObject("SELECT JSON_CONTAINS_PATH(receipt_json,'one','$.command.agreement.content') FROM supplier_cooperation_request",Integer.class));
  var changed=new org.springframework.mock.web.MockMultipartFile("agreement","agreement.pdf","application/pdf","%PDF-1.5".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
  assertThrows(BusinessException.class,()->service.submit("test-hospital",key,application(),changed));
  service.submit("test-hospital",key,application());
  assertEquals(2,postCount);
 }
 @Test void pendingDoesNotGrantAndApprovedReceiptAddsOnlyTargetHospital(){String key=key();service.submit("test-hospital",key,application(),agreement());assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital",Integer.class));state="APPROVED";service.refresh("test-hospital",key);service.refresh("test-hospital",key);assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital WHERE supplier_id=1 AND hospital_id=1",Integer.class));assertEquals(1,postCount);}
 @Test void lostResponseCanBeRecoveredWithOriginalRequestKey(){String key=key();unavailable=true;assertThrows(BusinessException.class,()->service.submit("test-hospital",key,application(),agreement()));assertEquals("RESULT_UNCERTAIN",db.queryForObject("SELECT status FROM supplier_cooperation_request",String.class));unavailable=false;state="APPROVED";service.refresh("test-hospital",key);assertEquals("APPROVED",db.queryForObject("SELECT status FROM supplier_cooperation_request",String.class));assertEquals(1,postCount);}
 @Test void cannotSubmitAnotherSupplierOrHospital(){assertThrows(BusinessException.class,()->service.submit("test-hospital",key(),new SupplierCooperationService.Application(2,1,application().reason())));assertThrows(BusinessException.class,()->service.submit("test-hospital",key(),new SupplierCooperationService.Application(1,2,application().reason())));assertEquals(0,postCount);}
 @Test void sameKeyMustRetainOriginalContentAndConfiguration(){String key=key();service.submit("test-hospital",key,application(),agreement());assertThrows(BusinessException.class,()->service.submit("test-hospital",key,new SupplierCooperationService.Application(1,1,"修改后的另一份合作申请内容，不允许原号覆盖")));db.update("UPDATE spd_drug_access_config SET client_id='different-client'");assertThrows(BusinessException.class,()->service.refresh("test-hospital",key));assertEquals("PENDING",db.queryForObject("SELECT status FROM supplier_cooperation_request",String.class));}
 @Test void staleRemoteResultCannotRegressConfirmedApproval(){String key=key();state="APPROVED";service.submit("test-hospital",key,application(),agreement());state="PENDING";assertThrows(BusinessException.class,()->service.refresh("test-hospital",key));assertEquals("APPROVED",db.queryForObject("SELECT status FROM supplier_cooperation_request",String.class));}
 @Test void anotherAccountCannotReadOriginalApplication(){String key=key();service.submit("test-hospital",key,application(),agreement());when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"OTHER","supplier",Set.of("drugs:read"))));assertThrows(BusinessException.class,()->service.refresh("test-hospital",key));}
 @Test void oneAccountCannotRepresentDifferentCompaniesAcrossHospitals(){db.update("INSERT INTO spd_drug_subject_binding VALUES(1,'another-hospital',11,202,1)");db.update("INSERT INTO spd_drug_supplier_mapping VALUES(1,'another-hospital',2,202)");assertThrows(BusinessException.class,()->service.submit("test-hospital",key(),application(),agreement()));assertEquals(0,postCount);}
 @Test void rejectedCooperationNeverGrantsAndCanBeReappliedWithNewKey(){String key=key();state="REJECTED";service.submit("test-hospital",key,application(),agreement());assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital",Integer.class));state="PENDING";service.submit("test-hospital",key(),application(),agreement());assertEquals(2,db.queryForObject("SELECT COUNT(*) FROM supplier_cooperation_request",Integer.class));}
 @Test void backgroundReconcilesApprovalWithoutBrowserOrLoginContext(){String key=key();service.submit("test-hospital",key,application(),agreement());when(auth.currentUser()).thenReturn(Optional.empty());state="APPROVED";db.update("UPDATE supplier_cooperation_request SET updated_at=DATE_SUB(CURRENT_TIMESTAMP(3),INTERVAL 60 SECOND)");service.reconcile();assertEquals("APPROVED",db.queryForObject("SELECT status FROM supplier_cooperation_request",String.class));assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital",Integer.class));}
 @Test void backgroundCannotGrantAfterOriginalReadPermissionIsRevoked(){String key=key();service.submit("test-hospital",key,application(),agreement());when(auth.currentUser()).thenReturn(Optional.empty());state="APPROVED";db.update("DELETE FROM sys_user_role");db.update("UPDATE supplier_cooperation_request SET updated_at=DATE_SUB(CURRENT_TIMESTAMP(3),INTERVAL 60 SECOND)");service.reconcile();assertEquals("PENDING",db.queryForObject("SELECT status FROM supplier_cooperation_request",String.class));assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital",Integer.class));assertEquals("COOPERATION_RECONCILE_DENIED",db.queryForObject("SELECT last_error FROM supplier_cooperation_request",String.class));}
 @Test void changedLocalEnterpriseIdentityCannotReceiveOldApproval(){String key=key();service.submit("test-hospital",key,application(),agreement());tx.executeWithoutResult(s->identities.save(1,"supplier",1,mapper.valueToTree(Map.of("revision",1,"creditCode","DIFFERENT-TEST-COMPANY"))));state="APPROVED";assertThrows(BusinessException.class,()->service.refresh("test-hospital",key));assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM biz_supplier_hospital",Integer.class));assertEquals("PENDING",db.queryForObject("SELECT status FROM supplier_cooperation_request",String.class));}
 @Test void masterListsOnlyExposeOwnedCompanyAndBoundHospitalAndNeverAllowSupplierToEdit(){
  when(auth.currentUser()).thenReturn(Optional.of(new AuthenticatedUser(1L,"TEST-owner","supplier",Set.of("drugs:read"))));
  var hospitals=mock(com.spd.mcp.api.hospital.HospitalService.class);var suppliers=mock(com.spd.mcp.api.supplier.SupplierService.class);var tenant=new TenantContext(1);
  when(hospitals.findAll()).thenReturn(List.of(new com.spd.mcp.api.hospital.HospitalDto(1L,"TEST-A","本人医院","","","","","active",null),new com.spd.mcp.api.hospital.HospitalDto(2L,"TEST-B","其他医院","","","","","active",null)));
  when(suppliers.findAll()).thenReturn(List.of(new com.spd.mcp.api.supplier.SupplierDto(1L,"TEST-A","本人企业","","","","","active",null),new com.spd.mcp.api.supplier.SupplierDto(2L,"TEST-B","其他企业","","","","","active",null)));
  try(var factory=jakarta.validation.Validation.buildDefaultValidatorFactory()){
   var controller=new MasterDataController(hospitals,suppliers,identities,tenant,auth,db,mapper,factory.getValidator());var company=mapper.valueToTree(controller.suppliers()).path("data");var hospital=mapper.valueToTree(controller.hospitals()).path("data");assertEquals(1,company.size());assertEquals(1,company.get(0).path("id").asLong());assertEquals(1,hospital.size());assertEquals(1,hospital.get(0).path("id").asLong());assertThrows(BusinessException.class,()->controller.targets(2));assertThrows(BusinessException.class,()->controller.createSupplier(mapper.createObjectNode()));
   db.update("INSERT INTO spd_drug_subject_binding VALUES(1,'wrong-company',11,202,1)");db.update("INSERT INTO spd_drug_supplier_mapping VALUES(1,'wrong-company',2,202)");assertThrows(BusinessException.class,controller::suppliers);
  }
 }
 @Test void retryDeniedAfterUnknownOriginalPostDoesNotClaimOriginalWasNeverAccepted(){String key=key();unavailable=true;assertThrows(BusinessException.class,()->service.submit("test-hospital",key,application(),agreement()));failureStatus=403;assertThrows(BusinessException.class,()->service.submit("test-hospital",key,application(),agreement()));assertEquals("RESULT_UNCERTAIN",db.queryForObject("SELECT status FROM supplier_cooperation_request",String.class));}
}
