-- D03：投递租约使用数据库时间及独立持有者，防止过期执行者推进新租约的游标。
ALTER TABLE hunan_change_delivery ADD COLUMN lease_token CHAR(36) NULL;
CREATE INDEX idx_hunan_delivery_predecessor ON hunan_change_delivery(tenant_id,instance_id,run_id,complete);
