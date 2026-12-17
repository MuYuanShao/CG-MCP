-- 仅独立临时MySQL验收库，测试先核对库名，不接触日常数据。
DROP TABLE IF EXISTS hunan_change_delivery,drug_source_item,drug_source_state,drug_source_run,spd_drug_access_config,spd_drug_hospital_mapping,spd_instance,biz_hospital;
CREATE TABLE drug_source_run(id CHAR(36) PRIMARY KEY,state VARCHAR(20),finished_at DATETIME(3));
CREATE TABLE drug_source_state(id INT PRIMARY KEY,published_run_id CHAR(36));
CREATE TABLE drug_source_item(run_id CHAR(36),source_key CHAR(64),payload_json MEDIUMTEXT,PRIMARY KEY(run_id,source_key));
CREATE TABLE spd_instance(id VARCHAR(100),tenant_id BIGINT,enabled BOOLEAN,PRIMARY KEY(id,tenant_id));
CREATE TABLE spd_drug_access_config(tenant_id BIGINT,instance_id VARCHAR(100),enabled BOOLEAN,api_base_url VARCHAR(500),client_id VARCHAR(100),secret_env VARCHAR(100));
CREATE TABLE spd_drug_hospital_mapping(tenant_id BIGINT,instance_id VARCHAR(100),hospital_id BIGINT);
CREATE TABLE biz_hospital(id BIGINT,tenant_id BIGINT,deleted INT,status INT);
