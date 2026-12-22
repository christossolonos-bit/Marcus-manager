# The animated desktop theme: a native Windows layer (WPF, drawn by the graphics card) that takes the place of the
# desktop while the assistant runs. An original holographic design: a glowing core with turning rings, Chris's
# desktop shortcuts grouped in rings around it (Games, Create, AI & Code, Web & TV, Tools, Files, System), and live
# panels for the PC and the agents. Click a group and it unfolds into its apps; click one to start it. Click the
# core (or right-click anywhere, or press Esc) to fold it back.
# The normal desktop icons are hidden while it runs and shown again when it closes. It closes by itself when the
# server (ServerPid) ends. Nothing here is compiled: the layout is WPF objects, and Windows' own calls are a few
# small declarations, built once into data\native (see native.ps1).
# Folders open inside the theme (desktop-folders.ps1), and widgets show the assistant itself: a chat, the agents
# live, the PC and the agents' thoughts (desktop-widgets.ps1).
#   desktop-theme.ps1 -ServerPid 1234 -InfoFile data\wallpaper\info.json -GroupsFile data\desktop-groups.json
#                     -ServerUrl http://127.0.0.1:8790 -WidgetsFile data\desktop-widgets.json
param([int]$ServerPid = 0, [string]$InfoFile = '', [string]$GroupsFile = '', [string]$Accent = '#00d8ff',
  [string]$ServerUrl = '', [string]$WidgetsFile = '', [string]$Centre = 'atom', # or reactor: the 3D arc reactor
  [string]$Robot = 'on', [double]$MateEvery = 6, # the little robot (desktop-mate.ps1): off, or how many minutes between visits (about)
  # testing: save a picture of the theme itself (nothing else on the screen), then close
  [string]$Snapshot = '', [string]$SnapshotGroup = '', [string]$SnapshotFolder = '', [string]$SnapshotSay = '', [int]$SnapshotWait = 4, [int]$SnapshotSayWait = 40, [string]$SnapshotClick = '', [string]$SnapshotLive = '', [string]$TestOpen = '', [string]$SnapshotEye = '', [string]$SnapshotHover = '', [switch]$KeepIcons)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Drawing
. (Join-Path $PSScriptRoot 'native.ps1')
Use-NativeCalls -Name 'deskcalls' -Namespace 'Desk' -Class 'Win' -Members @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern System.IntPtr FindWindowEx(System.IntPtr p, System.IntPtr a, string c, string t);
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int cmd);
[DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr h, System.IntPtr after, int x, int y, int cx, int cy, uint flags);
[DllImport("user32.dll")] public static extern int GetWindowLong(System.IntPtr h, int i);
[DllImport("user32.dll")] public static extern int SetWindowLong(System.IntPtr h, int i, int v);
'@

# ---------- the desktop's own icons: hidden while the theme runs ----------
function Get-IconList {
  $null_ = [NullString]::Value
  $def = [IntPtr]::Zero
  $prog = [Desk.Win]::FindWindowEx([IntPtr]::Zero, [IntPtr]::Zero, 'Progman', $null_)
  if ($prog -ne [IntPtr]::Zero) { $def = [Desk.Win]::FindWindowEx($prog, [IntPtr]::Zero, 'SHELLDLL_DefView', $null_) }
  if ($def -eq [IntPtr]::Zero) {
    $w = [IntPtr]::Zero
    do { $w = [Desk.Win]::FindWindowEx([IntPtr]::Zero, $w, 'WorkerW', $null_); if ($w -ne [IntPtr]::Zero) { $def = [Desk.Win]::FindWindowEx($w, [IntPtr]::Zero, 'SHELLDLL_DefView', $null_) } } while ($w -ne [IntPtr]::Zero -and $def -eq [IntPtr]::Zero)
  }
  if ($def -eq [IntPtr]::Zero) { return [IntPtr]::Zero }
  [Desk.Win]::FindWindowEx($def, [IntPtr]::Zero, 'SysListView32', $null_)
}
$iconList = Get-IconList
function Show-DesktopIcons([bool]$show) { if ($iconList -ne [IntPtr]::Zero) { [void][Desk.Win]::ShowWindow($iconList, $(if ($show) { 5 } else { 0 })) } }

# ---------- the shortcuts, in groups ----------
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
$items = @(Get-Items)
$order = @('Apps', 'Games', 'Create', 'AI & Code', 'Web & TV', 'Tools', 'Files', 'System')
$groups = @($order | Where-Object { $g = $_; @($items | Where-Object Group -eq $g).Count } | ForEach-Object { $g = $_; [pscustomobject]@{ Name = $g; Items = @($items | Where-Object Group -eq $g) } })
# groups someone named themselves come after the usual ones
$extra = @($items | ForEach-Object Group | Sort-Object -Unique | Where-Object { $_ -notin $order })
foreach ($g in $extra) { $groups += [pscustomobject]@{ Name = $g; Items = @($items | Where-Object Group -eq $g) } }
# the ship (public/ship): one press opens it, so it has no apps to unfold
$ship = [pscustomobject]@{ Name = 'The ship'; Path = "$ServerUrl/ship/"; Target = ''; Group = 'Ship'; IsDir = $false; Kind = 'ship' }
if ($ServerUrl) { $groups += [pscustomobject]@{ Name = 'Ship'; Items = @($ship) } }

# icons: the real ones (32 px from Windows), drawn a little larger
$iconCache = @{}
function Get-Icon($item) {
  if ($iconCache.ContainsKey($item.Path)) { return $iconCache[$item.Path] }
  $img = $null
  try {
    if ($item.Kind -eq 'file' -and -not ($item.IsDir -and $item.Path -notlike '*.lnk')) {
      # the app's own icon (a shortcut's icon has Windows' little arrow on it)
      $src = if ($item.Target -and $item.Target -notmatch '^[a-z]+://' -and (Test-Path -LiteralPath $item.Target -PathType Leaf)) { $item.Target } else { $item.Path }
      $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($src)
      if ($ico) {
        $img = [System.Windows.Interop.Imaging]::CreateBitmapSourceFromHIcon($ico.Handle, [System.Windows.Int32Rect]::Empty, [System.Windows.Media.Imaging.BitmapSizeOptions]::FromEmptyOptions())
        $img.Freeze(); $ico.Dispose()
      }
    }
  } catch { }
  $iconCache[$item.Path] = $img
  $img
}

# ---------- drawing helpers ----------
$W = [System.Windows.SystemParameters]::PrimaryScreenWidth
$H = [System.Windows.SystemParameters]::PrimaryScreenHeight
$k = $H / 1080.0
$cx = $W / 2; $cy = $H * 0.47
$ac = [System.Windows.Media.ColorConverter]::ConvertFromString($Accent)
function Col([int]$a, $c = $ac) { [System.Windows.Media.Color]::FromArgb([byte]$a, $c.R, $c.G, $c.B) }
function Brush([int]$a, $c = $ac) { $b = New-Object System.Windows.Media.SolidColorBrush (Col $a $c); $b.Freeze(); $b }
$hot = [System.Windows.Media.Color]::FromRgb([byte][Math]::Min(255, $ac.R + 120), [byte][Math]::Min(255, $ac.G + 60), [byte][Math]::Min(255, $ac.B + 30))
$white = [System.Windows.Media.Color]::FromRgb(230, 250, 255)
$font = New-Object System.Windows.Media.FontFamily 'Bahnschrift, Segoe UI'
function Anim($from, $to, [double]$secs, [bool]$forever = $false, [double]$delay = 0, [bool]$ease = $true) {
  $a = New-Object System.Windows.Media.Animation.DoubleAnimation($from, $to, (New-Object System.Windows.Duration ([TimeSpan]::FromSeconds($secs))))
  if ($forever) { $a.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever; [System.Windows.Media.Animation.Timeline]::SetDesiredFrameRate($a, 30) } # slow, endless movement: 30 a second is smooth, and lighter
  if ($delay) { $a.BeginTime = [TimeSpan]::FromSeconds($delay) }
  if ($ease -and -not $forever) { $e = New-Object System.Windows.Media.Animation.CubicEase; $e.EasingMode = 'EaseOut'; $a.EasingFunction = $e }
  $a
}
function Ring($r, $thick, $alpha, $dash = $null) {
  $e = New-Object System.Windows.Shapes.Ellipse
  $e.Width = 2 * $r; $e.Height = 2 * $r; $e.Stroke = Brush $alpha; $e.StrokeThickness = $thick
  if ($dash) { $e.StrokeDashArray = New-Object System.Windows.Media.DoubleCollection (,[double[]]$dash) }
  [System.Windows.Controls.Canvas]::SetLeft($e, $cx - $r); [System.Windows.Controls.Canvas]::SetTop($e, $cy - $r)
  $e.RenderTransformOrigin = New-Object System.Windows.Point 0.5, 0.5
  $e.IsHitTestVisible = $false
  $e
}
function Spin($el, [double]$secs) {
  $t = New-Object System.Windows.Media.RotateTransform 0
  $el.RenderTransform = $t
  $t.BeginAnimation([System.Windows.Media.RotateTransform]::AngleProperty, (Anim 0 ($(if ($secs -lt 0) { -360 } else { 360 })) ([Math]::Abs($secs)) $true))
}
function Text($s, $size, $color, $weight = 'Normal', $spacing = 0) {
  $t = New-Object System.Windows.Controls.TextBlock
  $t.Text = $s; $t.FontFamily = $font; $t.FontSize = $size; $t.Foreground = (New-Object System.Windows.Media.SolidColorBrush $color); $t.FontWeight = $weight
  $t.IsHitTestVisible = $false
  $t
}
# drawn relief for the small things on the panels (buttons, bars, title bars): light from above, dark below
function Relief([int]$top, [int]$bottom, $c = $ac) {
  $b = New-Object System.Windows.Media.LinearGradientBrush; $b.StartPoint = New-Object System.Windows.Point 0, 0; $b.EndPoint = New-Object System.Windows.Point 0, 1
  foreach ($s in @(0, $top), @(0.45, [int](($top + 2 * $bottom) / 3)), @(1, $bottom)) { $b.GradientStops.Add((New-Object System.Windows.Media.GradientStop (Col $s[1] $c), $s[0])) }
  $b.Freeze(); $b
}
function Place($el, $x, $y) { [System.Windows.Controls.Canvas]::SetLeft($el, $x); [System.Windows.Controls.Canvas]::SetTop($el, $y) }
function Glow($el, $radius = 18, $alpha = 220) { $fx = New-Object System.Windows.Media.Effects.DropShadowEffect; $fx.Color = $ac; $fx.BlurRadius = $radius; $fx.ShadowDepth = 0; $fx.Opacity = $alpha / 255.0; $el.Effect = $fx }

# ---------- the window ----------
$win = New-Object System.Windows.Window
$win.WindowStyle = 'None'; $win.ResizeMode = 'NoResize'; $win.ShowInTaskbar = $false; $win.Topmost = $false
$win.Left = 0; $win.Top = 0; $win.Width = $W; $win.Height = $H; $win.Title = 'Desktop theme'
$bg = New-Object System.Windows.Media.RadialGradientBrush
$bg.GradientOrigin = New-Object System.Windows.Point 0.5, 0.45; $bg.Center = $bg.GradientOrigin; $bg.RadiusX = 0.75; $bg.RadiusY = 0.9
$bg.GradientStops.Add((New-Object System.Windows.Media.GradientStop ([System.Windows.Media.Color]::FromRgb(7, 28, 44)), 0))
$bg.GradientStops.Add((New-Object System.Windows.Media.GradientStop ([System.Windows.Media.Color]::FromRgb(1, 6, 12)), 1))
$win.Background = $bg
$root = New-Object System.Windows.Controls.Canvas
$win.Content = $root
$sbXaml = @"
<ResourceDictionary xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
  <Style TargetType="ScrollBar">
    <Setter Property="Width" Value="8"/><Setter Property="MinWidth" Value="8"/>
    <Setter Property="Template"><Setter.Value>
      <ControlTemplate TargetType="ScrollBar">
        <Track Name="PART_Track" IsDirectionReversed="True">
          <Track.Thumb><Thumb><Thumb.Template><ControlTemplate TargetType="Thumb">
            <Border CornerRadius="4" Background="#88$($Accent.TrimStart('#'))"/>
          </ControlTemplate></Thumb.Template></Thumb></Track.Thumb>
        </Track>
      </ControlTemplate>
    </Setter.Value></Setter>
  </Style>
</ResourceDictionary>
"@
try { $win.Resources.MergedDictionaries.Add([System.Windows.Markup.XamlReader]::Parse($sbXaml)) } catch { }

# a fine grid
$grid = New-Object System.Windows.Media.DrawingBrush
$grid.TileMode = 'Tile'; $grid.ViewportUnits = 'Absolute'; $cell = 44 * $k
$grid.Viewport = New-Object System.Windows.Rect 0, 0, $cell, $cell
$gd = New-Object System.Windows.Media.GeometryDrawing
$gd.Pen = New-Object System.Windows.Media.Pen (Brush 22), 1
$gd.Geometry = [System.Windows.Media.Geometry]::Parse("M0,0 L$cell,0 M0,0 L0,$cell")
$grid.Drawing = $gd
$gridRect = New-Object System.Windows.Shapes.Rectangle
$gridRect.Width = $W; $gridRect.Height = $H; $gridRect.Fill = $grid; $gridRect.IsHitTestVisible = $false
$mask = New-Object System.Windows.Media.RadialGradientBrush
$mask.GradientStops.Add((New-Object System.Windows.Media.GradientStop ([System.Windows.Media.Colors]::White), 0))
$mask.GradientStops.Add((New-Object System.Windows.Media.GradientStop ([System.Windows.Media.Colors]::Transparent), 1))
$gridRect.OpacityMask = $mask
[void]$root.Children.Add($gridRect)

# the atom (or the arc reactor) in 3D; if it can't be built, or the graphics card can't draw 3D, the flat rings take its place
$R = 300 * $k
$reactor = $null
if (([System.Windows.Media.RenderCapability]::Tier -shr 16) -ge 1) {
  try { . (Join-Path $PSScriptRoot 'desktop-reactor.ps1'); $reactor = $(if ($Centre -eq 'reactor') { $script:atom = $null; New-Reactor } else { . (Join-Path $PSScriptRoot 'desktop-atom.ps1'); New-Atom }) } catch { $reactor = $null; if ($Snapshot) { Write-Host "reactor: $($_.Exception.Message) $($_.InvocationInfo.PositionMessage)" } }
}
# everything else in 3D too (desktop-scene.ps1); without it the flat shapes are drawn as before
$scene = $null
if ($reactor) {
  try { . (Join-Path $PSScriptRoot 'desktop-scene.ps1'); $scene = New-Scene } catch { $scene = $null; if ($Snapshot) { Write-Host "scene: $($_.Exception.Message) $($_.InvocationInfo.PositionMessage)" } }
  if ($scene) { $gridRect.Visibility = 'Collapsed'; [void]$root.Children.Add($scene.Back) }
}
# the turning rings
$ringSpecs = @(@(1.30, 1, 50, $null, 0), @(1.22, 1.2, 90, @(40, 6, 4, 6), 220), @(1.06, 1, 60, $null, 0), @(1.0, 2, 130, @(1, 3), -160), @(0.82, 9, 120, @(18, 10), 90), @(0.62, 1, 110, $null, 0), @(0.50, 14, 80, @(4, 2.5), -60), @(0.44, 3, 190, @(2, 5), 40), @(0.36, 1.5, 160, $null, 0))
foreach ($spec in $ringSpecs) {
  if ($scene -or ($reactor -and $spec[0] -lt 1)) { continue } # the reactor and the 3D hoops are there
  $e = Ring ($R * $spec[0]) ($spec[1] * $k) $spec[2] $spec[3]
  [void]$root.Children.Add($e)
  if ($spec[4]) { Spin $e $spec[4] }
}
if ($reactor) {
  # a wide glow on the wall behind it
  $halo = New-Object System.Windows.Shapes.Ellipse; $halo.Width = 3.1 * $R; $halo.Height = $halo.Width; $halo.IsHitTestVisible = $false
  $hb = New-Object System.Windows.Media.RadialGradientBrush
  foreach ($s in $(if ($script:atom) { @(0, 74), @(0.3, 44), @(0.62, 26), @(1, 0) } else { @(0, 120), @(0.55, 95), @(0.68, 44), @(1, 0) })) { $hb.GradientStops.Add((New-Object System.Windows.Media.GradientStop (Col $s[1]), $s[0])) }
  $hb.Freeze(); $halo.Fill = $hb; Place $halo ($cx - $halo.Width / 2) ($cy - $halo.Height / 2)
  [void]$root.Children.Add($halo); [void]$root.Children.Add($reactor)
  if ($scene) { [void]$root.Children.Add($scene.Front) }
  if ($script:atom) { foreach ($g in $script:atom.Orbits) { Rock-Atom $g } }
  Start-ReactorSway; Set-ReactorBusy $false; Start-ReactorMouse
}
# the core: a soft glow that breathes (over the reactor's own core; also what you click to fold things back)
$core = New-Object System.Windows.Controls.Grid
$core.Width = 2 * $R * 0.34; $core.Height = $core.Width
Place $core ($cx - $core.Width / 2) ($cy - $core.Height / 2)
$coreGlow = New-Object System.Windows.Shapes.Ellipse
$cg = New-Object System.Windows.Media.RadialGradientBrush
$cg.GradientStops.Add((New-Object System.Windows.Media.GradientStop ([System.Windows.Media.Color]::FromArgb(255, 235, 252, 255)), 0.0))
$cg.GradientStops.Add((New-Object System.Windows.Media.GradientStop $hot, 0.12))
$cg.GradientStops.Add((New-Object System.Windows.Media.GradientStop (Col 110), 0.35))
$cg.GradientStops.Add((New-Object System.Windows.Media.GradientStop (Col 0), 1.0))
$coreGlow.Fill = $cg; if ($reactor) { $coreGlow.Opacity = 0.35 }
$core.Children.Add($coreGlow) | Out-Null
$core.Cursor = [System.Windows.Input.Cursors]::Hand
$core.Background = [System.Windows.Media.Brushes]::Transparent
if ($scene) { $room2 = New-Object System.Windows.Shapes.Ellipse; $room2.Fill = [System.Windows.Media.Brushes]::Transparent; $room2.Margin = New-Object System.Windows.Thickness (-45 * $k); [void]$core.Children.Add($room2) } # the open core leans: still the core when you click it
$breath = New-Object System.Windows.Media.ScaleTransform 1, 1
$core.RenderTransformOrigin = New-Object System.Windows.Point 0.5, 0.5; $core.RenderTransform = $breath
$ba = Anim 0.94 1.06 2.6 $true; $ba.AutoReverse = $true
$breath.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $ba); $breath.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $ba)
[void]$root.Children.Add($core)

# the name, and the line under it (the open group's name while one is open)
$title = Text 'MARCUS' (78 * $k) $white 'Bold'
$title.TextAlignment = 'Center'; $title.Width = $W; Place $title 0 ($cy + $R * 1.36)
Glow $title 24 160
[void]$root.Children.Add($title)
if ($scene) { $title.Visibility = 'Collapsed'; [void]$root.Children.Add($script:titleFront); Set-SceneTitle $title.Text }
$sub = Text 'SYSTEMS ONLINE' (20 * $k) (Col 210) 'Normal'
$sub.TextAlignment = 'Center'; $sub.Width = $W; Place $sub 0 ($cy + $R * 1.36 + 100 * $k)
[void]$root.Children.Add($sub)

# ---------- panels (from the assistant: data\wallpaper\info.json) ----------
function New-Panel($x, $y) {
  $b = New-Object System.Windows.Controls.Border
  $b.Width = 400 * $k; $b.Padding = New-Object System.Windows.Thickness (24 * $k), (16 * $k), (24 * $k), (18 * $k)
  $b.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(150, 2, 12, 20))
  $b.BorderBrush = Brush 150; $b.BorderThickness = New-Object System.Windows.Thickness 1.2
  $b.CornerRadius = New-Object System.Windows.CornerRadius (2 * $k)
  $sp = New-Object System.Windows.Controls.StackPanel
  $b.Child = $sp
  Place $b $x $y
  [void]$root.Children.Add($b)
  $sp
}
. (Join-Path $PSScriptRoot 'desktop-widgets.ps1')   # the widgets: chat, agents live, System, thoughts (make $leftPanel / $rightPanel)
function Fill-Panel($sp, $titleText, $rows) {
  $sp.Children.Clear()
  if ($titleText) { $t = Text $titleText.ToUpper() (19 * $k) $hot 'Bold'; $t.Margin = New-Object System.Windows.Thickness 0, 0, 0, (10 * $k); [void]$sp.Children.Add($t) }
  foreach ($row in $rows) {
    $p = ([string]$row).Split('|')
    $line = New-Object System.Windows.Controls.DockPanel; $line.Margin = New-Object System.Windows.Thickness 0, (4 * $k), 0, 0
    $v = Text $(if ($p.Count -gt 1) { $p[1] } else { '' }) (17 * $k) $white 'Bold'
    [System.Windows.Controls.DockPanel]::SetDock($v, 'Right'); [void]$line.Children.Add($v)
    [void]$line.Children.Add((Text $p[0] (17 * $k) ([System.Windows.Media.Color]::FromRgb(170, 215, 228))))
    [void]$sp.Children.Add($line)
    $pct = 0.0
    if ($p.Count -gt 2 -and [double]::TryParse($p[2], [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$pct)) {
      $bar = New-Object System.Windows.Controls.Grid; $bar.Height = 8 * $k; $bar.Margin = New-Object System.Windows.Thickness 0, (5 * $k), 0, (4 * $k)
      $bar.Background = Relief 18 80
      $fillCol = if ($pct -ge 90) { [System.Windows.Media.Color]::FromRgb(255, 90, 90) } elseif ($pct -ge 75) { [System.Windows.Media.Color]::FromRgb(255, 190, 70) } else { $ac }
      $f = New-Object System.Windows.Shapes.Rectangle; $f.RadiusX = 4 * $k; $f.RadiusY = 4 * $k; $f.Fill = Bands @(@(0, (Mix $fillCol $white 0.25)), @(0.3, (Mix $fillCol $white 0.75)), @(0.55, $fillCol), @(1, (Mix $fillCol ([System.Windows.Media.Colors]::Black) 0.6))) $false; $f.HorizontalAlignment = 'Left'
      $f.Width = 352 * $k * [Math]::Max(0, [Math]::Min(100, $pct)) / 100
      [void]$bar.Children.Add($f); [void]$sp.Children.Add($bar)
    }
  }
}
$infoStamp = [DateTime]::MinValue
function Update-Info {
  if (-not $InfoFile -or -not (Test-Path -LiteralPath $InfoFile)) { return }
  $stamp = (Get-Item -LiteralPath $InfoFile).LastWriteTimeUtc
  if ($stamp -eq $script:infoStamp) { return }
  $script:infoStamp = $stamp
  try {
    $i = Get-Content -LiteralPath $InfoFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $title.Text = ([string]$i.title).ToUpper(); if ($scene) { Set-SceneTitle $title.Text }
    if (-not $script:openGroup) { $sub.Text = ([string]$i.subtitle).ToUpper() }
    Fill-Panel $leftPanel '' @($i.left.rows)
    if ($rightPanel) { Fill-Panel $rightPanel '' @($i.right.rows) }
  } catch { }
}

# ---------- the groups around the core, and their apps ----------
$orbit = New-Object System.Windows.Controls.Canvas       # the groups
$unfold = New-Object System.Windows.Controls.Canvas      # an open group's apps
[void]$root.Children.Add($orbit); [void]$root.Children.Add($unfold)
if ($scene) { Link-Scene }
$script:openGroup = $null

function New-Node($label, $count, $size) {
  # a round node: a ring, a turning arc, the name and a count
  $g = New-Object System.Windows.Controls.Grid
  $g.Width = $size; $g.Height = $size; $g.Cursor = [System.Windows.Input.Cursors]::Hand
  if ($scene) { $g.Background = [System.Windows.Media.Brushes]::Transparent; $g.Clip = New-Object System.Windows.Media.EllipseGeometry (New-Object System.Windows.Point ($size / 2), ($size / 2)), ($size / 2), ($size / 2) }
  $disc = New-Object System.Windows.Shapes.Ellipse
  $disc.Fill = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(170, 3, 18, 30))
  $disc.Stroke = Brush 170; $disc.StrokeThickness = 1.5 * $k
  if (-not $scene) { [void]$g.Children.Add($disc) }
  $arc = New-Object System.Windows.Shapes.Ellipse
  $arc.Margin = New-Object System.Windows.Thickness (-7 * $k)
  $arc.Stroke = Brush 230 $hot; $arc.StrokeThickness = 3 * $k
  $arc.StrokeDashArray = New-Object System.Windows.Media.DoubleCollection (,[double[]]@(6, 30))
  $arc.RenderTransformOrigin = New-Object System.Windows.Point 0.5, 0.5
  if (-not $scene) { [void]$g.Children.Add($arc); Spin $arc (14 + (Get-Random -Maximum 10)) }
  $sp = New-Object System.Windows.Controls.StackPanel; $sp.VerticalAlignment = 'Center'; $sp.HorizontalAlignment = 'Center'
  $t = Text $label.ToUpper() (15.5 * $k) $white 'Bold'; $t.HorizontalAlignment = 'Center'; $t.TextAlignment = 'Center'; $t.TextWrapping = 'Wrap'; $t.MaxWidth = $size * 0.8
  [void]$sp.Children.Add($t)
  if ($count -ne $null) { $c = Text "$count" (13 * $k) (Col 220); $c.HorizontalAlignment = 'Center'; [void]$sp.Children.Add($c) }
  [void]$g.Children.Add($sp)
  $g.RenderTransformOrigin = New-Object System.Windows.Point 0.5, 0.5
  if ($scene) { return $g } # Show-Orbit puts it on a 3D pod
  $st = New-Object System.Windows.Media.ScaleTransform 1, 1; $g.RenderTransform = $st
  $g.Add_MouseEnter({ param($s) $t = $s.RenderTransform; $a = Anim $t.ScaleX 1.12 0.18; $t.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $a); $t.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $a); Glow $s 30 255 })
  $g.Add_MouseLeave({ param($s) $t = $s.RenderTransform; $a = Anim $t.ScaleX 1.0 0.25; $t.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $a); $t.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $a); $s.Effect = $null })
  $g
}

function Show-Orbit {
  $orbit.Children.Clear(); if ($scene) { Clear-Pieces $script:orbit3d }
  $n = $groups.Count; if (-not $n) { return }
  $size = $(if ($scene) { 118 } else { 128 }) * $k; $rad = $R * $(if ($scene) { 1.10 } else { 1.13 })
  for ($i = 0; $i -lt $n; $i++) {
    $angle = -90 + 360.0 * $i / $n
    $x = $cx + [Math]::Cos($angle * [Math]::PI / 180) * $rad - $size / 2
    $y = $cy + [Math]::Sin($angle * [Math]::PI / 180) * $rad - $size / 2
    $node = New-Node $groups[$i].Name $(if ($groups[$i].Items[0].Kind -eq 'ship') { $null } else { $groups[$i].Items.Count }) $size
    $node.Tag = $groups[$i]
    Place $node $x $y
    if ($scene) {
      $pc = New-PodPiece $node ($x + $size / 2) ($y + $size / 2) $size $groups[$i].Name $i
      $tg = New-Object System.Windows.Media.TransformGroup; $tg.Children.Add($pc.St); $tg.Children.Add($pc.Tt); $node.RenderTransform = $tg
      $node.Resources['piece'] = $pc
      $node.Add_MouseEnter({ param($s) Raise-Piece $s.Resources['piece'] 90 $true }); $node.Add_MouseLeave({ param($s) Raise-Piece $s.Resources['piece'] 0 $false })
      # it grows out of the track
      foreach ($pr in 'ScaleX', 'ScaleY', 'ScaleZ') { $pc.Size.BeginAnimation([System.Windows.Media.Media3D.ScaleTransform3D]::"${pr}Property", (Anim 0.01 1 0.45 $false (0.05 * $i))) }
    }
    $node.Opacity = 0
    $node.BeginAnimation([System.Windows.UIElement]::OpacityProperty, (Anim 0 1 0.5 $false (0.05 * $i)))
    $node.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; if ($script:mate) { Use-Mate "group $($s.Tag.Name)" $s 0.5 { param($a) Choose-Group $a } $s } else { Choose-Group $s } })
    [void]$orbit.Children.Add($node)
  }
  $orbit.Visibility = 'Visible'
}

function Start-Item($item, $scale) {
  # $scale: the tile's ScaleTransform, for a short flash
  if ($scale) { $fl = Anim 1.35 1.0 0.5; $scale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $fl); $scale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $fl) }
  if ($item.Kind -eq 'ship') { Start-Process msedge -ArgumentList "--app=$($item.Path)", '--start-fullscreen'; return } # its own window; it goes full screen when he boards
  # folders open inside the theme
  $folder = ''
  if ($item.Kind -eq 'shell') { $folder = $item.Target }
  elseif ($item.IsDir) { $folder = if ($item.Target -and (Test-Path -LiteralPath $item.Target -PathType Container)) { $item.Target } else { $item.Path } }
  if ($folder) { Open-Folder $folder; return }
  if ($item.Kind -eq 'shell') { Open-InApp explorer.exe $item.Name $item.Path } else { Open-InApp $item.Path $item.Name }
}
. (Join-Path $PSScriptRoot 'desktop-folders.ps1')   # Open-Folder: a folder's contents, inside the theme
. (Join-Path $PSScriptRoot 'desktop-frames.ps1')    # Open-InApp: starts an app and frames its window in the theme
if ($scene) { . (Join-Path $PSScriptRoot 'desktop-mate.ps1') } # the little robot

# in 3D the pod flies apart first, then its apps come out of the open reactor
$script:choosing = $null
function Choose-Group($node) {
  if ($node.Tag.Items[0].Kind -eq 'ship') { Start-Item $ship; return }
  if (-not $scene) { Open-Group $node.Tag; return }
  if ($script:choosing) { return }
  $script:choosing = $node.Tag; Burst-Pods $node
  $later = New-Object System.Windows.Threading.DispatcherTimer; $later.Interval = [TimeSpan]::FromMilliseconds(260)
  $later.Add_Tick({ param($s) $s.Stop(); $g = $script:choosing; $script:choosing = $null; if ($g) { Open-Group $g } })
  $later.Start()
}
function Open-Group($g) {
  if ($scene) { Tell-Mate 'open' }
  if ($scene -and -not $script:atom.Open) { Set-ReactorOpen $true (Atom-Reach $g.Items.Count) }
  $script:openGroup = $g
  $orbit.Visibility = 'Collapsed'
  $unfold.Children.Clear(); if ($scene) { Clear-Pieces $script:tiles3d }
  $sub.Text = "$($g.Name.ToUpper())  ·  CLICK THE CORE TO GO BACK"
  $list = @($g.Items); $n = $list.Count
  # one ring for a few, two rings for more
  $rings = if ($n -le 12) { @(@{ r = $R * 1.10; from = 0; count = $n }) } else { $inner = [Math]::Ceiling($n * 0.42); @(@{ r = $R * 0.86; from = 0; count = $inner }, @{ r = $R * 1.32; from = $inner; count = $n - $inner }) }
  $cell = 104 * $k
  foreach ($ring in $rings) {
    for ($j = 0; $j -lt $ring.count; $j++) {
      $item = $list[$ring.from + $j]
      $angle = -90 + 360.0 * $j / $ring.count
      $x = $cx + [Math]::Cos($angle * [Math]::PI / 180) * $ring.r - $cell / 2
      $y = $cy + [Math]::Sin($angle * [Math]::PI / 180) * $ring.r - $cell / 2
      $tile = New-Object System.Windows.Controls.Grid
      $tile.Width = $cell; $tile.Height = $cell; $tile.Cursor = [System.Windows.Input.Cursors]::Hand; $tile.Tag = $item
      $tile.ToolTip = $item.Name
      $hex = New-Object System.Windows.Shapes.Polygon
      $c = $cell * 0.2; $m = 4 * $k
      $hex.Points = [System.Windows.Media.PointCollection]::Parse("$($c+$m),$m $($cell-$c-$m),$m $($cell-$m),$($c+$m) $($cell-$m),$($cell-$c-$m) $($cell-$c-$m),$($cell-$m) $($c+$m),$($cell-$m) $m,$($cell-$c-$m) $m,$($c+$m)")
      $hex.Fill = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(185, 3, 18, 30))
      $hex.Stroke = Brush 190; $hex.StrokeThickness = 1.3 * $k
      if ($scene) { $hex.Fill = [System.Windows.Media.Brushes]::Transparent; $hex.StrokeThickness = 0 } # the metal is the 3D tile; this is what you click
      [void]$tile.Children.Add($hex)
      $sp = New-Object System.Windows.Controls.StackPanel; $sp.VerticalAlignment = 'Center'; $sp.HorizontalAlignment = 'Center'
      $img = Get-Icon $item
      if ($img) { $im = New-Object System.Windows.Controls.Image; $im.Source = $img; $im.Width = 40 * $k; $im.Height = 40 * $k; $im.IsHitTestVisible = $false; [void]$sp.Children.Add($im) }
      else { $gl = Text $(if ($item.IsDir) { '▣' } else { '◆' }) (30 * $k) $hot 'Bold'; $gl.HorizontalAlignment = 'Center'; [void]$sp.Children.Add($gl) }
      $lab = Text $item.Name (12 * $k) $white 'SemiBold'; $lab.TextAlignment = 'Center'; $lab.TextWrapping = 'Wrap'; $lab.MaxWidth = $cell * 0.84; $lab.MaxHeight = 32 * $k; $lab.TextTrimming = 'CharacterEllipsis'; $lab.HorizontalAlignment = 'Center'; $lab.Margin = New-Object System.Windows.Thickness 0, (5 * $k), 0, 0
      [void]$sp.Children.Add($lab)
      [void]$tile.Children.Add($sp)
      $tile.RenderTransformOrigin = New-Object System.Windows.Point 0.5, 0.5
      $st = New-Object System.Windows.Media.ScaleTransform 0.2, 0.2; $tile.RenderTransform = $st
      # unfold: from the core outwards, one after another
      $tt = New-Object System.Windows.Media.TranslateTransform ($cx - $x - $cell / 2), ($cy - $y - $cell / 2)
      $tg = New-Object System.Windows.Media.TransformGroup; $tg.Children.Add($st); $tg.Children.Add($tt); $tile.RenderTransform = $tg
      $d = 0.025 * ($ring.from + $j)
      $tt.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, (Anim $tt.X 0 0.45 $false $d))
      $tt.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, (Anim $tt.Y 0 0.45 $false $d))
      $st.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, (Anim 0.2 1 0.45 $false $d))
      $st.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, (Anim 0.2 1 0.45 $false $d))
      if ($scene) {
        $pc = New-TilePiece $tile ($x + $cell / 2) ($y + $cell / 2) $cell; $tile.Resources['piece'] = $pc
        $tg.Children.Add($pc.St); $tg.Children.Add($pc.Tt)
        # the metal takes the same way out, turning over as it goes; the words come when it faces you
        $pc.Move.BeginAnimation([System.Windows.Media.Media3D.TranslateTransform3D]::OffsetXProperty, (Anim 0 $pc.X 0.45 $false $d)); $pc.Move.BeginAnimation([System.Windows.Media.Media3D.TranslateTransform3D]::OffsetYProperty, (Anim (Wy $cy) $pc.Y 0.45 $false $d))
        $pc.Flip.BeginAnimation($axisAngle, (Anim -200 0 0.6 $false $d))
        foreach ($pr in 'ScaleX', 'ScaleY', 'ScaleZ') { $pc.Size.BeginAnimation([System.Windows.Media.Media3D.ScaleTransform3D]::"${pr}Property", (Anim 0.01 1 0.45 $false $d)) }
        $d += 0.32
      }
      $tile.Opacity = 0; $tile.BeginAnimation([System.Windows.UIElement]::OpacityProperty, (Anim 0 1 0.3 $false $d))
      Place $tile $x $y
      if ($scene) { $tile.Add_MouseEnter({ param($s) Raise-Piece $s.Resources['piece'] 110 $true }); $tile.Add_MouseLeave({ param($s) Raise-Piece $s.Resources['piece'] 0 $false }) }
      else { $tile.Add_MouseEnter({ param($s) $s.Children[0].Stroke = Brush 255 $hot; Glow $s 26 255 })
      $tile.Add_MouseLeave({ param($s) $s.Children[0].Stroke = Brush 190; $s.Effect = $null }) }
      $tile.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; if ($script:mate) { Use-Mate "item $($s.Tag.Name)" $s 0.75 { param($a) Start-Item $a.Tag $a.RenderTransform.Children[0] } $s } else { Start-Item $s.Tag $s.RenderTransform.Children[0] } })
      [void]$unfold.Children.Add($tile)
    }
  }
  $unfold.Visibility = 'Visible'
}

function Close-Group {
  if (-not $script:openGroup) { return }
  $script:openGroup = $null; if ($scene) { Set-ReactorOpen $false }
  $unfold.Children.Clear(); $unfold.Visibility = 'Collapsed'; if ($scene) { Clear-Pieces $script:tiles3d }
  $script:infoStamp = [DateTime]::MinValue; Update-Info
  if ($sub.Text -like '*CLICK THE CORE*') { $sub.Text = 'SYSTEMS ONLINE' }
  Show-Orbit
}
$core.Add_MouseLeftButtonUp({ param($s, $e) if ($script:folderOpen) { Close-Folder } else { Close-Group }; $e.Handled = $true })
$win.Add_MouseRightButtonUp({ param($s, $e) if ($e.OriginalSource -is [System.Windows.Controls.TextBox] -or (In-Widget $e.OriginalSource)) { return }; if ($script:folderOpen) { Close-Folder } else { Close-Group } })
$win.Add_MouseLeftButtonUp({ param($s, $e) if ($e.OriginalSource -eq $win -or $e.OriginalSource -eq $root -or $e.OriginalSource -eq $gridRect) { if ($script:folderOpen) { Close-Folder } else { Close-Group } } })
$win.Add_KeyDown({ param($s, $e)
  if ($e.OriginalSource -is [System.Windows.Controls.TextBox]) { return }
  if ($e.Key -eq 'Escape') { if ($script:folderOpen) { Close-Folder } else { Close-Group } }
  elseif ($e.Key -eq 'Back' -and $script:folderOpen) { Folder-Up }
  elseif ($e.Key -eq 'Space' -and $script:previewOpen) { Toggle-Media }
})
# a mistake in one click never closes the theme: it is noted and the theme carries on
$win.Dispatcher.Add_UnhandledException({ param($s, $e) $e.Handled = $true; try { $sub.Text = 'SOMETHING WENT WRONG THERE · ' + $e.Exception.Message.ToUpper().Substring(0, [Math]::Min(60, $e.Exception.Message.Length)) } catch { } })

# ---------- staying at the back, like the desktop ----------
$win.Add_SourceInitialized({
  $h = (New-Object System.Windows.Interop.WindowInteropHelper $win).Handle
  $script:themeHwnd = $h
  $ex = [Desk.Win]::GetWindowLong($h, -20)
  [void][Desk.Win]::SetWindowLong($h, -20, ($ex -bor 0x80))  # a tool window (not in Alt+Tab); it takes the keyboard only when you click into it
  [void][Desk.Win]::SetWindowPos($h, [IntPtr]1, 0, 0, 0, 0, 0x13)            # to the bottom
  $src = [System.Windows.Interop.HwndSource]::FromHwnd($h)
  $src.AddHook([System.Windows.Interop.HwndSourceHook]{
    param($hwnd, $msg, $wp, $lp, [ref]$handled)
    if ($msg -eq 0x46) { [System.Runtime.InteropServices.Marshal]::WriteIntPtr($lp, [IntPtr]::Size, [IntPtr]1) } # WM_WINDOWPOSCHANGING: always the bottom
    [IntPtr]::Zero
  })
})
$win.Add_StateChanged({ if ($win.WindowState -ne 'Normal') { $win.WindowState = 'Normal' } })
$win.Add_Closed({ Show-DesktopIcons $true; if ($script:mate) { $script:mateTimer.Stop(); try { $script:mate.Win.Close() } catch { } } })

# every 2 s: fresh panels, and close when the assistant has stopped
$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds(2)
$timer.Add_Tick({
  Update-Info
  Update-Widgets
  if ($ServerPid -and -not (Get-Process -Id $ServerPid -ErrorAction SilentlyContinue)) { $win.Close() }
})

Show-Orbit
Update-Info
Start-Widgets
if (-not $KeepIcons) { Show-DesktopIcons $false }
$timer.Start()
if ($scene -and $Robot -ne 'off') { try { New-Mate } catch { $script:mate = $null; if ($Snapshot) { Write-Host "robot: $($_.Exception.Message) $($_.InvocationInfo.PositionMessage)" } } }
# once it is up: a still of the reactor, for the wallpaper underneath (wallpaper.ps1 draws it in)
if ($reactor -and $InfoFile) {
  $still = New-Object System.Windows.Threading.DispatcherTimer; $still.Interval = [TimeSpan]::FromSeconds(2.5)
  $still.Add_Tick({ $still.Stop(); try { Save-ReactorPicture $reactor (Join-Path (Split-Path $InfoFile) "reactor-$($Accent.TrimStart('#').ToLower()).png") } catch { } })
  $still.Start()
}
# testing: open a program from the theme after 3 s (its frame is checked from outside)
if ($TestOpen) { $to = New-Object System.Windows.Threading.DispatcherTimer; $to.Interval = [TimeSpan]::FromSeconds(3); $to.Add_Tick({ $to.Stop(); Open-InApp $TestOpen 'Test app' }); $to.Start() }
if ($Snapshot) {
  $snap = New-Object System.Windows.Threading.DispatcherTimer; $snap.Interval = [TimeSpan]::FromSeconds($SnapshotWait); $script:snapStep = 0
  $snap.Add_Tick({
    if ($SnapshotGroup -and $script:snapStep -eq 0) { $script:snapStep = 1; $g = $groups | Where-Object Name -eq $SnapshotGroup | Select-Object -First 1; if ($g) { $nd = @($orbit.Children) | Where-Object { $_.Tag -eq $g } | Select-Object -First 1; Choose-Group $nd }; return }
    if ($SnapshotFolder -and $script:snapStep -eq 0) { $script:snapStep = 1; Open-Folder $SnapshotFolder; return }
    if ($SnapshotLive -and $script:snapStep -eq 0) { $script:snapStep = 1; $pl = $SnapshotLive.Split('|'); $q.Enqueue('ev|' + (@{ type = 'live'; agentId = $pl[0]; state = $pl[1]; text = $pl[2]; since = [DateTime]::UtcNow.AddSeconds(-14).ToString('o') } | ConvertTo-Json -Compress)); return }
    if ($SnapshotSay -and $script:snapStep -eq 0) { $script:snapStep = 1; $inputBox.Text = $SnapshotSay; Send-Chat; $snap.Interval = [TimeSpan]::FromSeconds($SnapshotSayWait); return }
    if ($SnapshotClick -and $script:snapStep -eq 1) {
      # a real click (the mouse's own event) on the open group's tile of that name
      $script:snapStep = 2
      $tile = @($unfold.Children) + @($fpWrap.Children) | Where-Object { $_.Tag.Name -eq $SnapshotClick } | Select-Object -First 1
      if ($tile) { $ev = New-Object System.Windows.Input.MouseButtonEventArgs ([System.Windows.Input.Mouse]::PrimaryDevice), 0, ([System.Windows.Input.MouseButton]::Left); $ev.RoutedEvent = [System.Windows.UIElement]::MouseLeftButtonUpEvent; $tile.RaiseEvent($ev) }
      return
    }
    if ($scene -and ($SnapshotEye -or $SnapshotHover) -and $script:snapStep -lt 9) { # testing: as if the mouse were there
      $script:snapStep = 9
      if ($SnapshotEye) { $pe = $SnapshotEye.Split(','); $script:eyeTX = [double]$pe[0] * $W * 0.275; $script:eyeTY = [double]$pe[1] * $H * 0.275 + ($H / 2 - $cy) }
      $hit = @($unfold.Children) + @($orbit.Children) | Where-Object { $_.Tag.Name -eq $SnapshotHover } | Select-Object -First 1
      if ($hit) { Raise-Piece $hit.Resources['piece'] 100 $true }
      $script:sceneTimer.Start(); return
    }
    $snap.Stop()
    $dpi = [System.Windows.Media.VisualTreeHelper]::GetDpi($win)
    $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap ([int]($W)), ([int]($H)), 96, 96, ([System.Windows.Media.PixelFormats]::Pbgra32)
    $vis = New-Object System.Windows.Media.DrawingVisual; $dc = $vis.RenderOpen(); $dc.DrawRectangle($win.Background, $null, (New-Object System.Windows.Rect 0, 0, $W, $H)); $dc.Close(); $rtb.Render($vis); $rtb.Render($root)
    $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder; $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
    $fs = [IO.File]::Create($Snapshot); $enc.Save($fs); $fs.Close()
    $win.Close()
  })
  $snap.Start()
}
try { [void]$win.ShowDialog() } finally { Stop-Widgets; Show-DesktopIcons $true }
