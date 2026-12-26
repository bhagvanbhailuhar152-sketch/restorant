$ErrorActionPreference = 'Stop'

$rootDir = Split-Path -Parent $PSScriptRoot
$wrapperDir = Join-Path $rootDir 'android-wrapper'
$buildDir = Join-Path $wrapperDir 'build'
$resDir = Join-Path $wrapperDir 'res'
$keystorePath = Join-Path $wrapperDir 'gusto-release.keystore'
$outApkRoot = Join-Path $rootDir 'Gusto-Smart-QR.apk'
$outApkPublic = Join-Path $rootDir 'src\public\Gusto-Smart-QR.apk'

$jbrBin = 'C:\Program Files\Android\Android Studio\jbr\bin'
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:PATH = "$jbrBin;$env:PATH"
$sdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$androidJar = Join-Path $sdkRoot 'platforms\android-37.0\android.jar'
$buildTools = Join-Path $sdkRoot 'build-tools\36.0.0'

$aapt2 = Join-Path $buildTools 'aapt2.exe'
$aapt = Join-Path $buildTools 'aapt.exe'
$d8 = Join-Path $buildTools 'd8.bat'
$zipalign = Join-Path $buildTools 'zipalign.exe'
$apksigner = Join-Path $buildTools 'apksigner.bat'
$javac = Join-Path $jbrBin 'javac.exe'
$keytool = Join-Path $jbrBin 'keytool.exe'

foreach ($tool in @($aapt2, $aapt, $d8, $zipalign, $apksigner, $javac, $keytool, $androidJar)) {
  if (-not (Test-Path $tool)) {
    throw "Missing Android build dependency: $tool"
  }
}

# 1. Generate mipmap launcher icons from Gusto crest logo
Add-Type -AssemblyName System.Drawing
$logoSrc = [System.Drawing.Bitmap]::FromFile((Join-Path $rootDir 'src\assets\gusto-logo.jpg'))
$bgColor = [System.Drawing.Color]::FromArgb(255, 15, 28, 44)
$densities = @{
  'mipmap-mdpi'    = 48
  'mipmap-hdpi'    = 72
  'mipmap-xhdpi'   = 96
  'mipmap-xxhdpi'  = 144
  'mipmap-xxxhdpi' = 192
}
foreach ($kv in $densities.GetEnumerator()) {
  $folder = Join-Path $resDir $kv.Key
  New-Item -ItemType Directory -Force -Path $folder | Out-Null
  $sz = $kv.Value
  $bmp = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear($bgColor)
  $aspect = $logoSrc.Width / [double]$logoSrc.Height
  $targetH = $sz * 0.94
  $targetW = $targetH * $aspect
  $g.DrawImage($logoSrc, [float](($sz - $targetW) / 2.0), [float](($sz - $targetH) / 2.0), [float]$targetW, [float]$targetH)
  $bmp.Save((Join-Path $folder 'ic_launcher.png'), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
}
$logoSrc.Dispose()

# 2. Clean build directory
if (Test-Path $buildDir) { Remove-Item -Recurse -Force $buildDir }
$genDir = Join-Path $buildDir 'gen'
$classesDir = Join-Path $buildDir 'classes'
$dexDir = Join-Path $buildDir 'dex'
New-Item -ItemType Directory -Force -Path $genDir, $classesDir, $dexDir | Out-Null

# 3. Compile resources with aapt2
$resZip = Join-Path $buildDir 'res.zip'
& $aapt2 compile --dir $resDir -o $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

$unsignedApk = Join-Path $buildDir 'unsigned.apk'
& $aapt2 link -o $unsignedApk -I $androidJar --manifest (Join-Path $wrapperDir 'AndroidManifest.xml') --java $genDir $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# 4. Compile Java sources
$rJava = Join-Path $genDir 'com\gusto\smartqr\R.java'
$mainJava = Join-Path $wrapperDir 'src\com\gusto\smartqr\MainActivity.java'
& $javac -source 1.8 -target 1.8 -bootclasspath $androidJar -d $classesDir $rJava $mainJava
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

# 5. Convert classes to Dalvik bytecode (classes.dex)
$classFiles = Get-ChildItem -Path $classesDir -Recurse -Filter '*.class' | ForEach-Object { $_.FullName }
& $d8 --min-api 24 --lib $androidJar --output $dexDir @classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

# 6. Inject classes.dex into APK & zipalign
$workApk = Join-Path $buildDir 'with-dex.apk'
Copy-Item $unsignedApk $workApk -Force
Push-Location $dexDir
& $aapt add $workApk 'classes.dex' | Out-Null
$addCode = $LASTEXITCODE
Pop-Location
if ($addCode -ne 0) { throw "aapt add classes.dex failed" }

$alignedApk = Join-Path $buildDir 'aligned.apk'
& $zipalign -p -f 4 $workApk $alignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

# 7. Ensure signing keystore & sign APK (v1+v2+v3)
if (-not (Test-Path $keystorePath)) {
  & $keytool -genkeypair -noprompt -keystore $keystorePath -alias gusto -keyalg RSA -keysize 2048 -validity 10000 -storepass gustoqr2026 -keypass gustoqr2026 -dname "CN=Gusto Fine Dining, OU=SmartQR, O=Gusto Bistro, L=Ahmedabad, ST=Gujarat, C=IN"
  if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

& $apksigner sign --ks $keystorePath --ks-pass pass:gustoqr2026 --key-pass pass:gustoqr2026 --out $outApkRoot $alignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }

# Remove apksigner .idsig sidecar from workspace root if created beside APK
$idsig = "$outApkRoot.idsig"
if (Test-Path $idsig) { Remove-Item $idsig -Force }

& $apksigner verify --print-certs $outApkRoot
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

# Mirror into src/public for direct web download URL if needed
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $outApkPublic) | Out-Null
Copy-Item $outApkRoot $outApkPublic -Force

$info = Get-Item $outApkRoot
Write-Host ("SUCCESS: Built signed APK at {0} ({1:N0} bytes)" -f $outApkRoot, $info.Length)
