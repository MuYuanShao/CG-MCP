CREATE TABLE spd_drug_license_snapshot (
    tenant_id BIGINT NOT NULL,
    instance_id VARCHAR(36) NOT NULL,
    user_id BIGINT NOT NULL,
    supplier_id BIGINT NOT NULL,
    drug_id BIGINT NOT NULL,
    source_key CHAR(64) NOT NULL,
    payload JSON NOT NULL,
    synced_at DATETIME(6) NOT NULL,
    PRIMARY KEY (tenant_id, instance_id, user_id, supplier_id, drug_id, source_key)
);
