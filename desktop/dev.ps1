# Run one development window for this checkout. A repeat invocation is a no-op.
#requires -Version 7.4
[CmdletBinding()]
param([switch]$Setup)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$tauri = Join-Path $PSScriptRoot 'src-tauri'
$dist = Join-Path $PSScriptRoot 'dist'
$live = Join-Path $dist 'live-latest'

function Get-SondergraphLiveWindow {
    Get-Process -Name sondergraph-desktop -ErrorAction SilentlyContinue |
        Where-Object {
            $_.Path -and (
                $_.Path -like "$dist\live*\sondergraph-desktop.exe" -or
                ($_.Path -like "$tauri\target\*\sondergraph-desktop.exe" -and
                    $_.MainWindowTitle -like '*live development*')
            )
        } | Select-Object -First 1
}

$running = Get-SondergraphLiveWindow
if ($running) {
    Write-Host "Using the existing Sondergraph development window (PID $($running.Id))."
    return
}

cargo build --manifest-path "$tauri/Cargo.toml" --release --features live --locked
$running = Get-SondergraphLiveWindow
if ($running) {
    Write-Host "Using the existing Sondergraph development window (PID $($running.Id))."
    return
}

# Keep the running EXE separate from Cargo's output so release builds can still run.
New-Item -ItemType Directory -Force -Path $live | Out-Null
$exe = Join-Path $live 'sondergraph-desktop.exe'
Copy-Item -LiteralPath "$tauri/target/release/sondergraph-desktop.exe" -Destination $exe -Force
$options = @{
    FilePath = $exe
    WorkingDirectory = $live
    RedirectStandardError = Join-Path $live 'desktop.log'
    RedirectStandardOutput = Join-Path $live 'stdout.log'
    PassThru = $true
}
if (!$Setup) { $options.ArgumentList = '--resume' }
$app = Start-Process @options
Write-Host "Started Sondergraph development (PID $($app.Id)). Logs in $live\desktop.log"
