-- 按原 CG 持久保存通过校验的院方结果，重启及临时断连后可继续核实。
CREATE TABLE spd_drug_supply_inbound_sync (
    root_id BIGINT NOT NULL PRIMARY KEY,
    snapshot_json JSON NULL,
    closed BOOLEAN NOT NULL DEFAULT FALSE,
    checked_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_supply_inbound_sync_due (closed, checked_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
