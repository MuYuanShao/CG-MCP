package com.zlspd.trace.integration.mcp;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zlspd.shared.domain.DrugDict;
import com.zlspd.trace.drugcatalog.DrugCatalogService;
import jakarta.validation.Validator;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** 外部资料提交适配；供应商身份与申请人只能来自已验证的写授权。 */
@Service
public class McpDrugSubmissionService {
    private final McpDrugSubmissionRepository repository;
    private final DrugCatalogService catalog;
    private final ObjectMapper mapper;
    private final Validator validator;
    private final org.camunda.bpm.engine.RuntimeService runtime;
    private final org.camunda.bpm.engine.HistoryService workflowHistory;
    public McpDrugSubmissionService(McpDrugSubmissionRepository repository,DrugCatalogService catalog,ObjectMapper mapper,Validator validator,org.camunda.bpm.engine.RuntimeService runtime,org.camunda.bpm.engine.HistoryService workflowHistory){
        this.repository=repository;this.catalog=catalog;this.mapper=mapper;this.validator=validator;this.runtime=runtime;this.workflowHistory=workflowHistory;
    }
    public record Draft(@NotBlank @Size(max=128) String genericName,@Size(max=128) String tradeName,
        @NotBlank @Size(max=64) String specification,@NotBlank @Size(max=128) String manufacturer,
        @Size(max=64) String dosageForm,@Size(max=32) String approvalNo,@Size(max=32) String productCategory,
        @Size(max=32) String purchaseCategory,@Size(max=32) String purchaseUnit,
        @NotNull @DecimalMin("0") @Digits(integer=10,fraction=4) BigDecimal purchasePrice) {}
    public record Resubmission(@NotNull @PositiveOrZero Long expectedRevision,@NotNull @jakarta.validation.Valid Draft draft) {}

    /** 解析字段白名单后先占幂等记录，再调用原新药校验与工作流；失败全部回滚。 */
    @Transactional
    public Map<String,Object> submit(McpWriteAuthorization.Subject subject,byte[] body){
        Draft draft;
        try{draft=mapper.readerFor(Draft.class).with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).readValue(body);}
        catch(Exception exception){throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"资料格式错误或包含不允许提交的字段");}
        if(draft==null||!validator.validate(draft).isEmpty())throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"药品资料必填项或字段格式不正确");
        var claim=repository.claim(subject);
        if(claim.created()){
            var pending=catalog.createExternalDrug(toDrug(draft,subject),subject);
            repository.complete(claim,pending.getId(),subject.bodySha256());
        }
        return repository.get(McpSubmissionOwner.from(subject),claim.id());
    }
    @Transactional(readOnly=true) public Map<String,Object> get(McpSubmissionOwner owner,String id){return withRejectionReason(repository.get(owner,id));}
    @Transactional(readOnly=true) public Map<String,Object> byKey(McpSubmissionOwner owner,String key){return repository.byKey(owner,key);}
    @Transactional(readOnly=true) public Map<String,Object> list(McpSubmissionOwner owner,int page,int size){return repository.list(owner,page,size);}
    @Transactional(readOnly=true) public Map<String,Object> options(){return repository.options();}
    @Transactional(readOnly=true) public Map<String,Object> draft(McpSubmissionOwner owner,String id){return repository.draft(owner,id);}
    @Transactional(readOnly=true) public List<Map<String,Object>> history(McpSubmissionOwner owner,String id){return repository.history(owner,id).stream().map(this::withRejectionReason).toList();}

    /** 仅对已授权且已驳回的待审读取原流程意见，不将内部变量整包返回。 */
    private Map<String,Object> withRejectionReason(Map<String,Object> receipt){
        Map<String,Object> result=new LinkedHashMap<>(receipt);
        if("REJECTED".equals(receipt.get("businessStatus"))&&receipt.get("pendingId") instanceof Number pending){
            var instances=workflowHistory.createHistoricProcessInstanceQuery().processInstanceBusinessKey("DRUG-"+pending.longValue())
                .orderByProcessInstanceStartTime().desc().listPage(0,1);
            if(!instances.isEmpty()){
                var variables=workflowHistory.createHistoricVariableInstanceQuery().processInstanceId(instances.get(0).getId()).variableName("comment").listPage(0,1);
                if(!variables.isEmpty()&&variables.get(0).getValue() instanceof String text)result.put("rejectionReason",text.substring(0,Math.min(text.length(),1000)));
            }
        }
        return result;
    }

    /** 已终止的驳回申请以新待审重新发起；不修改原资料、原流程或原审批结果。 */
    @Transactional
    public Map<String,Object> resubmit(McpWriteAuthorization.Subject subject,String parent,byte[] body){
        Resubmission command;
        try{command=mapper.readerFor(Resubmission.class).with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).readValue(body);}
        catch(Exception exception){throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"重提资料格式无效");}
        if(command==null||!validator.validate(command).isEmpty())throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"重提资料或原版本无效");
        var owner=McpSubmissionOwner.from(subject);var child=repository.claim(subject,parent);
        if(child.created()){
            long oldPending=repository.lockRejected(owner,parent,command.expectedRevision());
            if(runtime.createProcessInstanceQuery().processInstanceBusinessKey("DRUG-"+oldPending).count()>0)
                throw new ResponseStatusException(HttpStatus.CONFLICT,"原审批流程尚未结束，不允许重新申请");
            var pending=catalog.createExternalDrug(toDrug(command.draft(),subject),subject);
            repository.complete(child,pending.getId(),subject.bodySha256());
            repository.linkResubmission(parent,command.expectedRevision(),child,pending.getId(),subject.bodySha256());
        }
        return repository.get(owner,child.id());
    }

    /** 初次提交与重提共用同一外部字段白名单和可信供应商赋值。 */
    private DrugDict toDrug(Draft draft,McpWriteAuthorization.Subject subject){
        DrugDict drug=new DrugDict();drug.setGenericName(draft.genericName());drug.setTradeName(draft.tradeName());
        drug.setSpecification(draft.specification());drug.setManufacturer(draft.manufacturer());drug.setDosageForm(draft.dosageForm());
        drug.setApprovalNo(draft.approvalNo());drug.setProductCategory(draft.productCategory());drug.setPurchaseCategory(draft.purchaseCategory());
        drug.setPurchaseUnit(draft.purchaseUnit());drug.setPurchasePrice(draft.purchasePrice());drug.setSupplierId(subject.supplierId());return drug;
    }
}
