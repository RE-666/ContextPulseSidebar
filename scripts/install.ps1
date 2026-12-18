param(
  [string]$Version = $(if ($env:CONTEXT_PULSE_VERSION) { $env:CONTEXT_PULSE_VERSION } else { "latest" }),
  [string]$TargetDir = $(if ($env:CONTEXT_PULSE_TARGET_DIR) { $env:CONTEXT_PULSE_TARGET_DIR } else { Join-Path $HOME ".gemini\config\plugins\context-pulse" }),
  [string]$DataDir = $(if ($env:CONTEXT_PULSE_DATA_DIR) { $env:CONTEXT_PULSE_DATA_DIR } else { Join-Path $HOME ".gemini\config\plugin_data\context-pulse" }),
  [string]$Repo = $(if ($env:CONTEXT_PULSE_REPO) { $env:CONTEXT_PULSE_REPO } else { "RE-666/ContextPulseSidebar" })
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Write-Info([string]$msg) {
  Write-Host "[context-pulse] $msg"
}

function Assert-NodeVersion {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    throw "Node.js >= 20 is required by Context Pulse, but 'node' was not found in PATH. Install Node.js 20+ from https://nodejs.org/ and retry."
  }
  $rawVer = (& node -v).Trim()
  if ($rawVer -match "^v?(\d+)\.") {
    $major = [int]$Matches[1]
    if ($major -lt 20) {
      throw "Node.js >= 20 is required, found $rawVer. Please upgrade Node.js and retry."
    }
  } else {
    throw "Unable to parse Node.js version: $rawVer"
  }
  Write-Info "Detected Node.js $rawVer"
}

function Backup-ExistingPlugin([string]$PluginDir, [string]$PluginDataDir) {
  $serverFile = Join-Path $PluginDir "dist\server.mjs"
  if (-not (Test-Path $serverFile)) {
    return
  }
  $backupsDir = Join-Path $PluginDataDir "backups"
  New-Item -ItemType Directory -Path $backupsDir -Force | Out-Null
  $stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH-mm-ss-fffZ")
  $backupPath = Join-Path $backupsDir "plugin-$stamp"
  Copy-Item -Path $PluginDir -Destination $backupPath -Recurse -Force
  Write-Info "Backed up previous installation to $backupPath"

  $existing = Get-ChildItem -Path $backupsDir -Directory | Where-Object { $_.Name -like "plugin-*" } | Sort-Object Name -Descending
  $stale = $existing | Select-Object -Skip 3
  foreach ($dir in $stale) {
    Remove-Item -Path $dir.FullName -Recurse -Force
  }
}

Assert-NodeVersion

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("context-pulse-install-" + [Guid]::NewGuid().ToString("N"))
$sourcePluginDir = $null

try {
  $scriptRoot = $PSScriptRoot
  $offlineCandidate = if (-not [string]::IsNullOrWhiteSpace($scriptRoot)) { Join-Path $scriptRoot "context-pulse" } else { "" }
  $repoRoot = if (-not [string]::IsNullOrWhiteSpace($scriptRoot)) { Split-Path $scriptRoot -Parent } else { "" }

  if ($offlineCandidate -and (Test-Path (Join-Path $offlineCandidate "plugin.json")) -and (Test-Path (Join-Path $offlineCandidate "dist\server.mjs"))) {
    Write-Info "Installing from offline release package: $offlineCandidate"
    $sourcePluginDir = $offlineCandidate
  } elseif ($repoRoot -and (Test-Path (Join-Path $repoRoot "dist\server.mjs")) -and (Test-Path (Join-Path $repoRoot "plugin-template\plugin.json"))) {
    Write-Info "Installing from local source build: $repoRoot"
    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
    $staged = Join-Path $tempDir "context-pulse"
    Copy-Item -Path (Join-Path $repoRoot "plugin-template") -Destination $staged -Recurse -Force
    New-Item -ItemType Directory -Path (Join-Path $staged "dist") -Force | Out-Null
    Copy-Item -Path (Join-Path $repoRoot "dist\*") -Destination (Join-Path $staged "dist") -Recurse -Force
    $licenseFile = Join-Path $repoRoot "LICENSE"
    if (Test-Path $licenseFile) {
      Copy-Item -Path $licenseFile -Destination (Join-Path $staged "LICENSE") -Force
    }
    $sourcePluginDir = $staged
  } else {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $headers = @{ "User-Agent" = "ContextPulseSidebar-Installer" }

    if ($Version -eq "latest" -or [string]::IsNullOrWhiteSpace($Version)) {
      $apiUrl = "https://api.github.com/repos/$Repo/releases/latest"
    } else {
      $normTag = if ($Version.StartsWith("v")) { $Version } else { "v$Version" }
      $apiUrl = "https://api.github.com/repos/$Repo/releases/tags/$normTag"
    }

    Write-Info "Querying GitHub Release: $apiUrl"
    $release = Invoke-RestMethod -Uri $apiUrl -Headers $headers -Method Get
    $zipAsset = $release.assets | Where-Object { $_.name -like "context-pulse-*.zip" } | Select-Object -First 1
    if (-not $zipAsset) {
      $zipAsset = $release.assets | Where-Object { $_.name -like "*.zip" } | Select-Object -First 1
    }
    if (-not $zipAsset) {
      throw "No .zip release asset found in $($release.tag_name)."
    }

    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
    $zipPath = Join-Path $tempDir $zipAsset.name
    Write-Info "Downloading $($zipAsset.name) ($($release.tag_name))..."
    Invoke-WebRequest -Uri $zipAsset.browser_download_url -OutFile $zipPath -Headers $headers -UseBasicParsing

    $sumsAsset = $release.assets | Where-Object { $_.name -eq "SHA256SUMS.txt" } | Select-Object -First 1
    if ($sumsAsset) {
      $sumsPath = Join-Path $tempDir "SHA256SUMS.txt"
      Invoke-WebRequest -Uri $sumsAsset.browser_download_url -OutFile $sumsPath -Headers $headers -UseBasicParsing
      $expectedLine = Get-Content -Path $sumsPath | Where-Object { $_ -match ([regex]::Escape($zipAsset.name)) } | Select-Object -First 1
      if ($expectedLine -and ($expectedLine -match "^([0-9a-fA-F]{64})\s+")) {
        $expectedHash = $Matches[1].ToLowerInvariant()
        $actualHash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($expectedHash -ne $actualHash) {
          throw "SHA256 checksum mismatch for $($zipAsset.name)! Expected $expectedHash, got $actualHash."
        }
        Write-Info "Verified SHA256 checksum ($actualHash)"
      }
    }

    $extractDir = Join-Path $tempDir "extracted"
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
    $extractedPlugin = Join-Path $extractDir "context-pulse"
    if (-not (Test-Path (Join-Path $extractedPlugin "plugin.json"))) {
      throw "Extracted archive does not contain context-pulse/plugin.json."
    }
    $sourcePluginDir = $extractedPlugin
  }

  $hadExisting = Test-Path (Join-Path $TargetDir "dist\server.mjs")
  Backup-ExistingPlugin -PluginDir $TargetDir -PluginDataDir $DataDir

  if (Test-Path $TargetDir) {
    Remove-Item -Path $TargetDir -Recurse -Force
  }
  $parentDir = Split-Path $TargetDir -Parent
  if ($parentDir) {
    New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
  }
  Copy-Item -Path $sourcePluginDir -Destination $TargetDir -Recurse -Force

  $manifest = Get-Content -Path (Join-Path $TargetDir "plugin.json") -Raw -Encoding UTF8 | ConvertFrom-Json
  $installedVersion = if ($manifest.version) { $manifest.version } else { "unknown" }

  Write-Host ""
  Write-Info "Installed Context Pulse v$installedVersion -> $TargetDir"
  if ($hadExisting) {
    Write-Info "Upgraded existing installation. Restart Antigravity or refresh MCP Servers if the old process is still running."
  } else {
    Write-Info "Ready to use! Open a new conversation (auto-opens via rules/AGENTS.md), or open from '+' menu / left sidebar -> Context Pulse."
  }
  Write-Info "Rollback: run uninstall.ps1 -Rollback (restores from $DataDir\backups)"
} finally {
  if (Test-Path $tempDir) {
    Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
