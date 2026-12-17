ALTER TABLE sys_user ADD COLUMN supplier_id BIGINT NULL,
  ADD INDEX idx_user_supplier (tenant_id, supplier_id);
