# The desktop's shortcuts and places, sorted into groups (Games, Create, Files, ...). Used by the desktop theme and by the
# ship's app deck (ship-apps.ps1), so both always show the same. Needs $GroupsFile (may be empty): Chris's own groups.
$sh = New-Object -ComObject WScript.Shell
$rules = [ordered]@{
  'Create'    = 'blender|audacity|\bobs\b|obs64|tiktok live|vtube|animate|kindle create|adobe|acrobat|photoshop|premiere|davinci|gimp|krita|paint'
  'Games'     = 'steam://rungameid|steamapps|riot|league of legends|battle\.net|warcraft|ascension|minecraft|tlauncher|epic games|gog|ubisoft|warframe|vrchat|\bgames?\b'
  'AI & Code' = 'grok|lm studio|opencode|opensteward|cursor|vs ?code|visual studio|ollama|luna|claude|python|github'
  'Web & TV'  = '^https?://|chrome|brave|firefox|msedge|opera|live stream|webtv|\btv\b'
  'Tools'     = 'bitdefender|vpn|recuva|vlc|7-zip|ccleaner|winrar|everything|powertoys'
}
$custom = @{}
if ($GroupsFile -and (Test-Path -LiteralPath $GroupsFile)) {
  try { (Get-Content -LiteralPath $GroupsFile -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $custom[$_.Name.ToLower()] = [string]$_.Value } } catch { }
}
function Get-Items {
  $items = New-Object System.Collections.ArrayList
  foreach ($d in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'))) {
    if (-not (Test-Path -LiteralPath $d)) { continue }
    foreach ($f in Get-ChildItem -LiteralPath $d -Force) {
      if ($f.Name -eq 'desktop.ini' -or $f.Attributes -band [IO.FileAttributes]::Hidden) { continue }
      $target = ''; $isDir = $f.PSIsContainer
      if ($f.Extension -eq '.lnk') { try { $target = $sh.CreateShortcut($f.FullName).TargetPath; if ($target -and (Test-Path -LiteralPath $target -PathType Container)) { $isDir = $true } } catch { } }
      elseif ($f.Extension -eq '.url') { $target = ((Get-Content -LiteralPath $f.FullName -ErrorAction SilentlyContinue) | Where-Object { $_ -like 'URL=*' } | Select-Object -First 1) -replace '^URL=' }
      $name = if ($f.PSIsContainer) { $f.Name } else { $f.BaseName }
      $group = $custom[$name.ToLower()]
      if (-not $group) {
        if ($isDir -or ($f.Extension -notin '.lnk', '.url', '.exe')) { $group = 'Files' }
        else {
          $hay = "$name $target".ToLower()
          foreach ($k in $rules.Keys) { if ($hay -match $rules[$k]) { $group = $k; break } }
          if (-not $group) { $group = 'Apps' }
        }
      }
      [void]$items.Add([pscustomobject]@{ Name = $name; Path = $f.FullName; Target = $target; Group = $group; IsDir = $isDir; Kind = 'file' })
    }
  }
  # the desktop's own places, since its icons are hidden
  $script:downloads = try { (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path } catch { Join-Path $env:USERPROFILE 'Downloads' }
  foreach ($p in @(@('This PC', 'shell:MyComputerFolder', 'thispc'), @('Recycle Bin', 'shell:RecycleBinFolder', 'recyclebin'), @('Downloads', 'shell:Downloads', $script:downloads), @('Documents', 'shell:Personal', [Environment]::GetFolderPath('MyDocuments')), @('Settings', 'ms-settings:', ''))) {
    [void]$items.Add([pscustomobject]@{ Name = $p[0]; Path = $p[1]; Target = $p[2]; Group = 'System'; IsDir = $p[1] -notlike 'ms-settings*'; Kind = 'shell' })
  }
  $items | Sort-Object Name
}
