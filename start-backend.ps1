$ErrorActionPreference = 'Stop'

$taskEnvFile = Join-Path $PSScriptRoot '.env'
if (-not (Test-Path -LiteralPath $taskEnvFile)) {
    throw "Missing .env file: $taskEnvFile"
}

foreach ($taskLine in Get-Content -LiteralPath $taskEnvFile) {
    if ($taskLine -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
        $taskName = $Matches[1]
        $taskValue = $Matches[2].Trim()
        if ($taskValue.Length -ge 2 -and (
            ($taskValue.StartsWith('"') -and $taskValue.EndsWith('"')) -or
            ($taskValue.StartsWith("'") -and $taskValue.EndsWith("'"))
        )) {
            $taskValue = $taskValue.Substring(1, $taskValue.Length - 2)
        }
        [Environment]::SetEnvironmentVariable($taskName, $taskValue, 'Process')
    }
}

Write-Host "Starting backend with database user $env:SPRING_DATASOURCE_USERNAME"
Push-Location (Join-Path $PSScriptRoot 'server')
try {
    & mvn spring-boot:run
    if ($LASTEXITCODE -ne 0) { throw "Backend exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
}
