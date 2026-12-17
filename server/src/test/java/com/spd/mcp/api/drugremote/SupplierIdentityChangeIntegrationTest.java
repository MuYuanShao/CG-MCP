package com.spd.mcp.api.drugremote;

import com.fasterxml.jackson.databind.*;
import com.spd.mcp.api.common.BusinessException;
import com.spd.mcp.api.tenant.TenantContext;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

/** 独立MySQL数据样本，模拟院方回执；跨院协调使用真实SQL和事务，不启动共享服务。 */
@EnabledIfEnvironmentVariable(named="MCP_MASTER_TEST_DB",matches="mcp_master_[a-f0-9]{8}")
class SupplierIdentityChangeIntegrationTest {
 MasterCooperationIntegrationTest f;SupplierIdentityChangeService service;DrugSubmissionTransport transport;
 Map<String,JsonNode> commands;Map<String,String> votes;List<String> posts;boolean failAfterSubmit,failApply;
 @BeforeEach void setup()throws Exception{
  f=new MasterCooperationIntegrationTest();f.setup();f.mapper.findAndRegisterModules();commands=new HashMap<>();votes=new HashMap<>();posts=new ArrayList<>();
  f.db.update("INSERT INTO spd_instance VALUES('second-hospital',1,1)");
  f.db.update("INSERT INTO spd_drug_access_config VALUES(1,'second-hospital',?,'TEST-client','TEST_SECRET',1)",f.base);
  f.db.update("INSERT INTO spd_drug_subject_binding VALUES(1,'second-hospital',11,202,1)");
  f.db.update("INSERT INTO spd_drug_hospital_mapping VALUES(1,'second-hospital',2)");
  f.db.update("INSERT INTO spd_drug_supplier_mapping VALUES(1,'second-hospital',1,202)");
  f.db.update("INSERT INTO biz_supplier_hospital VALUES(1,1,1),(1,1,2)");
  f.tx.executeWithoutResult(s->{f.identities.save(1,"supplier",1,f.mapper.valueToTree(Map.of("revision",1,"creditCode","TEST-ONLY-SUPPLIER","testInstitution",true,"legalPerson","原测试法人")));f.identities.save(1,"hospital",2,f.mapper.valueToTree(Map.of("revision",0,"testInstitution",true)));});
  transport=mock(DrugSubmissionTransport.class);
  when(transport.cooperationScope(anyString(),eq(true))).thenAnswer(a->scope(a.getArgument(0)));
  when(transport.scheduledCooperation(any(),anyString(),nullable(String.class),nullable(JsonNode.class))).thenAnswer(a->{
   DrugOperationJournal.Scope scope=a.getArgument(0);String instance=scope.instance(),path=a.getArgument(1),key=a.getArgument(2);JsonNode body=a.getArgument(3);
   if(path.equals("/state"))return f.mapper.valueToTree(Map.of("canPurchase",true,"effectiveLabel","有效合作"));
   if(path.equals("/supplier-identity"))return f.mapper.valueToTree(Map.of("name","院方原测试名称","legalPerson","原测试法人","creditCode","TEST-ONLY-SUPPLIER"));
   if(path.equals("/identity-changes")){commands.put(instance,body.deepCopy());posts.add(instance+":"+key+":"+body);if(failAfterSubmit)throw new BusinessException("UNAVAILABLE","响应丢失",HttpStatus.SERVICE_UNAVAILABLE);return receipt(scope,key,"PENDING");}
   if(path.endsWith("/cancel"))return f.mapper.valueToTree(Map.of("accepted",true,"status","CANCELLED","submissionKey",key,"supplierId",scope.supplier(),"originalHash",body.path("originalHash").asText()));
   if(path.endsWith("/apply")){if(failApply)throw new BusinessException("UNAVAILABLE","生效响应待核实",HttpStatus.SERVICE_UNAVAILABLE);posts.add("apply:"+instance);return receipt(scope,key,"APPLIED");}
   return receipt(scope,path.substring(path.lastIndexOf('/')+1),votes.getOrDefault(instance,"PENDING"));
  });
  var tenant=mock(TenantContext.class);when(tenant.currentTenantId()).thenReturn(1L);
  service=new SupplierIdentityChangeService(f.db,f.mapper,transport,f.identities,tenant,f.auth,new DataSourceTransactionManager(f.db.getDataSource()));
 }
 @AfterEach void stop(){if(f!=null)f.stop();}
 DrugOperationJournal.Scope scope(String instance){return new DrugOperationJournal.Scope(1,instance,11,instance.equals("test-hospital")?101:202,"TEST-client",f.base);}
 JsonNode receipt(DrugOperationJournal.Scope scope,String key,String status){var value=f.mapper.createObjectNode().put("accepted",true).put("submissionKey",key).put("supplierId",scope.supplier()).put("status",status);value.set("command",commands.get(scope.instance()));value.set("currentIdentity",f.mapper.valueToTree(Map.of("name","仅供测试的新企业名称","legalPerson","新测试法人","creditCode","TEST-ONLY-SUPPLIER")));return value;}
 SupplierIdentityChangeService.Application proposal(){return new SupplierIdentityChangeService.Application("仅供测试的新企业名称","新测试法人","仅供独立库测试的企业身份变更申请说明",2);}
 String create(){return f.mapper.valueToTree(service.submit(1,UUID.randomUUID().toString(),proposal())).path("id").asText();}
 String phase(String id){return f.db.queryForObject("SELECT phase FROM supplier_identity_change WHERE id=?",String.class,id);}
 void ticks(String id,int n){for(int i=0;i<n;i++)service.advance(id);}
 void assertOld(){assertEquals("仅供测试供应商",f.db.queryForObject("SELECT supplier_name FROM biz_supplier WHERE id=1",String.class));assertEquals("原测试法人",f.identities.read(1,"supplier",1).path("legalPerson").asText());}
 @Test void formalSupplierWithValidCreditCodeCanApplyWithoutMasterVerification(){
  f.tx.executeWithoutResult(s->f.identities.save(1,"supplier",1,f.mapper.valueToTree(Map.of(
    "revision",2,"creditCode","914301000000000000","legalPerson","原测试法人"))));
  var application=new SupplierIdentityChangeService.Application(proposal().name(),proposal().legalPerson(),proposal().reason(),3);
  String id=f.mapper.valueToTree(service.submit(1,UUID.randomUUID().toString(),application)).path("id").asText();
  assertEquals("DISCOVERING",phase(id));
 }
 @Test void bothHospitalsReceiveBeforeEitherApprovesAndMasterWaitsForAll(){
  String id=create();ticks(id,4);assertEquals(2,commands.size());assertEquals("VOTING",phase(id));assertOld();votes.put("test-hospital","APPROVED");ticks(id,4);assertOld();assertTrue(posts.stream().noneMatch(p->p.startsWith("apply:")));
  votes.put("second-hospital","APPROVED");ticks(id,8);assertEquals("APPLIED",phase(id));assertEquals("仅供测试的新企业名称",f.db.queryForObject("SELECT supplier_name FROM biz_supplier WHERE id=1",String.class));assertEquals("新测试法人",f.identities.read(1,"supplier",1).path("legalPerson").asText());assertEquals(3,f.identities.read(1,"supplier",1).path("revision").asInt());assertEquals(2,posts.stream().filter(p->p.startsWith("apply:")).count());
 }
 @Test void rejectionCancelsOtherVotesWithoutChangingMasterOrApplyingAnyHospital(){String id=create();ticks(id,4);votes.put("test-hospital","APPROVED");votes.put("second-hospital","REJECTED");ticks(id,9);assertEquals("REJECTED",phase(id));assertOld();assertTrue(posts.stream().noneMatch(p->p.startsWith("apply:")));}
 @Test void unknownPostIsQueriedByOriginalKeyAndNotAutomaticallyResent(){String id=create();ticks(id,2);failAfterSubmit=true;ticks(id,1);assertEquals(1,posts.size());assertOld();ticks(id,3);assertEquals(1,posts.size());failAfterSubmit=false;service.retry(1,id);ticks(id,6);assertEquals(3,posts.size());assertEquals(2,posts.stream().filter(p->p.equals(posts.get(0))).count());assertOld();}
 @Test void cancellationOfUnknownPostUsesOriginalHashAndDoesNotSendOtherUnsentRequests(){String id=create();ticks(id,2);failAfterSubmit=true;ticks(id,1);service.cancel(1,id,"申请人核查后撤回本次独立库身份变更测试");ticks(id,5);assertEquals("CANCELLED",phase(id));assertEquals(1,posts.size());assertOld();}
 @Test void partialApplyCanResumeButNeverUpdatesMcpEarly(){String id=create();ticks(id,4);votes.put("test-hospital","APPROVED");votes.put("second-hospital","APPROVED");ticks(id,2);assertEquals("APPLYING",phase(id));failApply=true;ticks(id,1);assertOld();assertThrows(BusinessException.class,()->service.cancel(1,id,"不能撤销已进入跨院生效阶段的申请测试"));failApply=false;service.retry(1,id);ticks(id,5);assertEquals("APPLIED",phase(id));}
 @Test void revokedCurrentPermissionAndAnotherCompanyCannotCreateOrRead(){f.db.update("DELETE FROM sys_role_permission WHERE permission_id=2");assertThrows(BusinessException.class,this::create);when(f.auth.currentUser()).thenReturn(Optional.of(new com.spd.mcp.api.auth.AuthenticatedUser(1L,"TEST-owner","supplier",Set.of("drugs:read"))));assertThrows(BusinessException.class,()->service.options(2));assertEquals(0,f.db.queryForObject("SELECT COUNT(*) FROM supplier_identity_change",Integer.class));}
 @Test void sameKeyIsImmutableAndCooperationMembershipCannotGrowDuringApproval(){String key=UUID.randomUUID().toString();String id=f.mapper.valueToTree(service.submit(1,key,proposal())).path("id").asText();assertEquals(id,f.mapper.valueToTree(service.submit(1,key,proposal())).path("id").asText());assertThrows(BusinessException.class,()->service.submit(1,key,new SupplierIdentityChangeService.Application("其他测试名称","新测试法人",proposal().reason(),2)));assertThrows(BusinessException.class,()->f.service.submit("test-hospital",UUID.randomUUID().toString(),f.application(),f.agreement()));assertOld();}
 @Test void changedOriginalMasterIsNotOverwrittenByOldApprovals(){String id=create();ticks(id,4);f.db.update("UPDATE biz_supplier SET supplier_name='人工核实后的其他测试企业' WHERE id=1");votes.put("test-hospital","APPROVED");votes.put("second-hospital","APPROVED");ticks(id,8);assertEquals("CONFLICT",phase(id));assertEquals("人工核实后的其他测试企业",f.db.queryForObject("SELECT supplier_name FROM biz_supplier WHERE id=1",String.class));}
}
