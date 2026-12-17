-- 仅独立MySQL测试库使用的技术样本，不能用于业务环境。
CREATE TABLE IF NOT EXISTS biz_hospital(id BIGINT PRIMARY KEY,tenant_id BIGINT,hospital_code VARCHAR(50),hospital_name VARCHAR(200),status INT,deleted INT);
CREATE TABLE IF NOT EXISTS biz_supplier(id BIGINT PRIMARY KEY,tenant_id BIGINT,supplier_code VARCHAR(50),supplier_name VARCHAR(200),status INT,deleted INT);
CREATE TABLE IF NOT EXISTS biz_supplier_hospital(tenant_id BIGINT,supplier_id BIGINT,hospital_id BIGINT,PRIMARY KEY(tenant_id,supplier_id,hospital_id));
CREATE TABLE IF NOT EXISTS spd_instance(id VARCHAR(36),tenant_id BIGINT,enabled BOOLEAN,PRIMARY KEY(tenant_id,id));
CREATE TABLE IF NOT EXISTS spd_drug_access_config(tenant_id BIGINT,instance_id VARCHAR(36),api_base_url VARCHAR(500),client_id VARCHAR(100),secret_env VARCHAR(100),enabled BOOLEAN,PRIMARY KEY(tenant_id,instance_id));
CREATE TABLE IF NOT EXISTS spd_drug_subject_binding(tenant_id BIGINT,instance_id VARCHAR(36),user_id BIGINT,supplier_id BIGINT,enabled BOOLEAN);
CREATE TABLE IF NOT EXISTS sys_user(id BIGINT,tenant_id BIGINT,username VARCHAR(50),status INT,deleted INT,supplier_id BIGINT);
CREATE TABLE IF NOT EXISTS spd_drug_hospital_mapping(tenant_id BIGINT,instance_id VARCHAR(36),hospital_id BIGINT);
CREATE TABLE IF NOT EXISTS spd_drug_supplier_mapping(tenant_id BIGINT,instance_id VARCHAR(36),local_supplier_id BIGINT,remote_supplier_id BIGINT);
CREATE TABLE IF NOT EXISTS sys_user_role(user_id BIGINT,role_id BIGINT);
CREATE TABLE IF NOT EXISTS sys_role(id BIGINT,tenant_id BIGINT,status INT,deleted INT,role_code VARCHAR(50));
CREATE TABLE IF NOT EXISTS sys_role_permission(role_id BIGINT,permission_id BIGINT);
CREATE TABLE IF NOT EXISTS sys_permission(id BIGINT,permission_code VARCHAR(80));
