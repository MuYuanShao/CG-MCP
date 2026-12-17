-- 明确归属后才开放外部合同读取；不按名称推测历史合同所属供应商。
CREATE TABLE mcp_contract_owner (
 contract_id BIGINT PRIMARY KEY,
 client_id VARCHAR(100) NOT NULL,
 cg_tenant_id BIGINT NOT NULL,
 supplier_id BIGINT NOT NULL,
 cg_user_id BIGINT NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX ix_mcp_contract_supplier(client_id,cg_tenant_id,supplier_id)
);
