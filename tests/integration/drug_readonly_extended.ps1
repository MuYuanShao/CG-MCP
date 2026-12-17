$ErrorActionPreference = 'Stop'
# 本机验收专用：第二实例指向同一本机SPD，不声称验证了两个独立医院数据库。
function Invoke-DrugFixtureSql([string]$taskSql) {
    $taskSql | docker exec -i spd-mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" "$MYSQL_DATABASE"'
    if ($LASTEXITCODE -ne 0) { throw 'Acceptance fixture SQL failed' }
}
$taskExisting = docker exec spd-mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N -e "SELECT COUNT(*) FROM spd_instance WHERE id=0x647275672d616363657074616e63652d7365636f6e64617279;"'
if ($LASTEXITCODE -ne 0 -or [int]$taskExisting -ne 0) { throw 'Secondary fixture already exists; inspect before running' }
try {
    Invoke-DrugFixtureSql @'
START TRANSACTION;
INSERT INTO spd_instance(id,tenant_id,name,organization,endpoint,token_env,enabled) VALUES('drug-acceptance-secondary',1,'SPD-Z 切换验收（同机实例）','MCP-ACCEPTANCE-SECONDARY','http://127.0.0.1:8080/api/v1/integration/mcp','SPD_DRUG_LOCAL_SECRET',1);
INSERT INTO spd_drug_access_config(tenant_id,instance_id,api_base_url,client_id,secret_env,enabled) VALUES(1,'drug-acceptance-secondary','http://127.0.0.1:8080','cg-mcp-local','SPD_DRUG_LOCAL_SECRET',1);
INSERT INTO spd_drug_subject_binding(tenant_id,instance_id,user_id,supplier_id,enabled) VALUES(1,'drug-acceptance-secondary',1003,23,1);
COMMIT;
'@
    & (Join-Path $PSScriptRoot 'drug_readonly_live.ps1')
    Push-Location (Join-Path $PSScriptRoot '../..')
    try {
        node tests/integration/drug_readonly_browser.mjs
        if ($LASTEXITCODE -ne 0) { throw 'Browser acceptance failed' }
    } finally { Pop-Location }
} finally {
    # 仅清理本测试名称空间内的技术配置，保留用户原实例及所有药品/审批数据。
    Invoke-DrugFixtureSql @'
START TRANSACTION;
DELETE FROM spd_drug_subject_binding WHERE tenant_id=1 AND instance_id='drug-acceptance-secondary';
DELETE FROM spd_drug_access_config WHERE tenant_id=1 AND instance_id='drug-acceptance-secondary';
DELETE FROM spd_instance WHERE tenant_id=1 AND id='drug-acceptance-secondary' AND organization='MCP-ACCEPTANCE-SECONDARY';
COMMIT;
'@
    Write-Output 'Temporary secondary instance removed.'
}
