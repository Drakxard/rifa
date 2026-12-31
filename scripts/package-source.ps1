$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
New-Item -ItemType Directory -Force -Path artifacts | Out-Null
$taskVersion = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
$taskOutput = Join-Path $taskRoot "artifacts/rifa-proyecto-$taskVersion.zip"
$taskFiles = @(& git ls-files --cached --others --exclude-standard) | Sort-Object -Unique
$taskStream = [System.IO.File]::Open($taskOutput,[System.IO.FileMode]::Create)
$taskArchive = New-Object System.IO.Compression.ZipArchive($taskStream,[System.IO.Compression.ZipArchiveMode]::Create)
$taskCount = 0
try {
    foreach ($taskRelative in $taskFiles) {
        if ($taskRelative -match '^(\.git/|\.tools/|\.vercel/|signing/|artifacts/|node_modules/|dist/|test-results/|playwright-report/|coverage/)') { continue }
        if ($taskRelative -match '(^|/)\.env' -and $taskRelative -ne '.env.example') { continue }
        if ($taskRelative -match '\.(apk|jks|keystore|log)$|signing\.properties$|^android/local\.properties$|^android/.*/build/|^android/\.gradle/') { continue }
        $taskAbsolute = [System.IO.Path]::GetFullPath((Join-Path $taskRoot $taskRelative))
        if (-not $taskAbsolute.StartsWith($taskRoot + [System.IO.Path]::DirectorySeparatorChar,[System.StringComparison]::OrdinalIgnoreCase)) { throw 'Archivo fuera del proyecto.' }
        if (-not (Test-Path -LiteralPath $taskAbsolute -PathType Leaf)) { continue }
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($taskArchive,$taskAbsolute,$taskRelative.Replace('\','/'),[System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        $taskCount++
    }
} finally { $taskArchive.Dispose(); $taskStream.Dispose() }
Write-Output "Proyecto empaquetado: $taskCount archivos, sin credenciales ni firma privada."
Get-FileHash -LiteralPath $taskOutput -Algorithm SHA256 | Select-Object Hash,Path
