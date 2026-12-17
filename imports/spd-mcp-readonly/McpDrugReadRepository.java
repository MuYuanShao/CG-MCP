package com.zlspd.trace.integration.mcp;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.*;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** MCP 专用受权查询，范围条件与分页总数共用同一SQL片段。 */
@Repository
public class McpDrugReadRepository {
    @PersistenceContext private EntityManager em;
    private static final String SCOPE = " FROM drug_dict d WHERE d.deleted=0 AND EXISTS "
        + "(SELECT 1 FROM supplier_drug sd JOIN supplier s ON s.id=sd.supplier_id "
        + "WHERE sd.drug_id=d.id AND sd.supplier_id=:supplier AND sd.status='ACTIVE' "
        + "AND s.enabled=1 AND s.deleted=0)";
    private static final String FIELDS = "SELECT d.id,d.hospital_drug_code,d.generic_name,d.trade_name,"
        + "d.dosage_form,d.specification,d.manufacturer,d.approval_no,d.product_category,d.special_flags,d.enabled,"
        + "(SELECT di.dict_label FROM sys_dict_item di WHERE di.dict_type='PRODUCT_CATEGORY' AND di.dict_code=d.product_category LIMIT 1)";

    /** 只返回绑定客户端及启用名单，失败时不回退到全院查询。 */
    public Optional<Object[]> binding(String client, long tenant, long user) {
        var rows = em.createNativeQuery("SELECT b.supplier_id,c.secret_env FROM mcp_external_subject b "
            + "JOIN mcp_external_client c ON c.client_id=b.client_id JOIN supplier s ON s.id=b.supplier_id "
            + "WHERE b.client_id=:client AND b.cg_tenant_id=:tenant AND b.cg_user_id=:user "
            + "AND b.enabled=1 AND c.enabled=1 AND s.enabled=1 AND s.deleted=0")
            .setParameter("client",client).setParameter("tenant",tenant).setParameter("user",user).getResultList();
        return rows.isEmpty()?Optional.empty():Optional.of((Object[])rows.get(0));
    }

    /** 持久化一次性请求号，数据库唯一键阻止并发重放。 */
    public Optional<Object[]> writeBinding(String client,long tenant,long user) {
        var rows=em.createNativeQuery("SELECT b.supplier_id,c.secret_env FROM mcp_external_subject b "
            + "JOIN mcp_external_client c ON c.client_id=b.client_id JOIN supplier s ON s.id=b.supplier_id "
            + "WHERE b.client_id=:client AND b.cg_tenant_id=:tenant AND b.cg_user_id=:user "
            + "AND b.enabled=1 AND b.can_submit=1 AND c.enabled=1 AND s.enabled=1 AND s.deleted=0")
            .setParameter("client",client).setParameter("tenant",tenant).setParameter("user",user).getResultList();
        return rows.isEmpty()?Optional.empty():Optional.of((Object[])rows.get(0));
    }

    /** 合同上传只认可独立权限，不继承can_submit。 */
    public Optional<Object[]> contractUploadBinding(String client,long tenant,long user){
        var rows=em.createNativeQuery("SELECT b.supplier_id,c.secret_env FROM mcp_external_subject b "
            +"JOIN mcp_external_client c ON c.client_id=b.client_id JOIN supplier s ON s.id=b.supplier_id "
            +"WHERE b.client_id=:client AND b.cg_tenant_id=:tenant AND b.cg_user_id=:user "
            +"AND b.enabled=1 AND b.can_upload_contract=1 AND c.enabled=1 AND s.enabled=1 AND s.deleted=0")
            .setParameter("client",client).setParameter("tenant",tenant).setParameter("user",user).getResultList();
        return rows.isEmpty()?Optional.empty():Optional.of((Object[])rows.get(0));
    }

    /** 持久化一次性请求号，数据库唯一键阻止并发重放。 */
    @Transactional
    public boolean consumeNonce(String client,String nonce,long timestamp) {
        em.createNativeQuery("DELETE FROM mcp_request_nonce WHERE signed_at < :cutoff")
            .setParameter("cutoff",System.currentTimeMillis()/1000-600).executeUpdate();
        return em.createNativeQuery("INSERT IGNORE INTO mcp_request_nonce(client_id,nonce,signed_at) VALUES(:client,:nonce,:ts)")
            .setParameter("client",client).setParameter("nonce",nonce).setParameter("ts",timestamp).executeUpdate()==1;
    }

    /** 批量导出必须额外授权，不继承目录读取、资料提交或合同维护权限。 */
    public boolean canExport(String client,long tenant,long user,long supplier){
        Number count=(Number)em.createNativeQuery("SELECT COUNT(*) FROM mcp_external_subject b JOIN mcp_external_client c ON c.client_id=b.client_id "
            +"JOIN supplier s ON s.id=b.supplier_id WHERE b.client_id=:client AND b.cg_tenant_id=:tenant AND b.cg_user_id=:user "
            +"AND b.supplier_id=:supplier AND b.enabled=1 AND b.can_export=1 AND c.enabled=1 AND s.enabled=1 AND s.deleted=0")
            .setParameter("client",client).setParameter("tenant",tenant).setParameter("user",user).setParameter("supplier",supplier).getSingleResult();
        return count.longValue()==1;
    }

    /** 实时读取本人绑定的能力开关，不返回名单、密钥或其他主体信息。 */
    public Map<String,Boolean> capabilities(String client,long tenant,long user,long supplier){
        var rows=em.createNativeQuery("SELECT b.enabled,b.can_submit,b.can_upload_contract,b.can_export FROM mcp_external_subject b "
            +"JOIN mcp_external_client c ON c.client_id=b.client_id JOIN supplier s ON s.id=b.supplier_id "
            +"WHERE b.client_id=:client AND b.cg_tenant_id=:tenant AND b.cg_user_id=:user AND b.supplier_id=:supplier "
            +"AND b.enabled=1 AND c.enabled=1 AND s.enabled=1 AND s.deleted=0")
            .setParameter("client",client).setParameter("tenant",tenant).setParameter("user",user).setParameter("supplier",supplier).getResultList();
        if(rows.size()!=1)throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN,"当前药品访问绑定不可用");
        Object[] row=(Object[])rows.get(0);
        return Map.of("read",flag(row[0]),"submit",flag(row[1]),"contractUpload",flag(row[2]),"export",flag(row[3]));
    }
    /** JDBC布尔字段可能表示为数字或Boolean，缺失值默认关闭。 */
    private boolean flag(Object value){return Boolean.TRUE.equals(value)||(value instanceof Number number&&number.intValue()==1);}

    /** 药品数据白名单，不返回库存、患者或其他供应商字段。 */
    private Map<String,Object> dto(Object[] row) {
        String[] names={"id","hospitalDrugCode","genericName","tradeName","dosageForm","specification",
            "manufacturer","approvalNo","productCategory","specialFlags","enabled","productCategoryLabel"};
        Map<String,Object> value=new LinkedHashMap<>();
        for(int i=0;i<names.length;i++) value.put(names[i],row[i]);
        return value;
    }

    /** 数据库先限定供应关系，再分页；总数与列表使用相同条件。 */
    @Transactional(readOnly=true)
    public Map<String,Object> list(long supplier,String keyword,String dosageForm,String productCategory,int page,int size) {
        String filter=" AND (:keyword='' OR d.generic_name LIKE :pattern OR d.trade_name LIKE :pattern)"
            + " AND (:dosage='' OR d.dosage_form=:dosage) AND (:category='' OR d.product_category=:category)";
        var query=em.createNativeQuery(FIELDS+SCOPE+filter+" ORDER BY d.id")
            .setParameter("supplier",supplier).setParameter("keyword",keyword).setParameter("pattern","%"+keyword+"%")
            .setParameter("dosage",dosageForm).setParameter("category",productCategory)
            .setFirstResult(page*size).setMaxResults(size);
        List<Map<String,Object>> content=new ArrayList<>();
        for(Object row:query.getResultList()) content.add(dto((Object[])row));
        Number total=(Number)em.createNativeQuery("SELECT COUNT(*)"+SCOPE+filter)
            .setParameter("supplier",supplier).setParameter("keyword",keyword).setParameter("pattern","%"+keyword+"%")
            .setParameter("dosage",dosageForm).setParameter("category",productCategory)
            .getSingleResult();
        return Map.of("content",content,"totalElements",total.longValue(),"number",page,"size",size);
    }

    /** 详情必须重复检查供应关系，不能仅凭目录ID直接读取。 */
    public Optional<Map<String,Object>> detail(long supplier,long id) {
        var rows=em.createNativeQuery(FIELDS+SCOPE+" AND d.id=:id")
            .setParameter("supplier",supplier).setParameter("id",id).getResultList();
        return rows.isEmpty()?Optional.empty():Optional.of(dto((Object[])rows.get(0)));
    }

    /** 筛选项来自授权目录的真实数据库值，不创建另一套药品字典。 */
    @Transactional(readOnly=true)
    public Map<String,Object> metadata(long supplier) {
        Map<String,Object> data=new LinkedHashMap<>();
        for(var field:Map.of("dosageForms","dosage_form","productCategories","product_category").entrySet()) {
            data.put(field.getKey(),em.createNativeQuery("SELECT DISTINCT d."+field.getValue()+SCOPE
                +" AND d."+field.getValue()+" IS NOT NULL AND d."+field.getValue()+"<>'' ORDER BY d."+field.getValue())
                .setParameter("supplier",supplier).getResultList());
        }
        // 保留已停用历史字典的显示名称；筛选仅列出当前供应范围实际存在的类别。
        List<Map<String,Object>> options=new ArrayList<>();
        for(Object value:(List<?>)data.get("productCategories")) {
            String code=value.toString();
            var labels=em.createNativeQuery("SELECT dict_label,status FROM sys_dict_item WHERE dict_type='PRODUCT_CATEGORY' AND dict_code=:code")
                .setParameter("code",code).getResultList();
            Object[] item=labels.isEmpty()?null:(Object[])labels.get(0);
            options.add(Map.of("code",code,"label",item==null?code:item[0],"enabled",item!=null&&"ENABLED".equals(item[1])));
        }
        data.put("productCategoryOptions",options);
        return data;
    }

    /** 编码查询同样下推供应范围，不能通过猜测药品ID读取其他供应商映射。 */
    @Transactional(readOnly=true)
    public List<Map<String,Object>> codeMappings(long supplier,long drugId) {
        var rows=em.createNativeQuery("SELECT cm.id,cm.trace_code,cm.gtin,cm.national_drug_code,"
            + "cm.nmpa_drug_id,cm.insurance_code,cm.non_insurance,cm.status,cm.version FROM code_mapping cm "
            + "WHERE cm.drug_id=:id AND cm.drug_id IN (SELECT d.id"+SCOPE+") ORDER BY cm.id")
            .setParameter("id",drugId).setParameter("supplier",supplier).setMaxResults(201).getResultList();
        // 超过展示上限明确报错，不把截断数据伪装成完整结果。
        if(rows.size()>200)throw new org.springframework.web.server.ResponseStatusException(
            org.springframework.http.HttpStatus.PAYLOAD_TOO_LARGE,"编码映射过多，请在SPD查询完整历史");
        String[] fields={"id","traceCode","gtin","nationalDrugCode","nmpaDrugId","insuranceCode","nonInsurance","status","version"};
        List<Map<String,Object>> result=new ArrayList<>();
        for(Object raw:rows){Object[] row=(Object[])raw;Map<String,Object> item=new LinkedHashMap<>();
            for(int i=0;i<fields.length;i++)item.put(fields[i],row[i]);result.add(item);}
        return result;
    }
}
