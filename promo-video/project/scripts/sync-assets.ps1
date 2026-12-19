$ErrorActionPreference = "Stop"
$AssetsRoot = Join-Path $PSScriptRoot "..\..\assets"
$PublicRoot = Join-Path $PSScriptRoot "..\public"

New-Item -ItemType Directory -Force -Path $PublicRoot | Out-Null

$Folders = @("textures", "ambient", "audio", "fonts", "brand")
foreach ($Folder in $Folders) {
  $Src = Join-Path $AssetsRoot $Folder
  $Dst = Join-Path $PublicRoot $Folder
  if (Test-Path $Src) {
    if (Test-Path $Dst) {
      Remove-Item -Recurse -Force $Dst
    }
    Copy-Item -Recurse -Force $Src $Dst
    Write-Host "[sync] $Folder -> OK"
  } else {
    Write-Warning "[sync] Missing $Src"
  }
}

$LayoutSrc = Join-Path $AssetsRoot "layout.json"
if (Test-Path $LayoutSrc) {
  Copy-Item -Force $LayoutSrc (Join-Path $PublicRoot "layout.json")
  Write-Host "[sync] layout.json -> OK"
} else {
  Write-Warning "[sync] Missing layout.json"
}
