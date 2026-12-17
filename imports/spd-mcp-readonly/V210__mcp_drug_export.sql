-- 药品目录批量导出独立授权，现有查询和提交身份不自动获得。
ALTER TABLE mcp_external_subject ADD COLUMN can_export BOOLEAN NOT NULL DEFAULT FALSE;
