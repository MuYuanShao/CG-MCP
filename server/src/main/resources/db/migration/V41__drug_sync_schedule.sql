-- 技术任务与触发配置，不复制正式药品目录，不自动创建任何用户业务任务。
CREATE TABLE spd_drug_sync_setting (
 tenant_id BIGINT NOT NULL,instance_id VARCHAR(36) NOT NULL,user_id BIGINT NOT NULL,
 default_delay_seconds INT NOT NULL DEFAULT 0,poll_seconds INT NOT NULL DEFAULT 60,
 updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 PRIMARY KEY(tenant_id,instance_id,user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE spd_drug_sync_job (
 id CHAR(36) NOT NULL PRIMARY KEY,tenant_id BIGINT NOT NULL,instance_id VARCHAR(36) NOT NULL,
 user_id BIGINT NOT NULL,supplier_id BIGINT NOT NULL,client_id VARCHAR(100) NOT NULL,api_base_url VARCHAR(500) NOT NULL,
 request_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,draft_json MEDIUMTEXT NOT NULL,
 state VARCHAR(24) NOT NULL DEFAULT 'WAITING',due_at DATETIME(3) NOT NULL,locked_until DATETIME(3),
 receipt_json MEDIUMTEXT,error_code VARCHAR(80),attempt_count INT NOT NULL DEFAULT 0,
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uk_drug_sync_request(tenant_id,instance_id,user_id,request_key),
 KEY idx_drug_sync_due(state,due_at),KEY idx_drug_sync_owner(tenant_id,instance_id,user_id,created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
