CREATE TABLE supplier_agreement (
  tenant_id BIGINT NOT NULL,
  supplier_id BIGINT NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  content MEDIUMBLOB NOT NULL,
  PRIMARY KEY (tenant_id,supplier_id)
);
