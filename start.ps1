param(
    [switch]$BackendOnly,
    [switch]$FrontendOnly,
    [switch]$SkipInstall
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ApiDir = Join-Path $RootDir "services\api"
$VenvPython = Join-Path $ApiDir ".venv\Scripts\python.exe"
$FrontendEnvFile = Join-Path $RootDir ".env.local"
$EnvFile = Join-Path $ApiDir ".env"
$EnvExample = Join-Path $ApiDir ".env.example"

function Start-ProjectWindow {
    param(
        [string]$Title,
        [string]$WorkingDirectory,
        [string]$Command
    )

    $safeTitle = $Title.Replace("'", "''")
    $safeDirectory = $WorkingDirectory.Replace("'", "''")
    $safeCommand = $Command.Replace("'", "''")

    Start-Process powershell.exe -ArgumentList @(
        "-NoExit",
        "-ExecutionPolicy", "Bypass",
        "-Command",
        "& { Set-Location '$safeDirectory'; `$Host.UI.RawUI.WindowTitle = '$safeTitle'; $safeCommand }"
    )
}

function Get-FrontendApiUrlDisplay {
    if (-not (Test-Path $FrontendEnvFile)) {
        return "auto-detected from Expo dev host on port 8000"
    }

    $apiUrlLine = Get-Content $FrontendEnvFile |
        Where-Object { $_ -match '^\s*EXPO_PUBLIC_API_URL\s*=' } |
        Select-Object -First 1

    if (-not $apiUrlLine) {
        return "auto-detected from Expo dev host on port 8000"
    }

    $configuredApiUrl = ($apiUrlLine -split '=', 2)[1].Trim()
    if (-not $configuredApiUrl -or $configuredApiUrl.ToLowerInvariant() -eq "auto") {
        return "auto-detected from Expo dev host on port 8000"
    }

    return $configuredApiUrl
}

function Test-PortInUse {
    param(
        [int]$Port
    )

    try {
        return $null -ne (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1)
    }
    catch {
        return $false
    }
}

function Get-ExistingBackendHealth {
    try {
        return Invoke-RestMethod -Uri "http://127.0.0.1:8000/health" -Method Get -TimeoutSec 2
    }
    catch {
        return $null
    }
}

$FrontendApiUrlDisplay = Get-FrontendApiUrlDisplay
$ExistingBackend = $null

if (-not $FrontendOnly) {
    $ExistingBackend = Get-ExistingBackendHealth
}

if (-not (Test-Path $ApiDir)) {
    throw "Backend folder not found: $ApiDir"
}

if (-not $FrontendOnly -and -not $ExistingBackend) {
    if (-not (Test-Path $VenvPython)) {
        Write-Host "Creating backend virtual environment..."
        Push-Location $ApiDir
        python -m venv .venv
        Pop-Location
    }

    if (-not (Test-Path $EnvFile) -and (Test-Path $EnvExample)) {
        Write-Host "Creating backend .env from .env.example..."
        Copy-Item $EnvExample $EnvFile
    }

    if (-not $SkipInstall) {
        Write-Host "Installing backend dependencies..."
        & $VenvPython -m pip install -r (Join-Path $ApiDir "requirements.txt")
    }

    Write-Host "Running backend migrations..."
    Push-Location $ApiDir
    & $VenvPython -m alembic upgrade head
    Pop-Location
}
elseif (-not $FrontendOnly) {
    Write-Host "Backend already running on http://127.0.0.1:8000. Skipping backend setup."
}

if (-not $BackendOnly) {
    if (-not $SkipInstall -and -not (Test-Path (Join-Path $RootDir "node_modules"))) {
        Write-Host "Installing frontend dependencies..."
        Push-Location $RootDir
        npm install
        Pop-Location
    }
}

if (-not $FrontendOnly) {
    if ($ExistingBackend -and $ExistingBackend.service -eq "visioguard-api") {
        Write-Host "Backend already running on http://127.0.0.1:8000. Reusing existing instance."
    }
    elseif (Test-PortInUse -Port 8000) {
        throw "Port 8000 is already in use by another process. Stop that process or change the backend port, then try again."
    }
    else {
        Write-Host "Starting backend with LAN binding on http://0.0.0.0:8000 (reachable from your local network)."
        Start-ProjectWindow `
            -Title "VisioGuard Backend" `
            -WorkingDirectory $ApiDir `
            -Command ".\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload --log-level info --access-log"
    }
}

if (-not $BackendOnly) {
    Start-ProjectWindow `
        -Title "VisioGuard Frontend" `
        -WorkingDirectory $RootDir `
        -Command "`$env:NODE_OPTIONS='--max-old-space-size=6144'; npx expo start"
}

Write-Host ""
Write-Host "Started VisioGuard."
Write-Host "Backend:  $FrontendApiUrlDisplay"
Write-Host "Frontend: Expo terminal opened separately"
