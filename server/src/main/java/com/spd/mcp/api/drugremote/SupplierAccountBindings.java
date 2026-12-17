package com.spd.mcp.api.drugremote;

import org.springframework.jdbc.core.JdbcTemplate;

/** Inherit missing instance bindings from the account's MCP supplier. */
public final class SupplierAccountBindings {
    private SupplierAccountBindings() {}

    public static void inherit(JdbcTemplate db,long tenant,long supplier,String instance,Long user) {
        db.update("""
            INSERT IGNORE INTO spd_drug_subject_binding (tenant_id,instance_id,user_id,supplier_id,enabled)
            SELECT u.tenant_id,m.instance_id,u.id,m.remote_supplier_id,1
            FROM sys_user u
            JOIN spd_drug_supplier_mapping m ON m.tenant_id=u.tenant_id AND m.local_supplier_id=u.supplier_id
            JOIN biz_supplier s ON s.tenant_id=m.tenant_id AND s.id=m.local_supplier_id AND s.deleted=0
            JOIN spd_instance i ON i.tenant_id=m.tenant_id AND i.id=m.instance_id
            JOIN spd_drug_hospital_mapping hm ON hm.tenant_id=m.tenant_id AND hm.instance_id=m.instance_id
            WHERE u.status=1 AND u.deleted=0
            AND NOT EXISTS (
             SELECT 1 FROM spd_drug_subject_binding existing
             JOIN spd_drug_supplier_mapping old ON old.tenant_id=existing.tenant_id
              AND old.instance_id=existing.instance_id AND old.remote_supplier_id=existing.supplier_id
             WHERE existing.tenant_id=u.tenant_id AND existing.user_id=u.id AND existing.enabled=1
               AND old.local_supplier_id<>u.supplier_id
            )
            AND u.tenant_id=? AND u.supplier_id=?
            AND (? IS NULL OR m.instance_id=?) AND (? IS NULL OR u.id=?)
            """,tenant,supplier,instance,instance,user,user);
    }
}
