ALTER TABLE spd_drug_sync_job
    ADD COLUMN consecutive_failures INT NOT NULL DEFAULT 0;
