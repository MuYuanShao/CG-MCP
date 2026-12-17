package com.zlspd.trace.integration.mcp;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** 合同读取必须同时满足可信合同归属和当前药品供应范围。 */
@Repository
@Transactional(readOnly=true)
public class McpDrugContractRepository {
    @PersistenceContext private EntityManager em;
    private static final String SCOPE=" FROM drug_contract c JOIN mcp_contract_owner o ON o.contract_id=c.id "
        + "JOIN drug_dict d ON d.id=c.drug_id WHERE o.client_id=:client AND o.cg_tenant_id=:tenant "
        + "AND o.supplier_id=:supplier AND c.drug_id=:drug AND d.deleted=0 AND EXISTS "
        + "(SELECT 1 FROM supplier_drug sd JOIN supplier s ON s.id=sd.supplier_id "
        + "WHERE sd.drug_id=d.id AND sd.supplier_id=:supplier AND sd.status='ACTIVE' AND s.enabled=1 AND s.deleted=0)";
    private jakarta.persistence.Query query(String sql,McpSubmissionOwner owner,long drug){
        return em.createNativeQuery(sql).setParameter("client",owner.client()).setParameter("tenant",owner.tenant())
            .setParameter("supplier",owner.supplier()).setParameter("drug",drug);
    }
    private Map<String,Object> metadata(Object[] row){
        String[] names={"id","drugId","contractCode","fileName","fileSize","contentType","expiryDate","createdAt"};
        Map<String,Object> result=new LinkedHashMap<>();for(int i=0;i<names.length;i++)result.put(names[i],row[i]);return result;
    }
    /** 元数据白名单不包含文件存储路径、预签名URL或其他供应商名称。 */
    public List<Map<String,Object>> list(McpSubmissionOwner owner,long drug){
        var rows=query("SELECT c.id,c.drug_id,c.contract_code,c.file_name,c.file_size,c.content_type,c.expiry_date,c.created_at"+SCOPE+" ORDER BY c.created_at DESC,c.id DESC",owner,drug)
            .setMaxResults(201).getResultList();
        if(rows.size()>200)throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"合同版本过多，请在SPD查询完整记录");
        List<Map<String,Object>> result=new ArrayList<>();for(Object row:rows)result.add(metadata((Object[])row));return result;
    }
    /** 仅供服务端取流使用，不作为JSON响应返回对象存储键。 */
    public record StoredFile(String fileName,String objectKey,long size) {}
    public StoredFile file(McpSubmissionOwner owner,long drug,long contract){
        var rows=query("SELECT c.file_name,c.file_path,c.file_size"+SCOPE+" AND c.id=:contract",owner,drug).setParameter("contract",contract).getResultList();
        if(rows.isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"合同不存在或未授权");
        Object[] row=(Object[])rows.get(0);if(row[1]==null)throw new ResponseStatusException(HttpStatus.NOT_FOUND,"合同文件不存在");
        long size=row[2]==null?-1:((Number)row[2]).longValue();
        if(size<0||size>20*1024*1024)throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"文件大小未知或超过下载上限");
        return new StoredFile(row[0].toString(),row[1].toString(),size);
    }
}
