# The middle of the desktop theme: a gyroscope in the style of Jarvis with an atom in it (loaded by desktop-theme.ps1;
# shapes and lamps come from desktop-reactor.ps1). Three heavy rings hang in each other on pins and tumble like a real
# gyroscope's; inside them a nucleus of lit and steel balls has thin orbits of its own, and electrons with light trailing
# behind them race along all of it. When something opens, the rings swing flat towards you and grow to the size of what
# was opened, and the nucleus loosens (Open-Atom); when it closes they come back. Everything goes faster while an agent
# works. Measures: 1 is the outermost ring's edge when closed.
$script:atom = $null
function New-Atom {
  $all = New-Object "$M3.Model3DGroup"; $black = Rgb 0 0 0; $gold = Rgb 255 178 84
  $steel = Metal (Bands @(@(0, (Rgb 70 84 97)), @(0.1, (Rgb 180 196 210)), @(0.2, (Rgb 60 72 84)), @(0.36, (Rgb 134 150 164)), @(0.5, (Rgb 52 63 74)), @(0.62, (Rgb 190 206 220)), @(0.75, (Rgb 66 79 92)), @(0.88, (Rgb 144 159 172)), @(1, (Rgb 70 84 97)))) (Rgb 225 236 245) 38
  $script:atom = @{ Orbits = @(); Balls = @(); Busy = $false; Open = $false }
  $electron = New-Ball 0.046 20
  # rings:  radius, seconds for a tumble, turns about, electron's seconds, electrons, dashes, half width, half depth
  # orbits: radius, tipped by, set round at, electron's seconds, electrons, seconds for the slow turn of the orbit
  $specs = @(@(0.95, 30, 'X', 5.2, 1, 48, 0.042, 0.040), @(0.79, -21, 'Y', -4.3, 2, 6, 0.032, 0.036), @(0.655, 15, 'X', 3.7, 1, 30, 0.026, 0.032), @(0.50, 66, 30, -2.6, 1, -44), @(0.385, 66, 120, 2.1, 1, 32))
  $held = @(); $gold2 = Lit (Solid $gold)            # the turning of the rings a ring hangs in
  for ($n = 0; $n -lt $specs.Count; $n++) {
    $sp = $specs[$n]; $c = $sp[0]; $orb = New-Object "$M3.Model3DGroup"; $heavy = $sp.Count -eq 8; $top = 0.016; $side2 = 0.017
    if ($heavy) {
      # a broad band with a groove of light on either face, dashes like a dial's, and the pins it turns on
      $hw = $sp[6]; $hd = $sp[7]; $top = $hd * 1.12; $side2 = $hw * 0.34
      $m = New-Mesh; Add-Lathe $m @(($c - $hw), (- $hd * 0.7), ($c - $hw), ($hd * 0.7), ($c - $hw * 0.8), $hd, ($c - $hw * 0.42), $hd, ($c - $hw * 0.36), ($hd * 0.6), ($c + $hw * 0.36), ($hd * 0.6), ($c + $hw * 0.42), $hd, ($c + $hw * 0.8), $hd, ($c + $hw), ($hd * 0.7), ($c + $hw), (- $hd * 0.7), ($c + $hw * 0.8), (- $hd), ($c + $hw * 0.42), (- $hd), ($c + $hw * 0.36), (- $hd * 0.6), ($c - $hw * 0.36), (- $hd * 0.6), ($c - $hw * 0.42), (- $hd), ($c - $hw * 0.8), (- $hd), ($c - $hw), (- $hd * 0.7)) 90
      $orb.Children.Add((Part (Close-Mesh $m) $steel))
      $m = New-Mesh; foreach ($z in ($hd * 0.64), (- $hd * 0.64)) { Add-Lathe $m @(($c - $hw * 0.36), $z, ($c + $hw * 0.36), $z) 90 }; $orb.Children.Add((Part (Close-Mesh $m) (Lit (Solid (Mix $black $ac 0.42)))))
      $m = New-Mesh; $step = 360 / $sp[5]; for ($i = 0; $i -lt $sp[5]; $i++) { foreach ($z in ($hd * 0.72), (- $hd * 0.72)) { Add-Lathe $m @(($c - $hw * 0.36), $z, ($c + $hw * 0.36), $z) ([Math]::Max(2, [int]($step / 8))) ($step * $i) ($step * ($i + 0.42)) } }
      $dial = New-Object "$M3.AxisAngleRotation3D" (V3 0 0 1), 0; $orb.Children.Add((Part (Close-Mesh $m) $(if ($n -eq 1) { $gold2 } else { Lit (Solid $ac) }) (New-Object "$M3.RotateTransform3D" $dial)))
      $dial.BeginAnimation($axisAngle, (Calm (Anim 0 $(if ($n -eq 1) { 360 } else { -360 }) (40 + 12 * $n) $true)))
      if ($n) { $far = $specs[$n - 1][0] - $specs[$n - 1][6]; foreach ($q in 0, 180) { $m = New-Mesh; Add-Block $m ($c + $hw * 0.8) $far 0.030 0.020 -0.02 0.02 0.006; $orb.Children.Add((Part (Close-Mesh $m) $steel (Turn ($q + $(if ($sp[2] -eq 'X') { 0 } else { 90 }))))) } }
    } else {
    # the track: a thin steel band with a line of light on either face
    $m = New-Mesh; Add-Lathe $m @(($c - 0.014), -0.008, ($c - 0.014), 0.008, ($c - 0.009), 0.013, ($c + 0.009), 0.013, ($c + 0.014), 0.008, ($c + 0.014), -0.008, ($c + 0.009), -0.013, ($c - 0.009), -0.013, ($c - 0.014), -0.008) 90
    $orb.Children.Add((Part (Close-Mesh $m) $steel))
    $m = New-Mesh; foreach ($z in 0.0142, -0.0142) { Add-Lathe $m @(($c - 0.005), $z, ($c + 0.005), $z) 90 }; $orb.Children.Add((Part (Close-Mesh $m) (Lit (Solid (Mix $black $ac 0.75)))))
    }
    # the electrons, and the light behind them
    $hue = $(if ($n -eq 1) { $gold } else { $ac }); $back = $sp[3] -lt 0
    $run = New-Object "$M3.AxisAngleRotation3D" (V3 0 0 1), 0; $runner = New-Object "$M3.Model3DGroup"; $runner.Transform = New-Object "$M3.RotateTransform3D" $run
    $mBall = New-Object "$M3.MaterialGroup"; $mBall.Children.Add((New-Object "$M3.DiffuseMaterial" (Solid (Mix $hue $white 0.5)))); $mBall.Children.Add((New-Object "$M3.EmissiveMaterial" (Solid (Mix $black $hue 0.45)))); $mBall.Children.Add((New-Object "$M3.SpecularMaterial" (Solid $white), 24)); $stops = @(@(0, $black), @(0.55, (Mix $black $hue 0.4)), @(0.9, $hue), @(1, (Mix $hue $white 0.7)))
    if ($back) { $stops = @(@(0, (Mix $hue $white 0.7)), @(0.1, $hue), @(0.45, (Mix $black $hue 0.4)), @(1, $black)) }
    $mTail = New-Object "$M3.EmissiveMaterial" (Bands $stops)
    for ($i = 0; $i -lt $sp[4]; $i++) {
      $at = 360 / $sp[4] * $i; $f = $at * [Math]::PI / 180
      $m = New-Mesh; $t0 = $(if ($back) { $at } else { $at - 105 }); foreach ($z in $top, (- $top)) { Add-Lathe $m @(($c - $side2), $z, ($c + $side2), $z) 30 $t0 ($t0 + 105) }
      $runner.Children.Add((Part $electron $mBall (New-Object "$M3.TranslateTransform3D" ($c * [Math]::Cos($f)), ($c * [Math]::Sin($f)), 0))); $runner.Children.Add((Part (Close-Mesh $m) $mTail))
    }
    $orb.Children.Add($runner)
    $size = New-Object "$M3.ScaleTransform3D" 1, 1, 1; $tg = New-Object "$M3.Transform3DGroup"; $tg.Children.Add($size)
    $tip = New-Object "$M3.AxisAngleRotation3D" $(if ($heavy -and $sp[2] -eq 'Y') { V3 0 1 0 } else { V3 1 0 0 }), $(if ($heavy) { 50 + 25 * $n } else { $sp[1] }); $tt3 = New-Object "$M3.RotateTransform3D" $tip; $tg.Children.Add($tt3)
    if ($heavy) { foreach ($o in $held) { $tg.Children.Add($o) }; $held = @($tt3) + $held }
    else { $round = New-Object "$M3.AxisAngleRotation3D" (V3 0 0 1), $sp[2]; $tg.Children.Add((New-Object "$M3.RotateTransform3D" $round)); $round.BeginAnimation($axisAngle, (Calm (Anim $sp[2] ($sp[2] + $(if ($sp[5] -lt 0) { -360 } else { 360 })) ([Math]::Abs($sp[5])) $true))) }
    $orb.Transform = $tg; $all.Children.Add($orb)
    $script:atom.Orbits += @{ Tip = $tip; Tilt = $sp[1]; Heavy = $heavy; Run = $run; Size = $size; R = $c; Secs = $sp[3]; Nr = $n }
  }
  # the nucleus: thirteen balls packed together, half of them lit
  $ball = New-Ball 0.098 22; $nuc = New-Object "$M3.Model3DGroup"
  $mLit = New-Object "$M3.MaterialGroup"; $mLit.Children.Add((New-Object "$M3.DiffuseMaterial" (Solid (Mix $ac $white 0.25)))); $mLit.Children.Add((New-Object "$M3.EmissiveMaterial" (Solid (Mix $black $ac 0.34)))); $mLit.Children.Add((New-Object "$M3.SpecularMaterial" (Solid $white), 30))
  $mSteel = Metal (Solid (Rgb 120 138 154)) (Rgb 255 255 255) 34
  $nuc.Children.Add((Part $ball $mLit)); $g = (1 + [Math]::Sqrt(5)) / 2; $l = [Math]::Sqrt(1 + $g * $g); $i = 0
  foreach ($a in -1, 1) { foreach ($b in -1, 1) { foreach ($v in @(0, $a, ($b * $g)), @($a, ($b * $g), 0), @(($b * $g), 0, $a)) {
    $d = 0.152 / $l; $t = New-Object "$M3.TranslateTransform3D" ($v[0] * $d), ($v[1] * $d), ($v[2] * $d)
    $nuc.Children.Add((Part $ball $(if (($i % 2) -eq 0) { $mLit } else { $mSteel }) $t)); $i++
    $script:atom.Balls += @{ T = $t; X = ($v[0] * $d); Y = ($v[1] * $d); Z = ($v[2] * $d) }
  } } }
  $script:reactorSpin = New-Object "$M3.AxisAngleRotation3D" (V3 0.35 1 0.25), 0; $nuc.Transform = New-Object "$M3.RotateTransform3D" $script:reactorSpin
  $all.Children.Add($nuc)
  Finish-Core $all @(@(0, 120, $white), @(0.12, 96, (Mix $ac $white 0.5)), @(0.25, 74, $ac), @(0.42, 24, $ac), @(0.7, 8, $ac), @(1, 0, $ac)) 0.36
}
function Set-Ease($a, [double]$amp) { $b = New-Object System.Windows.Media.Animation.BackEase; $b.Amplitude = $amp; $b.EasingMode = 'EaseOut'; $a.EasingFunction = $b; $a }
# the electrons' speed, and the orbits rocking like a gyroscope's rings
function Spin-Atom([bool]$busy) {
  $script:atom.Busy = $busy
  foreach ($g in $script:atom.Orbits) {
    $now = $g.Run.Angle % 360
    $g.Run.BeginAnimation($axisAngle, (Calm (Anim $now ($now + $(if ($g.Secs -lt 0) { -360 } else { 360 })) ([Math]::Abs($g.Secs) / $(if ($busy) { 2.6 } else { 1 })) $true)))
  }
}
function Rock-Atom($g) {
  if ($g.Heavy) { $now = $g.Tip.Angle % 360; $g.Tip.BeginAnimation($axisAngle, (Calm (Anim $now ($now + $(if ($g.Tilt -lt 0) { -360 } else { 360 })) ([Math]::Abs($g.Tilt)) $true))); return }
  $a = Anim $g.Tilt ($g.Tilt - 34) (6 + 1.3 * $g.Nr) $true; $a.AutoReverse = $true
  $e = New-Object System.Windows.Media.Animation.SineEase; $e.EasingMode = 'EaseInOut'; $a.EasingFunction = $e
  $g.Tip.BeginAnimation($axisAngle, (Calm $a))
}
# $reach: how far out each orbit goes, outermost first (the size of what opened); nothing: back together
function Open-Atom($reach) {
  $was = $script:atom.Open; $script:atom.Open = [bool]$reach
  for ($n = 0; $n -lt $script:atom.Orbits.Count; $n++) {
    $g = $script:atom.Orbits[$n]; $to = $(if ($reach) { $reach[$n] / $g.R } else { 1.0 }); $wait = $(if ($reach) { 0.05 * $n } else { 0.04 * (4 - $n) })
    foreach ($pr in 'ScaleX', 'ScaleY', 'ScaleZ') { $g.Size.BeginAnimation([System.Windows.Media.Media3D.ScaleTransform3D]::"${pr}Property", (Set-Ease (Anim $g.Size.$pr $to 0.8 $false $wait) $(if ($reach) { 0.35 } else { 0.15 }))) }
    if ($reach -and -not $was) { $g.Tip.BeginAnimation($axisAngle, (Set-Ease (Anim $g.Tip.Angle (180 * [Math]::Round($g.Tip.Angle / 180)) 1.0 $false $wait) 0.5)) } # flat, with a little swing past
    elseif (-not $reach -and $was) {
      $a = Anim $g.Tip.Angle $(if ($g.Heavy) { $g.Tip.Angle + $(if ($g.Tilt -lt 0) { -50 } else { 50 }) } else { $g.Tilt }) 0.9 $false $wait; $h2 = $g; $now3 = $script:atom; $rock = ${function:Rock-Atom} # (a closure sees only local names)
      $a.Add_Completed({ if (-not $now3.Open) { & $rock $h2 } }.GetNewClosure()); $g.Tip.BeginAnimation($axisAngle, $a)
    }
  }
  foreach ($b in $script:atom.Balls) { foreach ($ax in 'X', 'Y', 'Z') { $b.T.BeginAnimation([System.Windows.Media.Media3D.TranslateTransform3D]::"Offset${ax}Property", (Set-Ease (Anim $b.T."Offset$ax" ($b.$ax * $(if ($reach) { 1.75 } else { 1 })) 0.8) 0.5)) } }
}
# how far the rings go for a group of $count apps: round the outside of its tiles, and between them
function Atom-Reach([int]$count) { if ($count -gt 12) { @(1.75, 1.25, 0.72, 0.56, 0.42) } else { @(1.52, 1.0, 0.80, 0.60, 0.43) } }

# A panel opens: three rings leave the core, fly to it tumbling, grow to its size and dissolve into its frame
function Fly-Rings($box) {
  if (-not $script:front3d) { return }
  $bw = $box.ActualWidth; $bh = $box.ActualHeight; if ($bw -le 0 -or $bh -le 0) { return }
  $tx = Wx ([System.Windows.Controls.Canvas]::GetLeft($box) + $bw / 2); $ty = Wy ([System.Windows.Controls.Canvas]::GetTop($box) + $bh / 2)
  if (-not $script:flyMesh) { $m = New-Mesh; foreach ($q in 0, 90, 180, 270) { Add-Lathe $m @(0.93, -0.03, 0.94, 0.03, 0.99, 0.03, 1.0, -0.03) 16 $q ($q + 72) }; $script:flyMesh = Close-Mesh $m }
  $g = New-Object "$M3.Model3DGroup"; $script:front3d.Children.Add($g)
  foreach ($i in 0, 1, 2) {
    $br = New-Object System.Windows.Media.SolidColorBrush (Mix $ac $white 0.4); $size = New-Object "$M3.ScaleTransform3D" 1, 1, (90 * $k); $move = New-Object "$M3.TranslateTransform3D" 0, (Wy $cy), 0
    $rot = New-Object "$M3.AxisAngleRotation3D" $(if ($i -eq 1) { V3 0 1 0 } else { V3 1 (0.7 * $i) 0 }), 0; $tg = New-Object "$M3.Transform3DGroup"
    foreach ($t in $size, (New-Object "$M3.RotateTransform3D" $rot), $move) { $tg.Children.Add($t) }
    $g.Children.Add((Part $script:flyMesh (New-Object "$M3.EmissiveMaterial" $br) $tg))
    $w8 = 0.07 * $i; $grow = 1.08 + 0.1 * $i
    $size.BeginAnimation([System.Windows.Media.Media3D.ScaleTransform3D]::ScaleXProperty, (Anim (60 * $k) ($bw / 2 * $grow) 0.85 $false $w8)); $size.BeginAnimation([System.Windows.Media.Media3D.ScaleTransform3D]::ScaleYProperty, (Anim (60 * $k) ($bh / 2 * $grow) 0.85 $false $w8))
    $move.BeginAnimation([System.Windows.Media.Media3D.TranslateTransform3D]::OffsetXProperty, (Anim 0 $tx 0.7 $false $w8)); $move.BeginAnimation([System.Windows.Media.Media3D.TranslateTransform3D]::OffsetYProperty, (Anim (Wy $cy) $ty 0.7 $false $w8))
    $rot.BeginAnimation($axisAngle, (Anim 0 (360 * $(if ($i -eq 1) { -1 } else { 1 })) 0.95 $false $w8))
    $fade = Anim 1 0 0.45 $false (0.75 + $w8)
    if ($i -eq 2) { $front = $script:front3d; $fade.Add_Completed({ [void]$front.Children.Remove($g) }.GetNewClosure()) }
    $br.BeginAnimation([System.Windows.Media.Brush]::OpacityProperty, $fade)
  }
}
