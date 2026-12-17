package com.zlspd.trace.integration.mcp;

import jakarta.persistence.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Repository;
import org.springframework.web.server.ResponseStatusException;

/** 合同上传幂等与归属技术记录，不返回文件对象键。 */
@Repository
public class McpContractUploadRepository {
    @PersistenceContext private EntityManager em;
    public record Claim(String id,Long contractId,boolean created) {}
    /** 外层上传事务内占号并锁定同一请求；药品目标和元数据也参与冲突判断。 */
    public Claim claim(McpContractUploadAuthorization.Subject subject){
        var owner=subject.owner();String id=UUID.randomUUID().toString();
        int inserted=em.createNativeQuery("INSERT IGNORE INTO mcp_contract_upload(id,client_id,cg_tenant_id,cg_user_id,supplier_id,drug_id,upload_key,request_sha256) VALUES(:id,:client,:tenant,:user,:supplier,:drug,:key,:hash)")
            .setParameter("id",id).setParameter("client",owner.client()).setParameter("tenant",owner.tenant()).setParameter("user",owner.user()).setParameter("supplier",owner.supplier())
            .setParameter("drug",subject.drugId()).setParameter("key",subject.key()).setParameter("hash",subject.fingerprint()).executeUpdate();
        Object[] row=(Object[])em.createNativeQuery("SELECT id,contract_id,request_sha256,supplier_id,drug_id FROM mcp_contract_upload WHERE client_id=:client AND cg_tenant_id=:tenant AND cg_user_id=:user AND upload_key=:key FOR UPDATE")
            .setParameter("client",owner.client()).setParameter("tenant",owner.tenant()).setParameter("user",owner.user()).setParameter("key",subject.key()).getSingleResult();
        if(!subject.fingerprint().equals(row[2])||((Number)row[3]).longValue()!=owner.supplier()||((Number)row[4]).longValue()!=subject.drugId())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"同一上传号的文件、元数据或目标不一致");
        if(inserted==0&&row[1]==null)throw new ResponseStatusException(HttpStatus.CONFLICT,"上传结果待核实，请保留原上传号");
        return new Claim(row[0].toString(),row[1]==null?null:((Number)row[1]).longValue(),inserted==1);
    }
    /** 与合同记录同事务绑定可信供应商，任一步失败回滚所有数据库记录。 */
    public void complete(Claim claim,McpContractUploadAuthorization.Subject subject,long contract){
        var owner=subject.owner();
        em.createNativeQuery("INSERT INTO mcp_contract_owner(contract_id,client_id,cg_tenant_id,supplier_id,cg_user_id) VALUES(:contract,:client,:tenant,:supplier,:user)")
            .setParameter("contract",contract).setParameter("client",owner.client()).setParameter("tenant",owner.tenant()).setParameter("supplier",owner.supplier()).setParameter("user",owner.user()).executeUpdate();
        int updated=em.createNativeQuery("UPDATE mcp_contract_upload SET contract_id=:contract WHERE id=:id AND contract_id IS NULL").setParameter("contract",contract).setParameter("id",claim.id()).executeUpdate();
        if(updated!=1)throw new IllegalStateException("合同上传结果已变化");
    }
    /** 本人上传结果查询与供应商合同列表的授权范围分开。 */
    public Map<String,Object> receipt(McpSubmissionOwner owner,long drug,String key){
        var rows=em.createNativeQuery("SELECT u.id,u.upload_key,u.contract_id,c.file_name,c.file_size,c.expiry_date,c.id FROM mcp_contract_upload u LEFT JOIN drug_contract c ON c.id=u.contract_id WHERE u.client_id=:client AND u.cg_tenant_id=:tenant AND u.cg_user_id=:user AND u.supplier_id=:supplier AND u.drug_id=:drug AND u.upload_key=:key")
            .setParameter("client",owner.client()).setParameter("tenant",owner.tenant()).setParameter("user",owner.user()).setParameter("supplier",owner.supplier()).setParameter("drug",drug).setParameter("key",key).getResultList();
        if(rows.isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"暂未查到本人上传结果");
        Object[] row=(Object[])rows.get(0);String[] fields={"id","uploadKey","contractId","fileName","fileSize","expiryDate"};
        Map<String,Object> result=new LinkedHashMap<>();for(int i=0;i<fields.length;i++)result.put(fields[i],row[i]);
        result.put("accepted",row[2]!=null);result.put("available",row[6]!=null);return result;
    }
}
