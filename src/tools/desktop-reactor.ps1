# The 3D arc reactor in the middle of the desktop theme (loaded by desktop-theme.ps1): real geometry, drawn by the
# graphics card through WPF's own 3D, with no extra software. A brushed steel housing with bolts, ten copper-wound
# coils over a ring of light, a turning inner ring and a lit core under fine metal rings. It sways slowly, leans
# towards the mouse, and gets brighter and faster while an agent works (Set-ReactorBusy).
# Measures are in reactor radii: 1 is the outer edge, +Z comes towards you.
$M3 = 'System.Windows.Media.Media3D'
function P3($x, $y, $z) { New-Object "$M3.Point3D" $x, $y, $z }
function V3($x, $y, $z) { New-Object "$M3.Vector3D" $x, $y, $z }
function Rgb($r, $g, $b, $a = 255) { [System.Windows.Media.Color]::FromArgb([byte]$a, [byte]$r, [byte]$g, [byte]$b) }
function Mix($c, $d, [double]$t) { Rgb ($c.R + ($d.R - $c.R) * $t) ($c.G + ($d.G - $c.G) * $t) ($c.B + ($d.B - $c.B) * $t) }
function Solid($c) { $b = New-Object System.Windows.Media.SolidColorBrush $c; $b.Freeze(); $b }
# stops: @(offset, colour), ...; across: along the ring (light bands, like brushed metal), otherwise from inside to outside
function Bands($stops, [bool]$across = $true) {
  $b = New-Object System.Windows.Media.LinearGradientBrush
  $b.StartPoint = New-Object System.Windows.Point 0, 0
  $b.EndPoint = $(if ($across) { New-Object System.Windows.Point 1, 0 } else { New-Object System.Windows.Point 0, 1 })
  foreach ($s in $stops) { $b.GradientStops.Add((New-Object System.Windows.Media.GradientStop $s[1], $s[0])) }
  $b.Freeze(); $b
}
function Metal($brush, $shine, [double]$power) {
  $m = New-Object "$M3.MaterialGroup"
  $m.Children.Add((New-Object "$M3.DiffuseMaterial" $brush))
  $m.Children.Add((New-Object "$M3.SpecularMaterial" (Solid $shine), $power))
  $m.Freeze(); $m
}
function Lit($brush) { # shines by itself, whatever the lamps do
  $m = New-Object "$M3.MaterialGroup"
  $m.Children.Add((New-Object "$M3.DiffuseMaterial" ([System.Windows.Media.Brushes]::Black)))
  $m.Children.Add((New-Object "$M3.EmissiveMaterial" $brush))
  $m
}
function New-Mesh { @{ P = (New-Object "$M3.Point3DCollection"); N = (New-Object "$M3.Vector3DCollection"); T = (New-Object System.Windows.Media.PointCollection); I = (New-Object System.Windows.Media.Int32Collection) } }
function Close-Mesh($m) {
  $g = New-Object "$M3.MeshGeometry3D"
  $g.Positions = $m.P; $g.Normals = $m.N; $g.TextureCoordinates = $m.T; $g.TriangleIndices = $m.I
  $g.Freeze(); $g
}
# A turned part: the profile (radius, height pairs from the inside out) swept round the axis, from..to in degrees.
function Add-Lathe($m, [double[]]$prof, [int]$seg = 120, [double]$from = 0, [double]$to = 360) {
  $cos = New-Object 'double[]' ($seg + 1); $sin = New-Object 'double[]' ($seg + 1)
  for ($j = 0; $j -le $seg; $j++) { $a = ($from + ($to - $from) * $j / $seg) * [Math]::PI / 180; $cos[$j] = [Math]::Cos($a); $sin[$j] = [Math]::Sin($a) }
  $n = $prof.Length / 2 - 1
  $Pos = $m.P; $Nn = $m.N; $Tex = $m.T; $Idx = $m.I
  for ($i = 0; $i -lt $n; $i++) {
    $r0 = $prof[2 * $i]; $z0 = $prof[2 * $i + 1]; $r1 = $prof[2 * $i + 2]; $z1 = $prof[2 * $i + 3]
    $dr = $r1 - $r0; $dz = $z1 - $z0; $l = [Math]::Sqrt($dr * $dr + $dz * $dz); $nr = -$dz / $l; $nz = $dr / $l
    $v0 = $i / $n; $v1 = ($i + 1) / $n; $base = $Pos.Count
    for ($j = 0; $j -le $seg; $j++) {
      $c = $cos[$j]; $s = $sin[$j]; $u = $j / $seg
      $Pos.Add([System.Windows.Media.Media3D.Point3D]::new($r0 * $c, $r0 * $s, $z0)); $Pos.Add([System.Windows.Media.Media3D.Point3D]::new($r1 * $c, $r1 * $s, $z1))
      $v = [System.Windows.Media.Media3D.Vector3D]::new($nr * $c, $nr * $s, $nz); $Nn.Add($v); $Nn.Add($v)
      $Tex.Add([System.Windows.Point]::new($u, $v0)); $Tex.Add([System.Windows.Point]::new($u, $v1))
      if ($j -lt $seg) { $a = $base + 2 * $j; $Idx.Add($a); $Idx.Add($a + 1); $Idx.Add($a + 2); $Idx.Add($a + 1); $Idx.Add($a + 3); $Idx.Add($a + 2) }
    }
  }
}
function Add-Quad($m, $a, $b, $c, $d) { # counter-clockwise from the front
  $n = [System.Windows.Media.Media3D.Vector3D]::CrossProduct($b - $a, $d - $a); $n.Normalize()
  $i = $m.P.Count
  foreach ($p in $a, $b, $c, $d) { $m.P.Add($p); $m.N.Add($n) }
  foreach ($t in @(0, 1), @(1, 1), @(1, 0), @(0, 0)) { $m.T.Add([System.Windows.Point]::new($t[0], $t[1])) }
  foreach ($q in 0, 1, 2, 0, 2, 3) { $m.I.Add($i + $q) }
}
# A block along X from x0 to x1, y0 wide (half) at x0 and y1 at x1, with a slanted edge round its top.
function Add-Block($m, $x0, $x1, $y0, $y1, $z0, $z1, $bev) {
  $lo = @((P3 $x0 (-$y0) $z0), (P3 $x1 (-$y1) $z0), (P3 $x1 $y1 $z0), (P3 $x0 $y0 $z0))
  $mid = @((P3 $x0 (-$y0) ($z1 - $bev)), (P3 $x1 (-$y1) ($z1 - $bev)), (P3 $x1 $y1 ($z1 - $bev)), (P3 $x0 $y0 ($z1 - $bev)))
  $hi = @((P3 ($x0 + $bev) (-$y0 + $bev) $z1), (P3 ($x1 - $bev) (-$y1 + $bev) $z1), (P3 ($x1 - $bev) ($y1 - $bev) $z1), (P3 ($x0 + $bev) ($y0 - $bev) $z1))
  Add-Quad $m $hi[0] $hi[1] $hi[2] $hi[3]
  for ($i = 0; $i -lt 4; $i++) { $j = ($i + 1) % 4; Add-Quad $m $lo[$i] $lo[$j] $mid[$j] $mid[$i]; Add-Quad $m $mid[$i] $mid[$j] $hi[$j] $hi[$i] }
}
# One copper wire up, over and down a block, at sideways place $y
function Add-Wire($m, $x0, $x1, $y, $z0, $z1, $wire) {
  $path = New-Object System.Collections.ArrayList; $c = 0.03
  [void]$path.Add(@($x0, $z0, -1.0, 0.0))
  foreach ($d in 0, 30, 60, 90) { $a = $d * [Math]::PI / 180; [void]$path.Add(@(($x0 + $c - $c * [Math]::Cos($a)), ($z1 - $c + $c * [Math]::Sin($a)), (-[Math]::Cos($a)), [Math]::Sin($a))) }
  foreach ($d in 90, 60, 30, 0) { $a = $d * [Math]::PI / 180; [void]$path.Add(@(($x1 - $c + $c * [Math]::Cos($a)), ($z1 - $c + $c * [Math]::Sin($a)), [Math]::Cos($a), [Math]::Sin($a))) }
  [void]$path.Add(@($x1, $z0, 1.0, 0.0))
  $side = 6; $base = $m.P.Count
  foreach ($q in $path) {
    for ($s = 0; $s -le $side; $s++) { # only the half that can be seen
      $f = [Math]::PI * $s / $side; $o = [Math]::Sin($f); $b = [Math]::Cos($f)
      $m.P.Add([System.Windows.Media.Media3D.Point3D]::new($q[0] + $wire * $o * $q[2], $y + $wire * $b, $q[1] + $wire * $o * $q[3]))
      $m.N.Add([System.Windows.Media.Media3D.Vector3D]::new($o * $q[2], $b, $o * $q[3])); $m.T.Add([System.Windows.Point]::new($s / $side, 0))
    }
  }
  $w = $side + 1
  for ($i = 0; $i -lt $path.Count - 1; $i++) { for ($s = 0; $s -lt $side; $s++) { $a = $base + $i * $w + $s; foreach ($t in $a, ($a + 1), ($a + $w), ($a + 1), ($a + $w + 1), ($a + $w)) { $m.I.Add($t) } } }
}
function New-Ball([double]$size, [int]$seg = 20) {
  $p = @(); foreach ($q in 0..8) { $f = $q * 22.5 * [Math]::PI / 180; $p += ($size * [Math]::Sin($f)); $p += ($size * [Math]::Cos($f)) }
  $m = New-Mesh; Add-Lathe $m $p $seg
  for ($i = 0; $i -lt $m.P.Count; $i++) { $n = V3 $m.P[$i].X $m.P[$i].Y $m.P[$i].Z; $n.Normalize(); $m.N[$i] = $n } # smooth all round
  Close-Mesh $m
}
function Part($mesh, $mat, $transform = $null) {
  $g = New-Object "$M3.GeometryModel3D" $mesh, $mat
  $g.BackMaterial = $mat
  if ($transform) { $g.Transform = $transform }
  $g
}
function Turn([double]$deg, $x = 0, $y = 0, $z = 1) { $r = New-Object "$M3.AxisAngleRotation3D" (V3 $x $y $z), $deg; New-Object "$M3.RotateTransform3D" $r }

# The parts it comes apart into: each has a place to go to when it opens (Set-ReactorOpen)
$script:reactorParts = New-Object System.Collections.ArrayList
function Loose([double]$x, [double]$y, [double]$z, [double]$wait = 0, $first = $null) {
  $t = New-Object "$M3.TranslateTransform3D" 0, 0, 0
  [void]$script:reactorParts.Add(@{ T = $t; X = $x; Y = $y; Z = $z; Wait = $wait })
  if (-not $first) { return $t }
  $g = New-Object "$M3.Transform3DGroup"; $g.Children.Add($first); $g.Children.Add($t); $g
}
function Set-ReactorOpen([bool]$open, $reach = $null) {
  if ($script:atom) { Open-Atom $(if ($open) { $reach } else { $null }); return }
  if (-not $script:reactorSpin -or $script:reactorIsOpen -eq $open) { return }
  $script:reactorIsOpen = $open
  foreach ($e in $script:reactorParts) {
    foreach ($ax in 'X', 'Y', 'Z') {
      $a = Anim $e.T."Offset$ax" $(if ($open) { $e.$ax } else { 0 }) $(if ($open) { 0.75 } else { 0.55 }) $false $(if ($open) { $e.Wait } else { 0.25 - [Math]::Min(0.25, $e.Wait) })
      $b = New-Object System.Windows.Media.Animation.BackEase; $b.Amplitude = $(if ($open) { 0.55 } else { 0.25 }); $b.EasingMode = 'EaseOut'; $a.EasingFunction = $b
      $e.T.BeginAnimation([System.Windows.Media.Media3D.TranslateTransform3D]::"Offset${ax}Property", $a)
    }
  }
}

function New-Reactor {
  $dark = Rgb 26 31 37; $steel = Rgb 112 124 136; $pale = Rgb 214 226 236; $black = Rgb 4 7 10
  # brushed metal: bright and dark bands round the ring, as lamps leave on a turned part
  $band = { param($lo, $mid, $hi) Bands @(@(0, $mid), @(0.05, $lo), @(0.13, $hi), @(0.2, $lo), @(0.31, $mid), @(0.38, $hi), @(0.46, $lo), @(0.55, $mid), @(0.63, $hi), @(0.7, $lo), @(0.81, $mid), @(0.88, $hi), @(0.95, $lo), @(1, $mid)) }
  $mHouse = Metal (& $band (Rgb 17 20 24) (Rgb 38 44 51) (Rgb 92 102 112)) (Rgb 150 165 178) 30
  $mSteel = Metal (& $band (Rgb 40 46 53) (Rgb 88 97 106) $pale) (Rgb 220 230 238) 42
  $mDark = Metal (Solid $dark) (Rgb 90 110 125) 20
  $mBolt = Metal (Solid (Rgb 128 139 150)) (Rgb 255 255 255) 50
  $mCopper = Metal (Bands @(@(0, (Rgb 84 30 8)), @(0.5, (Rgb 255 118 44)), @(1, (Rgb 84 30 8)))) (Rgb 255 196 140) 36
  $all = New-Object "$M3.Model3DGroup"
  $add = { param($p) $all.Children.Add($p) }

  # the floor, and the ring of light in its channel
  $m = New-Mesh; Add-Lathe $m @(0.0, -0.1, 0.84, -0.1) 90; & $add (Part (Close-Mesh $m) (Metal (Solid $black) (Rgb 20 30 36) 10) (Loose 0 0 -0.35))
  $edge = Mix $ac $black 0.55; $near = Mix $ac $white 0.72
  $m = New-Mesh; Add-Lathe $m @(0.555, -0.06, 0.60, -0.015, 0.655, 0.0, 0.71, -0.015, 0.765, -0.06) 120
  & $add (Part (Close-Mesh $m) (Lit (Bands @(@(0, $edge), @(0.2, $ac), @(0.4, $near), @(0.5, $white), @(0.6, $near), @(0.8, $ac), @(1, $edge)) $false)) (Loose 0 0 -0.3))

  # the housing: wide, with slanted edges, a groove and a thin line of light
  # five pieces that fit together, so it can come apart
  $segs = @()
  for ($i = 0; $i -lt 5; $i++) {
    $f0 = 99 + 72 * $i; $f1 = $f0 + 72; $c = ($f0 + 36) * [Math]::PI / 180
    $seg = New-Object "$M3.Model3DGroup"; $seg.Transform = Loose (0.24 * [Math]::Cos($c)) (0.24 * [Math]::Sin($c)) -0.12 (0.03 * $i); $segs += $seg; $all.Children.Add($seg)
    $m = New-Mesh; Add-Lathe $m @(0.775, -0.1, 0.785, 0.10, 0.805, 0.13, 0.85, 0.13, 0.858, 0.11) 30 $f0 $f1; $seg.Children.Add((Part (Close-Mesh $m) $mSteel))
    $m = New-Mesh; Add-Lathe $m @(0.868, 0.11, 0.876, 0.14, 0.955, 0.14, 0.99, 0.10, 1.0, 0.04, 1.0, -0.12) 30 $f0 $f1; $seg.Children.Add((Part (Close-Mesh $m) $mHouse))
    $m = New-Mesh; Add-Lathe $m @(0.856, 0.112, 0.87, 0.112) 24 $f0 $f1; $seg.Children.Add((Part (Close-Mesh $m) (Lit (Solid $ac))))
  }

  # ten coils over the light, and between them the housing's bolts
  $body = New-Mesh; Add-Block $body 0.54 0.782 0.088 0.118 -0.1 0.105 0.012; $body = Close-Mesh $body
  $ends = New-Mesh
  foreach ($s in -1, 1) { # a steel cheek on either side of the winding
    $y = $s * 0.112; $e = New-Mesh; Add-Block $e 0.525 0.795 0.011 0.011 -0.1 0.155 0.005
    $i0 = $ends.P.Count
    foreach ($p in $e.P) { $ends.P.Add((P3 $p.X ($p.Y + $y * (0.86 + 0.28 * ($p.X - 0.525) / 0.27)) $p.Z)) }
    foreach ($q in $e.N) { $ends.N.Add($q) }; foreach ($q in $e.T) { $ends.T.Add($q) }; foreach ($q in $e.I) { $ends.I.Add($q + $i0) }
  }
  $ends = Close-Mesh $ends
  $wires = New-Mesh; for ($i = 0; $i -lt 8; $i++) { Add-Wire $wires 0.532 0.788 (-0.0805 + 0.023 * $i) -0.1 0.128 0.0122 }; $wires = Close-Mesh $wires
  $bolt = New-Mesh; Add-Lathe $bolt @(0.0, 0.158, 0.007, 0.158, 0.010, 0.166, 0.019, 0.166, 0.024, 0.158, 0.024, 0.13) 18; $bolt = Close-Mesh $bolt
  $lamp = New-Mesh; Add-Lathe $lamp @(0.906, 0.1415, 0.922, 0.1415) 14 -5 5; $lamp = Close-Mesh $lamp
  $mLamp = Lit (Solid (Mix $ac $white 0.25))
  for ($i = 0; $i -lt 10; $i++) {
    $a = 90 + 36 * $i; $t = Turn $a; $c = $a * [Math]::PI / 180
    $coil = New-Object "$M3.Model3DGroup"; $coil.Transform = Loose (0.17 * [Math]::Cos($c)) (0.17 * [Math]::Sin($c)) 0.28 (0.08 + 0.035 * $i) $t; $all.Children.Add($coil)
    $coil.Children.Add((Part $body $mDark)); $coil.Children.Add((Part $wires $mCopper)); $coil.Children.Add((Part $ends $mSteel))
    $segs[[Math]::Floor((($a - 99 + 720) % 360) / 72)].Children.Add((Part $lamp $mLamp $t))
    $b = ($a + 18) * [Math]::PI / 180
    $segs[[Math]::Floor((($a + 18 - 99 + 720) % 360) / 72)].Children.Add((Part $bolt $mBolt (New-Object "$M3.TranslateTransform3D" (0.914 * [Math]::Cos($b)), (0.914 * [Math]::Sin($b)), 0)))
  }

  # the inner ring, with a step down to the core
  $m = New-Mesh; Add-Lathe $m @(0.405, -0.02, 0.412, 0.11, 0.43, 0.135, 0.485, 0.135, 0.515, 0.10, 0.535, 0.02, 0.54, -0.1) 130; $inner = Loose 0 0 0.3 0.05; & $add (Part (Close-Mesh $m) $mSteel $inner)
  $m = New-Mesh; Add-Lathe $m @(0.452, 0.1365, 0.464, 0.1365) 110; & $add (Part (Close-Mesh $m) $mDark $inner)

  # the turning ring: twelve teeth over light
  $m = New-Mesh; Add-Lathe $m @(0.29, -0.03, 0.40, -0.03) 90; & $add (Part (Close-Mesh $m) (Lit (Bands @(@(0, (Mix $ac $white 0.5)), @(0.5, $ac), @(1, $edge)) $false)) (Loose 0 0 0.45 0.08))
  $m = New-Mesh
  for ($i = 0; $i -lt 12; $i++) {
    Add-Lathe $m @(0.312, -0.02, 0.316, 0.05, 0.325, 0.06, 0.385, 0.06, 0.394, 0.05, 0.398, -0.02) 8 (30 * $i) (30 * $i + 21)
    foreach ($q in (30 * $i), (30 * $i + 21)) { # the ends of a tooth
      $c = [Math]::Cos($q * [Math]::PI / 180); $s = [Math]::Sin($q * [Math]::PI / 180)
      Add-Quad $m (P3 (0.312 * $c) (0.312 * $s) -0.02) (P3 (0.398 * $c) (0.398 * $s) -0.02) (P3 (0.385 * $c) (0.385 * $s) 0.06) (P3 (0.325 * $c) (0.325 * $s) 0.06)
    }
  }
  $script:reactorSpin = New-Object "$M3.AxisAngleRotation3D" (V3 0 0 1), 0
  & $add (Part (Close-Mesh $m) $mHouse (Loose 0 0 0.68 0.12 (New-Object "$M3.RotateTransform3D" $script:reactorSpin)))

  # the core: light under fine rings and six struts
  $heart = Loose 0 0 0.95 0.16
  $m = New-Mesh; Add-Lathe $m @(0.0, 0.02, 0.10, 0.015, 0.20, 0.0, 0.295, -0.03) 90
  & $add (Part (Close-Mesh $m) (Lit (Bands @(@(0, $white), @(0.3, $white), @(0.55, (Mix $ac $white 0.7)), @(0.85, $ac), @(1, $edge)) $false)) $heart)
  $m = New-Mesh
  foreach ($rr in 0.11, 0.175, 0.235) { Add-Lathe $m @(($rr - 0.006), 0.03, ($rr - 0.004), 0.05, ($rr + 0.004), 0.05, ($rr + 0.006), 0.03) 80 }
  Add-Lathe $m @(0.272, -0.02, 0.276, 0.07, 0.284, 0.082, 0.30, 0.082, 0.308, 0.07, 0.31, -0.02) 110
  $front = Loose 0 0 1.15 0.2
  & $add (Part (Close-Mesh $m) $mSteel $front)
  $m = New-Mesh; Add-Block $m 0.105 0.285 0.004 0.007 0.02 0.056 0.002; $strut = Close-Mesh $m
  for ($i = 0; $i -lt 6; $i++) { $tg = New-Object "$M3.Transform3DGroup"; $tg.Children.Add((Turn (60 * $i + 30))); $tg.Children.Add($front); & $add (Part $strut $mSteel $tg) }

  Finish-Core $all @(@(0, 235, $white), @(0.10, 190, (Mix $ac $white 0.6)), @(0.22, 90, $ac), @(0.34, 22, $ac), @(0.46, 10, $ac), @(0.60, 34, $ac), @(0.655, 44, (Mix $ac $white 0.3)), @(0.72, 32, $ac), @(0.86, 6, $ac), @(1, 0, $ac)) 0.17
}

# The lamps, the haze of light, the leaning and the camera: the same for the reactor and the atom
function Finish-Core($all, $glare, [double]$hazeAt) {
  # lamps: one key light, a cool one from the other side, and the core's own light on the metal
  $all.Children.Add((New-Object "$M3.AmbientLight" (Rgb 46 54 62)))
  $all.Children.Add((New-Object "$M3.DirectionalLight" (Rgb 205 214 222), (V3 0.55 -0.75 -0.9)))
  $all.Children.Add((New-Object "$M3.DirectionalLight" (Mix (Rgb 70 80 90) $ac 0.35), (V3 -0.8 0.6 -0.5)))
  $script:reactorLamp = New-Object "$M3.PointLight" (Mix $ac $white 0.3), (P3 0 0 0.42)
  $script:reactorLamp.ConstantAttenuation = 0.5; $script:reactorLamp.LinearAttenuation = 0.8; $script:reactorLamp.QuadraticAttenuation = 3.2; $script:reactorLamp.Range = 3
  $all.Children.Add($script:reactorLamp)

  # the haze of light in front of it all (added to what is behind it, like a real glare), drawn last
  $haze = New-Object System.Windows.Media.RadialGradientBrush
  foreach ($s in $glare) {
    $haze.GradientStops.Add((New-Object System.Windows.Media.GradientStop (Rgb $s[2].R $s[2].G $s[2].B $s[1]), $s[0]))
  }
  $script:reactorHaze = $haze
  $m = New-Mesh; Add-Quad $m (P3 -1 -1 $hazeAt) (P3 1 -1 $hazeAt) (P3 1 1 $hazeAt) (P3 -1 1 $hazeAt)
  $g = New-Object "$M3.GeometryModel3D" (Close-Mesh $m), (New-Object "$M3.EmissiveMaterial" $haze); $g.Transform = Loose 0 0 1.1 0.16; $all.Children.Add($g)

  $script:reactorTiltX = New-Object "$M3.AxisAngleRotation3D" (V3 1 0 0), 0
  $script:reactorTiltY = New-Object "$M3.AxisAngleRotation3D" (V3 0 1 0), 0
  $tg = New-Object "$M3.Transform3DGroup"
  $tg.Children.Add((New-Object "$M3.RotateTransform3D" $script:reactorTiltX)); $tg.Children.Add((New-Object "$M3.RotateTransform3D" $script:reactorTiltY))
  $all.Transform = $tg

  $view = New-Object System.Windows.Controls.Viewport3D
  $room = 2.0                                        # room round it for when it leans and comes apart
  $size = 2 * $R * 0.88 * $room
  $view.Width = $size; $view.Height = $size; $view.IsHitTestVisible = $false; $view.ClipToBounds = $false
  $dist = 1.12 / [Math]::Tan(13 * [Math]::PI / 180); $fov = 2 * [Math]::Atan($room / $dist) * 180 / [Math]::PI
  $script:reactorCrop = 1.12 / $room                 # the part the reactor itself fills (for the still picture)
  $view.Camera = New-Object "$M3.PerspectiveCamera" (P3 0 0 $dist), (V3 0 0 -1), (V3 0 1 0), $fov
  $mv = New-Object "$M3.ModelVisual3D"; $mv.Content = $all; [void]$view.Children.Add($mv)
  Place $view ($cx - $size / 2) ($cy - $size / 2)
  $view
}

# A sharp still of it (drawn at twice the size, then halved), for the wallpaper under the theme
function Save-ReactorPicture($view, [string]$file) {
  $px = [int]($view.Width * $script:reactorCrop); $full = $view.Width
  $big = New-Object System.Windows.Media.Imaging.RenderTargetBitmap (2 * $px), (2 * $px), 192, 192, ([System.Windows.Media.PixelFormats]::Pbgra32)
  $brush = New-Object System.Windows.Media.VisualBrush $view
  $vis = New-Object System.Windows.Media.DrawingVisual; $dc = $vis.RenderOpen(); $dc.DrawRectangle($brush, $null, (New-Object System.Windows.Rect (($px - $full) / 2), (($px - $full) / 2), $full, $full)); $dc.Close()
  $big.Render($vis)
  $half = New-Object System.Windows.Media.Imaging.TransformedBitmap $big, (New-Object System.Windows.Media.ScaleTransform 0.5, 0.5)
  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder; $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($half))
  $fs = [IO.File]::Create("$file.new"); try { $enc.Save($fs) } finally { $fs.Close() }
  Move-Item -LiteralPath "$file.new" -Destination $file -Force
}

# ---------- moving ----------
$axisAngle = [System.Windows.Media.Media3D.AxisAngleRotation3D]::AngleProperty
function Calm($a, [int]$fps = 30) { [System.Windows.Media.Animation.Timeline]::SetDesiredFrameRate($a, $fps); $a }
function Sway($rot, [double]$from, [double]$to, [double]$secs) {
  $a = Anim $from $to $secs $true; $a.AutoReverse = $true
  $e = New-Object System.Windows.Media.Animation.SineEase; $e.EasingMode = 'EaseInOut'; $a.EasingFunction = $e
  $rot.BeginAnimation($axisAngle, (Calm $a))
}
function Start-ReactorSway { $script:reactorLean = $false; Sway $script:reactorTiltX -17 -7 7; Sway $script:reactorTiltY -13 13 11 }
function Set-ReactorBusy([bool]$busy) {
  if (-not $script:reactorSpin) { return }
  if ($script:atom) { Spin-Atom $busy }
  $now = $script:reactorSpin.Angle % 360
  $script:reactorSpin.BeginAnimation($axisAngle, (Calm (Anim $now ($now + 360) $(if ($busy) { 6 } else { 40 }) $true)))
  $p = if ($busy) { Anim 0.75 1.0 0.7 $true } else { Anim 0.62 0.82 2.6 $true }; $p.AutoReverse = $true
  $script:reactorHaze.BeginAnimation([System.Windows.Media.Brush]::OpacityProperty, (Calm $p))
  $q = New-Object System.Windows.Media.Animation.ColorAnimation (Mix $ac $black_ 0.4), $(if ($busy) { Mix $ac $white 0.5 } else { Mix $ac $white 0.3 }), (New-Object System.Windows.Duration ([TimeSpan]::FromSeconds($(if ($busy) { 0.7 } else { 2.6 }))))
  $q.AutoReverse = $true; $q.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
  $script:reactorLamp.BeginAnimation([System.Windows.Media.Media3D.Light]::ColorProperty, (Calm $q))
}
$black_ = Rgb 0 0 0
# it leans towards the mouse while the mouse moves over the desktop, and goes back to swaying after
function Start-ReactorMouse {
  $script:reactorMovedAt = [DateTime]::MinValue
  $win.Add_MouseMove({ param($s, $e)
    $now = [DateTime]::UtcNow
    if (($now - $script:reactorMovedAt).TotalMilliseconds -lt 70) { return }
    $script:reactorMovedAt = $now; $script:reactorLean = $true
    $p = $e.GetPosition($root)
    $x = [Math]::Max(-1.0, [Math]::Min(1.0, ($p.X - $cx) / ($W / 2))); $y = [Math]::Max(-1.0, [Math]::Min(1.0, ($p.Y - $cy) / ($H / 2)))
    $script:reactorTiltY.BeginAnimation($axisAngle, (Calm (Anim $script:reactorTiltY.Angle (20 * $x) 0.6)))
    $script:reactorTiltX.BeginAnimation($axisAngle, (Calm (Anim $script:reactorTiltX.Angle (18 * $y) 0.6)))
  })
  $script:reactorRest = New-Object System.Windows.Threading.DispatcherTimer; $script:reactorRest.Interval = [TimeSpan]::FromSeconds(1)
  $script:reactorRest.Add_Tick({
    if (-not $script:reactorLean -or ([DateTime]::UtcNow - $script:reactorMovedAt).TotalSeconds -lt 3) { return }
    $script:reactorLean = $false
    # glide back to where the swaying starts, then sway
    $script:reactorTiltY.BeginAnimation($axisAngle, (Calm (Anim $script:reactorTiltY.Angle -13 2.5)))
    $a = Calm (Anim $script:reactorTiltX.Angle -17 2.5)
    $a.Add_Completed({ if (-not $script:reactorLean) { Start-ReactorSway } })
    $script:reactorTiltX.BeginAnimation($axisAngle, $a)
  })
  $script:reactorRest.Start()
}
