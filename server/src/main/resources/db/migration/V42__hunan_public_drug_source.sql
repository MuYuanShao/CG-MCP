-- 官网参考来源库，不是院方正式目录；完成整轮后才切换可见版本。
CREATE TABLE drug_source_state (
 id INT PRIMARY KEY,enabled BOOLEAN NOT NULL DEFAULT FALSE,requested BOOLEAN NOT NULL DEFAULT FALSE,interval_seconds INT NOT NULL DEFAULT 86400,
 active_run_id CHAR(36),published_run_id CHAR(36),next_run_at DATETIME(3),locked_until DATETIME(3),last_error VARCHAR(80)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO drug_source_state(id) VALUES(1);
CREATE TABLE drug_source_run (
 id CHAR(36) PRIMARY KEY,state VARCHAR(20) NOT NULL,next_page INT NOT NULL DEFAULT 1,
 total_pages INT NOT NULL DEFAULT 0,total_rows INT NOT NULL DEFAULT 0,read_rows INT NOT NULL DEFAULT 0,
 form_json MEDIUMTEXT,created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),finished_at DATETIME(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE drug_source_item (
 run_id CHAR(36) NOT NULL,source_key CHAR(64) NOT NULL,platform_item_id VARCHAR(128) NOT NULL,
 generic_name VARCHAR(512) NOT NULL,manufacturer VARCHAR(512),payload_json MEDIUMTEXT NOT NULL,
 PRIMARY KEY(run_id,source_key),KEY idx_source_code(run_id,platform_item_id),KEY idx_source_name(run_id,generic_name(100))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
