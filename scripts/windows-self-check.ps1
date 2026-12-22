#Requires -Version 7
#Requires -RunAsAdministrator

<#
.SYNOPSIS
Installs a candidate MSI, runs the installed self-check, uninstalls it, and writes the
report that `pnpm alpha:evidence --windows-self-check` expects.

.DESCRIPTION
Used by the Verify workflow and by operators. Run it as administrator, because the MSI
installs per machine, from any directory of the candidate checkout, on a Windows PC where
Appport is not installed, with the environment variables of the candidate build. It writes
two files to the output directory:

- windows-self-check.json: the self-check report, bound to the MSI, the qualification
  utility, and the installed executable
- relution-appport.exe: a copy of the installed client, for `--client-executable`
#>
param(
  [Parameter(Mandatory)] [string] $Msi,
  [Parameter(Mandatory)] [string] $Utility,
  [Parameter(Mandatory)] [string] $OutputDirectory
)

$ErrorActionPreference = 'Stop'

$executableName = 'relution-appport.exe'
$configuration = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../apps/windows-client/src-tauri/tauri.conf.json') | ConvertFrom-Json
$productVersion = $configuration.bundle.windows.wix.version
$msiPath = (Resolve-Path -LiteralPath $Msi).Path
$utilityPath = (Resolve-Path -LiteralPath $Utility).Path
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$report = Join-Path (Resolve-Path -LiteralPath $OutputDirectory).Path 'windows-self-check.json'
$client = Join-Path (Resolve-Path -LiteralPath $OutputDirectory).Path $executableName

function Get-Sha256([string] $Path) {
  (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
}

$roots = @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ }
function Get-InstalledClient {
  Get-ChildItem -Path $roots -Filter $executableName -File -Recurse -ErrorAction SilentlyContinue
}

$uninstallRoots = @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
function Get-InstalledProduct {
  Get-ItemProperty -Path $uninstallRoots -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq 'Appport' }
}

# This run ends with an uninstall, which must not remove a copy that was there before.
if (Get-InstalledProduct) { throw 'Appport is already installed. Uninstall it first or use another PC.' }

# 3010 means done, but Windows wants a restart.
$succeeded = 0, 3010

$before = @{}
Get-InstalledClient | ForEach-Object { $before[$_.FullName] = Get-Sha256 $_.FullName }

$install = Start-Process msiexec.exe -ArgumentList @('/i', "`"$msiPath`"", '/qn', '/norestart') -Wait -PassThru
if ($install.ExitCode -notin $succeeded) { throw "MSI install failed with $($install.ExitCode)." }
try {
  $installed = @(Get-InstalledClient | Where-Object {
    -not $before.ContainsKey($_.FullName) -or $before[$_.FullName] -ne (Get-Sha256 $_.FullName)
  })
  if ($installed.Count -ne 1) { throw "MSI did not create exactly one identifiable $executableName." }
  $app = $installed[0]
  $products = @(Get-InstalledProduct | Where-Object { $_.DisplayVersion -eq $productVersion })
  if ($products.Count -ne 1) { throw 'Installed MSI product registration was not unique or version-matched.' }
  # The pipe makes PowerShell wait for this windowed program and set its exit code.
  & $app.FullName --qualification-self-check | Set-Content -LiteralPath $report -Encoding utf8NoBOM
  if ($LASTEXITCODE -ne 0) { throw 'Installed MSI self-check failed.' }
  $selfCheck = Get-Content -Raw -LiteralPath $report | ConvertFrom-Json
  if (-not $selfCheck.qualified -or -not $selfCheck.cleanupComplete) { throw 'Installed MSI self-check did not qualify or clean up.' }
  if ($selfCheck.diagnosticsEnabled -ne $false) { throw 'Installed MSI self-check diagnostics must be disabled.' }
  # The evidence scans and names this copy, so it must be the file that the MSI installed.
  Copy-Item -LiteralPath $app.FullName -Destination $client -Force
  $installedHash = Get-Sha256 $app.FullName
} finally {
  $uninstall = Start-Process msiexec.exe -ArgumentList @('/x', "`"$msiPath`"", '/qn', '/norestart') -Wait -PassThru
  if ($uninstall.ExitCode -notin $succeeded) { throw "MSI uninstall failed with $($uninstall.ExitCode)." }
}
if (Test-Path -LiteralPath $app.FullName) { throw 'Installed Appport executable remained after MSI uninstall.' }
if ($selfCheck.sourceRevision -ne $env:APPPORT_SOURCE_REVISION) { throw 'Installed MSI self-check source revision did not match the candidate.' }

$selfCheck | Add-Member -NotePropertyName msiUninstalled -NotePropertyValue $true
$selfCheck | Add-Member -NotePropertyName installedExecutableSha256 -NotePropertyValue $installedHash
$selfCheck | Add-Member -NotePropertyName installedProductVersion -NotePropertyValue $productVersion
$selfCheck | Add-Member -NotePropertyName candidateMsiSha256 -NotePropertyValue (Get-Sha256 $msiPath)
$selfCheck | Add-Member -NotePropertyName qualificationUtilitySha256 -NotePropertyValue (Get-Sha256 $utilityPath)
$selfCheck | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $report -Encoding utf8NoBOM
