$ErrorActionPreference='Stop'
# 仅用于本机固定测试身份；两个技术绑定都必须原先不存在。
function Invoke-McpBoundarySql($sql) {
    $result=$sql | docker exec -i spd-mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N'
    if($LASTEXITCODE -ne 0){throw 'MCP boundary SQL failed'}
    return $result
}
function Invoke-SpdBoundarySql($sql) {
    $result=$sql | & 'C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe' '--host=127.0.0.1' '--port=3306' '--user=pengrui' '--database=zlspd' '--batch' '--skip-column-names'
    if($LASTEXITCODE -ne 0){throw 'SPD boundary SQL failed'}
    return $result
}
if(-not $env:MYSQL_PWD){throw 'Provide SPD database credentials through MYSQL_PWD, not this script'}
$local=Invoke-McpBoundarySql "SELECT COUNT(*) FROM spd_drug_subject_binding WHERE tenant_id=1 AND instance_id='spd-z-local-drugs' AND user_id=1002;"
$remote=Invoke-SpdBoundarySql "SELECT COUNT(*) FROM mcp_external_subject WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1002;"
if([int]$local -ne 0 -or [int]$remote -ne 0){throw 'Existing binding found; inspect before running'}
$localCreated=$false;$remoteCreated=$false
try {
    Invoke-McpBoundarySql "INSERT INTO spd_drug_subject_binding(tenant_id,instance_id,user_id,supplier_id,enabled) VALUES(1,'spd-z-local-drugs',1002,23,1);"
    $localCreated=$true
    Invoke-SpdBoundarySql "INSERT INTO mcp_external_subject(client_id,cg_tenant_id,cg_user_id,supplier_id,enabled,can_submit) VALUES('cg-mcp-local',1,1002,23,1,0);"
    $remoteCreated=$true
    node tests/integration/drug_submission_owner_boundary.mjs
    if($LASTEXITCODE -ne 0){throw 'Cross-user isolation failed'}
} finally {
    if($localCreated){Invoke-McpBoundarySql "DELETE FROM spd_drug_subject_binding WHERE tenant_id=1 AND instance_id='spd-z-local-drugs' AND user_id=1002 AND supplier_id=23;"}
    if($remoteCreated){Invoke-SpdBoundarySql "DELETE FROM mcp_external_subject WHERE client_id='cg-mcp-local' AND cg_tenant_id=1 AND cg_user_id=1002 AND supplier_id=23;"}
    Write-Output 'Temporary boundary bindings cleaned.'
}
