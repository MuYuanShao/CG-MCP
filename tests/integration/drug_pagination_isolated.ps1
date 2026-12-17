param([string]$SpdBackend = 'D:\spd-Z-deploy\spd-Z-deploy\backend')
$ErrorActionPreference = 'Stop'
$fixture = 'mcp_page_' + [guid]::NewGuid().ToString('N').Substring(0,12)
$password = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$init = Join-Path ([IO.Path]::GetTempPath()) ($fixture + '.gradle')
$source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'spd-pagination')).Path
$published = docker port spd-mysql '3306/tcp'
if ($LASTEXITCODE -ne 0 -or $published[0] -notmatch ':(\d+)$') { throw 'Local MySQL port unavailable' }
$port = $Matches[1]

function Invoke-FixtureSql([string]$sql) {
    $sql | docker exec -i spd-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --batch --skip-column-names'
    if ($LASTEXITCODE -ne 0) { throw 'Fixture database command failed' }
}

try {
    Invoke-FixtureSql "CREATE DATABASE $fixture CHARACTER SET utf8mb4; CREATE USER '$fixture'@'%' IDENTIFIED BY '$password'; GRANT ALL ON $fixture.* TO '$fixture'@'%';"
    $env:MCP_PAGE_DATABASE = $fixture
    $env:MCP_PAGE_PORT = $port
    $env:MCP_PAGE_PASSWORD = $password
    $env:MCP_PAGE_TEST_SOURCE = $source
    if (Test-Path -LiteralPath 'C:\Program Files\Java\jdk-21.0.11') { $env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.11' }
    @'
gradle.projectsEvaluated {
    def trace = gradle.rootProject.project(':trace-service')
    trace.sourceSets.test.java.srcDir(System.getenv('MCP_PAGE_TEST_SOURCE'))
    trace.tasks.named('test') {
        maxHeapSize = '128m'
        maxParallelForks = 1
        jvmArgs '-Xint'
        inputs.property('mcpPaginationFixture', System.getenv('MCP_PAGE_DATABASE'))
    }
}
'@ | Set-Content -LiteralPath $init
    Push-Location -LiteralPath $SpdBackend
    try {
        .\gradlew.bat :trace-service:test --tests com.zlspd.trace.integration.mcp.McpDrugPaginationLiveTest --init-script $init --offline --no-daemon --max-workers=1 '-Dorg.gradle.jvmargs=-Xms16m -Xmx160m -XX:+UseSerialGC -Xint' --console=plain
        if ($LASTEXITCODE -ne 0) { throw 'SPD pagination test failed' }
        $report = [xml](Get-Content -Raw -LiteralPath 'trace-service/build/test-results/test/TEST-com.zlspd.trace.integration.mcp.McpDrugPaginationLiveTest.xml')
        if ($report.testsuite.tests -ne '1' -or $report.testsuite.skipped -ne '0') { throw 'Pagination test was not executed' }
        'PASS: 12-row pagination and signed scope exercised with SPD controller and real MySQL'
    } finally { Pop-Location }
} finally {
    if ($fixture -notmatch '^mcp_page_[a-f0-9]{12}$') { throw 'Refusing to clean an unrecognized database' }
    try {
        Invoke-FixtureSql "DROP DATABASE IF EXISTS $fixture; DROP USER IF EXISTS '$fixture'@'%';"
    } finally {
        if (Test-Path -LiteralPath $init) { Remove-Item -LiteralPath $init }
        Remove-Item Env:MCP_PAGE_DATABASE,Env:MCP_PAGE_PORT,Env:MCP_PAGE_PASSWORD,Env:MCP_PAGE_TEST_SOURCE -ErrorAction SilentlyContinue
    }
}
