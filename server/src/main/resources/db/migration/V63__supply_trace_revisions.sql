-- 全量供货沿用草稿 ID。预校验未通过的旧版本保留凭证，不能阻止新版本接码。
ALTER TABLE spd_supply_trace_code ADD COLUMN draft_revision BIGINT NULL;

UPDATE spd_supply_trace_code c JOIN spd_supply_trace_task t ON t.supply_id=c.supply_id
SET c.draft_revision=t.draft_revision;

ALTER TABLE spd_supply_trace_code
  MODIFY draft_revision BIGINT NOT NULL,
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (supply_id,draft_revision,sequence_no);

-- 不同版本可分别预校验，但同一正式供货单只允许一份提交成功的接码任务。
ALTER TABLE spd_supply_trace_task
  DROP INDEX uk_trace_supply,
  ADD UNIQUE KEY uk_trace_supply_revision (supply_id,draft_revision),
  ADD COLUMN submitted_supply_id VARCHAR(36)
    GENERATED ALWAYS AS (CASE WHEN state='SUBMITTED' THEN supply_id ELSE NULL END) STORED,
  ADD UNIQUE KEY uk_trace_submitted_supply (submitted_supply_id);
