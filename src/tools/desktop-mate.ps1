# The little robot that visits (loaded by desktop-theme.ps1). Every now and then he walks onto the screen, over
# everything else: along the taskbar, up onto the window in front, and off again. He is built from the same 3D shapes as
# the rest and has a mind of his own, but he watches what goes on:
#   the mouse      his eyes and head follow it; he jumps aside if it rushes at him, and waves if it comes gently
#   typing         he sits down and types along (only that keys are being pressed is known, never which)
#   windows        he looks at a new one, climbs it, sits on its edge, rides along when it is moved, falls when it closes
#   being away     he falls asleep; when Chris is back he wakes up and waves
#   the agents     he thinks along while one works, and cheers when it is done
#   opening       he runs to what Chris clicks in the theme and opens it with his own hand; when an agent opens, closes or
#                 presses something for him, he gets there first and does it. Then he climbs the window that came
#   the microphone he is it: click him and talk; he listens, passes it to the team, and moves his mouth with the answer
#   hiding         he slips behind the window in front, peeks over its edge, and pops out again
#   being touched  click: microphone on or off. Drag: he can be picked up and thrown. Right-click: he says goodbye and goes
# He never takes the keyboard, stays away from full-screen games and films, and only the pixels he covers are his.
Use-NativeCalls -Name 'matecalls' -Namespace 'Mate' -Class 'Win' -Members @'
[StructLayout(LayoutKind.Sequential)] public struct LASTINPUT { public uint Size; public uint Time; }
[DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUT i);
[StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
[DllImport("user32.dll")] public static extern System.IntPtr WindowFromPoint(POINT p);
[DllImport("user32.dll")] public static extern System.IntPtr GetTopWindow(System.IntPtr h);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int n);
'@
$script:mate = $null
$mateU = 62.0 * $k                                   # one unit of his body, in pixels
$mateW = 170.0 * $k; $mateH = 205.0 * $k; $mateFoot = 18.0 * $k   # his window; how far his feet are above its bottom
$script:mateHidden = $false                          # testing: he does everything, off the screen

# ---------- his body ----------
function New-MateBody {
  $all = New-Object "$M3.Model3DGroup"; $black = Rgb 0 0 0
  $shell = Metal (Solid (Rgb 206 218 228)) (Rgb 255 255 255) 40; $dark = Metal (Solid (Rgb 34 44 54)) (Rgb 140 160 176) 30
  $glass = Metal (Solid (Rgb 5 12 18)) (Rgb 150 210 230) 60; $glow = Lit (Solid (Mix $ac $white 0.45)); $soft3 = Lit (Solid (Mix $black $ac 0.8))
  $j = @{}                                           # his joints, by name
  $turn = { param($name, $x, $y, $z) $a = New-Object "$M3.AxisAngleRotation3D" (V3 $x $y $z), 0; $j[$name] = $a; New-Object "$M3.RotateTransform3D" $a }
  $move = { param($x, $y, $z) New-Object "$M3.TranslateTransform3D" $x, $y, $z }
  $grow = { param($x, $y, $z) New-Object "$M3.ScaleTransform3D" $x, $y, $z }
  $chain = { param($list) $g = New-Object "$M3.Transform3DGroup"; foreach ($t in $list) { $g.Children.Add($t) }; $g }
  $up = Turn -90 1 0 0                               # the shapes are turned round Z; he stands along Y
  $limb = { param($r0, $len) $m = New-Mesh; Add-Lathe $m @(0, 0.03, ($r0 * 0.8), 0.02, $r0, (-0.02), ($r0 * 0.92), (- $len + 0.03), ($r0 * 0.6), (- $len), 0, (- $len)) 16; Close-Mesh $m }
  $orb2 = New-Ball 1.0 26
  # the body, with a light in his chest
  $body = New-Object "$M3.Model3DGroup"
  $m = New-Mesh; Add-Lathe $m @(0, 0.56, 0.13, 0.55, 0.24, 0.48, 0.30, 0.34, 0.31, 0.2, 0.27, 0.07, 0.17, 0.0, 0, 0) 30; $body.Children.Add((Part (Close-Mesh $m) $shell (& $chain @($up, (& $move 0 0.42 0)))))
  $m = New-Mesh; Add-Lathe $m @(0.318, 0.15, 0.322, 0.17, 0.318, 0.19) 36; $body.Children.Add((Part (Close-Mesh $m) $dark (& $chain @($up, (& $move 0 0.42 0)))))
  $m = New-Mesh; Add-Lathe $m @(0.085, 0, 0.09, 0.03, 0.115, 0.03, 0.125, 0) 24; $chest = & $chain @((Turn -8 1 0 0), (& $move 0 0.76 0.275)); $body.Children.Add((Part (Close-Mesh $m) $dark $chest))
  $j.Ears = New-Object System.Windows.Media.SolidColorBrush (Mix $black $ac 0.8); $soft3 = Lit $j.Ears; $j.Chest = New-Object System.Windows.Media.SolidColorBrush (Mix $ac $white 0.5); $m = New-Mesh; Add-Lathe $m @(0, 0.028, 0.085, 0.015) 24; $body.Children.Add((Part (Close-Mesh $m) (Lit $j.Chest) $chest))
  # arms and legs
  foreach ($s in 1, -1) {
    $n = $(if ($s -gt 0) { 'L' } else { 'R' })
    $arm = New-Object "$M3.Model3DGroup"; $arm.Children.Add((Part (& $limb 0.062 0.30) $dark $up)); $arm.Children.Add((Part $orb2 $shell (& $chain @((& $grow 0.088 0.088 0.088), (& $move 0 -0.33 0)))))
    $arm.Transform = & $chain @((& $turn "Arm$n" 1 0 0), (& $turn "Side$n" 0 0 1), (& $move ($s * 0.335) 0.85 0)); $body.Children.Add($arm)
  }
  $legs = New-Object "$M3.Model3DGroup"
  foreach ($s in 1, -1) {
    $n = $(if ($s -gt 0) { 'L' } else { 'R' }); $leg = New-Object "$M3.Model3DGroup"
    $leg.Children.Add((Part (& $limb 0.078 0.36) $dark $up)); $leg.Children.Add((Part $orb2 $shell (& $chain @((& $grow 0.115 0.07 0.165), (& $turn "Foot$n" 1 0 0), (& $move 0 -0.37 0.045)))))
    $leg.Transform = & $chain @((& $turn "Leg$n" 1 0 0), (& $move ($s * 0.145) 0.44 0)); $legs.Children.Add($leg)
  }
  # the head: a big round one with a dark visor, eyes of light, ears and an aerial
  $head = New-Object "$M3.Model3DGroup"
  $head.Children.Add((Part $orb2 $shell (& $chain @((& $grow 0.43 0.36 0.38), (& $move 0 0.36 0)))))
  $head.Children.Add((Part $orb2 $glass (& $chain @((& $grow 0.35 0.245 0.2), (& $move 0 0.36 0.235)))))
  foreach ($s in 1, -1) { $m = New-Mesh; Add-Lathe $m @(0, 0.07, 0.07, 0.065, 0.1, 0.03, 0.1, -0.04) 20; $head.Children.Add((Part (Close-Mesh $m) $dark (& $chain @((Turn ($s * 90) 0 1 0), (& $move ($s * 0.41) 0.36 0)))))
    $m = New-Mesh; Add-Lathe $m @(0.05, 0.073, 0.062, 0.073) 20; $head.Children.Add((Part (Close-Mesh $m) $soft3 (& $chain @((Turn ($s * 90) 0 1 0), (& $move ($s * 0.41) 0.36 0))))) }
  $aer = New-Object "$M3.Model3DGroup"; $m = New-Mesh; Add-Lathe $m @(0.018, 0.2, 0.024, 0) 10; $aer.Children.Add((Part (Close-Mesh $m) $dark $up)); $aer.Children.Add((Part $orb2 (Lit $j.Chest) (& $chain @((& $grow 0.055 0.055 0.055), (& $move 0 0.23 0)))))
  $aer.Transform = & $chain @((& $turn 'Aerial' 0 0 1), (& $move 0 0.70 0)); $head.Children.Add($aer)
  $eyes = New-Object "$M3.Model3DGroup"; $j.Eyes = & $move 0 0 0; $eyes.Transform = $j.Eyes; $j.Lid = @(); $j.Smile = @()
  $arc = New-Mesh; Add-Lathe $arc @(0.052, 0, 0.082, 0) 14 15 165; $arc = Close-Mesh $arc
  foreach ($s in 1, -1) {
    $lid = & $grow 0.062 0.085 0.02; $j.Lid += $lid; $eyes.Children.Add((Part $orb2 $glow (& $chain @($lid, (& $move ($s * 0.125) 0.37 0.43)))))
    $sm = & $grow 0 0 0; $j.Smile += $sm; $eyes.Children.Add((Part $arc $glow (& $chain @($sm, (& $move ($s * 0.125) 0.335 0.45)))))
  }
  $j.Mouth = & $grow 0.055 0.01 0.02; $eyes.Children.Add((Part $orb2 $glow (& $chain @($j.Mouth, (& $move 0 0.225 0.425)))))
  $head.Children.Add($eyes)
  $head.Transform = & $chain @((& $turn 'Tilt' 0 0 1), (& $turn 'Nod' 1 0 0), (& $turn 'Look' 0 1 0), (& $move 0 0.96 0))
  $trunk = New-Object "$M3.Model3DGroup"; $trunk.Children.Add($body); $trunk.Children.Add($head)
  $j.Bob = & $move 0 0 0; $trunk.Transform = & $chain @((& $move 0 -0.44 0), (& $turn 'Lean' 1 0 0), (& $turn 'Sway' 0 0 1), (& $move 0 0.44 0), $j.Bob)
  $all.Children.Add($trunk); $all.Children.Add($legs)
  $j.Squash = & $grow 1 1 1; $j.Hang = & $turn 'Swing' 0 0 1; $j.Lift = & $move 0 0 0
  $all.Transform = & $chain @($j.Squash, (& $turn 'Yaw' 0 1 0), (& $move 0 -1.6 0), $j.Hang, (& $move 0 1.6 0), $j.Lift)
  $scene2 = New-Object "$M3.Model3DGroup"; $scene2.Children.Add($all)
  $scene2.Children.Add((New-Object "$M3.AmbientLight" (Rgb 92 100 108))); $scene2.Children.Add((New-Object "$M3.DirectionalLight" (Rgb 196 202 208), (V3 0.5 -0.8 -0.8))); $scene2.Children.Add((New-Object "$M3.DirectionalLight" (Mix (Rgb 40 50 60) $ac 0.4), (V3 -0.9 0.2 -0.3)))
  @{ Model = $scene2; J = $j }
}

function New-Mate {
  $made = New-MateBody
  $view = New-Object System.Windows.Controls.Viewport3D; $view.Width = $mateW; $view.Height = $mateH; $view.IsHitTestVisible = $false
  $tall = $mateH / $mateU; $mid = $tall / 2 - $mateFoot / $mateU; $dist = 9.0; $wide = $mateW / $mateU
  $view.Camera = New-Object "$M3.PerspectiveCamera" (P3 0 ($mid + 1.1) $dist), (V3 0 -1.1 (- $dist)), (V3 0 1 0), (2 * [Math]::Atan($wide / 2 / $dist) * 180 / [Math]::PI)
  $mv = New-Object "$M3.ModelVisual3D"; $mv.Content = $made.Model; [void]$view.Children.Add($mv)
  $mw = New-Object System.Windows.Window; $mw.WindowStyle = 'None'; $mw.AllowsTransparency = $true; $mw.Background = [System.Windows.Media.Brushes]::Transparent
  $mw.ShowInTaskbar = $false; $mw.ShowActivated = $false; $mw.Topmost = $true; $mw.ResizeMode = 'NoResize'; $mw.Focusable = $false; $mw.Title = 'Theme mate'
  $mw.Width = $mateW; $mw.Height = $mateH; $mw.Left = -4000; $mw.Top = -4000
  $box = New-Object System.Windows.Controls.Canvas; $mw.Content = $box; [void]$box.Children.Add($view)
  # where he can be touched (nearly see-through, so the window gets the click there and nowhere else)
  $hold = New-Object System.Windows.Shapes.Ellipse; $hold.Width = 62 * $k; $hold.Height = 112 * $k; $hold.Fill = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(1, 0, 0, 0)); $hold.Cursor = [System.Windows.Input.Cursors]::Hand
  Place $hold (($mateW - $hold.Width) / 2) ($mateH - $mateFoot - $hold.Height); [void]$box.Children.Add($hold)
  # what he "says": a sign over his head
  $say = New-Object System.Windows.Controls.Border; $say.CornerRadius = New-Object System.Windows.CornerRadius (9 * $k); $say.Padding = New-Object System.Windows.Thickness (9 * $k), (2 * $k), (9 * $k), (3 * $k)
  $say.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(225, 3, 18, 28)); $say.BorderBrush = Brush 220 $hot; $say.BorderThickness = New-Object System.Windows.Thickness 1; $say.IsHitTestVisible = $false; $say.Opacity = 0
  $sayText = Text '' (15 * $k) $white 'Bold'; $say.Child = $sayText; $say.HorizontalAlignment = 'Center'; $say.MaxWidth = $mateW; $sayText.TextTrimming = 'CharacterEllipsis'
  $over = New-Object System.Windows.Controls.Grid; $over.Width = $mateW; $over.IsHitTestVisible = $false; [void]$over.Children.Add($say); Place $over 0 (22 * $k); [void]$box.Children.Add($over)
  $script:mate = @{ Win = $mw; J = $made.J; View = $view; Say = $say; SayText = $sayText; SayUntil = 0.0; Hwnd = [IntPtr]::Zero; Here = $false; X = 0.0; Y = 0.0; VX = 0.0; VY = 0.0; State = 'gone'; Since = 0.0; Until = 0.0
    Goal = 0.0; Speed = 62.0; Deep = 0.0; DeepTo = 0.0; Behind = $false; Clock = 0.0; Lamp = ''; Leaving = $false; Hit = -9.0; ThrowX = 0.0; ThrowY = 0.0; HeldAt = 0.0; FromX = 0.0; FromY = 0.0; GrabX = 0.0; GrabY = 0.0; Input = 0; Ground = $H; F = 1.0; Edge = $null; Climb = $null; Aim = $null; Flee = 0; Thrown = $false; Soft = $false; Job = $null; Expect = $null; Task = 0.0; Show = ''; Then = ''; Last = $null; Known = @{}; Popped = -99.0; Face = 0.0; Phase = 0.0; Now = 0.0; NextAt = 25.0; LeaveAt = 0.0; Plat = [IntPtr]::Zero; On = $false; Pose = @{}; Blink = 3.0; Busy = $false; BusyWas = $false; Slept = $false; Startled = 0.0; Greeted = 0.0; Typing = 0.0; Held = $false; Front = [IntPtr]::Zero; Senses = $null; SenseAt = -1.0; CurX = 0.0; CurY = 0.0; CurV = 0.0; Bored = 0.0 }
  $mw.Show()
  $hn = (New-Object System.Windows.Interop.WindowInteropHelper $mw).Handle; $script:mate.Hwnd = $hn
  [void][Frames.Win]::SetWindowLong($hn, -20, ([Frames.Win]::GetWindowLong($hn, -20) -bor 0x80 -bor 0x08000000)) # not in Alt+Tab; never takes the keyboard
  $mw.Hide()
  $hold.Add_MouseLeftButtonDown({ param($s, $e) $mt = $script:mate; [void]$s.CaptureMouse(); $mt.Held = $true; $mt.HeldAt = $mt.Now; $mt.GrabX = $mt.CurX - $mt.X; $mt.GrabY = $mt.CurY - $mt.Y; $mt.FromX = $mt.CurX; $mt.FromY = $mt.CurY; $e.Handled = $true })
  $hold.Add_MouseLeftButtonUp({ param($s, $e) $s.ReleaseMouseCapture(); $e.Handled = $true; Drop-Mate })
  $hold.Add_LostMouseCapture({ if ($script:mate.Held) { Drop-Mate } })
  $hold.Add_MouseRightButtonUp({ param($s, $e) $e.Handled = $true; Send-MateAway 'Bye!' })
  # the windows that are open already are not news
  $hw = [Mate.Win]::GetTopWindow([IntPtr]::Zero); for ($i = 0; $i -lt 600 -and $hw -ne [IntPtr]::Zero; $i++) { if ([Frames.Win]::IsWindowVisible($hw)) { $script:mate.Known[[long]$hw] = $true }; $hw = [Frames.Win]::GetWindow($hw, 2) }
  $script:mateClock = [System.Diagnostics.Stopwatch]::StartNew()
  $script:mateTimer = New-Object System.Windows.Threading.DispatcherTimer ([System.Windows.Threading.DispatcherPriority]::Render); $script:mateTimer.Interval = [TimeSpan]::FromMilliseconds(500)
  $script:mateTimer.Add_Tick({ $t = $script:mateClock.Elapsed.TotalSeconds; $d = [Math]::Min(0.08, $t - $script:mate.Clock); $script:mate.Clock = $t; if ($script:mate.Job -and $t -gt $script:mate.Job.By) { Finish-MateJob }; if ($script:mate.Here) { Step-Mate $d } else { Wait-Mate $t } })
  $script:mate.Clock = 0.0; $script:mateTimer.Start()
}

# ---------- what he notices ----------
# The mouse's place, how long ago anything was touched, which window is in front. Nothing about what is typed.
function Get-MateSenses {
  $scr = [System.Windows.Forms.Screen]::PrimaryScreen; $f = $scr.Bounds.Width / $W
  $li = New-Object Mate.Win+LASTINPUT; $li.Size = 8; [void][Mate.Win]::GetLastInputInfo([ref]$li)
  $c = [System.Windows.Forms.Cursor]::Position
  $o = @{ F = $f; X = $c.X / $f; Y = $c.Y / $f; Idle = ([uint32]([Environment]::TickCount -band 0xFFFFFFFFL) - $li.Time) / 1000.0; Input = $li.Time; Button = [System.Windows.Forms.Control]::MouseButtons -ne 'None'; Ground = $scr.WorkingArea.Bottom / $f; Front = [IntPtr]::Zero; Full = $false; Box = $null }
  $fg = [Frames.Win]::GetForegroundWindow()
  if ($fg -ne [IntPtr]::Zero -and -not (Is-OurWindow $fg)) {
    $sb = New-Object System.Text.StringBuilder 128; [void][Frames.Win]::GetClassName($fg, $sb, 128)
    if ($sb.ToString() -notin $skipClasses) {
      $b = Get-Bounds $fg; $o.Front = $fg; $o.Full = $b.Left -le $scr.Bounds.Left -and $b.Top -le $scr.Bounds.Top -and $b.Right -ge $scr.Bounds.Right -and $b.Bottom -ge $scr.Bounds.Bottom
    }
  }
  $o
}
# the top edge of a window he could stand on: { L, R, T }, or nothing
function Get-MateEdge([IntPtr]$hw, [double]$f) {
  if ($hw -eq [IntPtr]::Zero -or -not [Frames.Win]::IsWindow($hw) -or -not [Frames.Win]::IsWindowVisible($hw) -or [Frames.Win]::IsIconic($hw) -or [Frames.Win]::IsZoomed($hw)) { return $null }
  $b = Get-Bounds $hw; $e = @{ L = [Math]::Max(0.0, $b.Left / $f); R = [Math]::Min($W, $b.Right / $f); T = $b.Top / $f }
  if ($e.R - $e.L -lt 260 * $k -or $e.T -lt 150 * $k -or $e.T -gt $script:mate.Ground - 90 * $k) { return $null }
  $e
}

# ---------- what he does ----------
function Set-Mate([string]$state, [double]$secs = 3) { $mt = $script:mate; if ($mt.State -ne $state) { $mt.Since = $mt.Now }; $mt.State = $state; $mt.Until = $mt.Now + $secs }
function Say-Mate([string]$text, [double]$secs = 1.8) {
  $mt = $script:mate; $mt.SayText.Text = $text; $mt.SayUntil = $mt.Now + $secs
  $mt.Say.BeginAnimation([System.Windows.UIElement]::OpacityProperty, (Anim $mt.Say.Opacity 1 0.15))
}
# ---------- doing things ----------
function Get-MateName([IntPtr]$hw) { # "Inbox - Outlook" -> "Outlook"
  $sb = New-Object System.Text.StringBuilder 300; [void][Mate.Win]::GetWindowText($hw, $sb, 300)
  $n = @(($sb.ToString() -replace '[\u200b-\u200f]', '') -split '\s[-\u2013\u2014|]\s')[-1].Trim()
  if ($n.Length -gt 22) { $n.Substring(0, 21) + '…' } else { $n }
}
function Finish-MateJob { $mt = $script:mate; $j = $mt.Job; if (-not $j) { return }; $mt.Job = $null; try { & $j.Do $j.Arg } catch { } }
# He runs (and jumps) to a place on the screen, and what is to be done happens when he touches it, $cap seconds later at
# most: it never waits for him longer, and never gets lost.
function Send-MateTo([string]$key, [double]$x, [double]$y, [double]$cap, [scriptblock]$do, $arg) {
  $mt = $script:mate
  if ($mt.Job) { if ($mt.Job.Key -eq $key) { return }; Finish-MateJob }
  $sn = Get-MateSenses
  if ($mt.Held -or $sn.Full -or $x -lt 0 -or $x -gt $W -or $y -lt 0 -or $y -gt $H) { & $do $arg; return }
  if (-not $mt.Here) { Enter-Mate $sn $true }
  Show-MateInFront; $mt.F = $sn.F; $mt.Leaving = $false; $mt.Slept = $false; $mt.Climb = $null; $mt.Aim = $null; $mt.Then = ''; $mt.ToCorner = $false; $mt.Flee = 0; $mt.Expect = $null; $mt.Thrown = $false
  $side = $(if ($x -ge $mt.X) { 1 } else { -1 }); $tx = $x - $side * 30 * $k; $ty = [Math]::Min($sn.Ground, $y + 62 * $k)
  $far = [Math]::Sqrt(($tx - $mt.X) * ($tx - $mt.X) + ($ty - $mt.Y) * ($ty - $mt.Y)) / $k
  $mt.Job = @{ Key = $key; X = $tx; Y = $ty; X0 = $mt.X; Y0 = $mt.Y; Side = $side; At = $mt.Now; Dur = [Math]::Max(0.28, [Math]::Min($cap, $far / 1900)); Do = $do; Arg = $arg; By = $script:mateClock.Elapsed.TotalSeconds + $cap + 0.3 }
  $mt.On = $false; $mt.Plat = [IntPtr]::Zero; $mt.VX = 0.0; $mt.VY = 0.0; $mt.Task = $mt.Now + 25; $mt.LeaveAt = [Math]::Max($mt.LeaveAt, $mt.Now + 40); Set-Mate 'dash' 9
}
# something in the theme was clicked
function Use-Mate([string]$key, $element, [double]$cap, [scriptblock]$do, $arg) {
  if (-not $script:mate) { & $do $arg; return }
  try { $p = $element.TranslatePoint((New-Object System.Windows.Point ($element.ActualWidth / 2), ($element.ActualHeight / 2)), $root) } catch { & $do $arg; return }
  Send-MateTo $key $p.X $p.Y $cap $do $arg
}
# an app was started: he works at it until its window is there, then climbs up and shows it
function Expect-Mate([string]$name, [double]$secs = 14) { $mt = $script:mate; if (-not $mt -or -not $mt.Here) { return }; $mt.Expect = @{ Name = $name; Before = [Frames.Win]::GetForegroundWindow(); Until = $mt.Now + $secs }; $mt.Task = $mt.Now + $secs + 6; Say-Mate "Opening $name" 3 }
# where in the theme that app is, when Chris can see it: its tile, or its group
function Find-MateSpot([string]$name) {
  $want = ($name -replace '[^\p{L}\p{N}]', '').ToLower(); if ($want.Length -lt 3 -or $script:folderOpen) { return $null }
  $is = { param($n) $n = ("$n" -replace '[^\p{L}\p{N}]', '').ToLower(); $n.Length -ge 3 -and ($n.Contains($want) -or $want.Contains($n)) }
  $el = $(if ($script:openGroup) { @($unfold.Children) | Where-Object { & $is $_.Tag.Name } | Select-Object -First 1 } else { @($orbit.Children) | Where-Object { @($_.Tag.Items | Where-Object { & $is $_.Name }).Count } | Select-Object -First 1 })
  if (-not $el) { return $null }
  $p = $el.TranslatePoint((New-Object System.Windows.Point ($el.ActualWidth / 2), ($el.ActualHeight / 2)), $root)
  $sp = New-Object Mate.Win+POINT; $sp.X = [int]($p.X * $script:mate.F); $sp.Y = [int]($p.Y * $script:mate.F)
  if ([Frames.Win]::GetAncestor([Mate.Win]::WindowFromPoint($sp), 2) -ne $script:themeHwnd) { return $null }
  $p
}
# an agent is about to open, close or press something (the server waits a moment for him)
function Order-Mate($ev) {
  $mt = $script:mate; $there = { param($a) try { [void](Http-Json 'POST' '/api/robot/there' @{ id = $a.id }) } catch { }; if ($a.do -eq 'open') { Expect-Mate $a.name } elseif ($a.do -eq 'close') { Say-Mate "Bye, $($a.name)!" 2; $script:mate.Last = $null } }
  if (-not $mt) { & $there $ev; return }
  $sn = Get-MateSenses; $mt.F = $sn.F; $x = $cx; $y = $sn.Ground - 60 * $k
  if ($ev.do -eq 'open') { $p = Find-MateSpot $ev.name; if ($p) { $x = $p.X; $y = $p.Y } }
  elseif ($ev.do -eq 'close') { # at the window's own ✕
    $hw = [IntPtr][long]$ev.hwnd; if ($hw -ne [IntPtr]::Zero -and [Frames.Win]::IsWindow($hw) -and -not [Frames.Win]::IsIconic($hw)) { $b = Get-Bounds $hw; $x = [Math]::Max(0.0, [Math]::Min($W - 20 * $k, $b.Right / $sn.F - 24 * $k)); $y = [Math]::Max(30.0, $b.Top / $sn.F + 16 * $k) }
  } elseif ($ev.box) { $x = ($ev.box[0] + $ev.box[2] / 2) / $sn.F; $y = ($ev.box[1] + $ev.box[3] / 2) / $sn.F }
  Send-MateTo "order $($ev.id)" $x $y $(if ($ev.do -eq 'press') { 0.4 } else { 0.75 }) $there $ev
}
# a window Chris opened or closed himself
function Watch-MateWindows($sn) {
  $mt = $script:mate; $l = $mt.Last
  if ($l -and (-not [Frames.Win]::IsWindow($l.H) -or -not [Frames.Win]::IsWindowVisible($l.H))) {
    $mt.Last = $null; $mt.Known.Remove([long]$l.H)
    if ($mt.Task -lt $mt.Now -and -not $mt.Leaving -and $l.Name) {
      Say-Mate "Bye, $($l.Name)!" 2.2
      if ($mt.Plat -eq $l.H) { Show-MateInFront; Jump-Mate 0 120 } elseif ($mt.On -and $mt.Plat -eq [IntPtr]::Zero) { Walk-Mate ([Math]::Max(60 * $k, [Math]::Min($W - 60 * $k, $l.X))) 330; $mt.Then = 'wave'; $mt.Task = $mt.Now + 5 }
    }
  }
  if ($sn.Front -eq [IntPtr]::Zero -or -not [Frames.Win]::IsWindowVisible($sn.Front)) { return }
  if (-not $mt.Last -or $mt.Last.H -ne $sn.Front -or $mt.Now -gt $mt.Last.At + 2) { $b = Get-Bounds $sn.Front; $mt.Last = @{ H = $sn.Front; Name = (Get-MateName $sn.Front); X = ($b.Left + $b.Right) / 2 / $sn.F; At = $mt.Now } }
  $new = -not $mt.Known[[long]$sn.Front]; if ($mt.Leaving) { $mt.Known[[long]$sn.Front] = $true }
  $e = $mt.Expect
  if ($e -and $mt.On -and ($sn.Front -ne $e.Before -or $mt.Now -gt $e.Until)) { $mt.Expect = $null; Greet-MateWindow $sn "Here's $($e.Name)!" }
  elseif ($new -and -not $e -and -not $mt.Job -and $mt.On -and ($mt.Task -lt $mt.Now -or $mt.Then) -and -not $mt.Leaving) { $mt.Then = ''; Greet-MateWindow $sn $(if ($mt.Last.Name) { "Ooh, $($mt.Last.Name)!" } else { 'Ooh!' }) }
}
function Greet-MateWindow($sn, [string]$word) { # up onto the new window (one that fills the screen: beside it)
  $mt = $script:mate; $mt.Known[[long]$sn.Front] = $true; $mt.Front = $sn.Front; $edge = Get-MateEdge $sn.Front $sn.F; $mt.Task = $mt.Now + 6
  if ($edge) { $mt.Show = $word; $mt.Climb = $sn.Front; $mt.Plat = [IntPtr]::Zero; Walk-Mate ([Math]::Max($edge.L + 60 * $k, [Math]::Min($edge.R - 60 * $k, $mt.X))) 330 } else { Say-Mate $word 2.2; Set-Mate 'happy' 1.6; $mt.Task = $mt.Now + 1.6 }
}
function Walk-Mate([double]$to, [double]$speed = 62) { $mt = $script:mate; $mt.ToCorner = $false; $mt.Goal = $to; $mt.Speed = $speed * $k; Set-Mate 'walk' 30 }
function Jump-Mate([double]$vx, [double]$vy) { $mt = $script:mate; $mt.VX = $vx * $k; $mt.VY = - $vy * $k; $mt.On = $false; $mt.Plat = [IntPtr]::Zero; Set-Mate 'air' 9 }
function Send-MateAway([string]$word = '') {
  $mt = $script:mate; if (-not $mt.Here) { return }
  if ($word) { Say-Mate $word 2 }
  if ($script:micOn -and $script:micMine) { [void](Set-ThemeMic $false) }
  Show-MateInFront; $mt.Leaving = $true; $mt.Slept = $false; if ($mt.State -ne 'air') { Set-Mate 'wave' 1.3 }
}
function Drop-Mate {
  $mt = $script:mate; if (-not $mt.Held) { return }
  $mt.Held = $false; Show-MateInFront; $went = [Math]::Abs($mt.CurX - $mt.FromX) + [Math]::Abs($mt.CurY - $mt.FromY)
  if ($went -lt 8 * $k -and $mt.Now - $mt.HeldAt -lt 0.6) { # a click: he likes that
    $mt.Slept = $false; Show-MateInFront
    if ($ServerUrl -and $script:micAble) { Switch-MateMic; return }
    Say-Mate (Get-Random '♥', '♪', '^_^'); Set-Mate 'happy' 2.4; return
  }
  $mt.VX = [Math]::Max(-900.0, [Math]::Min(900.0, $mt.ThrowX)); $mt.VY = [Math]::Max(-900.0, [Math]::Min(500.0, $mt.ThrowY)); $mt.On = $false; $mt.Plat = [IntPtr]::Zero; $mt.Thrown = $true; Set-Mate 'air' 9
}
# for the theme: something happened that he may care about
function Show-MateInFront { $mt = $script:mate; $mt.Deep = 0.0; $mt.DeepTo = 0.0; if ($mt.Behind) { $mt.Behind = $false; [void][Frames.Win]::SetWindowPos($mt.Hwnd, [IntPtr]-1, 0, 0, 0, 0, 0x13) } }
function Put-MateBehind([IntPtr]$front) { $mt = $script:mate; $mt.Behind = $true; [void][Frames.Win]::SetWindowPos($mt.Hwnd, [IntPtr]-2, 0, 0, 0, 0, 0x13); [void][Frames.Win]::SetWindowPos($mt.Hwnd, $front, 0, 0, 0, 0, 0x13) }
# he is the microphone: on, off, and what it is doing now (the server tells: listening, hearing, thinking, speaking)
function Switch-MateMic {
  $mt = $script:mate; $on = -not $script:micOn
  if (Set-ThemeMic $on) { if ($on) { Say-Mate 'Starting…' 6; if ($mt.On) { Set-Mate 'listen' 9999 } } else { Say-Mate 'Mic off' 1.6; Set-Mate 'happy' 1 } } else { Say-Mate 'No mic!' 2 }
}
function Call-Mate { # come here now
  $mt = $script:mate; if (-not $mt) { return }
  if (-not $mt.Here) { $mt.NextAt = 0.0; $mt.WasAway = $false; $mt.Greet = $false; Enter-Mate (Get-MateSenses) $true; $mt.On = $false; $mt.Soft = $true; Set-Mate 'air' 9 } else { $mt.Leaving = $false }
}
function Tell-Mate([string]$what) {
  $mt = $script:mate; if (-not $mt) { return }
  if ($what -eq 'busy') { $mt.Busy = $true } elseif ($what -eq 'ready') { $mt.Busy = $false }
  elseif ($what -eq 'open' -and $mt.Here -and $mt.On -and -not $mt.Leaving -and $mt.State -in 'stand', 'walk', 'sit') { Say-Mate '!' 1; $mt.FaceTo = 0; Set-Mate 'happy' 1.2 }
}

function Enter-Mate($sn, [bool]$core = $false) { # onto the screen: from a side, or out of the core when there is work to do
  $mt = $script:mate
  $mt.F = $sn.F; $mt.Ground = $sn.Ground; $mt.Here = $true; $mt.Leaving = $false; $mt.On = $true; $mt.Plat = [IntPtr]::Zero; $mt.Slept = $false; $mt.Front = $sn.Front; $mt.CurX = $sn.X; $mt.CurY = $sn.Y; $mt.Input = $sn.Input; $mt.Typing = 0.0
  $left = [bool](Get-Random -Maximum 2); $mt.X = $(if ($core) { $cx } elseif ($left) { -60 * $k } else { $W + 60 * $k }); $mt.Y = $(if ($core) { $cy + 50 * $k } else { $mt.Ground }); $mt.VX = 0; $mt.VY = 0
  $mt.LeaveAt = $mt.Now + $(if ($core) { 45 } else { 150 + (Get-Random -Maximum 120) })
  Move-MateWindow $sn.F; $mt.Win.Show(); [void][Frames.Win]::SetWindowPos($mt.Hwnd, [IntPtr]-1, 0, 0, 0, 0, 0x13)
  if (-not $core) { Walk-Mate ($(if ($left) { 0 } else { $W }) + $(if ($left) { 1 } else { -1 }) * (180 + (Get-Random -Maximum 420)) * $k) }
  $script:mateTimer.Interval = [TimeSpan]::FromMilliseconds(30)
}
function Wait-Mate([double]$t) { # not here: twice a second he checks whether it is time
  $mt = $script:mate; $mt.Now = $t
  $sn = Get-MateSenses; $away = $sn.Idle -gt 120 -and -not $script:micOn
  if ($away) { $mt.WasAway = $true } elseif ($mt.WasAway) { $mt.WasAway = $false; $mt.NextAt = [Math]::Min($mt.NextAt, $t + 4); $mt.Greet = $true } # Chris is back: come and say hello
  # a window opened that he hasn't seen: he comes to look (not every time)
  $new = $sn.Front -ne [IntPtr]::Zero -and -not $mt.Known[[long]$sn.Front]
  if ($new -and -not $away -and -not $sn.Full -and $t -gt $mt.Popped + 60) { $mt.Popped = $t; Enter-Mate $sn $true; $mt.On = $false; $mt.Soft = $true; Set-Mate 'air' 9; return }
  if ($new) { $mt.Known[[long]$sn.Front] = $true }
  if ($t -lt $mt.NextAt -or $away -or $sn.Full) { return }
  Enter-Mate $sn
}
function Hide-Mate { $mt = $script:mate; Finish-MateJob; $mt.Expect = $null; $mt.Task = 0.0; $mt.Show = ''; $mt.Then = ''; Show-MateInFront; $mt.Here = $false; $mt.State = 'gone'; $mt.Held = $false; $mt.Win.Hide(); $mt.NextAt = $mt.Now + 60 * $MateEvery * (0.6 + 0.8 * (Get-Random -Maximum 1.0)); $script:mateTimer.Interval = [TimeSpan]::FromMilliseconds(500) }
function Move-MateWindow([double]$f) {
  $mt = $script:mate; $px = $mt.X - $mateW / 2; $py = $mt.Y - $mateH + $mateFoot; if ($script:mateHidden) { $px -= 9000 }
  [void][Frames.Win]::SetWindowPos($mt.Hwnd, [IntPtr]::Zero, [int]($px * $f), [int]($py * $f), 0, 0, 0x15)
}

function Choose-Mate { # nothing in particular going on: what does he feel like?
  $mt = $script:mate
  if ($script:micOn -and -not $mt.Leaving) { $mt.LeaveAt = [Math]::Max($mt.LeaveAt, $mt.Now + 30); Set-Mate 'listen' 9999; return }
  if ($mt.Leaving -or $mt.Now -gt $mt.LeaveAt) { $mt.Leaving = $true; if ($mt.Plat -ne [IntPtr]::Zero) { Jump-Mate $(if ($mt.X -lt $W / 2) { -150 } else { 150 }) 260 } else { Walk-Mate $(if ($mt.X -lt $W / 2) { -90 * $k } else { $W + 90 * $k }) 90 }; return }
  $edge = Get-MateEdge $mt.Front $mt.F; $up = $mt.Plat -ne [IntPtr]::Zero
  $lo = 40 * $k; $hi = $W - 40 * $k; if ($up -and $mt.Edge) { $lo = $mt.Edge.L + 24 * $k; $hi = $mt.Edge.R - 24 * $k }
  $pick = Get-Random -Maximum 100
  if (-not $up -and $edge -and $pick -lt 38) { # climb the window in front: run to it, then jump
    $mt.Climb = $mt.Front; Walk-Mate ([Math]::Max($edge.L + 40 * $k, [Math]::Min($edge.R - 40 * $k, $mt.X))) 110; return
  }
  if ($up -and $pick -lt 20) { $mt.HideStep = 0; $mt.HideAt = 0.0; Put-MateBehind $mt.Plat; Set-Mate 'hide' 60; return } # behind the window with him
  if (-not $up -and -not $edge -and $pick -lt 16) { $mt.Corner = $(if ($mt.X -lt $W / 2) { -1 } else { 1 }); Walk-Mate $(if ($mt.Corner -lt 0) { 6 * $k } else { $W - 6 * $k }) 80; $mt.ToCorner = $true; return }
  if ($up -and $pick -lt 52) { Set-Mate 'sit' (6 + (Get-Random -Maximum 8)); return }
  if ($up -and $pick -lt 60) { Jump-Mate $(if ($mt.X -lt $W / 2) { 190 } else { -190 }) 300; return }
  if ($pick -lt 72) { $to = $mt.X + $(if (Get-Random -Maximum 2) { 1 } else { -1 }) * (90 + (Get-Random -Maximum 380)) * $k; Walk-Mate ([Math]::Max($lo, [Math]::Min($hi, $to))) (48 + (Get-Random -Maximum 40)); return }
  if ($pick -lt 80) { Say-Mate '♪'; Set-Mate 'dance' 4; return }
  if ($pick -lt 88) { Set-Mate 'wave' 2; return }
  if ($pick -lt 94) { Set-Mate 'sit' (5 + (Get-Random -Maximum 6)); return }
  Set-Mate 'stand' (2 + (Get-Random -Maximum 4))
}

function Step-Mate([double]$d) {
  $mt = $script:mate; if ($d -le 0) { return }; $mt.Now += $d; $now = $mt.Now
  # ---- notice ----
  $sn = Get-MateSenses; $mt.F = $sn.F; $mt.Ground = $sn.Ground
  $cvx = ($sn.X - $mt.CurX) / $d; $cvy = ($sn.Y - $mt.CurY) / $d; $mt.CurV = 0.6 * $mt.CurV + 0.4 * [Math]::Sqrt($cvx * $cvx + $cvy * $cvy)
  $still = $sn.X -eq $mt.CurX -and $sn.Y -eq $mt.CurY; $mt.CurX = $sn.X; $mt.CurY = $sn.Y
  if ($sn.Input -ne $mt.Input) { $mt.Input = $sn.Input; if ($still -and -not $sn.Button) { $mt.Typing = [Math]::Min(4.0, $mt.Typing + 0.35) } } # something was pressed, and it was not the mouse
  $mt.Typing = [Math]::Max(0.0, $mt.Typing - 0.8 * $d)
  if ($sn.Full -and -not $mt.Held) { Hide-Mate; return } # a game or a film: out of the way at once
  $dx = $mt.CurX - $mt.X; $dy = $mt.CurY - ($mt.Y - 70 * $k); $near = [Math]::Sqrt($dx * $dx + $dy * $dy)
  Watch-MateWindows $sn
  if ($mt.Expect -and $now -gt $mt.Expect.Until) { $mt.Expect = $null; $mt.Task = 0.0 }
  # ---- react ----
  if ($mt.Held) {
    if ($mt.Job) { Finish-MateJob }
    if ($mt.State -ne 'held' -and ($now - $mt.HeldAt -gt 0.18 -or [Math]::Abs($mt.CurX - $mt.FromX) + [Math]::Abs($mt.CurY - $mt.FromY) -gt 8 * $k)) { Set-Mate 'held' 99; $mt.On = $false; $mt.Plat = [IntPtr]::Zero; Say-Mate 'Whoa!' 1.2 }
    if ($mt.State -eq 'held') { $nx = $mt.CurX - $mt.GrabX; $ny = $mt.CurY - $mt.GrabY; $mt.ThrowX = 0.7 * $mt.ThrowX + 0.3 * ($nx - $mt.X) / $d; $mt.ThrowY = 0.7 * $mt.ThrowY + 0.3 * ($ny - $mt.Y) / $d; $mt.X = $nx; $mt.Y = $ny }
  }
  elseif ($mt.State -eq 'hide' -and $mt.Task -lt $now) { if ($near -lt 100 * $k -and $mt.CurV -gt 500 * $k -and $mt.HideStep % 2) { $mt.DeepTo = 150 * $k; $mt.HideAt = $now + 1.2 }; if ($script:micOn) { Show-MateInFront; Set-Mate 'listen' 9999 } }
  elseif ($mt.Job -or $mt.Task -gt $now) { if ($mt.Expect -and $mt.On -and $mt.State -in 'stand', 'listen', 'walk') { $mt.Climb = $null; Set-Mate 'haul' 30 } } # busy: nothing else counts now
  elseif ($mt.On -and $script:micOn -and -not $mt.Leaving) { if ($mt.X -lt 60 * $k -or $mt.X -gt $W - 60 * $k) { if ($mt.State -ne 'walk') { Walk-Mate $(if ($mt.X -lt $W / 2) { 160 * $k } else { $W - 160 * $k }) 150 } } elseif ($mt.State -ne 'listen' -and $mt.State -ne 'happy') { Set-Mate 'listen' 9999 } }
  elseif ($mt.On -and -not $mt.Leaving) {
    if ($mt.State -eq 'sleep') { if ($sn.Idle -lt 2) { $mt.Slept = $false; Say-Mate (Get-Random 'Welcome back!', 'Oh! Hi!', '!') 2.2; Set-Mate 'wave' 2.6 } }
    elseif ($sn.Idle -gt 75) { Set-Mate 'sleep' 9999; $mt.LeaveAt = [Math]::Max($mt.LeaveAt, $now + 60) }
    elseif ($near -lt 120 * $k -and $mt.CurV -gt 1500 * $k -and $now -gt $mt.Startled) { # it rushes at him
      $mt.Startled = $now + 3; Say-Mate (Get-Random '!!', 'Eek!', 'Hey!') 1.1; $away = $(if ($dx -gt 0) { -1 } else { 1 }); if ($mt.X -lt 120 * $k) { $away = 1 } elseif ($mt.X -gt $W - 120 * $k) { $away = -1 }
      $mt.Flee = $away; Jump-Mate ($away * 170) 330
    }
    elseif ($near -lt 95 * $k -and $mt.CurV -lt 260 * $k -and $now -gt $mt.Greeted -and $mt.State -notin 'happy', 'wave') { $mt.Greeted = $now + 14; Say-Mate (Get-Random 'Hi!', '?', ':)') 1.5; Set-Mate 'wave' 2.2 }
    elseif ($sn.Front -ne $mt.Front -and $sn.Front -ne [IntPtr]::Zero) { # another window came to the front
      $mt.Front = $sn.Front; $edge = Get-MateEdge $sn.Front $sn.F
      if ($mt.Plat -eq [IntPtr]::Zero -and $mt.State -ne 'walk') { Say-Mate '?' 1.2; if ($edge -and (Get-Random -Maximum 2)) { $mt.Climb = $sn.Front; Walk-Mate ([Math]::Max($edge.L + 40 * $k, [Math]::Min($edge.R - 40 * $k, $mt.X))) 110 } else { Set-Mate 'peek' 2 } }
    }
    elseif ($mt.Typing -gt 2.2 -and $mt.State -in 'stand', 'walk', 'dance', 'peek') { Set-Mate 'type' 3 }
    elseif ($mt.Busy -and $mt.State -eq 'stand') { Set-Mate 'think' 4; Say-Mate '...' 3 }
    elseif ($mt.BusyWas -and -not $mt.Busy -and $mt.State -notin 'sleep') { Say-Mate 'Done!' 2; Set-Mate 'happy' 2.4 }
    $mt.BusyWas = $mt.Busy
  }
  if ($mt.Greet -and $mt.State -eq 'stand') { $mt.Greet = $false; Say-Mate 'Welcome back!' 2.4; Set-Mate 'wave' 2.6 }
  # ---- the floor under him ----
  if ($mt.Plat -ne [IntPtr]::Zero) {
    $edge = Get-MateEdge $mt.Plat $sn.F
    $other = $sn.Front -ne [IntPtr]::Zero -and $sn.Front -ne $mt.Plat
    if (-not $edge -or $other -or [Math]::Abs($edge.T - $mt.Edge.T) -gt 130 * $k -or $mt.X -lt $edge.L - 8 * $k -or $mt.X -gt $edge.R + 8 * $k) { if (-not $mt.Leaving -and -not $mt.Behind) { Say-Mate 'Aah!' 1 }; Show-MateInFront; Jump-Mate 0 40 }
    else { $mt.X += $edge.L - $mt.Edge.L; $mt.Goal += $edge.L - $mt.Edge.L; $mt.Deep += ($mt.DeepTo - $mt.Deep) * [Math]::Min(1.0, 6 * $d); $mt.Y = $edge.T + $mt.Deep; $mt.Edge = $edge } # he rides along
  } elseif ($mt.On) { $mt.Y = $mt.Ground }
  # ---- move ----
  $pose = @{ LegL = 0; LegR = 0; ArmL = 0; ArmR = 0; SideL = 8; SideR = -8; Lean = 0; Sway = 0; Look = 0; Nod = 0; Tilt = 0; Bob = 0; Sq = 1; Eye = 1; Smile = 0; EyeX = 0; EyeY = 0; FootL = 0; FootR = 0; Lift = 0; Swing = 0; Aerial = 0 }
  $quick = 9.0; $face = 0.0; $watch = $true; $t = $now - $mt.Since
  switch ($mt.State) {
    'walk' {
      $go = $mt.Goal - $mt.X; $dir = $(if ($go -gt 0) { 1 } else { -1 }); $face = 62 * $dir; $quick = 22
      $mt.X += $dir * [Math]::Min([Math]::Abs($go), $mt.Speed * $d); $swing = $(if ($mt.Speed -gt 85 * $k) { 40 } else { 28 })
      $mt.Phase += $mt.Speed * $d / (2 * 0.44 * $mateU * [Math]::Sin($swing * [Math]::PI / 180)) * [Math]::PI
      $s1 = [Math]::Sin($mt.Phase); $pose.LegL = - $swing * $s1; $pose.LegR = $swing * $s1; $pose.ArmL = 0.8 * $swing * $s1; $pose.ArmR = -0.8 * $swing * $s1; $pose.Bob = 0.05 * [Math]::Abs([Math]::Cos($mt.Phase)) - 0.03; $pose.Sway = 4 * $s1; $pose.Lean = $swing / 5; $pose.Aerial = -8 * $s1
      if ([Math]::Abs($go) -lt 2) {
        if ($mt.Leaving -and ($mt.X -lt 0 -or $mt.X -gt $W)) { Hide-Mate; return }
        if ($mt.ToCorner) { $mt.ToCorner = $false; Set-Mate 'corner' (4 + (Get-Random -Maximum 5)); return }
        if ($mt.Then) { Set-Mate $mt.Then 2; $mt.Then = ''; $mt.Task = 0.0; break }
        $climb = $mt.Climb; $mt.Climb = $null; $edge = $(if ($climb) { Get-MateEdge $climb $sn.F })
        if ($edge -and $mt.Plat -eq [IntPtr]::Zero -and $mt.X -gt $edge.L -and $mt.X -lt $edge.R) { $high = ($mt.Y - $edge.T) / $k + 45; $mt.Aim = $climb; Jump-Mate 0 ([Math]::Sqrt(2 * 1500 * $high)) } # just high enough
        else { Set-Mate 'stand' (0.8 + 0.1 * (Get-Random -Maximum 22)) }
      }
    }
    'air' {
      $mt.VY += 1500 * $k * $d; $was = $mt.Y; $mt.X += $mt.VX * $d; $mt.Y += $mt.VY * $d; $quick = 16
      if ($mt.X -lt 20 * $k -and -not $mt.Leaving) { $mt.X = 20 * $k; $mt.VX = - $mt.VX * 0.5 } elseif ($mt.X -gt $W - 20 * $k -and -not $mt.Leaving) { $mt.X = $W - 20 * $k; $mt.VX = - $mt.VX * 0.5 }
      $fl = [Math]::Sin($now * 22) * 26; $rise = $mt.VY -lt 0; $pose.SideL = $(if ($rise) { 150 } else { 110 + $fl }); $pose.SideR = - $pose.SideL; $pose.LegL = -24; $pose.LegR = 18; $pose.Eye = 1.25; $pose.EyeY = $(if ($rise) { 0.03 } else { -0.03 }); $pose.Sq = 1.06; $face = 40 * [Math]::Sign($mt.VX)
      if ($mt.VY -gt 0) {
        $on = $null; $aim = $(if ($mt.Aim) { $mt.Aim } else { $sn.Front }); $edge = Get-MateEdge $aim $sn.F
        if ($edge -and -not $mt.Leaving -and -not $other -and $was -le $edge.T + 2 -and $mt.Y -ge $edge.T -and $mt.X -gt $edge.L -and $mt.X -lt $edge.R) { $mt.Plat = $aim; $mt.Edge = $edge; $mt.Y = $edge.T; $on = $true }
        elseif ($mt.Y -ge $mt.Ground) { $mt.Y = $mt.Ground; $on = $true }
        if ($on) {
          $mt.On = $true; $mt.Aim = $null; $hard = $mt.VY -gt 850 * $k -and -not $mt.Soft; $mt.Soft = $false; $mt.VX = 0; $mt.VY = 0; $mt.Hit = $now
          if ($mt.Show -and $mt.Plat -ne [IntPtr]::Zero) { Say-Mate $mt.Show 2.4; $mt.Show = ''; $mt.Task = $now + 1.6; Set-Mate 'happy' 1.5 }
          elseif ($mt.Leaving) { Set-Mate 'stand' 0.3 } elseif ($mt.Flee) { $to = $mt.X + $mt.Flee * 260 * $k; $mt.Flee = 0; Walk-Mate ([Math]::Max(50 * $k, [Math]::Min($W - 50 * $k, $to))) 170 }
          elseif ($hard -or $mt.Thrown) { Say-Mate (Get-Random '@_@', 'Oof!', 'Again!') 1.6; Set-Mate 'dizzy' 1.8 } else { Set-Mate 'stand' 1 }; $mt.Thrown = $false
        }
      }
    }
    'held' { $quick = 12; $sw = [Math]::Max(-38.0, [Math]::Min(38.0, - $mt.ThrowX / $k * 0.05)); $pose.Swing = $sw; $kick = [Math]::Sin($now * 9) * 24; $pose.LegL = $kick; $pose.LegR = - $kick; $pose.SideL = 155; $pose.SideR = -155; $pose.Eye = 1.25; $watch = $false }
    'dash' { # a run, then a leap, and his hand is on it
      $j9 = $mt.Job; if (-not $j9) { Set-Mate 'air' 9; break }
      $u = [Math]::Min(1.0, ($now - $j9.At) / $j9.Dur); $dir = $(if ($j9.X -ge $j9.X0) { 1 } else { -1 }); $face = 66 * $dir; $quick = 26; $watch = $false
      $long = [Math]::Abs($j9.X - $j9.X0); $run = $(if ($j9.Y0 -ge $mt.Ground - 4 -and $long -gt 220 * $k) { 1 - 200 * $k / $long } else { 0.0 }); $split = 0.6 * $run
      if ($u -lt $split) {
        $mt.X = $j9.X0 + $dir * $long * $run * $u / $split; $mt.Y = $j9.Y0; $s1 = [Math]::Sin($now * 26)
        $pose.LegL = -48 * $s1; $pose.LegR = 48 * $s1; $pose.ArmL = 55 * $s1; $pose.ArmR = -55 * $s1; $pose.Lean = 20; $pose.Bob = 0.05 * [Math]::Abs([Math]::Cos($now * 26))
      } else {
        $v = ($u - $split) / (1 - $split); $x1 = $j9.X0 + $dir * $long * $run; $mt.X = $x1 + ($j9.X - $x1) * $v; $mt.Y = $j9.Y0 + ($j9.Y - $j9.Y0) * $v - 50 * $k * 4 * $v * (1 - $v)
        $pose.ArmL = -110; $pose.ArmR = -110; $pose.LegL = 34; $pose.LegR = 12; $pose.Lean = 14; $pose.Eye = 1.1
      }
      if ($u -ge 1) { $mt.Side = $j9.Side; Set-Mate 'press' 0.32; $mt.Soft = $true; Finish-MateJob }
    }
    'press' { $face = 40 * $mt.Side; $quick = 30; $watch = $false; $pose.ArmL = $(if ($mt.Side -gt 0) { -20 } else { -96 }); $pose.ArmR = $(if ($mt.Side -gt 0) { -96 } else { -20 }); $pose.Lean = 12; $pose.LegL = 16; $pose.LegR = -10; $pose.Smile = 1; if ($now -gt $mt.Until) { $mt.VX = 0.0; $mt.VY = -120 * $k; Set-Mate 'air' 9; if (-not $mt.Expect) { $mt.Task = 0.0 } } }
    'haul' { # pulling the window out
      $h9 = [Math]::Sin($now * 7); $face = 58; $quick = 16; $watch = $false; $pose.Lean = -10 - 9 * $h9; $pose.ArmL = -84 + 12 * $h9; $pose.ArmR = -84 + 12 * $h9; $pose.SideL = 2; $pose.SideR = -2; $pose.LegL = -16; $pose.LegR = 20; $pose.Eye = 0.7; $pose.Bob = -0.03 * [Math]::Abs($h9)
      if (-not $mt.Expect) { Set-Mate 'stand' 1 }
    }
    'hide' { # down behind the window, a peek over the edge, somewhere else, another peek, and out
      $watch = $true; $pose.Eye = 1.15
      if ($now -gt $mt.HideAt) {
        $mt.HideStep++
        if ($mt.HideStep -ge 5) { # and out he comes, in front of everything
          Show-MateInFront; $mt.Y = $mt.Edge.T; Say-Mate (Get-Random 'Boo!', 'Peekaboo!', 'Ta-da!') 1.8; $mt.Pop = $now + 1.6; Jump-Mate $(if ($mt.X -lt $W / 2) { 70 } else { -70 }) 430; return
        }
        if ($mt.HideStep % 2) { if ($mt.HideStep -gt 1) { $mt.X = $mt.Edge.L + (50 * $k) + (Get-Random -Maximum 1.0) * [Math]::Max(1.0, $mt.Edge.R - $mt.Edge.L - 100 * $k) }; $mt.DeepTo = $(if ($mt.HideStep -eq 1) { 150 } else { 78 }) * $k; $mt.HideAt = $now + $(if ($mt.HideStep -eq 1) { 1.4 } else { 3.2 }) }
        else { $mt.DeepTo = $(if ($mt.HideStep -eq 2) { 78 } else { 150 }) * $k; $mt.HideAt = $now + $(if ($mt.HideStep -eq 2) { 3.2 } else { 1.1 }) }
      }
      $pose.SideL = 158; $pose.SideR = -158
    }
    'corner' { $pose.Sway = $(if ($mt.Corner -lt 0) { -24 } else { 24 }) * (0.75 + 0.25 * [Math]::Sin($now * 1.3)); $pose.Eye = 1.15; if ($now -gt $mt.Until) { Say-Mate 'Boo!' 1.4; Jump-Mate (-240 * $mt.Corner) 330; return } }
    'listen' { # the microphone: he faces Chris, and shows what is going on
      $watch = $true; $what = $(if ($script:micSpeaking) { 'talk' } elseif ($script:turn) { 'think' } elseif ($script:micHearing) { 'hear' } else { 'wait' })
      $quick = 12
      switch ($what) {
        'talk' { $pose.ArmL = -30 + 20 * [Math]::Sin($now * 3.1); $pose.ArmR = -30 + 20 * [Math]::Sin($now * 2.3 + 1); $pose.SideL = 22; $pose.SideR = -22; $pose.Nod = 3 * [Math]::Sin($now * 4); $pose.Tilt = 5 * [Math]::Sin($now * 1.7) }
        'think' { $pose.ArmR = -128; $pose.SideR = 14; $pose.Tilt = 10; $watch = $false; $pose.EyeX = 0.03; $pose.EyeY = 0.035; $pose.Aerial = 14 * [Math]::Sin($now * 9) }
        'hear' { $pose.SideR = -128; $pose.ArmR = -20; $pose.Tilt = -10; $pose.Lean = 7; $pose.Eye = 1.12 }
        default { $pose.Bob = 0.01 * [Math]::Sin($now * 2.4); $pose.Tilt = 3 * [Math]::Sin($now * 1.1) }
      }
    }
    'sit' { $pose.Lift = -0.36; $pose.LegL = -84 + 9 * [Math]::Sin($now * 2.3); $pose.LegR = -84 - 9 * [Math]::Sin($now * 2.3); $pose.ArmL = 14; $pose.ArmR = 14; $pose.SideL = 16; $pose.SideR = -16; $pose.Lean = -4 }
    'type' { $face = $(if ($mt.Plat -ne [IntPtr]::Zero) { 0 } elseif ($mt.X -lt $W / 2) { 34 } else { -34 }); $pose.Lift = -0.36; $pose.LegL = -82; $pose.LegR = -82; $quick = 20; $pose.ArmL = -62 + 14 * [Math]::Sin($now * 19); $pose.ArmR = -62 + 14 * [Math]::Sin($now * 19 + 2.6); $pose.SideL = -8; $pose.SideR = 8; $pose.Nod = 14; $pose.EyeY = -0.03; $watch = $false; if ($mt.Typing -gt 1.2) { $mt.Until = $now + 1.6 } }
    'sleep' { $pose.Lift = -0.36; $pose.LegL = -80; $pose.LegR = -80; $quick = 3; $pose.Nod = 24 + 3 * [Math]::Sin($now * 1.5); $pose.Tilt = 9; $pose.Eye = 0.1; $pose.Sq = 1 + 0.018 * [Math]::Sin($now * 1.5); $watch = $false; if ($now -gt $mt.SayUntil + 1.2) { Say-Mate 'z z z' 2.2 } }
    'wave' { $quick = 14; $pose.SideR = -150 + 24 * [Math]::Sin($now * 11); $pose.Tilt = 7; $pose.Smile = 1; $pose.Bob = 0.012 * [Math]::Sin($now * 11) }
    'happy' { $quick = 18; $h9 = [Math]::Abs([Math]::Sin($t * 7.5)); $pose.Lift = 0.26 * $h9; $pose.SideL = 140; $pose.SideR = -140; $pose.Smile = 1; $pose.LegL = -14 * $h9; $pose.LegR = 14 * $h9; $pose.Sq = 0.94 + 0.1 * $h9; $watch = $false }
    'dance' { $quick = 16; $b9 = [Math]::Sin($now * 6.4); $pose.Sway = 12 * $b9; $pose.Tilt = -10 * $b9; $pose.SideL = 70 + 55 * $b9; $pose.SideR = -70 + 55 * $b9; $pose.Bob = -0.05 * [Math]::Abs($b9); $pose.LegL = -10 * $b9; $pose.LegR = 10 * $b9; $pose.Smile = 1; $face = 24 * [Math]::Sin($now * 1.6); $watch = $false }
    'peek' { $pose.Lean = 8; $pose.SideR = -20; $pose.ArmR = -118; $pose.Eye = 1.15; $c9 = $(if ($sn.Front -ne [IntPtr]::Zero) { $b = Get-Bounds $sn.Front; ($b.Left + $b.Right) / 2 / $sn.F } else { $mt.CurX }); $face = [Math]::Max(-55.0, [Math]::Min(55.0, ($c9 - $mt.X) / (6 * $k))); $pose.Nod = -14 }
    'think' { $pose.ArmR = -128; $pose.SideR = 14; $pose.Tilt = 10; $pose.EyeX = 0.03; $pose.EyeY = 0.035; $watch = $false; $pose.Aerial = 14 * [Math]::Sin($now * 9) }
    'dizzy' { $pose.Sway = 9 * [Math]::Sin($now * 5); $pose.Tilt = 14 * [Math]::Sin($now * 5 + 1); $pose.EyeX = 0.035 * [Math]::Cos($now * 9); $pose.EyeY = 0.035 * [Math]::Sin($now * 9); $watch = $false }
    default { $pose.Bob = 0.008 * [Math]::Sin($now * 2.4); $pose.ArmL = 3 * [Math]::Sin($now * 1.7); $pose.ArmR = -3 * [Math]::Sin($now * 1.9) }
  }
  if (-not $mt.Here) { return }
  if ($mt.On -and $now -gt $mt.Until -and -not $mt.Held -and $mt.State -notin 'hide', 'dash', 'press') { if (-not $script:micOn -and $mt.State -eq 'listen') { Set-Mate 'stand' 1 }; Choose-Mate; if (-not $mt.Here) { return } }
  if ($mt.State -eq 'listen' -and -not $script:micOn -and $t -gt 8) { Set-Mate 'stand' 1 } # it was turned off elsewhere (or never started)
  # ---- look at the mouse ----
  if ($watch) {
    $ax = [Math]::Atan2($dx, 330 * $k) * 180 / [Math]::PI; $ay = [Math]::Atan2($dy, 330 * $k) * 180 / [Math]::PI
    $pose.Look = [Math]::Max(-58.0, [Math]::Min(58.0, $ax - $mt.Face)); $pose.Nod += [Math]::Max(-26.0, [Math]::Min(20.0, $ay * 0.6)); $pose.EyeX = [Math]::Max(-0.045, [Math]::Min(0.045, ($ax - $mt.Face) / 1200)); $pose.EyeY = [Math]::Max(-0.04, [Math]::Min(0.04, - $ay / 1300))
    if ($mt.State -eq 'walk') { $pose.Look *= 0.45 }
  }
  if ($now -gt $mt.Blink) { $pose.Eye = 0.08; if ($now -gt $mt.Blink + 0.11) { $mt.Blink = $now + 1.4 + 0.1 * (Get-Random -Maximum 38) } }
  $hit = $now - $mt.Hit; if ($hit -lt 0.3) { $pose.Sq = 0.80; $quick = 20 } # landing
  # ---- into the joints, softly ----
  $f1 = [Math]::Min(1.0, $quick * $d); $mt.Face += ($face - $mt.Face) * [Math]::Min(1.0, 8 * $d)
  foreach ($n in $pose.Keys) { $p0 = [double]$mt.Pose[$n]; $mt.Pose[$n] = $p0 + ($pose[$n] - $p0) * $(if ($n -like 'Eye*') { [Math]::Min(1.0, 24 * $d) } else { $f1 }) }
  $q = $mt.Pose; $j = $mt.J
  foreach ($n in 'LegL', 'LegR', 'ArmL', 'ArmR', 'SideL', 'SideR', 'Lean', 'Sway', 'Look', 'Nod', 'Tilt', 'Swing', 'Aerial') { $j[$n].Angle = $q[$n] }
  $j.Yaw.Angle = $mt.Face; $j.Bob.OffsetY = $q.Bob; $j.Lift.OffsetY = $q.Lift; $j.Squash.ScaleY = $q.Sq; $j.Squash.ScaleX = 1 / [Math]::Sqrt([Math]::Max(0.3, $q.Sq)); $j.Squash.ScaleZ = $j.Squash.ScaleX; $j.Eyes.OffsetX = $q.EyeX; $j.Eyes.OffsetY = $q.EyeY
  $open = [Math]::Max(0.06, $q.Eye) * (1 - [Math]::Min(1.0, $q.Smile * 1.2)); foreach ($l in $j.Lid) { $l.ScaleY = 0.085 * $open; $l.ScaleX = $(if ($open -lt 0.02) { 0 } else { 0.062 }) }; foreach ($l in $j.Smile) { $l.ScaleX = $q.Smile; $l.ScaleY = $q.Smile; $l.ScaleZ = 1 }
  # his mouth moves while an agent speaks; his ears and chest show the microphone: green when it listens
  $talk = $script:micSpeaking; $j.Mouth.ScaleY = 0.010 + $(if ($talk) { 0.030 * [Math]::Abs([Math]::Sin($now * 11) * [Math]::Sin($now * 4.3 + 1)) } else { 0 }); $j.Mouth.ScaleX = $(if ($talk) { 0.062 } else { 0.05 }) * (1 - 0.9 * [Math]::Min(1.0, $q.Smile))
  $look = "$($script:micOn)$($script:micReady)$($script:micHearing)$([bool]$script:turn)"
  if ($look -ne $mt.Lamp) {
    $mt.Lamp = $look; $green = Rgb 70 255 150; $lamp = $(if (-not $script:micOn) { Mix $ac $white 0.5 } elseif (-not $script:micReady) { Rgb 255 178 84 } elseif ($script:turn) { Rgb 255 196 80 } elseif ($script:micHearing) { Mix $green $white 0.5 } else { $green })
    $j.Chest.Color = $lamp; $j.Ears.Color = $(if ($script:micOn) { $lamp } else { Mix (Rgb 0 0 0) $ac 0.8 })
    if ($script:micOn -and $script:micReady -and -not $mt.WasReady) { Say-Mate "I'm listening" 2.2 }; $mt.WasReady = $script:micOn -and $script:micReady
  }
  if ($mt.SayUntil -and $now -gt $mt.SayUntil) { $mt.SayUntil = 0.0; $mt.Say.BeginAnimation([System.Windows.UIElement]::OpacityProperty, (Anim $mt.Say.Opacity 0 0.25)) }
  Move-MateWindow $sn.F
}
