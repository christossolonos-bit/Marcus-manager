# Widgets in the desktop theme (dot-sourced by desktop-theme.ps1, which has the drawing helpers): the assistant's own
# page, on the desktop. A chat with any agent (replies stream in and can be spoken), the agents live (who is thinking,
# working or replying, and on what), the PC (System) and the agents' thoughts. Drag a widget by its title bar; "—"
# folds it. Where they are is kept in -WidgetsFile. They talk to the server at -ServerUrl; network work runs in the
# background (a second PowerShell runspace) and hands lines to the window through a queue, so the window never waits.
$script:widgets = @{}
$script:widgetState = @{}
if ($WidgetsFile -and (Test-Path -LiteralPath $WidgetsFile)) {
  try { (Get-Content -LiteralPath $WidgetsFile -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $script:widgetState[$_.Name] = $_.Value } } catch { }
}
function Save-Widgets {
  if (-not $WidgetsFile) { return }
  $o = [ordered]@{}
  foreach ($key in $script:widgets.Keys) {
    $wd = $script:widgets[$key]
    $o[$key] = [ordered]@{ x = [Math]::Round([System.Windows.Controls.Canvas]::GetLeft($wd.Box) / $k); y = [Math]::Round([System.Windows.Controls.Canvas]::GetTop($wd.Box) / $k); folded = ($wd.Body.Visibility -ne 'Visible') }
  }
  if ($script:widgetState['voice'] -ne $null) { $o['voice'] = [bool]$script:widgetState['voice'] }
  try { $dir = Split-Path -Parent $WidgetsFile; if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }; ($o | ConvertTo-Json -Depth 4) | Set-Content -LiteralPath $WidgetsFile -Encoding UTF8 } catch { }
}
$dim = [System.Windows.Media.Color]::FromRgb(150, 200, 215)
$soft = [System.Windows.Media.Color]::FromRgb(190, 228, 238)

# (PowerShell names ignore case: $w would be the screen width $W, so the size is $boxW / $boxH)
function New-Widget([string]$key, [string]$titleText, [double]$x, [double]$y, [double]$boxW, [double]$boxH = 0) {
  $saved = $script:widgetState[$key]
  if ($saved -and $saved.x -ne $null) { $x = [double]$saved.x * $k; $y = [double]$saved.y * $k }
  $x = [Math]::Max(0, [Math]::Min($W - 120 * $k, $x)); $y = [Math]::Max(0, [Math]::Min($H - 60 * $k, $y))
  $b = New-Object System.Windows.Controls.Border
  $b.Width = $boxW; if ($boxH) { $b.Height = $boxH }
  $b.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(168, 2, 12, 20))
  $b.BorderBrush = Brush 150; $b.BorderThickness = New-Object System.Windows.Thickness 1.2
  $b.CornerRadius = New-Object System.Windows.CornerRadius (3 * $k)
  $b.Tag = 'widget'
  $dock = New-Object System.Windows.Controls.DockPanel
  $b.Child = $dock
  # the title bar: drag it to move the widget
  $head = New-Object System.Windows.Controls.DockPanel
  $head.Background = Relief 105 28
  $head.Cursor = [System.Windows.Input.Cursors]::SizeAll
  [System.Windows.Controls.DockPanel]::SetDock($head, 'Top')
  $right = New-Object System.Windows.Controls.StackPanel; $right.Orientation = 'Horizontal'
  [System.Windows.Controls.DockPanel]::SetDock($right, 'Right')
  [void]$head.Children.Add($right)
  $tt = Text $titleText.ToUpper() (16 * $k) $hot 'Bold'
  $tt.Margin = New-Object System.Windows.Thickness (16 * $k), (8 * $k), 0, (8 * $k)
  [void]$head.Children.Add($tt)
  [void]$dock.Children.Add($head)
  $body = New-Object System.Windows.Controls.DockPanel
  $body.Margin = New-Object System.Windows.Thickness (16 * $k), (10 * $k), (16 * $k), (14 * $k)
  [void]$dock.Children.Add($body)
  $wd = @{ Key = $key; Box = $b; Head = $head; Right = $right; Body = $body; Title = $tt; Height = $boxH }
  $head.Tag = $wd
  $head.Add_MouseLeftButtonDown({ param($s, $e)
    if ($e.OriginalSource -ne $s -and -not ($e.OriginalSource -is [System.Windows.Controls.TextBlock] -and $e.OriginalSource.Parent -eq $s)) { return }
    $p = $e.GetPosition($root); $bx = $s.Tag.Box
    $script:drag = @{ Box = $bx; dx = $p.X - [System.Windows.Controls.Canvas]::GetLeft($bx); dy = $p.Y - [System.Windows.Controls.Canvas]::GetTop($bx) }
    [void]$s.CaptureMouse(); $e.Handled = $true
  })
  $head.Add_MouseMove({ param($s, $e)
    if (-not $script:drag) { return }
    $p = $e.GetPosition($root)
    Place $script:drag.Box ([Math]::Max(0, [Math]::Min($W - 80 * $k, $p.X - $script:drag.dx))) ([Math]::Max(0, [Math]::Min($H - 40 * $k, $p.Y - $script:drag.dy)))
    if ($scene) { Sync-Slab $script:drag.Box }
  })
  $head.Add_MouseLeftButtonUp({ param($s, $e) if ($script:drag) { $script:drag = $null; $s.ReleaseMouseCapture(); Save-Widgets }; $e.Handled = $true })
  # fold / unfold
  $fold = New-HeadButton '—' 'Fold or unfold this widget'
  $fold.Tag = $wd
  $fold.Add_MouseLeftButtonUp({ param($s, $e)
    $e.Handled = $true; $wd2 = $s.Tag
    if ($wd2.Body.Visibility -eq 'Visible') { $wd2.Body.Visibility = 'Collapsed'; $wd2.Box.Height = [double]::NaN } else { $wd2.Body.Visibility = 'Visible'; if ($wd2.Height) { $wd2.Box.Height = $wd2.Height }; if ($scene) { $wd2.Box.UpdateLayout(); Fly-Rings $wd2.Box; Open-Slab $wd2.Box; $wd2.Body.BeginAnimation([System.Windows.UIElement]::OpacityProperty, (Anim 0 1 0.6 $false 0.15)) } }
    Save-Widgets
  })
  [void]$right.Children.Add($fold)
  if ($saved -and $saved.folded) { $body.Visibility = 'Collapsed'; $b.Height = [double]::NaN }
  Place $b $x $y
  [void]$root.Children.Add($b)
  if ($scene) { $b.BorderThickness = New-Object System.Windows.Thickness 0; $b.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(120, 2, 12, 20)); [void](Add-Slab $b $key) }
  $script:widgets[$key] = $wd
  $wd
}
function New-HeadButton([string]$label, [string]$tip) {
  $t = Text $label (15 * $k) $soft 'Bold'
  $t.IsHitTestVisible = $true; $t.Cursor = [System.Windows.Input.Cursors]::Hand; $t.ToolTip = $tip
  $t.Padding = New-Object System.Windows.Thickness (10 * $k), (6 * $k), (12 * $k), (6 * $k); $t.VerticalAlignment = 'Center'
  $t.Background = [System.Windows.Media.Brushes]::Transparent
  $t.Add_MouseEnter({ param($s) $s.Foreground = New-Object System.Windows.Media.SolidColorBrush $hot })
  $t.Add_MouseLeave({ param($s) $s.Foreground = New-Object System.Windows.Media.SolidColorBrush $soft })
  $t
}
function In-Widget($el) {
  while ($el) {
    if ($el -is [System.Windows.Controls.Border] -and $el.Tag -eq 'widget') { return $true }
    $el = if ($el -is [System.Windows.Media.Visual]) { [System.Windows.Media.VisualTreeHelper]::GetParent($el) } else { $el.Parent }
  }
  $false
}
function New-Button([string]$label, [string]$tip = '') {
  $b = New-Object System.Windows.Controls.Border
  $b.Padding = New-Object System.Windows.Thickness (12 * $k), (6 * $k), (12 * $k), (6 * $k)
  $b.BorderBrush = Brush 190; $b.BorderThickness = New-Object System.Windows.Thickness 1
  $b.CornerRadius = New-Object System.Windows.CornerRadius (3 * $k)
  $b.Background = Relief 100 22
  $b.Cursor = [System.Windows.Input.Cursors]::Hand; if ($tip) { $b.ToolTip = $tip }
  $t = Text $label (14 * $k) $white 'SemiBold'; $t.HorizontalAlignment = 'Center'; $b.Child = $t
  $b.Add_MouseEnter({ param($s) $s.BorderBrush = Brush 255 $hot; $s.Background = Relief 190 60 })
  $b.Add_MouseLeave({ param($s) $s.BorderBrush = Brush 190; $s.Background = Relief 100 22 })
  $b
}

# ---------- System (from info.json) ----------
$col2 = $W - 470 * $k
$wSys = New-Widget 'system' 'System' $col2 (70 * $k) (420 * $k)
$leftPanel = New-Object System.Windows.Controls.StackPanel
[void]$wSys.Body.Children.Add($leftPanel)
$rightPanel = $null
if (-not $ServerUrl) {
  $wAg = New-Widget 'agents' 'Agents' $col2 (340 * $k) (420 * $k)
  $rightPanel = New-Object System.Windows.Controls.StackPanel
  [void]$wAg.Body.Children.Add($rightPanel)
}

# ---------- talking to the server ----------
$q = New-Object 'System.Collections.Concurrent.ConcurrentQueue[string]'
$sync = [hashtable]::Synchronized(@{ stop = $false; events = $null })
$bgJobs = New-Object System.Collections.ArrayList
function Start-Background([string]$code, [object[]]$params) {
  $ps = [powershell]::Create()
  [void]$ps.AddScript($code)
  foreach ($p in $params) { [void]$ps.AddArgument($p) }
  $hnd = $ps.BeginInvoke()
  [void]$bgJobs.Add(@{ ps = $ps; h = $hnd })
}
function Http-Json([string]$method, [string]$path, $body = $null) {
  $req = [System.Net.HttpWebRequest]::Create("$ServerUrl$path")
  $req.Method = $method; $req.Timeout = 4000; $req.Proxy = $null
  if ($body -ne $null) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Compress -Depth 5))
    $req.ContentType = 'application/json'; $req.ContentLength = $bytes.Length
    $st = $req.GetRequestStream(); $st.Write($bytes, 0, $bytes.Length); $st.Close()
  }
  try { $resp = $req.GetResponse() } catch [System.Net.WebException] { $resp = $_.Exception.Response; if (-not $resp) { throw } }
  $sr = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
  $txt = $sr.ReadToEnd(); $sr.Close(); $resp.Close()
  if ($txt) { ($txt | ConvertFrom-Json) } else { $null }  # (in brackets: a list comes out item by item)
}
# the server's live events (who is working, thoughts, reminders), read in the background
$eventsCode = @'
param($url, $q, $sync)
while (-not $sync.stop) {
  try {
    $req = [System.Net.HttpWebRequest]::Create("$url/api/events?client=theme")
    $req.Timeout = 8000; $req.ReadWriteTimeout = 70000; $req.Proxy = $null
    $sync.events = $req
    $resp = $req.GetResponse()
    $sr = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
    $q.Enqueue('ev|{"type":"connected"}')
    while (-not $sync.stop -and ($line = $sr.ReadLine()) -ne $null) { if ($line.StartsWith('data: ')) { $q.Enqueue('ev|' + $line.Substring(6)) } }
    $sr.Close(); $resp.Close()
  } catch { }
  if ($sync.stop) { break }
  $q.Enqueue('ev|{"type":"disconnected"}')
  Start-Sleep -Seconds 3
}
'@
# one chat turn: the reply streams back line by line
$chatCode = @'
param($url, $json, $q, $tag, $state)
try {
  $req = [System.Net.HttpWebRequest]::Create("$url/api/chat")
  $req.Method = 'POST'; $req.ContentType = 'application/json'; $req.Timeout = 15000; $req.ReadWriteTimeout = 600000; $req.Proxy = $null
  $state.req = $req
  $bytes = [Text.Encoding]::UTF8.GetBytes($json); $req.ContentLength = $bytes.Length
  $st = $req.GetRequestStream(); $st.Write($bytes, 0, $bytes.Length); $st.Close()
  $resp = $req.GetResponse()
  $sr = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
  while (($line = $sr.ReadLine()) -ne $null) { if ($line.StartsWith('data: ')) { $q.Enqueue("chat|$tag|" + $line.Substring(6)) } }
  $sr.Close(); $resp.Close()
} catch {
  if (-not $state.stopped) { $q.Enqueue("chat|$tag|" + (@{ type = 'error'; message = $_.Exception.Message } | ConvertTo-Json -Compress)) }
}
$q.Enqueue("chat|$tag|{`"type`":`"end`"}")
'@

if ($ServerUrl) {
  # ---------- Agents, live ----------
  $wAgents = New-Widget 'agents' 'Agents · live' $col2 (330 * $k) (420 * $k)
  $agentRows = New-Object System.Windows.Controls.StackPanel
  [void]$wAgents.Body.Children.Add($agentRows)
  $connText = Text '' (12 * $k) $dim; $connText.VerticalAlignment = 'Center'; $connText.Margin = New-Object System.Windows.Thickness 0, 0, (6 * $k), 0
  [void]$wAgents.Right.Children.Insert(0, $connText)

  # ---------- Thoughts ----------
  $thH = [Math]::Max(200 * $k, [Math]::Min(330 * $k, $H - 700 * $k))
  $wThoughts = New-Widget 'thoughts' 'Thoughts' $col2 ($H - $thH - 70 * $k) (420 * $k) $thH
  $thScroll = New-Object System.Windows.Controls.ScrollViewer; $thScroll.VerticalScrollBarVisibility = 'Auto'
  $thList = New-Object System.Windows.Controls.StackPanel; $thScroll.Content = $thList
  [void]$wThoughts.Body.Children.Add($thScroll)

  # ---------- Chat ----------
  $chH = $H - 70 * $k - 70 * $k
  $wChat = New-Widget 'chat' 'Chat' (28 * $k) (70 * $k) (420 * $k) $chH
  $voiceBtn = New-HeadButton '🔊' 'Speak the replies (click to turn off)'
  if ($script:widgetState['voice'] -eq $false) { $voiceBtn.Text = '🔇'; $voiceBtn.ToolTip = 'Replies are not spoken (click to turn on)' }
  $script:widgetState['voice'] = ($voiceBtn.Text -eq '🔊')
  $voiceBtn.Add_MouseLeftButtonUp({ param($s, $e)
    $e.Handled = $true
    $on = -not [bool]$script:widgetState['voice']; $script:widgetState['voice'] = $on
    $s.Text = if ($on) { '🔊' } else { '🔇' }; $s.ToolTip = if ($on) { 'Speak the replies (click to turn off)' } else { 'Replies are not spoken (click to turn on)' }
    if (-not $on) { $player.Stop() }
    Save-Widgets
  })
  [void]$wChat.Right.Children.Insert(0, $voiceBtn)
  $tabs = New-Object System.Windows.Controls.WrapPanel
  $tabs.Margin = New-Object System.Windows.Thickness 0, 0, 0, (8 * $k)
  [System.Windows.Controls.DockPanel]::SetDock($tabs, 'Top'); [void]$wChat.Body.Children.Add($tabs)
  # the bottom: status line, the box to type in, Send
  $composer = New-Object System.Windows.Controls.DockPanel
  $composer.Margin = New-Object System.Windows.Thickness 0, (8 * $k), 0, 0
  [System.Windows.Controls.DockPanel]::SetDock($composer, 'Bottom')
  $chatStatus = Text '' (12.5 * $k) $dim; $chatStatus.Margin = New-Object System.Windows.Thickness 0, 0, 0, (6 * $k); $chatStatus.TextTrimming = 'CharacterEllipsis'
  [System.Windows.Controls.DockPanel]::SetDock($chatStatus, 'Top'); [void]$composer.Children.Add($chatStatus)
  $sendBtn = New-Button 'Send' 'Send (Enter). Shift+Enter: a new line'
  $sendBtn.Margin = New-Object System.Windows.Thickness (8 * $k), 0, 0, 0; $sendBtn.VerticalAlignment = 'Bottom'
  [System.Windows.Controls.DockPanel]::SetDock($sendBtn, 'Right'); [void]$composer.Children.Add($sendBtn)
  $inputBox = New-Object System.Windows.Controls.TextBox
  $inputBox.AcceptsReturn = $true; $inputBox.TextWrapping = 'Wrap'; $inputBox.MaxHeight = 140 * $k; $inputBox.MinHeight = 38 * $k
  $inputBox.VerticalScrollBarVisibility = 'Auto'
  $inputBox.FontFamily = New-Object System.Windows.Media.FontFamily 'Segoe UI, Segoe UI Emoji'; $inputBox.FontSize = 15 * $k
  $inputBox.Foreground = New-Object System.Windows.Media.SolidColorBrush $white; $inputBox.CaretBrush = Brush 255 $hot
  $inputBox.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(200, 1, 8, 14))
  $inputBox.BorderBrush = Brush 150; $inputBox.Padding = New-Object System.Windows.Thickness (8 * $k), (6 * $k), (8 * $k), (6 * $k)
  $inputBox.SelectionBrush = Brush 160
  [void]$composer.Children.Add($inputBox)
  [void]$wChat.Body.Children.Add($composer)
  $chatScroll = New-Object System.Windows.Controls.ScrollViewer; $chatScroll.VerticalScrollBarVisibility = 'Auto'; $chatScroll.HorizontalScrollBarVisibility = 'Disabled'
  $chatList = New-Object System.Windows.Controls.StackPanel
  $chatScroll.Content = $chatList
  [void]$wChat.Body.Children.Add($chatScroll)
  $player = New-Object System.Windows.Media.MediaPlayer
  $player.Add_MediaEnded({ End-Speaking }); $player.Add_MediaFailed({ End-Speaking })
  $micBtn = New-HeadButton '🎙' 'Talk to the team: the robot comes and listens'
  $micBtn.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; if ($script:mate -and -not $script:micOn) { Call-Mate }; if ($script:mate -and $script:mate.Here) { Switch-MateMic } else { [void](Set-ThemeMic (-not $script:micOn)) } })
  [void]$wChat.Right.Children.Insert(0, $micBtn)
}

$script:agentsList = @()
$script:chatAgent = 'main'
$script:live = @{}
$script:waiting = @()
$script:turn = $null      # the chat turn in progress: @{ tag; agentId; tb; text; state }
$script:connected = $false

# ---------- the microphone (the robot is its face: desktop-mate.ps1) ----------
$script:micOn = $false; $script:micReady = $false; $script:micMine = $false; $script:micAble = $false; $script:micHearing = $false
$script:micSpeaking = $false; $script:spokeAt = [DateTime]::MinValue; $script:lastSaid = ''; $script:heardNext = $null; $script:asking = $null; $script:micAfter = $null
function Set-ThemeMic([bool]$on) {
  try { $r = Http-Json 'POST' '/api/mic' @{ on = $on; by = 'robot' } } catch { return $false }
  if ($r) { On-Mic $r }
  if (-not $on) { $script:micAfter = $null; $script:heardNext = $null }
  $on -eq [bool]$r.on
}
function On-Mic($ev) {
  $script:micAble = [bool]$ev.available; $script:micOn = [bool]$ev.on; $script:micReady = [bool]$ev.ready; $script:micMine = $ev.on -and $ev.by -eq 'robot'
  if (-not $ev.on) { $script:micHearing = $false }
  if ($micBtn) { $micBtn.Foreground = New-Object System.Windows.Media.SolidColorBrush $(if ($ev.on) { [System.Windows.Media.Color]::FromRgb(90, 230, 150) } else { $soft }); $micBtn.ToolTip = $(if (-not $ev.available) { 'The PC microphone is off (PC_MIC)' } elseif ($ev.on) { 'Listening (click to stop)' } else { 'Talk to the team: the robot comes and listens' }) }
  if ($ev.error -and $ev.on) { Add-Note "🎙 $($ev.error)" }
}
# the speakers' own sound coming back: most of what was heard is in the reply just spoken
function Is-Echo([string]$text) {
  if (-not $script:micSpeaking -and ([DateTime]::Now - $script:spokeAt).TotalSeconds -gt 2.5) { return $false }
  $split = { param($s) @(($s.ToLower() -replace "[^\p{L}\p{N}' ]", ' ').Split(' ') | Where-Object { $_.Length -gt 1 }) }
  $heard = & $split $text; if (-not $heard.Count) { return $true }
  $said = & $split $script:lastSaid
  @($heard | Where-Object { $said -contains $_ }).Count / $heard.Count -ge 0.6
}
function On-Heard($ev) {
  if (-not $script:micMine -or (Is-Echo ([string]$ev.text))) { return }
  $script:micHearing = $false
  try { $r = Http-Json 'POST' '/api/mic/heard' @{ id = $ev.id; text = $ev.text; agentId = $script:chatAgent; asking = [bool]$script:asking } } catch { return }
  if (-not $r.ok) { return }                         # another page has it
  if ($script:micSpeaking) { $player.Stop(); $script:micSpeaking = $false; $script:spokeAt = [DateTime]::Now }
  if ($r.decision -and $script:asking) { Answer-Approval $script:asking $r.decision; return }
  if ($r.agentId) { Voice-To ([string]$r.agentId) ([string]$r.rest); return }
  if ($r.goodbye) { $script:micAfter = @{ action = 'end' } }
  Send-Heard ([string]$ev.text)
}
function Voice-To([string]$id, [string]$rest = '') {
  $from = Agent-Name $script:chatAgent
  if ($script:turn) { $script:heardNext = @{ id = $id; text = $rest; from = $from }; Stop-Chat; return }
  Select-ChatAgent $id $false; Add-Note "🎙 You're talking to $(Agent-Name $id) now."
  if ($script:mate) { Say-Mate (Agent-Name $id) 2 }
  if ($rest) { Send-Text $rest $true } else { Send-Text "(talking to $(Agent-Name $id) now)" $true $from }
}
function Send-Heard([string]$text) {
  if ($script:turn) { # while it works: a correction; while it only talks: the new message takes over
    if ($script:turn.agentId -eq $script:chatAgent -and $text -notmatch '^\W*(stop|cancel|stop it|stop that|never ?mind|forget it)\W*$') {
      try { $r = Http-Json 'POST' '/api/steer' @{ agentId = $script:chatAgent; text = $text }; if ($r.ok) { [void](Add-Bubble 'user' $text 'While it works'); return } } catch { }
      $script:heardNext = @{ id = $script:chatAgent; text = $text; from = '' }
    }
    Stop-Chat; return
  }
  Send-Text $text $true
}
# the reply has been said: now the mic goes off, or the talk passes to another agent, if that was asked
function End-Speaking {
  $script:micSpeaking = $false; $script:spokeAt = [DateTime]::Now
  if ($script:turn) { return }
  $a = $script:micAfter; $script:micAfter = $null
  if (-not $a -or -not $script:micMine) { return }
  if ($a.action -eq 'end') { [void](Set-ThemeMic $false); Add-Note '🎙 Mic off. Click the robot when you want to talk again.'; if ($script:mate) { Say-Mate 'Bye!' 1.6 } } elseif ($a.agentId) { Voice-To $a.agentId }
}
function Answer-Approval($tg, [string]$decision) {
  $script:asking = $null
  try { [void](Http-Json 'POST' "/api/approvals/$($tg.id)" @{ decision = $decision }) } catch { }
  $tg.row.Children.Clear(); [void]$tg.row.Children.Add((Text $(if ($decision -eq 'deny') { '✕ Denied' } else { '✓ Allowed' }) (13 * $k) $hot 'Bold'))
}

function Clean-Text([string]$s) {
  # replies are written for the page (Markdown): shown here as plain text
  $s = $s -replace '\*\*([^*]+)\*\*', '$1' -replace '(?m)^#{1,6}\s*', '' -replace '`([^`]+)`', '$1' -replace '\[([^\]]+)\]\((https?://[^)]+)\)', '$1 ($2)' -replace '(?m)^\s*[-*]\s+', '• '
  $s.Trim()
}
function Add-Bubble([string]$role, [string]$text, [string]$label = '') {
  $b = New-Object System.Windows.Controls.Border
  $b.CornerRadius = New-Object System.Windows.CornerRadius (6 * $k)
  $b.Padding = New-Object System.Windows.Thickness (12 * $k), (8 * $k), (12 * $k), (9 * $k)
  $b.Margin = New-Object System.Windows.Thickness 0, (4 * $k), 0, (4 * $k)
  $b.MaxWidth = 340 * $k
  $sp = New-Object System.Windows.Controls.StackPanel
  if ($label) { $l = Text $label (11.5 * $k) $hot 'Bold'; $l.Margin = New-Object System.Windows.Thickness 0, 0, 0, (3 * $k); [void]$sp.Children.Add($l) }
  $t = New-Object System.Windows.Controls.TextBlock
  $t.Text = $text; $t.TextWrapping = 'Wrap'; $t.FontSize = 14.5 * $k
  $t.FontFamily = New-Object System.Windows.Media.FontFamily 'Segoe UI, Segoe UI Emoji'
  $t.Foreground = New-Object System.Windows.Media.SolidColorBrush $white
  [void]$sp.Children.Add($t)
  $b.Child = $sp
  if ($role -eq 'user') {
    $b.HorizontalAlignment = 'Right'; $b.Background = New-Object System.Windows.Media.SolidColorBrush (Col 70); $b.BorderBrush = Brush 160; $b.BorderThickness = New-Object System.Windows.Thickness 1
  } else {
    $b.HorizontalAlignment = 'Left'; $b.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(200, 6, 22, 34)); $b.BorderBrush = Brush 70; $b.BorderThickness = New-Object System.Windows.Thickness 1
  }
  [void]$chatList.Children.Add($b)
  while ($chatList.Children.Count -gt 80) { $chatList.Children.RemoveAt(0) }
  $chatScroll.ScrollToEnd()
  $t
}
function Add-Note([string]$text, $color = $null) {
  $t = Text $text (12.5 * $k) $(if ($color) { $color } else { $dim })
  $t.TextWrapping = 'Wrap'; $t.Margin = New-Object System.Windows.Thickness (2 * $k), (2 * $k), 0, (2 * $k)
  [void]$chatList.Children.Add($t); $chatScroll.ScrollToEnd()
}
function Agent-Name([string]$id) { $a = $script:agentsList | Where-Object id -eq $id | Select-Object -First 1; if ($a) { $a.name } else { $id } }

function Show-Tabs {
  $tabs.Children.Clear()
  foreach ($a in $script:agentsList) {
    $b = New-Object System.Windows.Controls.Border
    $b.Padding = New-Object System.Windows.Thickness (10 * $k), (4 * $k), (10 * $k), (4 * $k)
    $b.Margin = New-Object System.Windows.Thickness 0, 0, (6 * $k), (4 * $k)
    $b.CornerRadius = New-Object System.Windows.CornerRadius (12 * $k); $b.BorderThickness = New-Object System.Windows.Thickness 1
    $sel = $a.id -eq $script:chatAgent
    $b.BorderBrush = if ($sel) { Brush 255 $hot } else { Brush 110 }
    $b.Background = New-Object System.Windows.Media.SolidColorBrush $(if ($sel) { Col 90 } else { Col 20 })
    $b.Cursor = [System.Windows.Input.Cursors]::Hand; $b.Tag = $a.id; $b.ToolTip = "Talk to $($a.name)"
    $t = Text "$($a.icon) $($a.name)" (13.5 * $k) $white $(if ($sel) { 'Bold' } else { 'Normal' }); $t.FontFamily = New-Object System.Windows.Media.FontFamily 'Segoe UI, Segoe UI Emoji'
    $b.Child = $t
    $b.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; Select-ChatAgent $s.Tag })
    [void]$tabs.Children.Add($b)
  }
}
function Select-ChatAgent([string]$id, [bool]$type = $true) {
  $script:chatAgent = $id
  Show-Tabs
  Load-History
  Update-ChatStatus
  if ($type) { [void]$inputBox.Focus() }
}
function Load-History {
  $chatList.Children.Clear()
  try {
    $hist = @(Http-Json 'GET' "/api/agents/$($script:chatAgent)/history")
    foreach ($m in @($hist | Select-Object -Last 24)) {
      if (-not $m.content) { continue }
      $label = if ($m.from) { [string]$m.from } elseif ($m.routine) { "Routine · $($m.routine)" } elseif ($m.reminder) { 'Reminder' } else { '' }
      [void](Add-Bubble $m.role (Clean-Text ([string]$m.content)) $label)
    }
    if (-not $hist.Count) { Add-Note "Say hello to $(Agent-Name $script:chatAgent)." }
  } catch { Add-Note "Couldn't load the conversation: $($_.Exception.Message)" }
  # a reply still being written for this agent continues below
  if ($script:turn -and $script:turn.agentId -eq $script:chatAgent) { $script:turn.tb = Add-Bubble 'assistant' $script:turn.text }
}
function Update-ChatStatus {
  if (-not $chatStatus) { return }
  $l = $script:live[$script:chatAgent]
  $busy = $script:turn -and $script:turn.agentId -eq $script:chatAgent
  $chatStatus.Text = if (-not $script:connected) { "Can't reach Marcus's server at the moment. Retrying…" } elseif ($l) { "$(Agent-Name $script:chatAgent): $($l.text)…" } elseif ($busy) { 'Sending…' } else { "Talking to $(Agent-Name $script:chatAgent). Enter sends, Shift+Enter is a new line." }
  ($sendBtn.Child).Text = if ($busy) { 'Stop' } else { 'Send' }
  $sendBtn.ToolTip = if ($busy) { 'Stop this reply' } else { 'Send (Enter). Shift+Enter: a new line' }
}
function Send-Chat {
  $text = $inputBox.Text.Trim()
  if ($script:turn -and $script:turn.agentId -eq $script:chatAgent) {
    if (-not $text) { Stop-Chat; return }
    # while it works: a correction, added before its next step
    try { $r = Http-Json 'POST' '/api/steer' @{ agentId = $script:chatAgent; text = $text }; if ($r.ok) { [void](Add-Bubble 'user' $text 'While it works'); $inputBox.Text = '' } else { Add-Note 'It is just finishing. Send that again in a moment.' } } catch { Add-Note 'It is just finishing. Send that again in a moment.' }
    return
  }
  if (-not $text) { return }
  if ($script:turn) { Add-Note "$(Agent-Name $script:turn.agentId) is still replying in the other chat. Wait a moment, or stop it there."; return }
  $inputBox.Text = ''
  Send-Text $text
}
# $heard: said through the microphone (the answer is always spoken then); $from: who passed the talk on
function Send-Text([string]$text, [bool]$heard = $false, [string]$from = '') {
  # the hint ("Say hello…") goes once there is a conversation
  if ($chatList.Children.Count -eq 1 -and $chatList.Children[0] -is [System.Windows.Controls.TextBlock]) { $chatList.Children.Clear() }
  if (-not $from) { [void](Add-Bubble 'user' $text) }
  $tag = [Guid]::NewGuid().ToString('N').Substring(0, 8)
  $state = [hashtable]::Synchronized(@{ req = $null; stopped = $false })
  $script:turn = @{ tag = $tag; agentId = $script:chatAgent; tb = $null; text = ''; state = $state; heard = $heard }
  $say = @{ agentId = $script:chatAgent; text = $text; voice = $heard -or [bool]$script:widgetState['voice'] }; if ($heard) { $say.heard = $true }; if ($from) { $say.handover = $from }
  $json = $say | ConvertTo-Json -Compress
  Start-Background $chatCode @($ServerUrl, $json, $q, $tag, $state)
  Update-ChatStatus
}
function Stop-Chat {
  if (-not $script:turn) { return }
  $script:turn.state.stopped = $true
  try { $script:turn.state.req.Abort() } catch { }
  $player.Stop(); $script:micSpeaking = $false; $script:spokeAt = [DateTime]::Now; $script:asking = $null
}
function Add-Approval($ev) {
  $b = New-Object System.Windows.Controls.Border
  $b.CornerRadius = New-Object System.Windows.CornerRadius (6 * $k); $b.BorderBrush = Brush 255 ([System.Windows.Media.Color]::FromRgb(255, 190, 70)); $b.BorderThickness = New-Object System.Windows.Thickness 1.5
  $b.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(210, 30, 22, 6)); $b.Padding = New-Object System.Windows.Thickness (12 * $k), (9 * $k), (12 * $k), (10 * $k)
  $b.Margin = New-Object System.Windows.Thickness 0, (4 * $k), 0, (4 * $k)
  $sp = New-Object System.Windows.Controls.StackPanel; $b.Child = $sp
  $t = Text "$($ev.icon) $($ev.name) asks: $($ev.summary)" (14 * $k) $white 'SemiBold'; $t.TextWrapping = 'Wrap'; [void]$sp.Children.Add($t)
  if ($ev.detail) { $d = Text ([string]$ev.detail) (12.5 * $k) $soft; $d.TextWrapping = 'Wrap'; $d.Margin = New-Object System.Windows.Thickness 0, (4 * $k), 0, 0; [void]$sp.Children.Add($d) }
  if ($ev.check) {
    # Laya's second opinion
    $lc = if ($ev.check.verdict -eq 'off-task') { [System.Windows.Media.Color]::FromRgb(255, 190, 110) } elseif ($ev.check.verdict -eq 'fits') { [System.Windows.Media.Color]::FromRgb(140, 225, 180) } else { $dim }
    $lt = Text ([string]$ev.check.text) (12.5 * $k) $lc $(if ($ev.check.verdict -eq 'off-task') { 'Bold' } else { 'Normal' }); $lt.TextWrapping = 'Wrap'; $lt.Margin = New-Object System.Windows.Thickness 0, (6 * $k), 0, 0; [void]$sp.Children.Add($lt)
  }
  $row = New-Object System.Windows.Controls.WrapPanel; $row.Margin = New-Object System.Windows.Thickness 0, (8 * $k), 0, 0
  $choices = @(@('once', 'Allow once')); if ($ev.canAlways) { $choices += , @('always', 'Always allow') }; $choices += , @('deny', 'Deny')
  foreach ($c in $choices) {
    $bt = New-Button $c[1]; $bt.Margin = New-Object System.Windows.Thickness 0, 0, (8 * $k), 0
    $bt.Tag = @{ id = $ev.id; decision = $c[0]; row = $row; label = $c[1] }
    $bt.Add_MouseLeftButtonUp({ param($s, $e)
      $e.Handled = $true; $tg = $s.Tag; $script:asking = $null
      try { [void](Http-Json 'POST' "/api/approvals/$($tg.id)" @{ decision = $tg.decision }) } catch { }
      $tg.row.Children.Clear(); [void]$tg.row.Children.Add((Text $(if ($tg.decision -eq 'deny') { '✕ Denied' } else { "✓ $($tg.label)" }) (13 * $k) $hot 'Bold'))
    })
    [void]$row.Children.Add($bt)
  }
  [void]$sp.Children.Add($row)
  $script:asking = @{ id = $ev.id; row = $row }
  if ($script:micOn -and $script:mate) { Say-Mate 'Yes or no?' 6 }
  [void]$chatList.Children.Add($b); $chatScroll.ScrollToEnd()
}
function On-Chat([string]$tag, $ev) {
  $tn = $script:turn
  if (-not $tn -or $tn.tag -ne $tag) { return }
  $here = $tn.agentId -eq $script:chatAgent
  switch ([string]$ev.type) {
    'delta' {
      $tn.text += [string]$ev.text; $script:lastSaid = $tn.text
      if ($here) { if (-not $tn.tb) { $tn.tb = Add-Bubble 'assistant' '' }; $tn.tb.Text = $tn.text; $chatScroll.ScrollToEnd() }
    }
    'note' { if ($here) { Add-Note ([string]$ev.text) } }
    'asking' { if ($here) { Add-Note "$($ev.icon) Asking $($ev.name)…" } }
    'buttons' { if ($here) { Add-Note "📋 $($ev.title): $(@($ev.items).Count) buttons, numbered on your screen." } }
    'approval' { if ($here) { Add-Approval $ev } }
    'audio' { if (($tn.heard -or $script:widgetState['voice']) -and $ev.url) { try { $player.Open([Uri]("$ServerUrl$($ev.url)")); $player.Play(); $script:micSpeaking = $true } catch { } } }
    'voice' { if ($tn.heard) { $script:micAfter = @{ action = [string]$ev.action; agentId = [string]$ev.agentId } } } # the agent ends the talk, or passes it on
    'say' { if ($script:mate -and $tn.heard) { Say-Mate ([string]$ev.text) 2.5 } }
    'error' { if ($here) { Add-Note "⚠️ $($ev.message)" ([System.Windows.Media.Color]::FromRgb(255, 130, 120)) } }
    'end' {
      if ($tn.tb -and $here) { $tn.tb.Text = Clean-Text $tn.text }
      if ($tn.state.stopped -and $here) { Add-Note 'Stopped.' }
      $script:turn = $null; $script:asking = $null; $script:lastSaid = $tn.text
      Update-ChatStatus
      $nx = $script:heardNext; $script:heardNext = $null
      if ($nx -and $script:micOn) { if ($nx.id -ne $script:chatAgent) { Voice-To $nx.id $nx.text } else { Send-Text $nx.text $true } }
      elseif (-not $script:micSpeaking) { End-Speaking }
    }
  }
}

# ---------- the agents, live ----------
$stateLook = @{
  ready     = @{ word = 'Ready';    color = [System.Windows.Media.Color]::FromRgb(90, 220, 150) }
  thinking  = @{ word = 'Thinking'; color = [System.Windows.Media.Color]::FromRgb(255, 196, 80) }
  working   = @{ word = 'Working';  color = $hot }
  replying  = @{ word = 'Replying'; color = [System.Windows.Media.Color]::FromRgb(200, 150, 255) }
  waiting   = @{ word = 'Waiting';  color = [System.Windows.Media.Color]::FromRgb(150, 160, 170) }
}
function Since([string]$iso) {
  try { $s = [int]([DateTime]::UtcNow - [DateTime]::Parse($iso).ToUniversalTime()).TotalSeconds } catch { return '' }
  if ($s -lt 60) { "${s}s" } elseif ($s -lt 3600) { "$([int]($s / 60))m" } else { "$([int]($s / 3600))h" }
}
function Show-Agents {
  if (-not $agentRows) { return }
  $agentRows.Children.Clear()
  foreach ($a in $script:agentsList) {
    $l = $script:live[$a.id]
    $st = if ($l) { [string]$l.state } elseif ($script:waiting -contains $a.id) { 'waiting' } else { 'ready' }
    if (-not $stateLook.ContainsKey($st)) { $st = 'working' }
    $look = $stateLook[$st]
    $row = New-Object System.Windows.Controls.Border
    $row.Padding = New-Object System.Windows.Thickness (6 * $k), (5 * $k), (6 * $k), (6 * $k); $row.Margin = New-Object System.Windows.Thickness 0, (2 * $k), 0, (2 * $k)
    $row.CornerRadius = New-Object System.Windows.CornerRadius (4 * $k); $row.Cursor = [System.Windows.Input.Cursors]::Hand; $row.Tag = $a.id
    $row.Background = if ($st -ne 'ready') { New-Object System.Windows.Media.SolidColorBrush (Col 28) } else { [System.Windows.Media.Brushes]::Transparent }
    $row.ToolTip = "Talk to $($a.name)"
    $g = New-Object System.Windows.Controls.DockPanel
    $dot = New-Object System.Windows.Shapes.Ellipse; $dot.Width = 11 * $k; $dot.Height = 11 * $k; $dot.Fill = New-Object System.Windows.Media.SolidColorBrush $look.color
    $dot.VerticalAlignment = 'Top'; $dot.Margin = New-Object System.Windows.Thickness 0, (6 * $k), (10 * $k), 0
    $fx = New-Object System.Windows.Media.Effects.DropShadowEffect; $fx.Color = $look.color; $fx.BlurRadius = 10; $fx.ShadowDepth = 0; $dot.Effect = $fx
    if ($st -ne 'ready') { $pa = Anim 1 0.25 0.7 $true; $pa.AutoReverse = $true; $dot.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $pa) }
    [System.Windows.Controls.DockPanel]::SetDock($dot, 'Left'); [void]$g.Children.Add($dot)
    $word = Text $look.word (14 * $k) $look.color 'Bold'; $word.VerticalAlignment = 'Top'
    [System.Windows.Controls.DockPanel]::SetDock($word, 'Right'); [void]$g.Children.Add($word)
    $sp = New-Object System.Windows.Controls.StackPanel
    $n = Text "$($a.icon) $($a.name)" (16 * $k) $white 'SemiBold'; $n.FontFamily = New-Object System.Windows.Media.FontFamily 'Bahnschrift, Segoe UI, Segoe UI Emoji'
    [void]$sp.Children.Add($n)
    $what = if ($l) { "$($l.text)$(if ($l.from) { " · for $($l.from)" }) · $(Since $l.since)" } elseif ($st -eq 'waiting') { 'Waiting for a turn (3 work at once)' } else { '' }
    if ($what) { $wt = Text $what (12.5 * $k) $soft; $wt.TextWrapping = 'Wrap'; [void]$sp.Children.Add($wt) }
    [void]$g.Children.Add($sp)
    $row.Child = $g
    $row.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; if ($chatList) { Select-ChatAgent $s.Tag } })
    [void]$agentRows.Children.Add($row)
  }
  # the core breathes faster while anyone works
  $busy = $script:live.Count -gt 0
  if ($busy -ne $script:coreBusy) {
    $script:coreBusy = $busy
    if ($reactor) { Set-ReactorBusy $busy }
    if ($scene) { Tell-Mate $(if ($busy) { 'busy' } else { 'ready' }) }
    $ba2 = if ($busy) { Anim 0.9 1.12 0.8 $true } else { Anim 0.94 1.06 2.6 $true }; $ba2.AutoReverse = $true
    $breath.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $ba2); $breath.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $ba2)
  }
}
$script:coreBusy = $false

function Add-Thought($t, [bool]$top = $true) {
  $sp = New-Object System.Windows.Controls.StackPanel; $sp.Margin = New-Object System.Windows.Thickness 0, 0, 0, (10 * $k)
  $who = "$($t.icon) $($t.name)$(if ($t.to) { " → $($t.to)" })"
  $hd = Text "$who · $(Since ([string]$t.at)) ago" (12 * $k) $hot 'Bold'; $hd.FontFamily = New-Object System.Windows.Media.FontFamily 'Segoe UI, Segoe UI Emoji'
  [void]$sp.Children.Add($hd)
  $txt = Clean-Text ([string]$t.text); if ($txt.Length -gt 260) { $txt = $txt.Substring(0, 257) + '…' }
  $b = Text $txt (13 * $k) $soft; $b.TextWrapping = 'Wrap'; [void]$sp.Children.Add($b)
  if ($top) { $thList.Children.Insert(0, $sp) } else { [void]$thList.Children.Add($sp) }
  while ($thList.Children.Count -gt 12) { $thList.Children.RemoveAt($thList.Children.Count - 1) }
}
function Load-Thoughts {
  try {
    $r = Http-Json 'GET' '/api/thoughts'
    $thList.Children.Clear()
    foreach ($t in @($r.thoughts | Select-Object -First 10)) { Add-Thought $t $false }
    if (-not $thList.Children.Count) { $x = Text 'Nothing yet. When the agents think something over, it shows here.' (13 * $k) $dim; $x.TextWrapping = 'Wrap'; [void]$thList.Children.Add($x) }
  } catch { }
}
function Load-Agents {
  try { $script:agentsList = @(Http-Json 'GET' '/api/agents') } catch { return }
  if (-not ($script:agentsList | Where-Object id -eq $script:chatAgent)) { $script:chatAgent = 'main' }
  Show-Agents
  if ($tabs) { Show-Tabs }
}

function On-Event($ev) {
  switch ([string]$ev.type) {
    'connected' {
      $script:connected = $true; $connText.Text = '● live'; $connText.Foreground = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromRgb(90, 220, 150))
      $script:live = @{}; Load-Agents
      if (-not $script:historyLoaded) { $script:historyLoaded = $true; Load-History; Load-Thoughts }
      Update-ChatStatus
    }
    'disconnected' { $script:connected = $false; $connText.Text = '○ offline'; $connText.Foreground = New-Object System.Windows.Media.SolidColorBrush $dim; Update-ChatStatus }
    'live' {
      if ($ev.state -eq 'ready') { $script:live.Remove([string]$ev.agentId) } else { $script:live[[string]$ev.agentId] = $ev }
      Show-Agents; Update-ChatStatus
      # a reply finished somewhere else (the page, the microphone, Discord): show the conversation as it is now
      if ($ev.state -eq 'ready' -and [string]$ev.agentId -eq $script:chatAgent -and -not ($script:turn -and $script:turn.agentId -eq $script:chatAgent)) { Load-History }
    }
    'mic' { On-Mic $ev; if ($ev.on -and $script:mate -and -not $script:mate.Here) { Call-Mate } } # he comes when the microphone goes on
    'mic-speaking' { $script:micHearing = [bool]$ev.on -and $script:micOn }
    'heard' { On-Heard $ev }
    'robot' { if ($scene) { Order-Mate $ev } else { [void](Http-Json 'POST' '/api/robot/there' @{ id = $ev.id }) } }
    'team' { $script:waiting = @($ev.waiting); Show-Agents }
    'agents' { Load-Agents }
    'thought' { if ($thList.Children.Count -and $thList.Children[0] -is [System.Windows.Controls.TextBlock]) { $thList.Children.Clear() }; Add-Thought $ev $true }
    { $_ -in 'reminder', 'speakup', 'routine' } {
      if ($ev.agentId -eq $script:chatAgent -or ($script:chatAgent -eq 'main' -and $ev.type -ne 'routine')) {
        $label = switch ([string]$ev.type) { 'reminder' { '⏰ Reminder' } 'routine' { "Routine · $($ev.title)" } default { "$($ev.icon) $($ev.name)" } }
        [void](Add-Bubble 'assistant' (Clean-Text ([string]$ev.text)) $label)
      }
    }
  }
}

# every 100 ms: what the background brought in
$pump = New-Object System.Windows.Threading.DispatcherTimer
$pump.Interval = [TimeSpan]::FromMilliseconds(100)
$pump.Add_Tick({
  $line = $null; $n = 0
  while ($n -lt 300 -and $q.TryDequeue([ref]$line)) {
    $n++
    try {
      if ($line.StartsWith('ev|')) { On-Event ($line.Substring(3) | ConvertFrom-Json) }
      elseif ($line.StartsWith('chat|')) { $tag = $line.Substring(5, 8); On-Chat $tag ($line.Substring(14) | ConvertFrom-Json) }
    } catch { }
  }
})

function Start-Widgets {
  if (-not $ServerUrl) { return }
  $sendBtn.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; Send-Chat })
  $inputBox.Add_PreviewKeyDown({ param($s, $e)
    if ($e.Key -eq 'Return' -and -not ([System.Windows.Input.Keyboard]::Modifiers -band [System.Windows.Input.ModifierKeys]::Shift)) { $e.Handled = $true; Send-Chat }
    elseif ($e.Key -eq 'Escape') { $e.Handled = $true; if ($script:turn) { Stop-Chat } }
  })
  Add-Note 'Connecting to Marcus…'
  $pump.Start()
  Start-Background $eventsCode @($ServerUrl, $q, $sync)
}
function Update-Widgets {
  # the "· 12s" times
  if ($script:live.Count) { Show-Agents }
}
function Stop-Widgets {
  $sync.stop = $true
  try { $sync.events.Abort() } catch { }
  if ($script:turn) { Stop-Chat }
  try { $player.Close() } catch { }
  foreach ($j in $bgJobs) { try { $j.ps.Stop(); $j.ps.Dispose() } catch { } }
}
