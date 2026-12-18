param(
  [switch]$Purge,
  [switch]$Rollback,
  [string]$TargetDir = $(if ($env:CONTEXT_PULSE_TARGET_DIR) { $env:CONTEXT_PULSE_TARGET_DIR } else { Join-Path $HOME ".gemini\config\plugins\context-pulse" }),
  [string]$DataDir = $(if ($env:CONTEXT_PULSE_DATA_DIR) { $env:CONTEXT_PULSE_DATA_DIR } else { Join-Path $HOME ".gemini\config\plugin_data\context-pulse" })
)

$ErrorActionPreference = "Stop"

function Write-Info([string]$msg) {
  Write-Host "[context-pulse] $msg"
}

if ($Rollback) {
  $backupsDir = Join-Path $DataDir "backups"
  if (-not (Test-Path $backupsDir)) {
    throw "No backups directory found at $backupsDir. Nothing to roll back."
  }
  $latest = Get-ChildItem -Path $backupsDir -Directory | Where-Object { $_.Name -like "plugin-*" } | Sort-Object Name -Descending | Select-Object -First 1
  if (-not $latest) {
    throw "No plugin-* backup snapshots found in $backupsDir."
  }
  if (Test-Path $TargetDir) {
    Remove-Item -Path $TargetDir -Recurse -Force
  }
  $parentDir = Split-Path $TargetDir -Parent
  if ($parentDir) {
    New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
  }
  Copy-Item -Path $latest.FullName -Destination $TargetDir -Recurse -Force
  Write-Info "Restored backup $($latest.Name) -> $TargetDir"
  Write-Info "Restart Antigravity or refresh MCP Servers to reload the restored version."
  exit 0
}

if (Test-Path $TargetDir) {
  Remove-Item -Path $TargetDir -Recurse -Force
  Write-Info "Removed plugin directory: $TargetDir"
} else {
  Write-Info "Plugin directory not present: $TargetDir"
}

if ($Purge) {
  if (Test-Path $DataDir) {
    Remove-Item -Path $DataDir -Recurse -Force
    Write-Info "Purged plugin data directory: $DataDir"
  } else {
    Write-Info "Plugin data directory not present: $DataDir"
  }
} else {
  Write-Info "Preserved plugin data & backups in $DataDir (pass -Purge to delete them)."
}
