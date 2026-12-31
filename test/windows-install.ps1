param(
  [Parameter(Mandatory)][ValidateSet('x64', 'arm64', 'ia32')][string]$Arch,
  [Parameter(Mandatory)][string]$Directory,
  [switch]$Upgrade
)
$ErrorActionPreference = 'Stop'
# Installation changes the current user's registry. Only use disposable hosted runners.
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:MT_AIGIS_RUNNER -ne 'github-hosted') { throw 'RUNNER_ENVIRONMENT' }
$product = if ($Arch -eq 'ia32') { 'MT-Aigis 32-bit' } else { 'MT-Aigis' }
$profileDir = Join-Path ([Environment]::GetFolderPath('ApplicationData')) $product
if (Test-Path -LiteralPath $profileDir) { throw $profileDir }
$setup = @(Get-ChildItem -LiteralPath $Directory -Filter "*-win-$Arch-setup.exe")
if ($setup.Count -ne 1) { throw $Directory }
$parent = Join-Path $env:RUNNER_TEMP "游戏 テスト & (1) $Arch"
$location = Join-Path $parent $product
$exe = Join-Path $location "$product.exe"
New-Item -ItemType Directory -Path $parent | Out-Null
$sentinel = New-Item -ItemType File -Path (Join-Path $parent 'keep.txt')

function Install-AigisFixture([string]$File, [string]$Arguments) {
  $result = Start-Process -FilePath $File -ArgumentList "/S /currentuser $Arguments" -PassThru -Wait
  if ($result.ExitCode -ne 0 -or !(Test-Path -LiteralPath $exe)) { throw $File }
}

$vault = Join-Path $profileDir 'secure/vault.json'
$config = Join-Path $profileDir 'secure/config.enc'
$keyFile = Join-Path $profileDir 'secure/desktop-key.enc'
function Test-AigisStartup {
  $app = Start-Process -FilePath $exe -ArgumentList '--host-resolver-rules="MAP * ~NOTFOUND"' -PassThru
  try {
    for ($i = 0; $i -lt 60; $i++) {
      $app.Refresh()
      if ($app.HasExited) { throw $exe }
      if ($app.MainWindowHandle -and (!$Upgrade -or (Test-Path $vault))) { break }
      Start-Sleep -Seconds 1
    }
    if (!$app.MainWindowHandle -or ($Upgrade -and !(Test-Path $vault))) { throw $exe }
    if (!$app.CloseMainWindow() -or !$app.WaitForExit(30000)) { throw $exe }
  } finally {
    if (!$app.HasExited) { $app.Kill($true) }
  }
}

if ($Upgrade) {
  $hashes = @{
    x64 = '5d066cba88d5f986efb50ee5e845f0364ed3ed55b8c1d1cefef1d0156e91117e'
    arm64 = '4d631d5c47395ba516e2da0106747d660271121209661342cfc601c06828fa86'
    ia32 = '6f9ca082e1cfad8910376af431c3dffe477a359aa5e57671fccdbc3752ec4b35'
  }
  $old = Join-Path $env:RUNNER_TEMP 'previous.exe'
  Invoke-WebRequest "https://github.com/KaguraMatsuri/MT-Aigis/releases/download/v1.9.0/MT-Aigis-1.9.0-win-$Arch-setup.exe" -OutFile $old
  if ((Get-FileHash $old).Hash -ne $hashes[$Arch]) { throw $old }
  Install-AigisFixture $old "/D=$location"
  New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
  node -e "require('fs').writeFileSync(process.argv[1], JSON.stringify(require('./test/fixtures/vault-formats.json').embeddedKeyV2))" (Join-Path $profileDir 'credentials.json')
  if ($LASTEXITCODE) { exit $LASTEXITCODE }
  Test-AigisStartup
  $before = Get-FileHash -LiteralPath $vault,$config,$keyFile
  Install-AigisFixture $setup[0].FullName '--updated'
  $unpacked = @(Get-ChildItem -LiteralPath $Directory -Directory -Filter '*-unpacked')
  if ($unpacked.Count -ne 1) { throw $Directory }
  $bundle = 'resources/app.asar'
  if ((Get-FileHash -LiteralPath (Join-Path $unpacked[0].FullName $bundle)).Hash -ne
      (Get-FileHash -LiteralPath (Join-Path $location $bundle)).Hash) { throw $bundle }
  foreach ($item in $before) {
    if ((Get-FileHash -LiteralPath $item.Path).Hash -ne $item.Hash) { throw $item.Path }
  }
} else {
  Install-AigisFixture $setup[0].FullName "/D=$location"
}

Test-AigisStartup
$ocr = Join-Path $location 'resources/ocr'
$libraries = @('msvcp140.dll', 'msvcp140_1.dll', 'vcruntime140.dll')
if ($Arch -eq 'x64') { $libraries += 'vcruntime140_1.dll' }
foreach ($library in $libraries) {
  if (!(Test-Path -LiteralPath (Join-Path $ocr $library))) { throw $library }
}
node test/ocr-smoke.cjs $ocr
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$uninstaller = @(Get-ChildItem -LiteralPath $location -Filter 'Uninstall *.exe')
if ($uninstaller.Count -ne 1) { throw $location }
$removed = Start-Process -FilePath $uninstaller[0].FullName -ArgumentList '/S' -Wait -PassThru
if ($removed.ExitCode -ne 0 -or (Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath $ocr) -or
    !(Test-Path -LiteralPath $sentinel.FullName)) { throw $location }
if ($Upgrade -and (!(Test-Path $vault) -or !(Test-Path $config) -or !(Test-Path $keyFile))) { throw $profileDir }
