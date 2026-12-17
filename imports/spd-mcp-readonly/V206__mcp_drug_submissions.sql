-- 写入权限显式开启；已有只读授权保持只读。
ALTER TABLE mcp_external_subject ADD COLUMN can_submit BOOLEAN NOT NULL DEFAULT FALSE;

-- 与待审业务同事务创建的提交来源、幂等结果及状态引用。
CREATE TABLE mcp_drug_submission (
 id VARCHAR(36) PRIMARY KEY,
 client_id VARCHAR(100) NOT NULL,
 cg_tenant_id BIGINT NOT NULL,
 cg_user_id BIGINT NOT NULL,
 supplier_id BIGINT NOT NULL,
 submission_key VARCHAR(100) NOT NULL,
 request_sha256 CHAR(64) NOT NULL,
 pending_id BIGINT NULL,
 revision BIGINT NOT NULL DEFAULT 0,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uk_mcp_submission_key(client_id,cg_tenant_id,cg_user_id,submission_key),
 INDEX ix_mcp_submission_owner(client_id,cg_tenant_id,cg_user_id,created_at)
);
CREATE TABLE mcp_drug_submission_history (
 id BIGINT PRIMARY KEY AUTO_INCREMENT,
 submission_id VARCHAR(36) NOT NULL,
 revision BIGINT NOT NULL,
 action VARCHAR(32) NOT NULL,
 request_sha256 CHAR(64) NOT NULL,
 pending_id BIGINT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uk_mcp_submission_revision(submission_id,revision)
);
