# Builds a local MinIO server binary without admin rights.
# MinIO no longer publishes community binaries (source-only since Oct 2025),
# so we fetch a portable Go toolchain and build MinIO from source.
$ErrorActionPreference = 'Stop'
$root  = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root '.tools'
New-Item -ItemType Directory -Force $tools | Out-Null

$minioExe = Join-Path $tools 'bin\minio.exe'
if (Test-Path $minioExe) { Write-Host "MinIO already built: $minioExe"; exit 0 }

$goExe = Join-Path $tools 'go\bin\go.exe'
if (-not (Test-Path $goExe)) {
  $ver = (Invoke-RestMethod 'https://go.dev/dl/?mode=json')[0].version
  $zip = Join-Path $tools "$ver.windows-amd64.zip"
  Write-Host "Downloading $ver ..."
  Invoke-WebRequest "https://go.dev/dl/$ver.windows-amd64.zip" -OutFile $zip -UseBasicParsing
  Expand-Archive $zip -DestinationPath $tools -Force
  Remove-Item $zip
}

$env:GOPATH  = Join-Path $tools 'gopath'
$env:GOBIN   = Join-Path $tools 'bin'
$env:GOCACHE = Join-Path $tools 'gocache'
$env:GOTOOLCHAIN = 'auto'
$env:CGO_ENABLED = '0'
Write-Host 'Building MinIO from source (takes a few minutes) ...'
& $goExe install github.com/minio/minio@latest
if ($LASTEXITCODE -ne 0) { throw 'MinIO build failed' }
Write-Host "Built $minioExe"
