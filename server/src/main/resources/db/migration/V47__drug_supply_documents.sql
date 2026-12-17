-- D07：供货草稿/树/原文投递均为真实业务数据；不植入药品、订单或供货样本。
CREATE TABLE spd_drug_supply_root (
 id BIGINT PRIMARY KEY AUTO_INCREMENT,root_uuid CHAR(36) NOT NULL,tenant_id BIGINT NOT NULL,
 instance_id VARCHAR(36) NOT NULL,supplier_id BIGINT NOT NULL,purchase_id VARCHAR(20) NOT NULL,
 client_id VARCHAR(100) NOT NULL,api_base_url VARCHAR(500) NOT NULL,snapshot_json LONGTEXT NOT NULL,
 created_by BIGINT NOT NULL,created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uk_supply_root_uuid(root_uuid),UNIQUE KEY uk_supply_purchase(tenant_id,instance_id,supplier_id,purchase_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE spd_drug_supply_node (
 id CHAR(36) PRIMARY KEY,root_id BIGINT NOT NULL,parent_id CHAR(36),node_path VARCHAR(64) NOT NULL,
 supply_number VARCHAR(80) NOT NULL,depth INT NOT NULL,revision BIGINT NOT NULL DEFAULT 1,
 document_state VARCHAR(24) NOT NULL DEFAULT 'DRAFT',scope_json JSON NOT NULL,lines_json JSON NOT NULL,
 header_json JSON NOT NULL,request_key CHAR(36),body_json LONGTEXT,body_hash CHAR(64),receipt_json JSON,
 submitted_by BIGINT,submitted_at DATETIME(3),last_error VARCHAR(500),
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 UNIQUE KEY uk_supply_path(root_id,node_path),KEY idx_supply_nodes(root_id,created_at),
 CONSTRAINT fk_supply_node_root FOREIGN KEY(root_id) REFERENCES spd_drug_supply_root(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE spd_drug_supply_outbox (
 node_id CHAR(36) PRIMARY KEY,actor_id BIGINT NOT NULL,state VARCHAR(20) NOT NULL DEFAULT 'PENDING',
 attempt_count INT NOT NULL DEFAULT 0,next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 lease_token CHAR(36),lease_until DATETIME(3),last_error VARCHAR(500),
 updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
 KEY idx_supply_outbox(state,next_attempt_at,lease_until),CONSTRAINT fk_supply_outbox_node FOREIGN KEY(node_id) REFERENCES spd_drug_supply_node(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE spd_drug_supply_history (
 id BIGINT PRIMARY KEY AUTO_INCREMENT,root_id BIGINT NOT NULL,node_id CHAR(36) NOT NULL,actor_id BIGINT NOT NULL,
 action VARCHAR(32) NOT NULL,detail_json JSON NOT NULL,created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 KEY idx_supply_history(root_id,id),CONSTRAINT fk_supply_history_root FOREIGN KEY(root_id) REFERENCES spd_drug_supply_root(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
