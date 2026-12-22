# Everything round the reactor in 3D (loaded by desktop-theme.ps1, uses the mesh helpers of desktop-reactor.ps1).
# The screen is a window into a hall: z = 0 is the glass, and one unit is one pixel there, so the words (ordinary, sharp
# text lying on the glass) always fit the metal under them, and every click works as before. What is deeper moves with the
# mouse (the camera is where your head would be), which is what makes it look solid.
#   back view:  the hall, its ribs, the track and the turning hoops (behind the reactor)
#   front view: the group pods, the app tiles, the panels' frames and the name's depth (in front of the reactor)
# Nothing here runs while the mouse is still, except the slow turning, which the graphics card does by itself.
$eyeD = 1500.0 * $k                                  # how far the viewer is from the glass
$script:eyeX = 0.0; $script:eyeY = $H / 2 - $cy; $script:eyeTX = $script:eyeX; $script:eyeTY = $script:eyeY
$script:pieces = New-Object System.Collections.ArrayList   # what is moving towards or away from you now
function Wx([double]$px) { $px - $W / 2 }
function Wy([double]$py) { $H / 2 - $py }

function Set-Eye {
  $n = 200.0 * $k; $q = 6000.0 * $k; $q = $q / ($q - $n)
  $v = [System.Windows.Media.Media3D.Matrix3D]::new(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, - $script:eyeX, - $script:eyeY, - $eyeD, 1)
  $p = [System.Windows.Media.Media3D.Matrix3D]::new(2 * $eyeD / $W, 0, 0, 0, 0, 2 * $eyeD / $H, 0, 0, -2 * $script:eyeX / $W, -2 * $script:eyeY / $H, - $q, -1, 0, 0, - $q * $n, 0)
  $script:sceneCam.ViewMatrix = $v; $script:sceneCam.ProjectionMatrix = $p
}
function New-View($group) {
  $view = New-Object System.Windows.Controls.Viewport3D
  $view.Width = $W; $view.Height = $H; $view.IsHitTestVisible = $false; $view.Camera = $script:sceneCam
  $mv = New-Object "$M3.ModelVisual3D"; $mv.Content = $group; [void]$view.Children.Add($mv)
  $view
}
function Add-Lamps($group) {
  $group.Children.Add((New-Object "$M3.AmbientLight" (Rgb 62 70 78)))
  $group.Children.Add((New-Object "$M3.DirectionalLight" (Rgb 176 186 196), (V3 0.45 -0.8 -0.75)))
  # the reactor's light on everything that faces it
  $lamp = New-Object "$M3.PointLight" (Mix $ac $white 0.15), (P3 0 (Wy $cy) (170 * $k))
  $lamp.ConstantAttenuation = 0.55; $lamp.LinearAttenuation = 0.0009 / $k; $lamp.QuadraticAttenuation = 0; $lamp.Range = 5000 * $k
  $group.Children.Add($lamp)
}

# ---------- shapes ----------
# A profile (outward, z pairs) carried round a convex outline (counter-clockwise points): frames, plates, ribs.
function Add-Loop($m, $pts, [double[]]$prof) {
  $n = $pts.Count; $out = New-Object 'object[]' $n
  for ($i = 0; $i -lt $n; $i++) { # the way out at each corner, so the edges stay parallel
    $a = $pts[($i + $n - 1) % $n]; $b = $pts[$i]; $c = $pts[($i + 1) % $n]
    $d1x = $b[0] - $a[0]; $d1y = $b[1] - $a[1]; $l1 = [Math]::Sqrt($d1x * $d1x + $d1y * $d1y); $d2x = $c[0] - $b[0]; $d2y = $c[1] - $b[1]; $l2 = [Math]::Sqrt($d2x * $d2x + $d2y * $d2y)
    $n1x = $d1y / $l1; $n1y = - $d1x / $l1; $n2x = $d2y / $l2; $n2y = - $d2x / $l2; $f = 1 + $n1x * $n2x + $n1y * $n2y
    $out[$i] = @((($n1x + $n2x) / $f), (($n1y + $n2y) / $f))
  }
  for ($s = 0; $s -lt $prof.Length - 2; $s += 2) {
    $o0 = $prof[$s]; $z0 = $prof[$s + 1]; $o1 = $prof[$s + 2]; $z1 = $prof[$s + 3]
    for ($i = 0; $i -lt $n; $i++) {
      $j = ($i + 1) % $n; $p = $pts[$i]; $q = $pts[$j]; $u = $out[$i]; $v = $out[$j]
      Add-Quad $m ([System.Windows.Media.Media3D.Point3D]::new($p[0] + $o0 * $u[0], $p[1] + $o0 * $u[1], $z0)) ([System.Windows.Media.Media3D.Point3D]::new($p[0] + $o1 * $u[0], $p[1] + $o1 * $u[1], $z1)) ([System.Windows.Media.Media3D.Point3D]::new($q[0] + $o1 * $v[0], $q[1] + $o1 * $v[1], $z1)) ([System.Windows.Media.Media3D.Point3D]::new($q[0] + $o0 * $v[0], $q[1] + $o0 * $v[1], $z0))
    }
  }
}
function Add-Face($m, $pts, [double]$z) { # a flat plate filling the outline
  $base = $m.P.Count
  foreach ($p in $pts) { $m.P.Add((P3 $p[0] $p[1] $z)); $m.N.Add((V3 0 0 1)); $m.T.Add([System.Windows.Point]::new(0.5, 0.5)) }
  for ($i = 1; $i -lt $pts.Count - 1; $i++) { $m.I.Add($base); $m.I.Add($base + $i); $m.I.Add($base + $i + 1) }
}
function Cut-Rect([double]$x0, [double]$y0, [double]$x1, [double]$y1, [double]$c) { # a rectangle with cut corners
  , @(@(($x0 + $c), $y0), @(($x1 - $c), $y0), @($x1, ($y0 + $c)), @($x1, ($y1 - $c)), @(($x1 - $c), $y1), @(($x0 + $c), $y1), @($x0, ($y1 - $c)), @($x0, ($y0 + $c)))
}
$script:sceneMetal = @{
  Steel = Metal (Bands @(@(0, (Rgb 64 74 84)), @(0.3, (Rgb 128 142 154)), @(0.5, (Rgb 74 84 94)), @(0.75, (Rgb 140 154 166)), @(1, (Rgb 66 76 86)))) (Rgb 210 224 236) 34
  House = Metal (Bands @(@(0, (Rgb 24 30 36)), @(0.35, (Rgb 58 68 78)), @(0.6, (Rgb 30 37 44)), @(1, (Rgb 50 60 69)))) (Rgb 130 150 165) 26
  Face  = Metal (Solid (Rgb 9 21 31)) (Rgb 40 80 100) 16
  Bolt  = Metal (Solid (Rgb 128 139 150)) (Rgb 255 255 255) 50
  Side  = Lit (Bands @(@(0, (Mix (Rgb 0 0 0) $ac 0.10)), @(0.7, (Mix (Rgb 0 6 10) $ac 0.32)), @(1, (Mix (Rgb 0 6 10) $ac 0.62))) $false)
  Rib   = Metal (Bands @(@(0, (Rgb 12 17 22)), @(0.35, (Rgb 32 40 48)), @(0.6, (Rgb 15 21 27)), @(1, (Rgb 28 35 42)))) (Rgb 60 74 86) 24
}

# ---------- the hall ----------
function New-Hall($group) {
  $x = $W / 2; $y = $H / 2; $deep = 2300.0 * $k; $cell = 150.0 * $k
  # lines on the floor, the ceiling and the walls, fading into the distance (the texture's v is how deep)
  $m = New-Mesh
  $line = { param($a, $b, $wx, $wy, $wz) $g = V3 $wx $wy $wz; $i = $m.P.Count
    foreach ($p in ($a - $g), ($b - $g), ($b + $g), ($a + $g)) { $m.P.Add($p); $m.N.Add((V3 0 0 1)); $m.T.Add([System.Windows.Point]::new(0.5, (- $p.Z / $deep))) }
    foreach ($q in 0, 1, 2, 0, 2, 3) { $m.I.Add($i + $q) } }
  $t = 1.1 * $k; $nx = [Math]::Round($W / $cell); $ny = [Math]::Round($H / $cell)
  for ($i = 0; $i -le $nx; $i++) { $px = - $x + $W * $i / $nx; foreach ($s in -1, 1) { & $line (P3 $px ($s * $y) 0) (P3 $px ($s * $y) (- $deep)) $t 0 0 }; & $line (P3 $px (- $y) (- $deep)) (P3 $px $y (- $deep)) ($t * 1.6) 0 0 }
  for ($i = 0; $i -le $ny; $i++) { $py = - $y + $H * $i / $ny; foreach ($s in -1, 1) { & $line (P3 ($s * $x) $py 0) (P3 ($s * $x) $py (- $deep)) 0 $t 0 }; & $line (P3 (- $x) $py (- $deep)) (P3 $x $py (- $deep)) 0 ($t * 1.6) 0 }
  for ($z = $cell; $z -lt $deep; $z += $cell) { foreach ($s in -1, 1) { & $line (P3 (- $x) ($s * $y) (- $z)) (P3 $x ($s * $y) (- $z)) 0 0 ($t * 2.4); & $line (P3 ($s * $x) (- $y) (- $z)) (P3 ($s * $x) $y (- $z)) 0 0 ($t * 2.4) } }
  $fade = Bands @(@(0, (Mix (Rgb 0 0 0) $ac 0.10)), @(0.25, (Mix (Rgb 0 0 0) $ac 0.27)), @(0.7, (Mix (Rgb 0 0 0) $ac 0.17)), @(1, (Mix (Rgb 0 0 0) $ac 0.13))) $false
  $e = New-Object "$M3.GeometryModel3D" (Close-Mesh $m), (New-Object "$M3.EmissiveMaterial" $fade); $e.BackMaterial = $e.Material; $lines = $e
  # steel ribs round the hall, each with a thin light
  $ribs = New-Mesh; $lit = New-Mesh; $rib = 34 * $k
  foreach ($z in 420, 980, 1540, 2100) {
    $z = - $z * $k; $pts = Cut-Rect (- $x + $rib) (- $y + $rib) ($x - $rib) ($y - $rib) (90 * $k)
    Add-Loop $ribs $pts @(0, ($z - 60 * $k), 0, ($z - 6 * $k), (6 * $k), $z, $rib, $z)
    Add-Loop $lit $pts @((12 * $k), ($z + 1), (15 * $k), ($z + 1))
  }
  $group.Children.Add((Part (Close-Mesh $ribs) $script:sceneMetal.Rib)); $group.Children.Add((Part (Close-Mesh $lit) (Lit (Solid (Mix (Rgb 0 0 0) $ac 0.38)))))
  # the track the pods stand on, and two hoops that turn and tip slowly round the reactor
  $at = New-Object "$M3.TranslateTransform3D" 0, (Wy $cy), 0
  $m = New-Mesh; $b = 6 * $k; $c = $R * 1.10; Add-Lathe $m @(($c - $b), (-90 * $k), ($c - $b), (-46 * $k), ($c - $b + 3 * $k), (-42 * $k), ($c + $b - 3 * $k), (-42 * $k), ($c + $b), (-46 * $k), ($c + $b), (-90 * $k)) 110
  $group.Children.Add((Part (Close-Mesh $m) $script:sceneMetal.Steel $at))
  foreach ($hp in @(@(1.31, 3, 100, 74, 9, 19), @(1.42, 4, 62, -110, -8, 23))) {
    $c = $R * $hp[0]; $m = New-Mesh; $g = New-Mesh; $step = 360 / $hp[1]
    for ($i = 0; $i -lt $hp[1]; $i++) {
      Add-Lathe $m @(($c - 4 * $k), (-8 * $k), ($c - 3 * $k), (6 * $k), ($c + 3 * $k), (6 * $k), ($c + 4 * $k), (-8 * $k)) 40 ($step * $i) ($step * $i + $hp[2])
      Add-Lathe $g @(($c - 1.2 * $k), (6.5 * $k), ($c + 1.2 * $k), (6.5 * $k)) 24 ($step * $i + 8) ($step * $i + $hp[2] - 8)
    }
    $spin = New-Object "$M3.AxisAngleRotation3D" (V3 0 0 1), 0; $tip = New-Object "$M3.AxisAngleRotation3D" (V3 1 0.6 0), 0
    $tg = New-Object "$M3.Transform3DGroup"; $tg.Children.Add((New-Object "$M3.RotateTransform3D" $spin)); $tg.Children.Add((New-Object "$M3.RotateTransform3D" $tip)); $tg.Children.Add((New-Object "$M3.TranslateTransform3D" 0, (Wy $cy), (-70 * $k)))
    $group.Children.Add((Part (Close-Mesh $m) $script:sceneMetal.Steel $tg)); $group.Children.Add((Part (Close-Mesh $g) (Lit (Solid $ac)) $tg))
    $spin.BeginAnimation($axisAngle, (Calm (Anim 0 ($(if ($hp[3] -lt 0) { -360 } else { 360 })) ([Math]::Abs($hp[3])) $true)))
    Sway $tip (- $hp[4] * 1.6) ($hp[4] * 1.6) $hp[5]
  }
  $group.Children.Add($lines) # last: light, added to what is there
}

# ---------- pods and tiles ----------
# A piece: metal at a place on the glass, that can come towards you, with the 2D words that lie on it.
function New-Piece($group, $el, [double]$px, [double]$py, $parts, $rimMesh) {
  $g = New-Object "$M3.Model3DGroup"
  foreach ($p in $parts) { $g.Children.Add((Part $p[0] $p[1])) }
  $rim = New-Object System.Windows.Media.SolidColorBrush (Mix (Rgb 0 0 0) $ac 0.75)
  $g.Children.Add((Part $rimMesh (Lit $rim)))
  $flip = New-Object "$M3.AxisAngleRotation3D" (V3 1 0 0), 0; $size = New-Object "$M3.ScaleTransform3D" 1, 1, 1
  $move = New-Object "$M3.TranslateTransform3D" (Wx $px), (Wy $py), 0
  $tg = New-Object "$M3.Transform3DGroup"; $tg.Children.Add($size); $tg.Children.Add((New-Object "$M3.RotateTransform3D" $flip)); $tg.Children.Add($move); $g.Transform = $tg
  $group.Children.Add($g)
  $st = New-Object System.Windows.Media.ScaleTransform 1, 1; $tt = New-Object System.Windows.Media.TranslateTransform 0, 0
  @{ Model = $g; Rim = $rim; Move = $move; Flip = $flip; Size = $size; X = (Wx $px); Y = (Wy $py); Z = 0.0; To = 0.0; El = $el; St = $st; Tt = $tt }
}
function Raise-Piece($pc, [double]$z, [bool]$bright) {
  if (-not $pc) { return }
  $pc.To = $z * $k; if ($pc.Parts) { $pc.ApartTo = $(if ($bright) { 7 * $k } else { 0 }) }; if (-not $script:pieces.Contains($pc)) { [void]$script:pieces.Add($pc) }
  $c = New-Object System.Windows.Media.Animation.ColorAnimation $(if ($bright) { Mix $ac $white 0.75 } else { Mix (Rgb 0 0 0) $ac 0.75 }), (New-Object System.Windows.Duration ([TimeSpan]::FromSeconds(0.2)))
  if (-not $bright -and $pc.Wait -ne $null) { $s = $pc; $shine = ${function:Glint}; $c.Add_Completed({ if ($s.To -eq 0) { & $shine $s } }.GetNewClosure()) }
  $pc.Rim.BeginAnimation([System.Windows.Media.SolidColorBrush]::ColorProperty, $c)
  $script:sceneTimer.Start()
}
# the words follow the metal exactly: the same perspective, worked out for the glass
function Set-PieceWords($pc) {
  $s = $eyeD / ($eyeD - $pc.Z)
  $pc.St.ScaleX = $s; $pc.St.ScaleY = $s; $pc.Tt.X = ($pc.X - $script:eyeX) * ($s - 1); $pc.Tt.Y = - ($pc.Y - $script:eyeY) * ($s - 1)
}
function Step-Scene {
  $busy = $false
  $dx = $script:eyeTX - $script:eyeX; $dy = $script:eyeTY - $script:eyeY; $moved = $false
  if ([Math]::Abs($dx) + [Math]::Abs($dy) -gt 0.6) { $script:eyeX += $dx * 0.14; $script:eyeY += $dy * 0.14; Set-Eye; $busy = $true; $moved = $true }
  foreach ($pc in @($script:pieces)) {
    $d = $pc.To - $pc.Z
    if ([Math]::Abs($d) -gt 0.3) { $pc.Z += $d * 0.28; $busy = $true } else { $pc.Z = $pc.To; if ($pc.To -eq 0) { [void]$script:pieces.Remove($pc) } }
    $pc.Move.OffsetZ = $pc.Z; Set-PieceWords $pc
    if ($pc.Parts) { # a pod opens a little when it comes to you, and flies apart when you choose it
      $d = $pc.ApartTo - $pc.Apart; $pc.Apart += $d * 0.24; if ([Math]::Abs($d) -gt 0.2) { $busy = $true; if (-not $script:pieces.Contains($pc)) { [void]$script:pieces.Add($pc) } }
      foreach ($q in $pc.Parts) { $q[0].OffsetX = $q[1] * $pc.Apart; $q[0].OffsetY = $q[2] * $pc.Apart; $q[0].OffsetZ = $pc.Apart * 0.5 }
    }
  }
  if (-not $busy) { $script:sceneTimer.Stop() }
}
function Clear-Pieces($group) { $group.Children.Clear(); $script:pieces.Clear() }

function New-PodPiece($el, [double]$px, [double]$py, [double]$size, [string]$kind = '', [int]$nr = 0) {
  if (-not $script:podMesh) {
    $c = $size / 2; $a = New-Mesh; $prof = @(($c * 0.86), (-7 * $k), ($c * 0.885), (4 * $k), ($c * 0.96), (4 * $k), $c, (-3 * $k), $c, (-26 * $k), ($c * 0.94), (-32 * $k), ($c * 0.94), (-46 * $k), $c, (-52 * $k), $c, (-84 * $k)); Add-Lathe $a $prof 14 0 90
    $in = New-Mesh; Add-Lathe $in @(($c * 0.84), (-10 * $k), ($c * 0.84), (-80 * $k)) 40   # the light inside, seen when it opens
    $b = New-Mesh; Add-Lathe $b @(0.0, (-9 * $k), ($c * 0.6), (-8 * $k), ($c * 0.86), (-6 * $k)) 48
    $l = New-Mesh; Add-Lathe $l @(($c * 0.835), (-5 * $k), ($c * 0.862), (-4 * $k)) 48; Add-Lathe $l @(($c * 0.945), (-32 * $k), ($c * 0.945), (-46 * $k)) 48
    $script:podMesh = @{ Body = (Close-Mesh $a); Face = (Close-Mesh $b); Rim = (Close-Mesh $l); Inside = (Close-Mesh $in); Light = (Lit (Solid (Mix $ac $white 0.35))) }
  }
  $pm = $script:podMesh
  $pc = New-Piece $script:orbit3d $el $px $py @(@($pm.Face, $script:sceneMetal.Face), @($pm.Inside, $pm.Light)) $pm.Rim
  $pc.Parts = @(); $pc.Apart = 0.0; $pc.ApartTo = 0.0
  foreach ($q in 0, 90, 180, 270) {
    $t = New-Object "$M3.TranslateTransform3D" 0, 0, 0; $g = New-Object "$M3.Transform3DGroup"; $g.Children.Add((Turn $q)); $g.Children.Add($t); $f = ($q + 45) * [Math]::PI / 180
    $pc.Model.Children.Add((Part $pm.Body $script:sceneMetal.Steel $g)); $pc.Parts += , @($t, [Math]::Cos($f), [Math]::Sin($f))
  }
  Add-PodIdle $pc.Model $kind $nr ($size / 2)
  $pc
}
# What each pod does by itself while you do nothing, one mechanism per group
function Idle-Part($group, $m, $mat, $spinAxis, [double]$secs, [double]$tip = 0, [double]$z = -14, [double]$from = 0) {
  $spin = New-Object "$M3.AxisAngleRotation3D" $spinAxis, 0; $tg = New-Object "$M3.Transform3DGroup"
  $tg.Children.Add((New-Object "$M3.RotateTransform3D" $spin)); if ($tip) { $tg.Children.Add((Turn $tip 1 0.35 0)) }
  $tg.Children.Add((New-Object "$M3.TranslateTransform3D" 0, 0, ($z * $k)))
  $group.Children.Add((Part (Close-Mesh $m) $mat $tg))
  if ($secs) { $spin.BeginAnimation($axisAngle, (Calm (Anim $from ($from + $(if ($secs -lt 0) { -360 } else { 360 })) ([Math]::Abs($secs)) $true))) }
  $tg
}
function Pulse($obj, $prop, [double]$from, [double]$to, [double]$secs, [double]$wait = 0, [bool]$back = $true) {
  $a = Anim $from $to $secs $true $wait; $a.AutoReverse = $back
  if ($back) { $e = New-Object System.Windows.Media.Animation.SineEase; $e.EasingMode = 'EaseInOut'; $a.EasingFunction = $e }
  $obj.BeginAnimation($prop, (Calm $a))
}
function Add-Arc($m, [double]$c, [double]$at, [double]$len, [double]$wide = 0.045, [double]$high = 3) { Add-Lathe $m @(($c - $wide * 60 * $k), (- $high * $k), ($c - $wide * 50 * $k), ($high * $k), ($c + $wide * 50 * $k), ($high * $k), ($c + $wide * 60 * $k), (- $high * $k)) ([Math]::Max(4, [int]($len / 5))) $at ($at + $len) }
function Add-Bead($m, [double]$c, [double]$at, [double]$size) { # a small round bead on a ring
  $f = $at * [Math]::PI / 180; $b = New-Mesh; Add-Lathe $b @(0, $size, ($size * 0.5), ($size * 0.86), ($size * 0.87), ($size * 0.5), $size, 0, ($size * 0.87), (- $size * 0.5)) 12
  $i0 = $m.P.Count; foreach ($p in $b.P) { $m.P.Add((P3 ($p.X + $c * [Math]::Cos($f)) ($p.Y + $c * [Math]::Sin($f)) $p.Z)) }
  foreach ($q in $b.N) { $m.N.Add($q) }; foreach ($q in $b.T) { $m.T.Add($q) }; foreach ($q in $b.I) { $m.I.Add($q + $i0) }
}
$idleKinds = 'Apps', 'Games', 'Create', 'AI & Code', 'Web & TV', 'Tools', 'Files', 'System'
function Add-PodIdle($group, [string]$kind, [int]$nr, [double]$c) {
  if ($kind -notin $idleKinds) { $kind = $idleKinds[$nr % 8] }
  $light = $script:podMesh.Light; $steel = $script:sceneMetal.Steel; $zz = V3 0 0 1
  switch ($kind) {
    'Apps' { # a gyroscope: two broken hoops, tipped against each other
      $m = New-Mesh; foreach ($q in 0, 120, 240) { Add-Arc $m ($c * 1.11) $q 50 }; [void](Idle-Part $group $m $light $zz 13 24)
      $m = New-Mesh; foreach ($q in 0, 180) { Add-Arc $m ($c * 1.2) $q 70 }; [void](Idle-Part $group $m $steel $zz -17 -24)
    }
    'Games' { # two racers with tails, on lanes in opposite directions
      foreach ($ln in @(1.12, 3.4), @(1.22, -4.6)) { $m = New-Mesh; Add-Bead $m ($c * $ln[0]) 0 (4.6 * $k); $s = $(if ($ln[1] -gt 0) { -1 } else { 1 }); foreach ($q in 1..4) { Add-Arc $m ($c * $ln[0]) $(if ($s -lt 0) { -9 * $q - 5 } else { 9 * $q - 2 }) 7 (0.05 - 0.009 * $q) (3 - 0.5 * $q) }; [void](Idle-Part $group $m $light $zz $ln[1] 0 -8) }
    }
    'Create' { # an iris: six blades breathing in and out as they turn
      $m = New-Mesh; for ($i = 0; $i -lt 6; $i++) { Add-Lathe $m @(($c * 1.03), (-3 * $k), ($c * 1.05), (3 * $k), ($c * 1.17), (3 * $k), ($c * 1.2), (-3 * $k)) 6 (60 * $i) (60 * $i + 30) }
      $tg = Idle-Part $group $m $steel $zz 26 0 -20; $s = New-Object "$M3.ScaleTransform3D" 1, 1, 1; $tg.Children.Insert(0, $s)
      foreach ($pr in 'ScaleX', 'ScaleY') { Pulse $s ([System.Windows.Media.Media3D.ScaleTransform3D]::"${pr}Property") 0.9 1.1 2.2 }
      $m = New-Mesh; for ($i = 0; $i -lt 6; $i++) { Add-Arc $m ($c * 1.12) (60 * $i + 38) 14 0.03 }; [void](Idle-Part $group $m $light $zz -26 0 -18)
    }
    'AI & Code' { # an atom: three electrons on tipped paths
      foreach ($ln in @(62, 0, 3.1), @(62, 60, 3.9), @(62, 120, 4.7)) {
        $m = New-Mesh; Add-Bead $m ($c * 1.2) 0 (5 * $k); foreach ($q in 1..3) { Add-Arc $m ($c * 1.2) (-10 * $q - 4) 7 (0.04 - 0.008 * $q) 1.5 }
        $tg = Idle-Part $group $m $light $zz $ln[2] 0 -76 ($ln[1] * 2); $tg.Children.Insert(1, (Turn $ln[0] 1 0 0)); $tg.Children.Insert(2, (Turn $ln[1]))
        $m = New-Mesh; Add-Lathe $m @(($c * 1.19), (-1 * $k), ($c * 1.19), (1 * $k), ($c * 1.21), (1 * $k), ($c * 1.21), (-1 * $k)) 40; $tg = Idle-Part $group $m $steel $zz 0 0 -76; $tg.Children.Insert(1, (Turn $ln[0] 1 0 0)); $tg.Children.Insert(2, (Turn $ln[1]))
      }
    }
    'Web & TV' { # a globe: rings turning about the upright, like meridians
      foreach ($q in 0, 60, 120) { $m = New-Mesh; Add-Lathe $m @(($c * 1.13), (-1.6 * $k), ($c * 1.13), (1.6 * $k), ($c * 1.155), (1.6 * $k), ($c * 1.155), (-1.6 * $k)) 40; [void](Idle-Part $group $m $(if ($q) { $steel } else { $light }) (V3 0 1 0) 11 0 -88 $q) }
    }
    'Tools' { # a gear and its small wheel, turning in clicks
      $m = New-Mesh; Add-Lathe $m @(($c * 1.03), (-4 * $k), ($c * 1.03), (3 * $k), ($c * 1.10), (3 * $k), ($c * 1.10), (-4 * $k)) 48
      for ($i = 0; $i -lt 12; $i++) { Add-Lathe $m @(($c * 1.10), (3 * $k), ($c * 1.19), (2 * $k), ($c * 1.20), (-5 * $k)) 3 (30 * $i) (30 * $i + 14) }
      $tg = Idle-Part $group $m $steel $zz 0 0 -22; $spin = $tg.Children[0].Rotation
      $ka = New-Object System.Windows.Media.Animation.DoubleAnimationUsingKeyFrames; $ka.Duration = New-Object System.Windows.Duration ([TimeSpan]::FromSeconds(14.4)); $ka.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
      for ($i = 0; $i -lt 12; $i++) { $be = New-Object System.Windows.Media.Animation.BackEase; $be.Amplitude = 0.7; $be.EasingMode = 'EaseOut'; [void]$ka.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame (30 * $i), ([TimeSpan]::FromSeconds(1.2 * $i + 0.7)))); [void]$ka.KeyFrames.Add((New-Object System.Windows.Media.Animation.EasingDoubleKeyFrame (30 * $i + 30), ([TimeSpan]::FromSeconds(1.2 * $i + 1.2)), $be)) }
      $spin.BeginAnimation($axisAngle, (Calm $ka))
      $m = New-Mesh; foreach ($q in 0, 90, 180, 270) { Add-Arc $m ($c * 1.06) $q 12 0.03 }; [void](Idle-Part $group $m $light $zz -9 0 -16)
    }
    'Files' { # a stack of plates sliding out and back, one after another
      foreach ($i in 0, 1, 2) { $m = New-Mesh; foreach ($q in 0, 90, 180, 270) { Add-Lathe $m @(($c * 1.03), (-2 * $k), ($c * 1.04), (2 * $k), ($c * 1.13), (2 * $k), ($c * 1.14), (-2 * $k)) 12 ($q + 8) ($q + 82) }
        $tg = Idle-Part $group $m $(if ($i -eq 1) { $light } else { $steel }) $zz 0 0 -70; Pulse $tg.Children[1] ([System.Windows.Media.Media3D.TranslateTransform3D]::OffsetZProperty) (-78 * $k) ((-52 + 24 * $i) * $k) 1.7 (0.28 * $i) }
    }
    default { # System: a radar: rings going out like a signal, and a sweep
      foreach ($i in 0, 1) { $m = New-Mesh; Add-Lathe $m @(($c * 0.985), 0, $c, 0) 48; $s = New-Object "$M3.ScaleTransform3D" 1, 1, 1; $br = New-Object System.Windows.Media.SolidColorBrush $ac; $g = Part (Close-Mesh $m) (New-Object "$M3.EmissiveMaterial" $br); $tg = New-Object "$M3.Transform3DGroup"; $tg.Children.Add($s); $tg.Children.Add((New-Object "$M3.TranslateTransform3D" 0, 0, (-10 * $k))); $g.Transform = $tg; $group.Children.Add($g)
        foreach ($pr in 'ScaleX', 'ScaleY') { Pulse $s ([System.Windows.Media.Media3D.ScaleTransform3D]::"${pr}Property") 1 1.36 2.8 (1.4 * $i) $false }; Pulse $br ([System.Windows.Media.Brush]::OpacityProperty) 0.9 0 2.8 (1.4 * $i) $false }
      $m = New-Mesh; foreach ($q in 0..4) { Add-Arc $m ($c * 1.09) (-12 * $q) 9 (0.055 - 0.01 * $q) 2 }; [void](Idle-Part $group $m $light $zz 5 0 -6)
    }
  }
}
# a light that passes over the tiles of an open group, one after another
function Glint($pc) {
  $a = New-Object System.Windows.Media.Animation.ColorAnimationUsingKeyFrames; $a.Duration = New-Object System.Windows.Duration ([TimeSpan]::FromSeconds(3.6)); $a.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
  $dimmed = Mix (Rgb 0 0 0) $ac 0.75
  foreach ($q in @(0, $dimmed), @(0.35, (Mix $ac $white 0.8)), @(1.0, $dimmed), @(3.6, $dimmed)) { [void]$a.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearColorKeyFrame $q[1], ([TimeSpan]::FromSeconds($q[0])))) }
  $a.BeginTime = [TimeSpan]::FromSeconds($pc.Wait); $pc.Rim.BeginAnimation([System.Windows.Media.SolidColorBrush]::ColorProperty, (Calm $a))
}
# choosing a pod: it flies apart, the others sink into the track, and the reactor opens
function Burst-Pods($node) {
  foreach ($n in $orbit.Children) {
    $pc = $n.Resources['piece']; if (-not $pc) { continue }
    $n.BeginAnimation([System.Windows.UIElement]::OpacityProperty, (Anim $n.Opacity 0 0.18))
    if ($n -eq $node) { $pc.ApartTo = 95 * $k; $pc.To = 160 * $k; [void]$script:pieces.Remove($pc); [void]$script:pieces.Add($pc) }
    $to = $(if ($n -eq $node) { 0.6 } else { 0.01 })
    foreach ($pr in 'ScaleX', 'ScaleY', 'ScaleZ') { $pc.Size.BeginAnimation([System.Windows.Media.Media3D.ScaleTransform3D]::"${pr}Property", (Anim $pc.Size.$pr $to 0.32)) }
  }
  $script:sceneTimer.Start(); Set-ReactorOpen $true (Atom-Reach $node.Tag.Items.Count)
}

function New-TilePiece($el, [double]$px, [double]$py, [double]$cell) {
  if (-not $script:tileMesh) {
    $c = $cell / 2 - 7 * $k; $pts = Cut-Rect (- $c) (- $c) $c $c ($cell * 0.2)
    $a = New-Mesh; Add-Loop $a $pts @((-5 * $k), (-5 * $k), (-4 * $k), (2 * $k), 0, (2 * $k), (3 * $k), (-2 * $k), (3 * $k), (-46 * $k))
    $b = New-Mesh; Add-Face $b (Cut-Rect (- $c + 5 * $k) (- $c + 5 * $k) ($c - 5 * $k) ($c - 5 * $k) ($cell * 0.2 - 3 * $k)) (-6 * $k)
    $l = New-Mesh; Add-Loop $l $pts @((-7.5 * $k), (-4 * $k), (-5 * $k), (-4 * $k)); Add-Loop $l $pts @((3.4 * $k), (-18 * $k), (3.4 * $k), (-24 * $k))
    $script:tileMesh = @{ Body = (Close-Mesh $a); Face = (Close-Mesh $b); Rim = (Close-Mesh $l) }
  }
  $pc = New-Piece $script:tiles3d $el $px $py @(@($script:tileMesh.Face, $script:sceneMetal.Face), @($script:tileMesh.Body, $script:sceneMetal.Steel)) $script:tileMesh.Rim
  $pc.Wait = 0.8 + 0.12 * ($script:tiles3d.Children.Count - 1); Glint $pc
  $pc
}

# ---------- frames round the panels and the folder window ----------
$script:slabs = New-Object System.Collections.ArrayList
function Add-Slab($box, [string]$kind = '') {
  $sl = @{ Box = $box; Kind = $kind; Corners = @(); Model = (New-Object "$M3.Model3DGroup"); Move = (New-Object "$M3.TranslateTransform3D" 0, 0, 0); Size = (New-Object "$M3.ScaleTransform3D" 1, 1, 1); W = 0.0; H = 0.0 }
  $tg = New-Object "$M3.Transform3DGroup"; $tg.Children.Add($sl.Size); $tg.Children.Add($sl.Move); $sl.Model.Transform = $tg
  [void]$script:slabs.Add($sl); $script:front3d.Children.Add($sl.Model)
  $box.Add_SizeChanged({ param($s) Sync-Slab $s }); $box.Add_IsVisibleChanged({ param($s) Sync-Slab $s })
  $sl
}
function Sync-Slab($box) { # the frame follows the panel: its place, its size, and whether it shows
  foreach ($sl in $script:slabs) {
    if ($sl.Box -ne $box) { continue }
    $bw = $box.ActualWidth; $bh = $box.ActualHeight
    $has = $script:front3d.Children.Contains($sl.Model); $show = $box.Visibility -eq 'Visible' -and $bw -gt 0
    if ($show -and -not $has) { $script:front3d.Children.Add($sl.Model) } elseif (-not $show -and $has) { [void]$script:front3d.Children.Remove($sl.Model) }
    if (-not $show) { return }
    $sl.Move.OffsetX = (Wx ([System.Windows.Controls.Canvas]::GetLeft($box) + $bw / 2)); $sl.Move.OffsetY = (Wy ([System.Windows.Controls.Canvas]::GetTop($box) + $bh / 2))
    if ([Math]::Abs($bw - $sl.W) + [Math]::Abs($bh - $sl.H) -lt 0.5) { return }
    $sl.W = $bw; $sl.H = $bh; $x = $bw / 2; $y = $bh / 2
    $pts = Cut-Rect (- $x) (- $y) $x $y (3 * $k)
    $a = New-Mesh; Add-Loop $a $pts @(0, (-10 * $k), 0, (3 * $k), (2 * $k), (5 * $k), (7 * $k), (5 * $k), (11 * $k), (0 * $k), (11 * $k), (-62 * $k))
    $b = New-Mesh; Add-Face $b $pts (-9 * $k)
    $l = New-Mesh; Add-Loop $l $pts @((3.6 * $k), (5.4 * $k), (5.2 * $k), (5.4 * $k)); Add-Loop $l $pts @((11.4 * $k), (-26 * $k), (11.4 * $k), (-31 * $k))
    # heavier corners, which fly in from outside when the panel opens
    $corners = @(); $e = 20 * $k; $o = 13 * $k
    foreach ($q in @(-1, -1), @(1, -1), @(1, 1), @(-1, 1)) {
      $c = New-Mesh
      $x0 = $q[0] * ($x + $o); $y0 = $q[1] * ($y + $o); $x1 = $q[0] * ($x + $o - $e); $y1 = $q[1] * ($y + $o - $e); $n = $q[0] * ($x + 2 * $k); $t = $q[1] * ($y + 2 * $k)
      foreach ($r2 in @($x0, $y0, $n, $y1), @($n, $y0, $x1, $t)) { $lx = [Math]::Min($r2[0], $r2[2]); $hx = [Math]::Max($r2[0], $r2[2]); $ly = [Math]::Min($r2[1], $r2[3]); $hy = [Math]::Max($r2[1], $r2[3]); $pp = Cut-Rect $lx $ly $hx $hy (1.5 * $k); Add-Face $c $pp (9 * $k); Add-Loop $c $pp @(0, (9 * $k), 0, (-30 * $k)) }
      $b2 = New-Mesh; Add-Lathe $b2 @(0, (13 * $k), (2.6 * $k), (12.4 * $k), (3.4 * $k), (9 * $k)) 12
      $t = New-Object "$M3.TranslateTransform3D" 0, 0, 0; $cg = New-Object "$M3.Model3DGroup"; $cg.Transform = $t; $cg.Children.Add((Part (Close-Mesh $c) $script:sceneMetal.Steel))
      $cg.Children.Add((Part (Close-Mesh $b2) (Lit (Solid $ac)) (New-Object "$M3.TranslateTransform3D" ($q[0] * ($x + 7.5 * $k)), ($q[1] * ($y + 7.5 * $k)), 0))); $corners += , @($t, $q[0], $q[1], $cg)
    }
    $first = -not $sl.Corners.Count; $sl.Corners = $corners
    $sl.Model.Children.Clear()
    $sl.Model.Children.Add((Part (Close-Mesh $b) $script:sceneMetal.Face)); $sl.Model.Children.Add((Part (Close-Mesh $a) $script:sceneMetal.House)); foreach ($q in $corners) { $sl.Model.Children.Add($q[3]) }
    $sl.Rim = New-Object System.Windows.Media.SolidColorBrush $ac; $sl.Model.Children.Add((Part (Close-Mesh $l) (Lit $sl.Rim)))
    Add-SlabIdle $sl $x $y
    if ($first) { Open-Slab $sl.Box }
    return
  }
}

# a panel opens: its corners fly in from outside and lock, and its edge flashes
function Open-Slab($box) {
  foreach ($sl in $script:slabs) {
    if ($sl.Box -ne $box) { continue }
    $n = 0
    foreach ($q in $sl.Corners) {
      foreach ($ax in @('X', ($q[1] * 95 * $k)), @('Y', ($q[2] * 80 * $k)), @('Z', (150 * $k))) {
        $a = Anim $ax[1] 0 0.6 $false (0.05 * $n); $b = New-Object System.Windows.Media.Animation.BackEase; $b.Amplitude = 0.35; $b.EasingMode = 'EaseOut'; $a.EasingFunction = $b
        $q[0].BeginAnimation([System.Windows.Media.Media3D.TranslateTransform3D]::"Offset$($ax[0])Property", $a)
      }
      $n++
    }
    if ($sl.Rim -and $sl.Kind -ne 'thoughts') { $sl.Rim.BeginAnimation([System.Windows.Media.SolidColorBrush]::ColorProperty, (New-Object System.Windows.Media.Animation.ColorAnimation $white, $ac, (New-Object System.Windows.Duration ([TimeSpan]::FromSeconds(0.9))))) }
  }
}
# what each panel does by itself
function Add-SlabIdle($sl, [double]$x, [double]$y) {
  $g = $sl.Model; $light = Lit (Solid (Mix $ac $white 0.55)); $steel = $script:sceneMetal.Steel
  $block = { param($hw, $hh, $z0, $z1) $m = New-Mesh; $pp = Cut-Rect (- $hw) (- $hh) $hw $hh (0.8 * $k); Add-Face $m $pp $z1; Add-Loop $m $pp @(0, $z1, 0, $z0); Close-Mesh $m }
  switch ($sl.Kind) {
    'system' { # a scanner going down over the panel and up again
      $t = New-Object "$M3.TranslateTransform3D" 0, 0, 0; foreach ($s in -1, 1) { $tg = New-Object "$M3.Transform3DGroup"; $tg.Children.Add((New-Object "$M3.TranslateTransform3D" ($s * ($x + 6 * $k)), 0, 0)); $tg.Children.Add($t); $g.Children.Add((Part (& $block (5.5 * $k) (13 * $k) 0 (12 * $k)) $steel $tg)); $g.Children.Add((Part (& $block (2 * $k) (8 * $k) (12 * $k) (13.5 * $k)) $light $tg)) }
      $g.Children.Add((Part (& $block $x (0.9 * $k) (-9 * $k) (-7 * $k)) (Lit (Solid (Mix (Rgb 0 0 0) $ac 0.5))) $t))
      Pulse $t ([System.Windows.Media.Media3D.TranslateTransform3D]::OffsetYProperty) ($y - 24 * $k) (- $y + 24 * $k) 4.5
    }
    'agents' { # two sparks chasing each other round the frame
      foreach ($i in 0, 1) {
        $t = New-Object "$M3.TranslateTransform3D" 0, 0, (6 * $k); $g.Children.Add((Part (& $block (9 * $k) (3 * $k) 0 (3 * $k)) $light $t)); $ox = $x + 5 * $k; $oy = $y + 5 * $k; $all = 4 * ($ox + $oy); $secs = 9.0
        $way = @(@(0, (- $ox), $oy), @((2 * $ox / $all), $ox, $oy), @((2 * ($ox + $oy) / $all), $ox, (- $oy)), @(((4 * $ox + 2 * $oy) / $all), (- $ox), (- $oy)), @(1, (- $ox), $oy))
        foreach ($c in 1, 2) { $ka = New-Object System.Windows.Media.Animation.DoubleAnimationUsingKeyFrames; $ka.Duration = New-Object System.Windows.Duration ([TimeSpan]::FromSeconds($secs)); $ka.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever; $ka.BeginTime = [TimeSpan]::FromSeconds(- $secs / 2 * $i)
          foreach ($q in $way) { [void]$ka.KeyFrames.Add((New-Object System.Windows.Media.Animation.LinearDoubleKeyFrame $q[$c], ([TimeSpan]::FromSeconds($secs * $q[0])))) }
          $t.BeginAnimation($(if ($c -eq 1) { [System.Windows.Media.Media3D.TranslateTransform3D]::OffsetXProperty } else { [System.Windows.Media.Media3D.TranslateTransform3D]::OffsetYProperty }), (Calm $ka)) }
      }
    }
    'chat' { # a voice meter standing on the top edge
      $bar = & $block (2.6 * $k) (1 * $k) (-1 * $k) (1 * $k); $n = 15
      for ($i = 0; $i -lt $n; $i++) { $s = New-Object "$M3.ScaleTransform3D" 1, 1, 1; $tg = New-Object "$M3.Transform3DGroup"; $tg.Children.Add($s); $tg.Children.Add((New-Object "$M3.TranslateTransform3D" (($i - ($n - 1) / 2) * 9 * $k), ($y + 13 * $k), 0)); $g.Children.Add((Part $bar $light $tg))
        $mid = 1 - [Math]::Abs($i - ($n - 1) / 2) / $n; Pulse $s ([System.Windows.Media.Media3D.ScaleTransform3D]::ScaleYProperty) 1.5 (3 + 11 * $mid) (0.55 + 0.17 * (($i * 7) % 5)) }
    }
    'thoughts' { # it breathes, and small lights rise past it like bubbles
      $a = New-Object System.Windows.Media.Animation.ColorAnimation (Mix (Rgb 0 0 0) $ac 0.35), (Mix $ac $white 0.45), (New-Object System.Windows.Duration ([TimeSpan]::FromSeconds(2.8))); $a.AutoReverse = $true; $a.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
      $sl.Rim.BeginAnimation([System.Windows.Media.SolidColorBrush]::ColorProperty, (Calm $a))
      foreach ($i in 0..3) { $m = New-Mesh; Add-Bead $m 0 0 ((2.4 + 0.7 * ($i % 3)) * $k); $t = New-Object "$M3.TranslateTransform3D" ($(if ($i % 2) { 1 } else { -1 }) * ($x + (17 + 3 * $i) * $k)), 0, 0; $g.Children.Add((Part (Close-Mesh $m) $light $t)); Pulse $t ([System.Windows.Media.Media3D.TranslateTransform3D]::OffsetYProperty) (- $y) $y (5 + 1.3 * $i) (0.9 * $i) $false }
    }
  }
}

# ---------- the name ----------
# Its front is a sharp 2D shape on the glass; behind it the letters' own outlines go back into the hall.
function Set-SceneTitle([string]$text) {
  if ($script:sceneTitle -eq $text) { return }
  $script:sceneTitle = $text
  $face = New-Object System.Windows.Media.Typeface $font, ([System.Windows.FontStyles]::Normal), ([System.Windows.FontWeights]::Bold), ([System.Windows.FontStretches]::Normal)
  $ft = New-Object System.Windows.Media.FormattedText $text, ([Globalization.CultureInfo]::InvariantCulture), ([System.Windows.FlowDirection]::LeftToRight), $face, (78 * $k), ([System.Windows.Media.Brushes]::White), 1.0
  $geo = $ft.BuildGeometry((New-Object System.Windows.Point ($cx - $ft.Width / 2), ($cy + $R * 1.36)))
  $script:titleFront.Data = $geo
  $m = New-Mesh; $back = -64 * $k
  foreach ($fig in $geo.GetFlattenedPathGeometry(0.35, 'Absolute').Figures) {
    $pp = New-Object System.Collections.ArrayList; [void]$pp.Add($fig.StartPoint)
    foreach ($seg in $fig.Segments) { if ($seg.Points) { foreach ($q in $seg.Points) { [void]$pp.Add($q) } } else { [void]$pp.Add($seg.Point) } }
    for ($i = 0; $i -lt $pp.Count; $i++) {
      $a = $pp[$i]; $b = $pp[($i + 1) % $pp.Count]
      if ([Math]::Abs($a.X - $b.X) + [Math]::Abs($a.Y - $b.Y) -lt 0.05) { continue }
      Add-Quad $m (P3 (Wx $a.X) (Wy $a.Y) 0) (P3 (Wx $b.X) (Wy $b.Y) 0) (P3 (Wx $b.X) (Wy $b.Y) $back) (P3 (Wx $a.X) (Wy $a.Y) $back)
    }
  }
  $script:title3d.Children.Clear(); $script:title3d.Children.Add((Part (Close-Mesh $m) $script:sceneMetal.Side))
}

function New-Scene {
  $script:sceneCam = New-Object "$M3.MatrixCamera"; Set-Eye
  $script:back3d = New-Object "$M3.Model3DGroup"; $script:front3d = New-Object "$M3.Model3DGroup"
  Add-Lamps $script:back3d; Add-Lamps $script:front3d
  New-Hall $script:back3d
  $script:orbit3d = New-Object "$M3.Model3DGroup"; $script:tiles3d = New-Object "$M3.Model3DGroup"; $script:title3d = New-Object "$M3.Model3DGroup"
  $script:front3d.Children.Add($script:title3d)
  $script:titleFront = New-Object System.Windows.Shapes.Path; $script:titleFront.IsHitTestVisible = $false
  $script:titleFront.Fill = Bands @(@(0, (Rgb 255 255 255)), @(0.48, (Rgb 214 240 248)), @(0.52, (Mix $ac $white 0.62)), @(1, (Rgb 240 252 255))) $false
  $script:titleFront.Stroke = Brush 200 $hot; $script:titleFront.StrokeThickness = 0.8 * $k
  $script:sceneTimer = New-Object System.Windows.Threading.DispatcherTimer ([System.Windows.Threading.DispatcherPriority]::Render); $script:sceneTimer.Interval = [TimeSpan]::FromMilliseconds(16)
  $script:sceneTimer.Add_Tick({ Step-Scene })
  @{ Back = (New-View $script:back3d); Front = (New-View $script:front3d) }
}
# the pods and tiles show and hide with their words
function Link-Scene {
  foreach ($pair in @($orbit, $script:orbit3d), @($unfold, $script:tiles3d)) {
    $pair[0].Tag = $pair[1]
    $pair[0].Add_IsVisibleChanged({ param($s) $on = $s.Visibility -eq 'Visible'; $has = $script:front3d.Children.Contains($s.Tag); if ($on -and -not $has) { $script:front3d.Children.Add($s.Tag) } elseif (-not $on -and $has) { [void]$script:front3d.Children.Remove($s.Tag) } })
  }
  $script:sceneMovedAt = [DateTime]::MinValue
  $win.Add_MouseMove({ param($s, $e)
    $p = $e.GetPosition($root)
    # a little: enough to feel the depth, not so much that things wander
    $script:eyeTX = ($p.X - $W / 2) * 0.55; $script:eyeTY = ($H / 2 - $p.Y) * 0.55 + ($H / 2 - $cy)
    if (-not $script:sceneTimer.IsEnabled) { $script:sceneTimer.Start() }
  })
}
