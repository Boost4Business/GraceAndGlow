# Maakt een back-up van database en bonnen in de map backups.
$ErrorActionPreference = 'Continue'
Set-Location (Join-Path $PSScriptRoot '..')
New-Item -ItemType Directory -Force -Path 'backups' | Out-Null
$bestand = "backups\grace-and-glow-$(Get-Date -Format 'yyyy-MM-dd-HHmm').tgz"
cmd /c "docker compose exec -T app tar czf - -C /data . > `"$bestand`""
if ($LASTEXITCODE -ne 0) { Write-Host 'Back-up mislukt. Draait de app?' -ForegroundColor Red; exit 1 }
Write-Host "Back-up gemaakt: $bestand" -ForegroundColor Green
Write-Host 'Kopieer deze map regelmatig naar een USB-stick of cloudopslag.'
