# The ship's app deck: prints the desktop's shortcuts with their own icons, as one line of JSON. Starts nothing.
param([string]$GroupsFile = '')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName System.Drawing
. (Join-Path $PSScriptRoot 'native.ps1')
. (Join-Path $PSScriptRoot 'desktop-items.ps1')
Use-NativeCalls -Name 'shipicons' -Namespace 'ShipIcons' -Class 'Win' -Members @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern uint PrivateExtractIcons(string file, int index, int cx, int cy, [Out] System.IntPtr[] icons, [Out] uint[] ids, uint n, uint flags);
[DllImport("user32.dll")] public static extern bool DestroyIcon(System.IntPtr h);
'@

function Get-Png($item) {
  # where the picture comes from: the shortcut's own icon, else the program, else what Windows shows for the file
  $file = ''; $index = 0
  try {
    if ($item.Path -like '*.lnk') { $loc = $sh.CreateShortcut($item.Path).IconLocation; if ($loc -match '^(.+),(-?\d+)$') { $file = [Environment]::ExpandEnvironmentVariables($Matches[1]); $index = [int]$Matches[2] } }
    elseif ($item.Path -like '*.url') { $t = Get-Content -LiteralPath $item.Path; $file = [string](($t | Where-Object { $_ -like 'IconFile=*' } | Select-Object -First 1) -replace '^IconFile='); $index = [int]('0' + (($t | Where-Object { $_ -match '^IconIndex=\d+$' } | Select-Object -First 1) -replace '^IconIndex=')) }
  } catch { }
  if (-not $file -and $item.Target -like '*.exe') { $file = $item.Target }
  $bmp = $null
  if ($file -and (Test-Path -LiteralPath $file -PathType Leaf)) {
    $h = New-Object IntPtr[] 1; $ids = New-Object uint32[] 1
    if ([ShipIcons.Win]::PrivateExtractIcons($file, $index, 128, 128, $h, $ids, 1, 0) -gt 0 -and $h[0] -ne [IntPtr]::Zero) { $bmp = [System.Drawing.Icon]::FromHandle($h[0]).ToBitmap(); [void][ShipIcons.Win]::DestroyIcon($h[0]) }
  }
  if (-not $bmp -and -not $item.IsDir -and $item.Kind -eq 'file') { $i = [System.Drawing.Icon]::ExtractAssociatedIcon($item.Path); if ($i) { $bmp = $i.ToBitmap(); $i.Dispose() } }
  if (-not $bmp) { return '' }
  $ms = New-Object IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  [Convert]::ToBase64String($ms.ToArray())
}
$out = foreach ($it in Get-Items) {
  $png = ''; try { $png = Get-Png $it } catch { }
  $words = ''; if ($it.Path -like '*.lnk') { try { $words = [string]$sh.CreateShortcut($it.Path).Arguments } catch { } }
  [pscustomobject]@{ args = $words; name = $it.Name; path = $it.Path; target = [string]$it.Target; group = $it.Group; dir = [bool]$it.IsDir; kind = $it.Kind; png = $png }
}
[Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject @($out)))
