# Apps opened from the theme (dot-sourced by desktop-theme.ps1). A program's own window can't be drawn inside the
# theme, so it is brought into the theme instead: its window is moved to the middle of the screen (between the
# widgets), and a glowing frame with its name follows it while it's open. The frame lets every click through, hides
# when the window is minimised, maximised or full screen (games), and goes when the window closes.
Add-Type -AssemblyName System.Windows.Forms
Use-NativeCalls -Name 'framecalls' -Namespace 'Frames' -Class 'Win' -Members @'
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool IsWindow(System.IntPtr h);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h);
[DllImport("user32.dll")] public static extern bool IsZoomed(System.IntPtr h);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern System.IntPtr GetWindow(System.IntPtr h, uint cmd);
[DllImport("user32.dll")] public static extern System.IntPtr GetAncestor(System.IntPtr h, uint flags);
[DllImport("user32.dll")] public static extern int GetWindowLong(System.IntPtr h, int i);
[DllImport("user32.dll")] public static extern int SetWindowLong(System.IntPtr h, int i, int v);
[DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr h, System.IntPtr after, int x, int y, int cx, int cy, uint flags);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(System.IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(System.IntPtr h, int attr, out RECT r, int size);
'@

$script:frames = New-Object System.Collections.ArrayList
$script:pendingFrame = $null
$skipClasses = 'Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow', 'ForegroundStaging', 'XamlExplorerHostIslandWindow', 'TaskListThumbnailWnd', 'NotifyIconOverflowWindow'

function Get-Bounds([IntPtr]$h) {
  $r = New-Object Frames.Win+RECT
  if ([Frames.Win]::DwmGetWindowAttribute($h, 9, [ref]$r, 16) -ne 0) { [void][Frames.Win]::GetWindowRect($h, [ref]$r) } # the visible edges (no shadow)
  $r
}
function Is-OurWindow([IntPtr]$h) {
  if ($h -eq $script:themeHwnd) { return $true }
  foreach ($f in $script:frames) { if ($f.Hwnd -eq $h) { return $true } }
  $false
}

# Starts a file or program, then frames the window it opens.
function Open-InApp([string]$file, [string]$name, [string]$arguments = '') {
  try {
    if ($arguments) { Start-Process -FilePath $file -ArgumentList $arguments } else { Start-Process -FilePath $file }
  } catch { $sub.Text = "COULD NOT OPEN $($name.ToUpper())"; return }
  $sub.Text = "OPENING $($name.ToUpper())"
  $script:pendingFrame = @{ Name = $name; Before = [Frames.Win]::GetForegroundWindow(); Until = [DateTime]::Now.AddSeconds(25); Started = [DateTime]::Now }
  if ($script:mate) { Expect-Mate $name }
}

function New-FrameWindow([string]$name) {
  $fw = New-Object System.Windows.Window
  $fw.WindowStyle = 'None'; $fw.AllowsTransparency = $true; $fw.Background = [System.Windows.Media.Brushes]::Transparent
  $fw.ShowInTaskbar = $false; $fw.ShowActivated = $false; $fw.Topmost = $false; $fw.ResizeMode = 'NoResize'
  $fw.Width = 300; $fw.Height = 200; $fw.Left = -4000; $fw.Top = -4000; $fw.Title = 'Theme frame'
  $g = New-Object System.Windows.Controls.Grid
  $line = New-Object System.Windows.Controls.Border
  $line.Margin = New-Object System.Windows.Thickness 12; $line.BorderThickness = New-Object System.Windows.Thickness 2
  $line.BorderBrush = Brush 235 $hot; $line.CornerRadius = New-Object System.Windows.CornerRadius 4
  Glow $line 22 255
  [void]$g.Children.Add($line)
  # brighter corner brackets
  foreach ($c in @(@('Left', 'Top', 'M0,18 L0,0 L18,0'), @('Right', 'Top', 'M0,0 L18,0 L18,18'), @('Left', 'Bottom', 'M0,0 L0,18 L18,18'), @('Right', 'Bottom', 'M18,0 L18,18 L0,18'))) {
    $p = New-Object System.Windows.Shapes.Path
    $p.Data = [System.Windows.Media.Geometry]::Parse($c[2]); $p.Stroke = New-Object System.Windows.Media.SolidColorBrush $white; $p.StrokeThickness = 3
    $p.HorizontalAlignment = $c[0]; $p.VerticalAlignment = $c[1]; $p.Margin = New-Object System.Windows.Thickness 8
    Glow $p 14 255
    [void]$g.Children.Add($p)
  }
  # the name, on the top edge
  $tag = New-Object System.Windows.Controls.Border
  $tag.HorizontalAlignment = 'Left'; $tag.VerticalAlignment = 'Top'; $tag.Margin = New-Object System.Windows.Thickness 40, 0, 0, 0
  $tag.Padding = New-Object System.Windows.Thickness 10, 2, 10, 3; $tag.CornerRadius = New-Object System.Windows.CornerRadius 3
  $tag.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(235, 2, 14, 24)); $tag.BorderBrush = Brush 235 $hot; $tag.BorderThickness = New-Object System.Windows.Thickness 1
  $tt = Text "◆ $($name.ToUpper())" 12 $white 'Bold'; $tag.Child = $tt
  [void]$g.Children.Add($tag)
  $fw.Content = $g
  $fw
}

function Attach-Frame([IntPtr]$target, [string]$name) {
  if ($script:frames.Count -ge 10) { return }
  foreach ($f in $script:frames) { if ($f.Target -eq $target) { return } }
  # into the middle of the theme: between the chat (left) and the widgets (right), above the taskbar
  $style = [Frames.Win]::GetWindowLong($target, -16)
  $area = [System.Windows.Forms.Screen]::FromHandle($target).WorkingArea
  if (($style -band 0x40000) -and -not [Frames.Win]::IsZoomed($target) -and $area.Width -ge 1600) {
    $x0 = $area.Left + [int](470 * $k); $x1 = $area.Right - [int](490 * $k); $y0 = $area.Top + [int](40 * $k); $y1 = $area.Bottom - [int](30 * $k)
    $r = Get-Bounds $target
    $ww = [Math]::Min($r.Right - $r.Left, $x1 - $x0); $wh = [Math]::Min($r.Bottom - $r.Top, $y1 - $y0)
    if ($ww -gt 200 -and $wh -gt 150) { [void][Frames.Win]::SetWindowPos($target, [IntPtr]::Zero, [int]($x0 + ($x1 - $x0 - $ww) / 2), [int]($y0 + ($y1 - $y0 - $wh) / 2), $ww, $wh, 0x0014) } # SWP_NOZORDER|SWP_NOACTIVATE
  }
  $fw = New-FrameWindow $name
  $fw.Show()
  $h = (New-Object System.Windows.Interop.WindowInteropHelper $fw).Handle
  $ex = [Frames.Win]::GetWindowLong($h, -20)
  [void][Frames.Win]::SetWindowLong($h, -20, ($ex -bor 0x20 -bor 0x80000 -bor 0x80 -bor 0x08000000)) # clicks go through; not in Alt+Tab; never takes the focus
  [void]$script:frames.Add(@{ Target = $target; Hwnd = $h; Window = $fw; Name = $name; Started = $script:pendingFrame.Started; Shown = $false })
  Update-Frames
}

function Update-Frames {
  # a window opened from the theme: the first new window to come to the front
  $pf = $script:pendingFrame
  if ($pf) {
    $fg = [Frames.Win]::GetForegroundWindow()
    if ([DateTime]::Now -gt $pf.Until) { $script:pendingFrame = $null }
    elseif ($fg -ne [IntPtr]::Zero -and $fg -ne $pf.Before -and -not (Is-OurWindow $fg) -and [Frames.Win]::IsWindowVisible($fg)) {
      $top = [Frames.Win]::GetAncestor($fg, 2)
      if ($top -ne [IntPtr]::Zero) { $fg = $top }
      $sb = New-Object System.Text.StringBuilder 128; [void][Frames.Win]::GetClassName($fg, $sb, 128)
      if ($sb.ToString() -notin $skipClasses) { $script:pendingFrame = $null; Attach-Frame $fg $pf.Name }
    }
  }
  foreach ($f in @($script:frames)) {
    if (-not [Frames.Win]::IsWindow($f.Target)) {
      try { $f.Window.Close() } catch { }
      [void]$script:frames.Remove($f)
      # a splash screen closed soon after starting: frame the real window that follows
      if ($f.Started -and ([DateTime]::Now - $f.Started).TotalSeconds -lt 25 -and -not $script:pendingFrame) { $script:pendingFrame = @{ Name = $f.Name; Before = [IntPtr]::Zero; Until = [DateTime]::Now.AddSeconds(15); Started = $f.Started } }
      continue
    }
    $r = Get-Bounds $f.Target
    $scr = [System.Windows.Forms.Screen]::FromHandle($f.Target).Bounds
    $full = ($r.Left -le $scr.Left -and $r.Top -le $scr.Top -and $r.Right -ge $scr.Right -and $r.Bottom -ge $scr.Bottom)
    $hide = [Frames.Win]::IsIconic($f.Target) -or [Frames.Win]::IsZoomed($f.Target) -or $full -or -not [Frames.Win]::IsWindowVisible($f.Target)
    if ($hide) { if ($f.Shown) { [void][Frames.Win]::SetWindowPos($f.Hwnd, [IntPtr]::Zero, 0, 0, 0, 0, 0x0093); $f.Shown = $false }; continue } # SWP_HIDEWINDOW
    # just above its window, so other windows in front of it still cover it
    $above = [Frames.Win]::GetWindow($f.Target, 3) # GW_HWNDPREV
    $flags = 0x0050 # SWP_NOACTIVATE | SWP_SHOWWINDOW
    if ($above -eq $f.Hwnd) { $flags = $flags -bor 0x0004 } # already there: SWP_NOZORDER
    $after = if ($above -eq [IntPtr]::Zero) { [IntPtr]::Zero } else { $above }
    [void][Frames.Win]::SetWindowPos($f.Hwnd, $after, $r.Left - 12, $r.Top - 12, ($r.Right - $r.Left) + 24, ($r.Bottom - $r.Top) + 24, $flags)
    $f.Shown = $true
  }
}
$frameTimer = New-Object System.Windows.Threading.DispatcherTimer
$frameTimer.Interval = [TimeSpan]::FromMilliseconds(50)
$frameTimer.Add_Tick({ Update-Frames })
$frameTimer.Start()
