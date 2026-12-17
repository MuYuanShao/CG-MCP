ALTER TABLE spd_drug_supply_inbound_sync
    ADD COLUMN failure_count INT NOT NULL DEFAULT 0,
    ADD COLUMN first_failed_at DATETIME(3) NULL,
    ADD COLUMN last_failure_code VARCHAR(40) NULL,
    ADD COLUMN next_attempt_at DATETIME(3) NULL,
    ADD COLUMN last_success_at DATETIME(3) NULL;
