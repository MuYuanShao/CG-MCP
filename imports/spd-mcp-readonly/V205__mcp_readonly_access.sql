-- 服务端客户端配置及受权供应商身份；不插入测试业务数据。
CREATE TABLE mcp_external_client (
 client_id VARCHAR(100) PRIMARY KEY,
 secret_env VARCHAR(100) NOT NULL,
 enabled BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE mcp_external_subject (
 client_id VARCHAR(100) NOT NULL,
 cg_tenant_id BIGINT NOT NULL,
 cg_user_id BIGINT NOT NULL,
 supplier_id BIGINT NOT NULL,
 enabled BOOLEAN NOT NULL DEFAULT FALSE,
 PRIMARY KEY(client_id,cg_tenant_id,cg_user_id)
);
CREATE TABLE mcp_request_nonce (
 client_id VARCHAR(100) NOT NULL,
 nonce VARCHAR(64) NOT NULL,
 signed_at BIGINT NOT NULL,
 PRIMARY KEY(client_id,nonce),
 INDEX ix_mcp_nonce_time(signed_at)
);
