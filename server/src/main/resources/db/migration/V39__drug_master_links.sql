-- 仅记录经管理员确认的跨系统身份，不推测编码、不授予药品或用户权限。
CREATE TABLE spd_drug_hospital_mapping (
  tenant_id BIGINT NOT NULL,
  instance_id VARCHAR(36) NOT NULL,
  hospital_id BIGINT NOT NULL,
  created_by VARCHAR(50) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, instance_id),
  UNIQUE KEY uk_drug_hospital (tenant_id, hospital_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE spd_drug_supplier_mapping (
  tenant_id BIGINT NOT NULL,
  instance_id VARCHAR(36) NOT NULL,
  local_supplier_id BIGINT NOT NULL,
  remote_supplier_id BIGINT NOT NULL,
  created_by VARCHAR(50) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, instance_id, local_supplier_id),
  UNIQUE KEY uk_drug_remote_supplier (tenant_id, instance_id, remote_supplier_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
