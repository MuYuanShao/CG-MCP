package com.spd.mcp.api.drugremote;
import com.spd.mcp.api.common.BusinessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
/** 多医院接入仍保持一个账号只代表一家企业，不把远端数字ID当作企业身份。 */
@Service public class SupplierIdentityGuard {
 private final JdbcTemplate db;
 public SupplierIdentityGuard(JdbcTemplate db){this.db=db;}
 public void requireCompany(long tenant,long user,long localSupplier){
  var others=db.queryForList("""
   SELECT DISTINCT m.local_supplier_id FROM spd_drug_subject_binding b JOIN spd_drug_supplier_mapping m
    ON m.tenant_id=b.tenant_id AND m.instance_id=b.instance_id AND m.remote_supplier_id=b.supplier_id
   WHERE b.tenant_id=? AND b.user_id=? AND b.enabled=1 AND m.local_supplier_id<>?
   """,Long.class,tenant,user,localSupplier);
  if(!others.isEmpty())throw new BusinessException("SUPPLIER_ACCOUNT_CONFLICT","该账号已代表另一家供应商，请核对跨医院企业映射；一个账号只能代表一家企业",HttpStatus.CONFLICT);
 }
}
