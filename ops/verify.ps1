$ErrorActionPreference = "Stop"
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    docker compose up -d --wait mongo redis
    if ($LASTEXITCODE) { throw "MongoDB and Redis are required for integration tests" }
    $env:TEST_MONGO_URI = "mongodb://127.0.0.1:27028/test?replicaSet=rs0&directConnection=true"
    $env:TEST_REDIS_URL = "redis://127.0.0.1:6389"
    npm.cmd --prefix backend test
    if ($LASTEXITCODE) { throw "Integration tests failed" }
    npm.cmd --prefix frontend run build
    if ($LASTEXITCODE) { throw "Frontend build failed" }
    docker compose build api1
    if ($LASTEXITCODE) { throw "API image build failed" }
    docker compose up --no-build -d --wait
    if ($LASTEXITCODE) { throw "Stack startup failed" }
    $instances = @()
    for ($i = 0; $i -lt 60 -and $instances.Count -lt 3; $i++) {
        try {
            $health = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 3
            if ($health.instance -and $health.instance -notin $instances) { $instances += $health.instance }
        } catch { Start-Sleep -Seconds 2 }
    }
    if ($instances.Count -ne 3) { throw "Expected three healthy API instances" }
    docker compose --profile test run --rm load | Tee-Object -FilePath ops/load-results.log
    if ($LASTEXITCODE) { throw "k6 checks failed" }
} finally {
    Pop-Location
}
