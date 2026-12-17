package com.zlspd.trace.integration.mcp;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Repository;
import org.springframework.web.server.ResponseStatusException;

/** 提交技术记录仓储；所有读取均以客户端、租户、用户和供应商共同限定。 */
@Repository
public class McpDrugSubmissionRepository {
    @PersistenceContext private EntityManager em;
    private static final String SCOPE=" s.client_id=:client AND s.cg_tenant_id=:tenant AND s.cg_user_id=:user AND s.supplier_id=:supplier ";
    private jakarta.persistence.Query owned(String sql,McpSubmissionOwner owner){
        return em.createNativeQuery(sql).setParameter("client",owner.client()).setParameter("tenant",owner.tenant())
            .setParameter("user",owner.user()).setParameter("supplier",owner.supplier());
    }
    public record Claim(String id,Long pending,boolean created) {}

    /** 必须由提交服务的外层事务持有，唯一键并发竞争后锁定同一提交行。 */
    @org.springframework.transaction.annotation.Transactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public Claim claim(McpWriteAuthorization.Subject subject){
        return claim(subject,null);
    }
    /** 将重提目标纳入幂等校验，禁止同键跨不同原申请复用。 */
    @org.springframework.transaction.annotation.Transactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public Claim claim(McpWriteAuthorization.Subject subject,String parent){
        String id=UUID.randomUUID().toString();
        int inserted=em.createNativeQuery("INSERT IGNORE INTO mcp_drug_submission(id,client_id,cg_tenant_id,cg_user_id,supplier_id,submission_key,request_sha256,parent_submission_id) VALUES(:id,:client,:tenant,:user,:supplier,:key,:hash,:parent)")
            .setParameter("id",id).setParameter("client",subject.clientId()).setParameter("tenant",subject.tenantId())
            .setParameter("user",subject.userId()).setParameter("supplier",subject.supplierId())
            .setParameter("key",subject.submissionKey()).setParameter("hash",subject.bodySha256()).setParameter("parent",parent).executeUpdate();
        Object[] row=(Object[])em.createNativeQuery("SELECT id,pending_id,request_sha256,supplier_id,parent_submission_id FROM mcp_drug_submission WHERE client_id=:client AND cg_tenant_id=:tenant AND cg_user_id=:user AND submission_key=:key FOR UPDATE")
            .setParameter("client",subject.clientId()).setParameter("tenant",subject.tenantId()).setParameter("user",subject.userId()).setParameter("key",subject.submissionKey()).getSingleResult();
        if(!subject.bodySha256().equals(row[2])||((Number)row[3]).longValue()!=subject.supplierId()||!Objects.equals(parent,row[4]))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"同一提交号的内容或身份不一致");
        if(inserted==0&&row[1]==null)throw new ResponseStatusException(HttpStatus.CONFLICT,"提交结果尚待核实，请使用原提交号查询");
        return new Claim(row[0].toString(),row[1]==null?null:((Number)row[1]).longValue(),inserted==1);
    }

    /** 与待审创建同事务记录远程引用，绝不将受理记录显示成已准入。 */
    @org.springframework.transaction.annotation.Transactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public void complete(Claim claim,long pending,String hash){
        int changed=em.createNativeQuery("UPDATE mcp_drug_submission SET pending_id=:pending WHERE id=:id AND pending_id IS NULL")
            .setParameter("pending",pending).setParameter("id",claim.id()).executeUpdate();
        if(changed!=1)throw new IllegalStateException("提交引用已变化");
        em.createNativeQuery("INSERT INTO mcp_drug_submission_history(submission_id,revision,action,request_sha256,pending_id) VALUES(:id,0,'SUBMITTED',:hash,:pending)")
            .setParameter("id",claim.id()).setParameter("hash",hash).setParameter("pending",pending).executeUpdate();
    }

    private Map<String,Object> receipt(Object[] row){
        String[] fields={"id","submissionKey","pendingId","revision","createdAt","genericName","businessStatus","formalDrugId","parentSubmissionId","supersededBy"};
        Map<String,Object> result=new LinkedHashMap<>();
        for(int i=0;i<fields.length;i++)result.put(fields[i],row[i]);
        result.put("accepted",row[2]!=null);return result;
    }
    private static final String FIELDS="SELECT s.id,s.submission_key,s.pending_id,s.revision,s.created_at,p.generic_name,p.status,p.formal_drug_id,s.parent_submission_id,s.superseded_by FROM mcp_drug_submission s LEFT JOIN drug_dict_pending p ON p.id=s.pending_id WHERE ";
    public Map<String,Object> get(McpSubmissionOwner owner,String id){
        var rows=owned(FIELDS+SCOPE+" AND s.id=:id",owner).setParameter("id",id).getResultList();
        if(rows.isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"提交不存在或未授权");
        return receipt((Object[])rows.get(0));
    }
    public Map<String,Object> byKey(McpSubmissionOwner owner,String key){
        var rows=owned(FIELDS+SCOPE+" AND s.submission_key=:key",owner).setParameter("key",key).getResultList();
        if(rows.isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"尚未查到该提交号");
        return receipt((Object[])rows.get(0));
    }
    public Map<String,Object> list(McpSubmissionOwner owner,int page,int size){
        List<Map<String,Object>> records=new ArrayList<>();
        for(Object row:owned(FIELDS+SCOPE+" ORDER BY s.created_at DESC,s.id DESC",owner).setFirstResult(page*size).setMaxResults(size).getResultList())records.add(receipt((Object[])row));
        long total=((Number)owned("SELECT COUNT(*) FROM mcp_drug_submission s WHERE "+SCOPE,owner).getSingleResult()).longValue();
        return Map.of("content",records,"totalElements",total,"number",page,"size",size);
    }
    /** 可提交选项来自启用字典，不使用供应目录的历史distinct值。 */
    public Map<String,Object> options(){
        List<Map<String,Object>> categories=new ArrayList<>();
        for(Object raw:em.createNativeQuery("SELECT dict_code,dict_label FROM sys_dict_item WHERE dict_type='PRODUCT_CATEGORY' AND status='ENABLED' ORDER BY sort_order,id").getResultList()){
            Object[] row=(Object[])raw;categories.add(Map.of("code",row[0],"label",row[1]));
        }
        return Map.of("productCategories",categories);
    }

    /** 锁定本人原申请并检查版本，不以供应商相同代替本人归属。 */
    @org.springframework.transaction.annotation.Transactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public long lockRejected(McpSubmissionOwner owner,String id,long expectedRevision){
        var rows=owned("SELECT s.revision,s.superseded_by,s.pending_id,p.status,p.formal_drug_id FROM mcp_drug_submission s JOIN drug_dict_pending p ON p.id=s.pending_id WHERE "+SCOPE+" AND s.id=:id FOR UPDATE",owner)
            .setParameter("id",id).getResultList();
        if(rows.isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"提交不存在或未授权");
        Object[] row=(Object[])rows.get(0);
        if(((Number)row[0]).longValue()!=expectedRevision||row[1]!=null||!"REJECTED".equals(row[3])||row[4]!=null)
            throw new ResponseStatusException(HttpStatus.CONFLICT,"申请状态或版本已变化，只有已驳回且未重提的资料可重新申请");
        return ((Number)row[2]).longValue();
    }

    /** 保存前后申请关联及历史，旧待审记录永不覆盖。 */
    @org.springframework.transaction.annotation.Transactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    public void linkResubmission(String parent,long revision,Claim child,long pending,String hash){
        int changed=em.createNativeQuery("UPDATE mcp_drug_submission SET superseded_by=:child,revision=revision+1 WHERE id=:parent AND revision=:revision AND superseded_by IS NULL")
            .setParameter("child",child.id()).setParameter("parent",parent).setParameter("revision",revision).executeUpdate();
        if(changed!=1)throw new ResponseStatusException(HttpStatus.CONFLICT,"原申请已被重新提交");
        em.createNativeQuery("INSERT INTO mcp_drug_submission_history(submission_id,revision,action,request_sha256,pending_id) VALUES(:id,:revision,'RESUBMITTED',:hash,:pending)")
            .setParameter("id",parent).setParameter("revision",revision+1).setParameter("hash",hash).setParameter("pending",pending).executeUpdate();
    }

    /** 原资料来自原待审白名单字段，供编辑草稿，不返回院方内部字段。 */
    public Map<String,Object> draft(McpSubmissionOwner owner,String id){
        var receipt=get(owner,id);
        var rows=owned("SELECT p.generic_name,p.trade_name,p.specification,p.manufacturer,p.dosage_form,p.approval_no,p.product_category,p.purchase_category,p.purchase_unit,p.purchase_price FROM mcp_drug_submission s JOIN drug_dict_pending p ON p.id=s.pending_id WHERE "+SCOPE+" AND s.id=:id",owner).setParameter("id",id).getResultList();
        if(rows.isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"原资料不存在");
        String[] fields={"genericName","tradeName","specification","manufacturer","dosageForm","approvalNo","productCategory","purchaseCategory","purchaseUnit","purchasePrice"};
        Map<String,Object> draft=new LinkedHashMap<>();Object[] row=(Object[])rows.get(0);
        for(int i=0;i<fields.length;i++)draft.put(fields[i],row[i]);
        Map<String,Object> result=new LinkedHashMap<>();result.put("receipt",receipt);result.put("draft",draft);return result;
    }

    /** 历史保留各次待审及业务状态引用，按本人根申请授权后读取。 */
    public List<Map<String,Object>> history(McpSubmissionOwner owner,String id){
        get(owner,id);
        List<Map<String,Object>> result=new ArrayList<>();
        for(Object raw:em.createNativeQuery("SELECT h.revision,h.action,h.created_at,h.pending_id,p.generic_name,p.status,p.formal_drug_id FROM mcp_drug_submission_history h LEFT JOIN drug_dict_pending p ON p.id=h.pending_id WHERE h.submission_id=:id ORDER BY h.revision")
            .setParameter("id",id).setMaxResults(201).getResultList()){
            Object[] row=(Object[])raw;Map<String,Object> item=new LinkedHashMap<>();
            String[] fields={"revision","action","createdAt","pendingId","genericName","businessStatus","formalDrugId"};
            for(int i=0;i<fields.length;i++)item.put(fields[i],row[i]);result.add(item);
        }
        if(result.size()>200)throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"历史记录超过展示上限");
        return result;
    }
}
