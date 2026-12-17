param(
    [string]$McpBase = 'http://localhost:18080',
    [string]$SpdBase = 'http://localhost:8080'
)
$ErrorActionPreference = 'Stop'
# 仅针对本机明确创建的testMCP联调数据，凭证和令牌不写文件、不输出。
$taskValues = @{}
Get-Content -LiteralPath (Join-Path $PSScriptRoot '../../.env') | ForEach-Object {
    if ($_ -match '^([^#=]+)=(.*)$') { $taskValues[$Matches[1].Trim()] = $Matches[2].Trim() }
}
$taskApiHeaders = @{ 'x-api-key' = $taskValues['APP_API_KEY'] }
$taskLogin = Invoke-RestMethod "$McpBase/api/auth/login" -Method Post -Headers $taskApiHeaders `
    -ContentType 'application/json' -SessionVariable taskSession -Body (@{
        username = 'testMCP'; password = $taskValues['MCP_TEST_PASSWORD']
    } | ConvertTo-Json)
if ($taskLogin.code -ne 'SUCCESS') { throw 'testMCP login failed' }
$taskHeaders = @{ 'x-api-key' = $taskValues['APP_API_KEY']; Authorization = 'Bearer ' + $taskLogin.data.token }
$taskRoot = "$McpBase/api/spd-instances/spd-z-local-drugs"
$taskChecks = 0
function Assert-DrugCheck($taskCondition, $taskMessage) {
    if (-not $taskCondition) { throw "FAIL: $taskMessage" }
    $script:taskChecks++
    Write-Output "PASS: $taskMessage"
}
try {
    Assert-DrugCheck ($taskLogin.data.permissions -contains 'drugs:read') 'read permission'
    $taskFirst = (Invoke-RestMethod "$taskRoot/drugs?productCategory=CHEMICAL&pageSize=1&current=1" -Headers $taskHeaders).data
    $taskSecond = (Invoke-RestMethod "$taskRoot/drugs?productCategory=CHEMICAL&pageSize=1&current=2" -Headers $taskHeaders).data
    Assert-DrugCheck ($taskFirst.total -eq 2 -and $taskSecond.total -eq 2 -and $taskFirst.records[0].id -eq 49 -and $taskSecond.records[0].id -eq 50) 'scoped filter and pagination'
    $taskCodes = @((Invoke-RestMethod "$taskRoot/drugs/49/code-mappings" -Headers $taskHeaders).data)
    Assert-DrugCheck (@($taskCodes | Where-Object nmpaDrugId -eq 'TEST-ONLY-NOT-VALID-MCP49').Count -eq 1) 'nonempty test mapping'
    $taskEmpty = @((Invoke-RestMethod "$taskRoot/drugs/48/code-mappings" -Headers $taskHeaders).data)
    Assert-DrugCheck ($taskEmpty.Count -eq 0) 'empty mapping'
    $taskDosage = (Invoke-RestMethod "$taskRoot/drugs?dosageForm=$([uri]::EscapeDataString('联调测试剂型'))" -Headers $taskHeaders).data
    Assert-DrugCheck ($taskDosage.total -eq 1 -and $taskDosage.records[0].id -eq 51) 'nonempty dosage filter'
    $taskMetadata = (Invoke-RestMethod "$taskRoot/drugs/metadata" -Headers $taskHeaders).data
    $taskHistorical = @($taskMetadata.productCategoryOptions | Where-Object code -eq 'MCP_TEST_ONLY')
    Assert-DrugCheck ($taskHistorical.Count -eq 1 -and -not $taskHistorical[0].enabled -and $taskHistorical[0].label -eq '联调测试类别（非临床）') 'disabled historical dictionary label'
    $taskHistoricalDetail = (Invoke-RestMethod "$taskRoot/drugs/51" -Headers $taskHeaders).data
    Assert-DrugCheck ($taskHistoricalDetail.productCategoryLabel -eq '联调测试类别（非临床）') 'historical detail label'
    foreach ($taskDrug in 1,999999) {
        $taskHiddenDetail = Invoke-WebRequest "$taskRoot/drugs/$taskDrug" -Headers $taskHeaders -SkipHttpErrorCheck
        Assert-DrugCheck ([int]$taskHiddenDetail.StatusCode -eq 404) "hidden detail for drug $taskDrug"
        $taskDenied = Invoke-WebRequest "$taskRoot/drugs/$taskDrug/code-mappings" -Headers $taskHeaders -SkipHttpErrorCheck
        Assert-DrugCheck ([int]$taskDenied.StatusCode -eq 404) "hidden mapping for drug $taskDrug"
    }
    $taskConfig = Invoke-WebRequest "$taskRoot/drug-access-config" -Headers $taskHeaders -SkipHttpErrorCheck
    Assert-DrugCheck ([int]$taskConfig.StatusCode -eq 403) 'supplier cannot manage configuration'
    $taskUnsigned = Invoke-WebRequest "$SpdBase/api/v1/integration/mcp/drugs" -SkipHttpErrorCheck
    Assert-DrugCheck ([int]$taskUnsigned.StatusCode -eq 401) 'unsigned SPD request rejected'
    $taskRefresh = Invoke-RestMethod "$McpBase/api/auth/refresh" -Method Post -ContentType 'application/json' `
        -Headers $taskApiHeaders -WebSession $taskSession -Body (@{ expectedAccountId = $taskLogin.data.accountId } | ConvertTo-Json)
    Assert-DrugCheck ($taskRefresh.code -eq 'SUCCESS' -and $taskRefresh.data.permissions -contains 'drugs:read') 'refresh preserves read permission'
    $taskHeaders.Authorization = 'Bearer ' + $taskRefresh.data.token
    $taskRestored = (Invoke-RestMethod "$taskRoot/drugs" -Headers $taskHeaders).data
    Assert-DrugCheck ($taskRestored.total -eq 4) 'refreshed session reads scoped catalog'
} finally {
    # 只注销本脚本自己创建的会话，不影响用户浏览器登录。
    $null = Invoke-RestMethod "$McpBase/api/auth/logout" -Method Post -ContentType 'application/json' -Headers $taskHeaders -WebSession $taskSession
}

$taskAdmin = Invoke-RestMethod "$McpBase/api/auth/login" -Method Post -Headers $taskApiHeaders `
    -ContentType 'application/json' -SessionVariable taskAdminSession -Body (@{
        username = $taskValues['APP_ADMIN_USERNAME']; password = $taskValues['APP_ADMIN_PASSWORD']
    } | ConvertTo-Json)
if ($taskAdmin.code -ne 'SUCCESS') { throw 'MCP administrator login failed' }
$taskAdminHeaders = @{ 'x-api-key' = $taskValues['APP_API_KEY']; Authorization = 'Bearer ' + $taskAdmin.data.token }
try {
    $taskAdminConfig = Invoke-WebRequest "$taskRoot/drug-access-config" -Headers $taskAdminHeaders -SkipHttpErrorCheck
    Assert-DrugCheck ([int]$taskAdminConfig.StatusCode -eq 200) 'administrator can read integration settings'
    foreach ($taskPath in '/drugs', '/drugs/metadata', '/drugs/49', '/drugs/49/code-mappings') {
        $taskAdminDenied = Invoke-WebRequest "$taskRoot$taskPath" -Headers $taskAdminHeaders -SkipHttpErrorCheck
        Assert-DrugCheck ([int]$taskAdminDenied.StatusCode -eq 403) "unbound administrator denied $taskPath"
    }
} finally {
    $null = Invoke-RestMethod "$McpBase/api/auth/logout" -Method Post -ContentType 'application/json' -Headers $taskAdminHeaders -WebSession $taskAdminSession
}
Write-Output "Completed $taskChecks live checks."
