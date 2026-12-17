-- 仅保存远程接入技术配置和身份绑定，不复制药品业务数据。
CREATE TABLE spd_drug_access_config (
  tenant_id BIGINT NOT NULL,
  instance_id VARCHAR(36) NOT NULL,
  api_base_url VARCHAR(500) NOT NULL,
  client_id VARCHAR(100) NOT NULL,
  secret_env VARCHAR(100) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (tenant_id, instance_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO sys_permission(id,permission_code,permission_name,resource_type)
SELECT next_id,'drugs:read','药品只读查询','ACTION' FROM sys_id_sequence WHERE table_name='sys_permission';
UPDATE sys_id_sequence SET next_id=next_id+1 WHERE table_name='sys_permission';
INSERT IGNORE INTO sys_role_permission(role_id,permission_id)
SELECT r.id,p.id FROM sys_role r JOIN sys_permission p ON p.permission_code='drugs:read'
WHERE r.deleted=0 AND r.role_code IN ('admin','SPD_ADMIN','drug_reader');

CREATE TABLE spd_drug_subject_binding (
  tenant_id BIGINT NOT NULL,
  instance_id VARCHAR(36) NOT NULL,
  user_id BIGINT NOT NULL,
  supplier_id BIGINT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (tenant_id, instance_id, user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
