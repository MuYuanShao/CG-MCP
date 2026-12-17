-- Certificate fields follow SPD-Z supplier_license and drug_product_license
-- (V6, V14, V26 and V75). MCP scope and legacy compatibility fields are separate.
-- Existing callers continue to use the original tables until cutover.

CREATE TABLE mcp_license_business (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    source_kind VARCHAR(8) NOT NULL,
    source_identity CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    legacy_id BIGINT,
    spd_instance_id VARCHAR(36),
    spd_user_id BIGINT,
    spd_supplier_id BIGINT,
    spd_drug_id BIGINT,
    spd_source_key CHAR(64),
    spd_record_id VARCHAR(64),
    hospital_id BIGINT,
    hospital_name VARCHAR(255),
    product_id BIGINT,
    related_product VARCHAR(500),
    license_no VARCHAR(64),
    attachment_name VARCHAR(128),
    file_path VARCHAR(512),
    file_size BIGINT,
    content_type VARCHAR(64),
    signature_status VARCHAR(32),
    signature_info VARCHAR(512),
    license_name VARCHAR(255),
    issue_date DATE,
    expiry_date DATE,

    legacy_status TINYINT,
    remark VARCHAR(500),
    deleted TINYINT NOT NULL DEFAULT 0,
    created_at DATETIME(6),
    updated_at DATETIME(6),
    synced_at DATETIME(6),
    UNIQUE KEY uk_license_source (tenant_id, source_kind, source_identity),
    KEY idx_license_hospital (tenant_id, hospital_id, deleted, id),
    KEY idx_license_scope (tenant_id, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id),
    KEY idx_license_number (tenant_id, license_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE mcp_license_operation LIKE mcp_license_business;

CREATE TABLE mcp_license_gsp LIKE mcp_license_business;

CREATE TABLE mcp_license_gmp LIKE mcp_license_business;

CREATE TABLE mcp_license_authorization LIKE mcp_license_business;

CREATE TABLE mcp_license_quality_agreement LIKE mcp_license_business;

CREATE TABLE mcp_license_drug_registration LIKE mcp_license_business;

CREATE TABLE mcp_license_import_registration LIKE mcp_license_business;

CREATE TABLE mcp_license_inspection LIKE mcp_license_business;

CREATE TABLE mcp_license_package_insert LIKE mcp_license_business;

CREATE TABLE mcp_license_bio_batch LIKE mcp_license_business;

CREATE TABLE mcp_license_supplement LIKE mcp_license_business;

CREATE TABLE mcp_license_manufacturing LIKE mcp_license_business;

CREATE TABLE mcp_license_manufacturer_authorization LIKE mcp_license_business;

CREATE TABLE mcp_license_legal_representative_authorization LIKE mcp_license_business;

CREATE TABLE mcp_license_legal_representative_id LIKE mcp_license_business;

CREATE TABLE mcp_license_authorized_person_id LIKE mcp_license_business;

CREATE TABLE mcp_license_contract LIKE mcp_license_business;

CREATE TABLE mcp_license_temporary_purchase LIKE mcp_license_business;

CREATE TABLE mcp_license_emergency_purchase LIKE mcp_license_business;

CREATE TABLE mcp_license_negotiation LIKE mcp_license_business;

CREATE TABLE mcp_license_device_registration LIKE mcp_license_business;

ALTER TABLE mcp_license_business
    ADD COLUMN supplier_id BIGINT NOT NULL,
    MODIFY expiry_date DATE NOT NULL,
    ADD KEY idx_license_supplier (tenant_id, spd_instance_id, supplier_id);

ALTER TABLE mcp_license_operation
    ADD COLUMN supplier_id BIGINT NOT NULL,
    MODIFY expiry_date DATE NOT NULL,
    ADD KEY idx_license_supplier (tenant_id, spd_instance_id, supplier_id);

ALTER TABLE mcp_license_gsp
    ADD COLUMN supplier_id BIGINT NOT NULL,
    MODIFY expiry_date DATE NOT NULL,
    ADD KEY idx_license_supplier (tenant_id, spd_instance_id, supplier_id);

ALTER TABLE mcp_license_gmp
    ADD COLUMN supplier_id BIGINT NOT NULL,
    MODIFY expiry_date DATE NOT NULL,
    ADD KEY idx_license_supplier (tenant_id, spd_instance_id, supplier_id);

ALTER TABLE mcp_license_authorization
    ADD COLUMN supplier_id BIGINT NOT NULL,
    MODIFY expiry_date DATE NOT NULL,
    ADD KEY idx_license_supplier (tenant_id, spd_instance_id, supplier_id);

ALTER TABLE mcp_license_quality_agreement
    ADD COLUMN supplier_id BIGINT NOT NULL,
    MODIFY expiry_date DATE NOT NULL,
    ADD KEY idx_license_supplier (tenant_id, spd_instance_id, supplier_id);

ALTER TABLE mcp_license_drug_registration
    ADD COLUMN drug_id BIGINT NOT NULL,
    ADD KEY idx_license_drug (tenant_id, spd_instance_id, drug_id);

ALTER TABLE mcp_license_import_registration
    ADD COLUMN drug_id BIGINT NOT NULL,
    ADD KEY idx_license_drug (tenant_id, spd_instance_id, drug_id);

ALTER TABLE mcp_license_inspection
    ADD COLUMN drug_id BIGINT NOT NULL,
    ADD KEY idx_license_drug (tenant_id, spd_instance_id, drug_id);

ALTER TABLE mcp_license_package_insert
    ADD COLUMN drug_id BIGINT NOT NULL,
    ADD KEY idx_license_drug (tenant_id, spd_instance_id, drug_id);

ALTER TABLE mcp_license_bio_batch
    ADD COLUMN drug_id BIGINT NOT NULL,
    ADD KEY idx_license_drug (tenant_id, spd_instance_id, drug_id);

ALTER TABLE mcp_license_supplement
    ADD COLUMN drug_id BIGINT NOT NULL,
    ADD KEY idx_license_drug (tenant_id, spd_instance_id, drug_id);

CREATE TABLE mcp_license_migration_review (
    tenant_id BIGINT NOT NULL,
    source_kind VARCHAR(8) NOT NULL,
    source_identity CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    legacy_id BIGINT,
    original_type VARCHAR(80),
    reason VARCHAR(100) NOT NULL,
    PRIMARY KEY (tenant_id, source_kind, source_identity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TEMPORARY TABLE license_migration_rows LIKE mcp_license_contract;
ALTER TABLE license_migration_rows
    ADD COLUMN target_type VARCHAR(64),
    ADD COLUMN original_type VARCHAR(80),
    ADD COLUMN original_license_no VARCHAR(80);


START TRANSACTION;

INSERT INTO license_migration_rows (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, target_type, original_type, original_license_no)
SELECT tenant_id, 'LOCAL', SHA2(CAST(id AS CHAR), 256), id, hospital_id, hospital_name,
       product_id, related_product, CASE WHEN CHAR_LENGTH(license_code) <= 64 THEN license_code END, license_name, issue_date, expiry_date,
       file_url, status, remark, deleted, created_time, updated_time,
       CASE TRIM(license_type)
        WHEN '营业执照' THEN 'business'
        WHEN '经营许可证' THEN 'operation'
        WHEN 'GSP证书' THEN 'gsp'
        WHEN 'GMP证书' THEN 'gmp'
        WHEN '授权书' THEN 'authorization'
        WHEN '质量协议' THEN 'quality_agreement'
        WHEN '生产许可证' THEN 'manufacturing'
        WHEN '厂家授权书' THEN 'manufacturer_authorization'
        WHEN '法人代表人授权书' THEN 'legal_representative_authorization'
        WHEN '法定代表人身份证' THEN 'legal_representative_id'
        WHEN '被授权人身份证' THEN 'authorized_person_id'
        WHEN '合同' THEN 'contract'
        WHEN '临采申请单' THEN 'temporary_purchase'
        WHEN '紧急采购单' THEN 'emergency_purchase'
        WHEN '议价表' THEN 'negotiation'
        WHEN '医疗器械注册证' THEN 'device_registration'
        WHEN '议价单' THEN 'negotiation'
       END, license_type, license_code
FROM biz_license;

-- Preserve the complete authorization and source scope of each snapshot entry.
INSERT INTO license_migration_rows (
    tenant_id, source_kind, source_identity, spd_instance_id, spd_user_id, spd_supplier_id,
    spd_drug_id, spd_source_key, spd_record_id, license_no, issue_date, expiry_date,
    attachment_name, synced_at, target_type, original_type, original_license_no)
SELECT s.tenant_id, 'SPD',
       SHA2(CAST(JSON_ARRAY(s.instance_id, s.user_id, s.supplier_id, s.drug_id, s.source_key,
                           COALESCE(j.record_id, CONCAT('ordinal:', j.row_ordinal))) AS CHAR), 256),
       s.instance_id, s.user_id, s.supplier_id, s.drug_id, s.source_key, j.record_id,
       CASE WHEN CHAR_LENGTH(j.license_no) <= 64 THEN j.license_no END,
       j.issue_date, j.expiry_date,
       CASE WHEN CHAR_LENGTH(j.attachment_name) <= 128 THEN j.attachment_name END, s.synced_at,
       CASE WHEN j.record_id REGEXP '^(supplier|drug_product):[1-9][0-9]*$'
                 AND SUBSTRING_INDEX(j.record_id, ':', 1) = j.category AND j.category IS NOT NULL
                 AND (j.category <> 'drug_product' OR s.drug_id > 0)
            THEN CASE CONCAT(j.category, ':', j.license_type)
        WHEN 'supplier:BUSINESS_LICENSE' THEN 'business'
        WHEN 'supplier:OPERATION_LICENSE' THEN 'operation'
        WHEN 'supplier:GSP_CERT' THEN 'gsp'
        WHEN 'supplier:GMP_CERT' THEN 'gmp'
        WHEN 'supplier:AUTHORIZATION' THEN 'authorization'
        WHEN 'supplier:QUALITY_AGREEMENT' THEN 'quality_agreement'
        WHEN 'drug_product:REGISTRATION' THEN 'drug_registration'
        WHEN 'drug_product:IMPORT_REG' THEN 'import_registration'
        WHEN 'drug_product:INSPECTION' THEN 'inspection'
        WHEN 'drug_product:PACKAGE_INSERT' THEN 'package_insert'
        WHEN 'drug_product:BIO_BATCH' THEN 'bio_batch'
        WHEN 'drug_product:SUPPLEMENT' THEN 'supplement'
            END
       END, j.license_type, j.license_no
FROM spd_drug_license_snapshot s
CROSS JOIN JSON_TABLE(s.payload, '$[*]' COLUMNS (
    row_ordinal FOR ORDINALITY,
    record_id VARCHAR(64) PATH '$.id',
    category VARCHAR(40) PATH '$.category',
    license_type VARCHAR(80) PATH '$.licenseType',
    license_no VARCHAR(80) PATH '$.licenseNo',
    issue_date DATE PATH '$.issueDate' NULL ON ERROR,
    expiry_date DATE PATH '$.expiryDate' NULL ON ERROR,
    attachment_name VARCHAR(255) PATH '$.fileName'
)) AS j
WHERE JSON_TYPE(s.payload) = 'ARRAY';

INSERT INTO mcp_license_migration_review
    (tenant_id, source_kind, source_identity, legacy_id, original_type, reason)
SELECT tenant_id, source_kind, source_identity, legacy_id, original_type,
       CASE WHEN CHAR_LENGTH(original_license_no) > 64 THEN 'LICENSE_NUMBER_TOO_LONG'
            WHEN target_type IN ('business', 'operation', 'gsp', 'gmp', 'authorization', 'quality_agreement') AND spd_supplier_id IS NULL THEN 'SUPPLIER_SCOPE_UNVERIFIED'
            WHEN target_type IN ('business', 'operation', 'gsp', 'gmp', 'authorization', 'quality_agreement') AND expiry_date IS NULL THEN 'SUPPLIER_EXPIRY_MISSING'
            WHEN source_kind = 'LOCAL' AND TRIM(original_type) = '注册证'
            THEN 'REGISTRATION_SCOPE_UNVERIFIED'
            ELSE 'UNMAPPED_TYPE_OR_SOURCE_RECORD' END
FROM license_migration_rows
WHERE target_type IS NULL OR CHAR_LENGTH(original_license_no) > 64
   OR (target_type IN ('business', 'operation', 'gsp', 'gmp', 'authorization', 'quality_agreement')
       AND (spd_supplier_id IS NULL OR expiry_date IS NULL));

INSERT INTO mcp_license_business (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, supplier_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_supplier_id
FROM license_migration_rows WHERE target_type = 'business' AND spd_supplier_id IS NOT NULL AND expiry_date IS NOT NULL
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_operation (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, supplier_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_supplier_id
FROM license_migration_rows WHERE target_type = 'operation' AND spd_supplier_id IS NOT NULL AND expiry_date IS NOT NULL
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_gsp (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, supplier_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_supplier_id
FROM license_migration_rows WHERE target_type = 'gsp' AND spd_supplier_id IS NOT NULL AND expiry_date IS NOT NULL
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_gmp (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, supplier_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_supplier_id
FROM license_migration_rows WHERE target_type = 'gmp' AND spd_supplier_id IS NOT NULL AND expiry_date IS NOT NULL
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_authorization (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, supplier_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_supplier_id
FROM license_migration_rows WHERE target_type = 'authorization' AND spd_supplier_id IS NOT NULL AND expiry_date IS NOT NULL
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_quality_agreement (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, supplier_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_supplier_id
FROM license_migration_rows WHERE target_type = 'quality_agreement' AND spd_supplier_id IS NOT NULL AND expiry_date IS NOT NULL
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_drug_registration (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, drug_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_drug_id
FROM license_migration_rows WHERE target_type = 'drug_registration'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_import_registration (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, drug_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_drug_id
FROM license_migration_rows WHERE target_type = 'import_registration'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_inspection (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, drug_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_drug_id
FROM license_migration_rows WHERE target_type = 'inspection'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_package_insert (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, drug_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_drug_id
FROM license_migration_rows WHERE target_type = 'package_insert'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_bio_batch (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, drug_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_drug_id
FROM license_migration_rows WHERE target_type = 'bio_batch'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_supplement (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, drug_id)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at, spd_drug_id
FROM license_migration_rows WHERE target_type = 'supplement'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_manufacturing (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'manufacturing'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_manufacturer_authorization (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'manufacturer_authorization'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_legal_representative_authorization (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'legal_representative_authorization'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_legal_representative_id (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'legal_representative_id'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_authorized_person_id (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'authorized_person_id'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_contract (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'contract'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_temporary_purchase (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'temporary_purchase'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_emergency_purchase (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'emergency_purchase'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_negotiation (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'negotiation'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

INSERT INTO mcp_license_device_registration (tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at)
SELECT tenant_id, source_kind, source_identity, legacy_id, hospital_id, hospital_name, product_id, related_product, license_no, license_name, issue_date, expiry_date, file_path, legacy_status, remark, deleted, created_at, updated_at, spd_instance_id, spd_user_id, spd_supplier_id, spd_drug_id, spd_source_key, spd_record_id, attachment_name, synced_at
FROM license_migration_rows WHERE target_type = 'device_registration'
  AND (original_license_no IS NULL OR CHAR_LENGTH(original_license_no) <= 64);

COMMIT;
DROP TEMPORARY TABLE license_migration_rows;
