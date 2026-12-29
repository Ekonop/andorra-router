<#
.SYNOPSIS
  Install or remove andorra-router auto-start on Windows.

.DESCRIPTION
  Creates a hidden launcher in the current user's Startup folder so the router
  starts automatically when you sign in, and starts it immediately. No
  administrator rights are required.

  The script expects this file to live in <repo>\windows\ and server.mjs in the
  repository root. Re-run it after moving the repository.

.PARAMETER Port
  TCP port to listen on (default 8787).

.PARAMETER BindHost
  Address to bind (default 127.0.0.1).

.PARAMETER ApiKey
  Optional ROUTER_API_KEY value (sets Authorization on /v1/* requests).

.PARAMETER Uninstall
  Remove the Startup launcher and stop any running router process.

.PARAMETER NoStart
  Write the Startup launcher but do not start the router now.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\windows\install-windows.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\windows\install-windows.ps1 -Uninstall
#>
[CmdletBinding()]
param(
    [int]$Port = 8787,
    [string]$BindHost = '127.0.0.1',
    [string]$ApiKey = '',
    [switch]$Uninstall,
    [switch]$NoStart
)

$ErrorActionPreference = 'Stop'

$RepoDir = Split-Path -Parent $PSScriptRoot
$Server = Join-Path $RepoDir 'server.mjs'
if (-not (Test-Path -LiteralPath $Server)) {
    throw "server.mjs not found in $RepoDir (run this script from the repository's windows folder)."
}

$Startup = [Environment]::GetFolderPath('Startup')
$Launcher = Join-Path $Startup 'andorra-router.vbs'

function Get-RouterProcesses {
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
        Where-Object {
            $_.CommandLine -and
            $_.CommandLine.IndexOf($Server, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
        }
}

if ($Uninstall) {
    if (Test-Path -LiteralPath $Launcher) {
        Remove-Item -LiteralPath $Launcher -Force
    }
    Get-RouterProcesses | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Write-Host 'andorra-router removed from Startup and stopped.'
    exit 0
}

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
    throw 'Node.js was not found on PATH. Install Node.js 22.19 or newer from https://nodejs.org/ and reopen this terminal.'
}
$NodePath = (Resolve-Path -LiteralPath $NodeCmd.Source).Path
$NodeVersion = (& $NodePath --version) -replace '^v', ''
$versionParts = $NodeVersion.Split('.')
$major = [int]$versionParts[0]
$minor = [int]$versionParts[1]
if ($major -lt 22 -or ($major -eq 22 -and $minor -lt 19)) {
    Write-Warning "Node.js $NodeVersion found. Andorra Code's npm package requires Node.js 22.19 or newer; loading its auth module may fail."
}

function ConvertTo-VbsString([string]$Value) {
    return '"' + $Value.Replace('"', '""') + '"'
}

$CommandText = '"' + $NodePath + '" "' + $Server + '"'
$vbs = @(
    'Option Explicit',
    'Dim sh, env',
    'Set sh = CreateObject("WScript.Shell")',
    'sh.CurrentDirectory = ' + (ConvertTo-VbsString $RepoDir),
    'Set env = sh.Environment("PROCESS")',
    'env("ROUTER_HOST") = ' + (ConvertTo-VbsString $BindHost),
    'env("ROUTER_PORT") = ' + (ConvertTo-VbsString ([string]$Port))
)
if ($ApiKey) {
    $vbs += 'env("ROUTER_API_KEY") = ' + (ConvertTo-VbsString $ApiKey)
}
$vbs += 'sh.Run ' + (ConvertTo-VbsString $CommandText) + ', 0, False'

[System.IO.File]::WriteAllText($Launcher, ($vbs -join "`r`n"), [System.Text.Encoding]::Unicode)

if (-not $NoStart) {
    Get-RouterProcesses | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $Launcher + '"') -WindowStyle Hidden
    Start-Sleep -Milliseconds 800
}

Write-Host 'andorra-router installed for the current user.'
Write-Host "  Startup launcher: $Launcher"
Write-Host "  Health check:     http://${BindHost}:${Port}/health"
Write-Host "  Uninstall with:   powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Uninstall"
