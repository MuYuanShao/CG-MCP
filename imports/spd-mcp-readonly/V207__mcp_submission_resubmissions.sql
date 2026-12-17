-- 已驳回资料以新申请重提；不覆盖旧待审及原审批历史。
ALTER TABLE mcp_drug_submission
 ADD COLUMN parent_submission_id VARCHAR(36) NULL,
 ADD COLUMN superseded_by VARCHAR(36) NULL;
CREATE INDEX ix_mcp_submission_parent ON mcp_drug_submission(parent_submission_id);
