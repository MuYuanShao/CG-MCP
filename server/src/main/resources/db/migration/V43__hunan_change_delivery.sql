ALTER TABLE drug_source_run ADD COLUMN previous_run_id CHAR(36), ADD COLUMN published_at DATETIME(3);
CREATE TABLE hunan_change_delivery (
 run_id CHAR(36) NOT NULL,tenant_id BIGINT NOT NULL,instance_id VARCHAR(100) NOT NULL,
 api_base_url VARCHAR(500) NOT NULL,client_id VARCHAR(100) NOT NULL,secret_env VARCHAR(100) NOT NULL,
 cursor_key VARCHAR(64) NOT NULL DEFAULT '',complete BOOLEAN NOT NULL DEFAULT FALSE,
 locked_until DATETIME(3),next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),last_error VARCHAR(200),
 PRIMARY KEY(run_id,tenant_id,instance_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
