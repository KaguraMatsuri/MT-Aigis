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
  if ($result.ExitCode -eq 0 -and (Test-Path -LiteralPath $exe)) { return }

  # electron-builder stores InstallLocation under the same GUID as the uninstall entry.
  $registry = @(foreach ($hive in 'HKCU:', 'HKLM:') {
    Get-ItemProperty -Path "$hive\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -like "$product*" } |
      Select-Object PSPath, DisplayVersion, DisplayIcon, UninstallString, @{
        Name = 'InstallLocation'
        Expression = { Get-ItemPropertyValue -LiteralPath "$hive\Software\$($_.PSChildName)" -Name InstallLocation -ErrorAction SilentlyContinue }
      }
  })
  $roots = @($location, "$env:LOCALAPPDATA\Programs\$product") + @($registry.InstallLocation)
  [ordered]@{
    File = $File
    ExitCode = $result.ExitCode
    Expected = $exe
    DirectoryExists = Test-Path -LiteralPath $location -PathType Container
    Registry = $registry
    Files = @(foreach ($root in ($roots | Where-Object { $_ } | Sort-Object -Unique)) {
      Get-ChildItem -LiteralPath $root -Force -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName
    })
    Executables = @(Get-ChildItem -LiteralPath $parent -Filter '*.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
  } | ConvertTo-Json -Depth 4 -Compress | Write-Host
  if ($result.ExitCode -ne 0) { throw "$File ($($result.ExitCode))" }
  # Only the pinned 1.9.0 ARM64 installer can leave this registered, incomplete install.
  if ($Upgrade -and $Arch -eq 'arm64' -and $File -eq $old -and
      $registry.Count -eq 1 -and $registry[0].DisplayVersion -eq '1.9.0' -and
      $registry[0].InstallLocation -eq $location -and
      (Test-Path -LiteralPath (Join-Path $location "Uninstall $product.exe")) -and
      (Test-Path -LiteralPath (Join-Path $location 'resources/app.asar'))) { return }
  throw $exe
}

$vault = Join-Path $profileDir 'secure/vault.json'
$config = Join-Path $profileDir 'secure/config.enc'
$keyFile = Join-Path $profileDir 'secure/desktop-key.enc'
function Test-AigisStartup([string]$Program, [switch]$RequireVault) {
  $app = Start-Process -FilePath $Program -ArgumentList '--host-resolver-rules="MAP * ~NOTFOUND"' -PassThru
  try {
    for ($i = 0; $i -lt 60; $i++) {
      $app.Refresh()
      if ($app.HasExited) { throw $Program }
      if ($app.MainWindowHandle -ne [IntPtr]::Zero -and (!$RequireVault -or (Test-Path $vault))) { break }
      Start-Sleep -Seconds 1
    }
    if ($app.MainWindowHandle -eq [IntPtr]::Zero -or ($RequireVault -and !(Test-Path $vault))) { throw $Program }
    if (!$app.CloseMainWindow() -or !$app.WaitForExit(30000)) { throw $Program }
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
  $previousExe = $exe
  if ($Arch -eq 'arm64' -and !(Test-Path -LiteralPath $exe)) {
    # Run the original payload separately. Only the new installer may repair $location.
    $source = Join-Path $env:RUNNER_TEMP 'previous-arm64'
    7z.exe e $old '-ir!app-arm64.7z' "-o$source" -y | Out-Null
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    7z.exe x (Join-Path $source 'app-arm64.7z') "-o$source" -y | Out-Null
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $previousExe = Join-Path $source "$product.exe"
    if ((Get-FileHash -LiteralPath $previousExe).Hash -ne 'f657101c44e83b0a209ef6fe5c0369d06e255c593e542536c742045d36752c13') { throw $previousExe }
  }
  New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
  # A clean offline launch need not save any settings. Seed a legacy profile for the old app to migrate.
  $fixture = @'
const path = require('node:path');
const { SecureConfigStore, defaultConfig } = require('./lib/secure-config');
const profile = process.argv[1];
new SecureConfigStore(path.join(profile, 'secure')).save(defaultConfig());
require('node:fs').writeFileSync(path.join(profile, 'credentials.json'), JSON.stringify(require('./test/fixtures/vault-formats.json').embeddedKeyV2));
'@
  node -e $fixture $profileDir
  if ($LASTEXITCODE) { exit $LASTEXITCODE }
  Test-AigisStartup $previousExe -RequireVault
  $before = Get-FileHash -LiteralPath $vault,$config,$keyFile
  Install-AigisFixture $setup[0].FullName '--updated'
  foreach ($item in $before) {
    if ((Get-FileHash -LiteralPath $item.Path).Hash -ne $item.Hash) { throw $item.Path }
  }
} else {
  Install-AigisFixture $setup[0].FullName "/D=$location"
}

function Test-AigisInstallation([switch]$ExistingProfile) {
  if ($Upgrade) {
    $unpacked = @(Get-ChildItem -LiteralPath $Directory -Directory -Filter '*-unpacked')
    if ($unpacked.Count -ne 1) { throw $Directory }
    $root = $unpacked[0].FullName
    $files = @('resources/app.asar')
    if ($Arch -eq 'arm64') {
      $files += Get-ChildItem -LiteralPath $root -Recurse -File |
        Where-Object { $_.Extension -in '.exe', '.dll' } |
        ForEach-Object { [IO.Path]::GetRelativePath($root, $_.FullName) }
    }
    foreach ($file in $files) {
      if ((Get-FileHash -LiteralPath (Join-Path $root $file)).Hash -ne
          (Get-FileHash -LiteralPath (Join-Path $location $file)).Hash) { throw $file }
    }
  }
  Test-AigisStartup $exe -RequireVault:$ExistingProfile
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
  if ($ExistingProfile -and (!(Test-Path $vault) -or !(Test-Path $config) -or !(Test-Path $keyFile))) { throw $profileDir }
}

Test-AigisInstallation -ExistingProfile:$Upgrade
if ($Upgrade -and $Arch -eq 'arm64') {
  # Verify a fresh install without the migrated profile or the previous installation.
  Rename-Item -LiteralPath $profileDir -NewName "$product-recovered"
  Install-AigisFixture $setup[0].FullName "/D=$location"
  Test-AigisInstallation
}
