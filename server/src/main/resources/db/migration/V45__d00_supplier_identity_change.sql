-- 跨院身份变更协调记录；不回填或变更既有主档、账号、合作关系。
CREATE TABLE supplier_identity_change(
 id CHAR(36) PRIMARY KEY,tenant_id BIGINT NOT NULL,supplier_id BIGINT NOT NULL,user_id BIGINT NOT NULL,created_by VARCHAR(50) NOT NULL,
 request_key VARCHAR(100) NOT NULL,request_json LONGTEXT NOT NULL,before_json JSON NOT NULL,after_json JSON NOT NULL,membership_json JSON NOT NULL,
 phase VARCHAR(24) NOT NULL DEFAULT 'DISCOVERING',closing_status VARCHAR(24),last_error VARCHAR(500),blocked BOOLEAN NOT NULL DEFAULT FALSE,
 lease_token CHAR(36),lease_until DATETIME(3),created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 pending_supplier BIGINT GENERATED ALWAYS AS(CASE WHEN phase IN ('DISCOVERING','VOTING','APPLYING','REJECTING') THEN supplier_id ELSE NULL END) STORED,
 UNIQUE KEY uk_identity_key(tenant_id,user_id,request_key),UNIQUE KEY uk_identity_company(tenant_id,pending_supplier),KEY idx_identity_queue(phase,updated_at)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE supplier_identity_change_target(
 id CHAR(36) PRIMARY KEY,request_id CHAR(36) NOT NULL,hospital_id BIGINT NOT NULL,hospital_name VARCHAR(200) NOT NULL,instance_id VARCHAR(36) NOT NULL,
 remote_supplier_id BIGINT NOT NULL,client_id VARCHAR(100) NOT NULL,api_base_url VARCHAR(500) NOT NULL,request_key CHAR(36) NOT NULL,
 hospital_json JSON NOT NULL,command_json LONGTEXT,body_hash CHAR(64),receipt_json JSON,
 state VARCHAR(24) NOT NULL DEFAULT 'PREFLIGHT',resume_state VARCHAR(24),last_error VARCHAR(500),
 updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uk_identity_hospital(request_id,hospital_id),KEY idx_identity_target(request_id,state)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE supplier_identity_change_event(
 id BIGINT PRIMARY KEY AUTO_INCREMENT,request_id CHAR(36) NOT NULL,action VARCHAR(40) NOT NULL,actor VARCHAR(50) NOT NULL,detail VARCHAR(500),
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),KEY idx_identity_event(request_id,id)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
