# Run with PowerShell 7 and a native Windows Rust/MSVC toolchain.
[CmdletBinding()]
param(
    [switch]$SkipInstall,
    [ValidatePattern('^[a-zA-Z0-9-]+$')][string]$PackageSuffix
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($PSVersionTable.PSVersion -lt [version]'7.4') { throw 'Use PowerShell 7.4 or newer.' }

Push-Location (Split-Path $PSScriptRoot)
try {
    $triple = ((rustc -vV | Select-String '^host: ').Line -replace '^host: ', '')
    $rid = switch ($triple) {
        'aarch64-pc-windows-msvc' { 'win-arm64' }
        'x86_64-pc-windows-msvc' { 'win-x64' }
        default { throw "Unsupported Rust host $triple" }
    }

    if (!$SkipInstall) { npm.cmd --prefix web ci }
    npm.cmd --prefix web run check
    npm.cmd --prefix web run build

    $tauri = Join-Path $PSScriptRoot 'src-tauri'
    $bin = Join-Path $tauri 'binaries'
    $publish = Join-Path $bin "publish-$rid"
    dotnet publish src/Sondergraph.Api -c Release -r $rid --self-contained true @(
        '-p:PublishSingleFile=true', '-p:IncludeNativeLibrariesForSelfExtract=true', '-o', $publish
    )
    Copy-Item -LiteralPath "$publish/Sondergraph.Api.exe" -Destination "$bin/sondergraph-server-$triple.exe" -Force

    # Stage only this Vite build. Never merge old hashed assets into a release.
    $ui = Join-Path $bin 'wwwroot'
    if (Test-Path -LiteralPath $ui) {
        if ((Resolve-Path -LiteralPath $ui).Path -ne $ui) { throw "Unexpected path $ui" }
        Remove-Item -LiteralPath $ui -Recurse -Force
    }
    Copy-Item -LiteralPath src/Sondergraph.Api/wwwroot -Destination $ui -Recurse
    cargo build --manifest-path "$tauri/Cargo.toml" --release --locked

    $release = Join-Path $tauri 'target/release'
    $dist = Join-Path $PSScriptRoot 'dist' "sondergraph-$rid"
    if ($PackageSuffix) { $dist += "-$PackageSuffix" }
    New-Item -ItemType Directory -Path $dist -Force | Out-Null
    Copy-Item -LiteralPath "$release/sondergraph-desktop.exe","$release/sondergraph-server.exe",'LICENSE' -Destination $dist -Force
    $assets = Join-Path $dist 'wwwroot'
    if (Test-Path -LiteralPath $assets) {
        if ((Resolve-Path -LiteralPath $assets).Path -ne $assets) { throw "Unexpected path $assets" }
        Remove-Item -LiteralPath $assets -Recurse -Force
    }
    Copy-Item -LiteralPath $ui -Destination $dist -Recurse
    Compress-Archive -LiteralPath "$dist/sondergraph-desktop.exe","$dist/sondergraph-server.exe","$dist/LICENSE",$assets -DestinationPath "$dist.zip" -Force
    Write-Host "Launch $dist\sondergraph-desktop.exe"
}
finally {
    Pop-Location
}
