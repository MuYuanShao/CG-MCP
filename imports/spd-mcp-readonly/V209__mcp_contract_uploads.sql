-- 合同上传与药品资料提交分别授权，旧身份默认不能上传。
ALTER TABLE mcp_external_subject ADD COLUMN can_upload_contract BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE mcp_contract_upload (
 id VARCHAR(36) PRIMARY KEY,
 client_id VARCHAR(100) NOT NULL,
 cg_tenant_id BIGINT NOT NULL,
 cg_user_id BIGINT NOT NULL,
 supplier_id BIGINT NOT NULL,
 drug_id BIGINT NOT NULL,
 upload_key VARCHAR(100) NOT NULL,
 request_sha256 CHAR(64) NOT NULL,
 contract_id BIGINT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uk_mcp_contract_upload(client_id,cg_tenant_id,cg_user_id,upload_key)
);
-- 上传前独立事务登记对象键，覆盖进程退出和外层事务回滚后的清理。
CREATE TABLE mcp_contract_cleanup (
 upload_id VARCHAR(36) PRIMARY KEY,
 bucket_name VARCHAR(128) NOT NULL,
 object_key VARCHAR(512) NOT NULL,
 attempts INT NOT NULL DEFAULT 0,
 last_error VARCHAR(64) NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
