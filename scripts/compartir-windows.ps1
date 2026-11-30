param([switch]$Detener, [switch]$MostrarCredenciales)

$ErrorActionPreference = 'Stop'
$appDirectory = Split-Path -Parent $PSScriptRoot
$compose = @('compose', '--project-directory', $appDirectory, '-f', (Join-Path $appDirectory 'compose.compartida.yaml'))
$setupLock = [Threading.Mutex]::new($false, 'Local\Circulos2027Compartida')
$locked = $false

function Invoke-Compose {
    & docker @compose @args
    if ($LASTEXITCODE -ne 0) { throw 'Docker no pudo completar la operacion. Revisa el mensaje anterior.' }
}

function Get-PrivateNetworkStatus {
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        $result = & docker @compose exec -T red tailscale status --json 2>$null
        if ($result) { return (($result -join "`n") | ConvertFrom-Json) }
        Start-Sleep -Seconds 1
    }
    throw 'Tailscale no pudo iniciar. Comprueba tu conexion y vuelve a ejecutar el archivo.'
}

function New-Password {
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $bytes = New-Object byte[] 24
        $random.GetBytes($bytes)
        return [Convert]::ToBase64String($bytes)
    } finally { $random.Dispose() }
}

function Read-Password($encrypted) {
    $secure = ConvertTo-SecureString $encrypted
    return [System.Net.NetworkCredential]::new('', $secure).Password
}

try {
    try { $locked = $setupLock.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw 'Ya hay una operacion de Circulos compartida en curso. Espera a que termine.' }
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        throw 'Instala Docker Desktop y vuelvelo a intentar. https://docs.docker.com/desktop/setup/install/windows-install/'
    }
    & docker info --format '{{.ServerVersion}}' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Abre Docker Desktop y espera a que termine de iniciar.' }

    if ($Detener) {
        Invoke-Compose stop
        Write-Host 'Aplicacion detenida. Los registros y las libretas siguen guardados.'
        exit 0
    }

    Write-Host 'Iniciando la red privada de Circulos de Estudios...'
    Invoke-Compose up -d red
    $status = Get-PrivateNetworkStatus
    if ($status.BackendState -ne 'Running') {
        Write-Host 'Abre el enlace de Tailscale que aparecera y registra circulos-2027 en tu cuenta.'
        Invoke-Compose exec -T red tailscale up
        $status = Get-PrivateNetworkStatus
    }
    $dnsName = ([string]$status.Self.DNSName).TrimEnd('.')
    if ($status.BackendState -ne 'Running' -or $dnsName -notmatch '^[a-zA-Z0-9.-]+\.ts\.net$') {
        throw 'Se necesita una sesion de Tailscale activa y MagicDNS habilitado. https://login.tailscale.com/admin/dns'
    }

    $privateDirectory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Circulos2027'
    $credentialsPath = Join-Path $privateDirectory 'AccesoCompartido.json'
    $firstRun = -not (Test-Path -LiteralPath $credentialsPath)
    if ($firstRun) {
        New-Item -ItemType Directory -Path $privateDirectory -Force | Out-Null
        $credentials = @{
            administrador = New-Password | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString
            colaborador = New-Password | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString
        }
        $pendingPath = "$credentialsPath.tmp"
        $credentials | ConvertTo-Json | Set-Content -LiteralPath $pendingPath -Encoding UTF8
        Move-Item -LiteralPath $pendingPath -Destination $credentialsPath
    } else {
        $credentials = Get-Content -LiteralPath $credentialsPath -Raw | ConvertFrom-Json
    }

    $shareUrl = "https://$dnsName"
    $env:CIRCULOS_SHARED_ORIGIN = $shareUrl
    $env:CIRCULOS_ADMIN_PASSWORD = Read-Password $credentials.administrador
    $env:CIRCULOS_COLLABORATOR_PASSWORD = Read-Password $credentials.colaborador

    Write-Host 'Iniciando la aplicacion. La primera instalacion puede tardar varios minutos.'
    Invoke-Compose up -d --no-deps --build --force-recreate --wait --wait-timeout 180 circulos
    try { Invoke-Compose exec -T red tailscale serve --bg --yes http://127.0.0.1:3001 }
    catch { throw 'Activa MagicDNS y HTTPS Certificates en https://login.tailscale.com/admin/dns y vuelve a ejecutar este archivo.' }

    Write-Host "Tu enlace privado es $shareUrl"
    if ($firstRun -or $MostrarCredenciales) {
        Write-Host "Contrasena de administrador    $env:CIRCULOS_ADMIN_PASSWORD"
        Write-Host "Contrasena de colaborador      $env:CIRCULOS_COLLABORATOR_PASSWORD"
    }
    Write-Host 'Comparte circulos-2027 desde Machines de Tailscale con el correo de tu colaborador.'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
} finally {
    Remove-Item Env:CIRCULOS_SHARED_ORIGIN, Env:CIRCULOS_ADMIN_PASSWORD, Env:CIRCULOS_COLLABORATOR_PASSWORD -ErrorAction SilentlyContinue
    if ($locked) { $setupLock.ReleaseMutex() }
    $setupLock.Dispose()
}
Start-Process $shareUrl
