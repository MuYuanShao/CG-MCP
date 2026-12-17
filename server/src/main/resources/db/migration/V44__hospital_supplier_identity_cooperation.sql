-- 主数据扩展不回填官方编码，不改写既有医院、供应商和订单。
CREATE TABLE master_identity (
 tenant_id BIGINT NOT NULL, entity_kind VARCHAR(16) NOT NULL, entity_id BIGINT NOT NULL,
 official_code VARCHAR(64) NULL, profile_json JSON NOT NULL, revision BIGINT NOT NULL DEFAULT 1,
 updated_by VARCHAR(50) NOT NULL, updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 PRIMARY KEY(tenant_id,entity_kind,entity_id), UNIQUE KEY uk_master_official(tenant_id,entity_kind,official_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE master_identity_history (
 id BIGINT PRIMARY KEY AUTO_INCREMENT,tenant_id BIGINT NOT NULL,entity_kind VARCHAR(16) NOT NULL,
 entity_id BIGINT NOT NULL,revision BIGINT NOT NULL,profile_json JSON NOT NULL,changed_by VARCHAR(50) NOT NULL,
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),KEY idx_identity_history(tenant_id,entity_kind,entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE supplier_cooperation_request (
 id CHAR(36) PRIMARY KEY,tenant_id BIGINT NOT NULL,user_id BIGINT NOT NULL,local_supplier_id BIGINT NOT NULL,
 hospital_id BIGINT NOT NULL,instance_id VARCHAR(36) NOT NULL,remote_supplier_id BIGINT NOT NULL,
 client_id VARCHAR(100) NOT NULL,api_base_url VARCHAR(500) NOT NULL,submission_key VARCHAR(100) NOT NULL,
 command_json JSON NOT NULL,request_hash CHAR(64) NOT NULL,status VARCHAR(24) NOT NULL DEFAULT 'RESULT_UNCERTAIN',
 receipt_json JSON NULL,last_error VARCHAR(200),created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uk_cooperation_key(tenant_id,user_id,submission_key),KEY idx_cooperation_pair(tenant_id,local_supplier_id,hospital_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
