# Builds a made-up drive for DiskLens screenshots and the demo video. Every big file is sparse,
# so the tree looks like ~300 GB while using almost no disk. Nothing here is real user data.
#
#   ./make-demo-tree.ps1 -Root <empty folder> -Phase 1   # the "before" state
#   ./make-demo-tree.ps1 -Root <same folder>  -Phase 2   # changes on top of it, for Growth
#
# Map the folder to a drive letter (subst X: <folder>) so the cache rules that look under
# X:\Users\<name> match, then scan X:\ once after each phase.
param(
  [Parameter(Mandatory)] [string] $Root,
  [ValidateSet(1, 2)] [int] $Phase = 1
)
$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class Sparse {
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool DeviceIoControl(SafeFileHandle h, uint code, IntPtr inBuf, uint inSize,
    IntPtr outBuf, uint outSize, out uint returned, IntPtr overlapped);
  public static void Create(string path, long size) {
    using (var fs = new FileStream(path, FileMode.Create, FileAccess.ReadWrite)) {
      uint n;
      if (!DeviceIoControl(fs.SafeFileHandle, 0x900C4, IntPtr.Zero, 0, IntPtr.Zero, 0, out n, IntPtr.Zero))
        throw new IOException("FSCTL_SET_SPARSE failed: " + Marshal.GetLastWin32Error());
      fs.SetLength(size);
    }
  }
}
"@

$MB = 1MB; $GB = 1GB
$rand = [System.Random]::new(42 + $Phase)

function File([string] $rel, [double] $bytes, [datetime] $when = (Get-Date).AddDays(-3)) {
  $path = Join-Path $Root $rel
  New-Item -ItemType Directory -Force -Path (Split-Path $path) | Out-Null
  [Sparse]::Create($path, [long] $bytes)
  (Get-Item -LiteralPath $path -Force).LastWriteTime = $when
}

function Text([string] $rel, [string] $body, [datetime] $when = (Get-Date).AddDays(-3)) {
  $path = Join-Path $Root $rel
  New-Item -ItemType Directory -Force -Path (Split-Path $path) | Out-Null
  Set-Content -LiteralPath $path -Value $body -NoNewline
  (Get-Item -LiteralPath $path -Force).LastWriteTime = $when
}

# Spreads $total bytes over $count files in $count/4 subfolders of $dir.
function Many([string] $dir, [int] $count, [double] $total, [string] $ext, [datetime] $when = (Get-Date).AddDays(-3)) {
  $each = $total / $count
  for ($i = 0; $i -lt $count; $i++) {
    $sub = "pkg-{0:d3}" -f [int][math]::Floor($i / 4)
    $size = $each * (0.4 + 1.2 * $rand.NextDouble())
    File "$dir\$sub\file-$i$ext" $size $when
  }
}

$old = (Get-Date).AddDays(-240)
$older = (Get-Date).AddDays(-400)
$recent = (Get-Date).AddDays(-2)
$home_ = "Users\sam"

if ($Phase -eq 1) {
  # Windows and system files
  File "hiberfil.sys" (12.8 * $GB)
  File "pagefile.sys" (16 * $GB)
  File "swapfile.sys" (256 * $MB)
  Many "Windows.old\Windows" 40 (18.4 * $GB) ".dll" $older
  Many "Windows\SoftwareDistribution\Download" 12 (4.2 * $GB) ".cab"
  Many "Windows\System32" 60 (9.6 * $GB) ".dll" $older
  Many "Windows\Temp" 20 (1.1 * $GB) ".tmp"
  Many '$Recycle.Bin\S-1-5-21-1000' 8 (3.4 * $GB) ".bin"
  Many "Program Files\Adobe" 30 (11.2 * $GB) ".dll" $old
  Many "Program Files\Microsoft Office" 30 (6.8 * $GB) ".dll" $old
  Many "Program Files\Steam\steamapps\common" 24 (48.5 * $GB) ".pak" $old

  # Big disk images and model caches in the user's home
  File "$home_\AppData\Local\Docker\wsl\disk\docker_data.vhdx" (38.3 * $GB) $recent
  File "$home_\AppData\Local\Packages\CanonicalGroupLimited.Ubuntu_79rhkp1fndgsc\LocalState\ext4.vhdx" (21.6 * $GB) $recent
  Many "$home_\AppData\Local\Temp" 80 (6.3 * $GB) ".tmp"
  Many "$home_\AppData\Local\npm-cache\_cacache" 60 (3.1 * $GB) ""
  Many "$home_\AppData\Local\pip\cache\http" 40 (2.4 * $GB) ""
  Many "$home_\AppData\Local\Google\Chrome\User Data\Default\Cache" 40 (1.2 * $GB) ""
  Many "$home_\.cargo\registry" 40 (1.8 * $GB) ".crate"
  Many "$home_\.gradle\caches" 40 (5.2 * $GB) ".jar"
  Many "$home_\.ollama\models\blobs" 4 (14.1 * $GB) ""
  Many "$home_\.cache\huggingface\hub" 6 (9.3 * $GB) ".safetensors"

  # Personal files
  Many "$home_\Videos\Holiday 2025" 14 (22.4 * $GB) ".mp4" $old
  Many "$home_\Pictures\Camera Roll" 120 (8.1 * $GB) ".jpg" $old
  Many "$home_\Documents" 60 (2.2 * $GB) ".pdf" $old
  File "$home_\Downloads\ubuntu-24.04-desktop-amd64.iso" (5.8 * $GB) $older
  File "$home_\Downloads\Win11_24H2_English_x64.iso" (5.4 * $GB) $older
  Many "$home_\Downloads\installers" 16 (3.6 * $GB) ".exe" $old

  # Code projects, with their build output and dependencies
  $code = "$home_\Code"
  Text "$code\shop-web\package.json" '{ "name": "shop-web" }' $recent
  Text "$code\shop-web\src\index.ts" "export {};" $recent
  Many "$code\shop-web\node_modules" 320 (1.6 * $GB) ".js" $recent
  Many "$code\shop-web\.next\cache" 40 (0.9 * $GB) ".pack" $recent

  Text "$code\old-landing\package.json" '{ "name": "old-landing" }' $old
  Text "$code\old-landing\src\index.js" "" $old
  Many "$code\old-landing\node_modules" 280 (1.2 * $GB) ".js" $old

  Text "$code\ml-notebook\train.py" "" $old
  Text "$code\ml-notebook\.venv\pyvenv.cfg" "home = C:\Python312" $old
  Many "$code\ml-notebook\.venv\Lib\site-packages" 120 (4.1 * $GB) ".pyd" $old
  Many "$code\ml-notebook\data" 10 (6.4 * $GB) ".parquet" $old

  Text "$code\rust-cli\Cargo.toml" "[package]`nname = `"rust-cli`"" $recent
  Text "$code\rust-cli\src\main.rs" "fn main() {}" $recent
  Many "$code\rust-cli\target\debug" 90 (7.9 * $GB) ".rlib" $recent

  Text "$code\android-app\build.gradle" "" $old
  Text "$code\android-app\settings.gradle" "" $old
  Many "$code\android-app\build" 50 (2.3 * $GB) ".apk" $old
  Many "$code\android-app\.gradle" 20 (0.7 * $GB) ".bin" $old
}
else {
  # A week later: Docker grew, a new model was pulled, a new project and more downloads.
  File "$home_\AppData\Local\Docker\wsl\disk\docker_data.vhdx" (46.9 * $GB) $recent
  Many "$home_\.ollama\models\blobs-new" 2 (4.7 * $GB) "" $recent
  Many "$home_\AppData\Local\Temp\setup" 30 (2.6 * $GB) ".tmp" $recent
  File "$home_\Downloads\davinci-resolve-setup.zip" (3.1 * $GB) $recent
  Text "$home_\Code\video-app\package.json" '{ "name": "video-app" }' $recent
  Many "$home_\Code\video-app\node_modules" 300 (1.9 * $GB) ".js" $recent
  Many "$home_\Code\rust-cli\target\release" 40 (3.2 * $GB) ".rlib" $recent
}
# Give each folder the date of its newest content, deepest first, as real folders would show.
Get-ChildItem -LiteralPath $Root -Directory -Recurse -Force |
  Sort-Object { $_.FullName.Length } -Descending |
  ForEach-Object {
    $newest = Get-ChildItem -LiteralPath $_.FullName -Force | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($newest) { $_.LastWriteTime = $newest.LastWriteTime }
  }
"Phase $Phase built under $Root"
