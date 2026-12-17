CREATE TABLE drug_inventory_sync (
 id BIGINT AUTO_INCREMENT PRIMARY KEY,
 tenant_id BIGINT NOT NULL, instance_id VARCHAR(36) NOT NULL, supplier_id BIGINT NOT NULL,
 source_key CHAR(64) NOT NULL, user_id BIGINT NOT NULL,
 state VARCHAR(16) NOT NULL, observed_at VARCHAR(40), batch_count INT, changed_count INT,
 message VARCHAR(256), created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX ix_inventory_sync(tenant_id,instance_id,supplier_id,source_key,id)
);
CREATE TABLE drug_inventory_batch (
 id BIGINT AUTO_INCREMENT PRIMARY KEY,
 tenant_id BIGINT NOT NULL, instance_id VARCHAR(36) NOT NULL, supplier_id BIGINT NOT NULL,
 source_key CHAR(64) NOT NULL, batch_key CHAR(64) NOT NULL,
 spd_drug_id BIGINT NOT NULL, drug_code VARCHAR(128),drug_name VARCHAR(512),spec VARCHAR(512),
 manufacturer VARCHAR(512),unit VARCHAR(100),batch_no VARCHAR(255),expiry_date DATE,
 whole_qty BIGINT NOT NULL,split_qty BIGINT NOT NULL,transit_qty BIGINT NOT NULL,
 sync_id BIGINT NOT NULL,
 UNIQUE KEY uk_inventory_batch(tenant_id,instance_id,supplier_id,source_key,batch_key),
 INDEX ix_inventory_drug(tenant_id,instance_id,supplier_id,source_key,spd_drug_id,expiry_date),
 FOREIGN KEY(sync_id) REFERENCES drug_inventory_sync(id)
);
CREATE TABLE drug_inventory_source (
 batch_id BIGINT NOT NULL, item_id BIGINT NOT NULL, receipt_id BIGINT NOT NULL,
 purchase_no VARCHAR(128),supply_no VARCHAR(128),inbound_no VARCHAR(128),
 accepted_qty BIGINT NOT NULL,confirmed_at VARCHAR(50),production_date DATE,
 PRIMARY KEY(batch_id,item_id), FOREIGN KEY(batch_id) REFERENCES drug_inventory_batch(id)
);
CREATE TABLE drug_inventory_flow (
 id BIGINT AUTO_INCREMENT PRIMARY KEY,batch_id BIGINT NOT NULL,sync_id BIGINT NOT NULL,
 kind VARCHAR(20) NOT NULL,whole_delta BIGINT NOT NULL,split_delta BIGINT NOT NULL,transit_delta BIGINT NOT NULL,
 whole_after BIGINT NOT NULL,split_after BIGINT NOT NULL,transit_after BIGINT NOT NULL,
 created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE KEY uk_inventory_flow(batch_id,sync_id),
 FOREIGN KEY(batch_id) REFERENCES drug_inventory_batch(id),
 FOREIGN KEY(sync_id) REFERENCES drug_inventory_sync(id)
);
