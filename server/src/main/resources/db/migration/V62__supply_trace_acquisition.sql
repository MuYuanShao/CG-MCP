CREATE TABLE spd_supply_trace_task (
  draft_id VARCHAR(36) NOT NULL,
  draft_revision BIGINT NOT NULL,
  supply_id VARCHAR(36) NOT NULL,
  request_key VARCHAR(36) NOT NULL,
  tenant_id BIGINT NOT NULL,
  instance_id VARCHAR(36) NOT NULL,
  supplier_id BIGINT NOT NULL,
  source VARCHAR(32) NOT NULL,
  state VARCHAR(24) NOT NULL,
  platform_reference VARCHAR(128),
  body_json JSON NOT NULL,
  PRIMARY KEY (draft_id,draft_revision),
  UNIQUE KEY uk_trace_supply(supply_id)
);
CREATE TABLE spd_supply_trace_code (
  supply_id VARCHAR(36) NOT NULL,
  sequence_no INT NOT NULL,
  tenant_id BIGINT NOT NULL,
  instance_id VARCHAR(36) NOT NULL,
  issuer VARCHAR(32) NOT NULL,
  trace_code VARCHAR(32) NOT NULL,
  batch_id VARCHAR(80) NOT NULL,
  purchase_item_id VARCHAR(20) NOT NULL,
  drug_id VARCHAR(20) NOT NULL,
  drug_name VARCHAR(255) NOT NULL,
  batch_no VARCHAR(64) NOT NULL,
  PRIMARY KEY(supply_id,sequence_no),
  UNIQUE KEY uk_supply_trace_claim(tenant_id,instance_id,issuer,trace_code)
);
