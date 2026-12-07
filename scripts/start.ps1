# Start Grace and Glow met Docker Desktop en opent de browser.
$ErrorActionPreference = 'Continue'
Set-Location (Join-Path $PSScriptRoot '..')

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Host 'Docker Desktop is niet gevonden. Installeer het via https://www.docker.com/products/docker-desktop/ en start dit script opnieuw.' -ForegroundColor Red
  exit 1
}
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Docker Desktop staat nog niet aan. Even starten...'
  $dd = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path $dd) { Start-Process $dd }
  for ($i = 0; $i -lt 60; $i++) { Start-Sleep 3; docker info *> $null; if ($LASTEXITCODE -eq 0) { break } }
  if ($LASTEXITCODE -ne 0) { Write-Host 'Docker Desktop start niet. Open het zelf en probeer opnieuw.' -ForegroundColor Red; exit 1 }
}

if (-not (Test-Path '.env')) {
  Write-Host 'Eerste keer starten: kies een wachtwoord voor de beheerder (gebruikersnaam: beheerder).'
  do {
    $p1 = Read-Host 'Wachtwoord (minstens 8 tekens)' -AsSecureString
    $p2 = Read-Host 'Nog een keer' -AsSecureString
    $w1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p1))
    $w2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p2))
    if ($w1 -ne $w2) { Write-Host 'De wachtwoorden zijn niet gelijk.' -ForegroundColor Yellow }
    elseif ($w1.Length -lt 8) { Write-Host 'Te kort.' -ForegroundColor Yellow }
    elseif ($w1.Contains("'")) { Write-Host 'Gebruik geen apostrof (\') in het wachtwoord.' -ForegroundColor Yellow; $w1 = '' }
  } until ($w1 -eq $w2 -and $w1.Length -ge 8)
  $regels = Get-Content '.env.example' | ForEach-Object { if ($_ -like 'ADMIN_PASSWORD=*') { "ADMIN_PASSWORD='" + $w1 + "'" } else { $_ } }
  [IO.File]::WriteAllLines((Join-Path (Get-Location) '.env'), [string[]]$regels)
}

$port = 3000
$m = Select-String -Path '.env' -Pattern '^PORT=(\d+)' | Select-Object -First 1
if ($m) { $port = $m.Matches[0].Groups[1].Value }
# Is de poort bezet door een ander programma? Kies dan automatisch een vrije poort.
$draait = docker ps -q --filter "name=^grace-and-glow$"
if (-not $draait -and (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
  $oud = $port
  foreach ($p in 3080, 3081, 3082, 3090, 8080, 8081, 8888) {
    if (-not (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue)) { $port = $p; break }
  }
  $regels = @(Get-Content '.env' | Where-Object { $_ -notlike 'PORT=*' })
  $regels += "PORT=$port"
  [IO.File]::WriteAllLines((Join-Path (Get-Location) '.env'), [string[]]$regels)
  Write-Host "Poort $oud is al in gebruik door een ander programma; de app gebruikt nu poort $port." -ForegroundColor Yellow
}
$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' -and $_.PrefixOrigin -ne 'WellKnown' } |
  Select-Object -ExpandProperty IPAddress
$adressen = ($ips | ForEach-Object { "http://${_}:$port" }) + "http://$($env:COMPUTERNAME.ToLower()):$port"
$env:APP_ADRESSEN = ($adressen -join ',')

Write-Host 'B4B Praktijk wordt gestart (de eerste keer duurt dit een paar minuten)...'
# Een losse, oude container met dezelfde naam (niet van dit project) blokkeert het starten: die opruimen.
$oud = docker ps -aq --filter 'name=^grace-and-glow$' 2>$null
if ($oud) {
  $proj = docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' $oud 2>$null
  if ($proj -ne 'grace-and-glow') { docker rm -f $oud | Out-Null }
}
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Write-Host 'Starten mislukt. Kijk in Docker Desktop bij Containers voor de foutmelding.' -ForegroundColor Red; exit 1 }

Write-Host 'Wachten tot de app klaar is...'
$klaar = $false
for ($i = 0; $i -lt 60; $i++) {
  try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://localhost:$port/api/health" | Out-Null; $klaar = $true; break } catch { Start-Sleep 2 }
}
if (-not $klaar) { Write-Host 'De app reageert nog niet. Laatste meldingen:' -ForegroundColor Red; docker compose logs --tail 20 app; exit 1 }
Start-Process "http://localhost:$port"
Write-Host ''
Write-Host 'B4B Praktijk draait.' -ForegroundColor Green
Write-Host "Op deze computer: http://localhost:$port"
Write-Host 'Op je telefoon of tablet (zelfde wifi):'
$adressen | ForEach-Object { Write-Host "  $_" }
Write-Host ''
Write-Host 'Windows kan vragen of Docker toegang tot het netwerk mag krijgen: kies Toestaan (prive-netwerk).'
