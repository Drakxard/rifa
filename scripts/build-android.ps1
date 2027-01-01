param([string]$ApiUrl = '')
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
if (Test-Path -LiteralPath '.tools/node-dir.txt') {
    $taskNodeDir = (Get-Content -LiteralPath '.tools/node-dir.txt' -Raw).Trim()
    $env:PATH = "$taskNodeDir;$env:PATH"
}
if (Test-Path -LiteralPath '.tools/java-dir.txt') {
    $env:JAVA_HOME = (Get-Content -LiteralPath '.tools/java-dir.txt' -Raw).Trim()
    $env:PATH = "$env:JAVA_HOME/bin;$env:PATH"
}
if ($ApiUrl) { $env:VITE_API_BASE_URL = $ApiUrl }
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
if (-not (Test-Path -LiteralPath "$env:JAVA_HOME/bin/keytool.exe")) { throw 'Instalá JDK 25 y configurá JAVA_HOME.' }
New-Item -ItemType Directory -Force -Path 'signing','artifacts' | Out-Null
$taskStore = Join-Path $taskRoot 'signing/rifa-test.jks'
$taskProps = Join-Path $taskRoot 'signing/signing.properties'
if (-not (Test-Path -LiteralPath $taskStore)) {
    if (Test-Path -LiteralPath $taskProps) { throw 'Hay configuración de firma pero falta su keystore. Restaurá el original para conservar las actualizaciones.' }
    $taskBytes = New-Object byte[] 32
    $taskRandom = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $taskRandom.GetBytes($taskBytes)
    $taskRandom.Dispose()
    $env:RIFA_STORE_PASSWORD = [Convert]::ToBase64String($taskBytes)
    & "$env:JAVA_HOME/bin/keytool.exe" -genkeypair -keystore $taskStore -storetype PKCS12 -alias rifa -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Rifa pruebas, O=Rifa, C=AR' '-storepass:env' RIFA_STORE_PASSWORD '-keypass:env' RIFA_STORE_PASSWORD
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear la firma.' }
    @("storePassword=$env:RIFA_STORE_PASSWORD", 'keyAlias=rifa', "keyPassword=$env:RIFA_STORE_PASSWORD") | Set-Content -LiteralPath $taskProps -Encoding ASCII
    Remove-Item Env:\RIFA_STORE_PASSWORD
}
if (-not (Test-Path -LiteralPath $taskProps)) { throw 'Restaurá signing/signing.properties; no se reemplazará la firma existente.' }
& npm.cmd run android:sync
if ($LASTEXITCODE -ne 0) { throw 'Falló la preparación de la app.' }
$taskSdkPath = $env:ANDROID_HOME.Replace('\','/')
Set-Content -LiteralPath 'android/local.properties' -Value "sdk.dir=$taskSdkPath" -Encoding ASCII
Push-Location -LiteralPath 'android'
try {
    & .\gradlew.bat assembleRelease --console=plain
    if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación Android.' }
} finally { Pop-Location }
$taskVersion = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
$taskApk = "artifacts/rifa-$taskVersion.apk"
Copy-Item -LiteralPath 'android/app/build/outputs/apk/release/app-release.apk' -Destination $taskApk -Force
& node --import tsx scripts/publish-android.ts
if ($LASTEXITCODE -ne 0) { throw 'No se pudo preparar la publicación de la actualización.' }
Get-FileHash -LiteralPath $taskApk -Algorithm SHA256 | Select-Object Hash,Path
