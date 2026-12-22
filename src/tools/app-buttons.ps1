# App buttons: reads an app's buttons from Windows (UI Automation, the list screen readers use) and presses them with
# Windows' own actions (Invoke, Select, Toggle, Expand) and fills boxes (Value). No mouse, no keyboard, no screenshots.
# Adapted from OpenSteward (https://github.com/seed0001/jarvis-fast, MIT License, (c) 2026 seed0001 and the
# OpenSteward contributors). Changes for Marcus: password boxes are marked and never filled.
# src/tools/apps.js runs this once and talks to it one JSON line at a time:
#   {"id":1,"op":"windows"}                                   visible top windows: title, process, pid, hwnd
#   {"id":2,"op":"list","hwnd":123,"max":150}                 that window's buttons, numbered from 1 (kept for press)
#   {"id":3,"op":"press","n":4}                               press button 4 of the last list
#   {"id":4,"op":"fill","n":7,"text":"hello"}                 put text in box 7 of the last list
#   {"id":7,"op":"apps"}                                   the names in the Start menu
#   {"id":6,"op":"close","hwnd":123}                        ask that window to close (the app may ask to save first)
#   {"id":8,"op":"show","hwnd":123}                         bring that window to the front
#   {"id":5,"op":"open","target":"Discord"}                   start a program, file, link or Start-menu app
# Every answer: {"id":..,"ok":true,...} or {"id":..,"ok":false,"error":"..."}.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
# real screen pixels on every monitor (the screen helper draws the button numbers in the same pixels)
. (Join-Path $PSScriptRoot 'native.ps1')
Use-NativeCalls -Name 'kids' -Namespace 'Kids' -Class 'Win' -Members 'public delegate bool CB(System.IntPtr h, System.IntPtr l); [DllImport("user32.dll")] public static extern bool EnumChildWindows(System.IntPtr p, CB cb, System.IntPtr l); [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);'
Use-NativeCalls -Name 'dpi' -Namespace 'Dpi' -Class 'Aware' -Members '[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v); [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
try { if (-not [Dpi.Aware]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))) { [void][Dpi.Aware]::SetProcessDPIAware() } } catch { [void][Dpi.Aware]::SetProcessDPIAware() }

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$kinds = @{
  $CT::Button = 'button'; $CT::SplitButton = 'button'; $CT::MenuItem = 'menu item'; $CT::ListItem = 'list item'
  $CT::TabItem = 'tab'; $CT::CheckBox = 'checkbox'; $CT::RadioButton = 'option'; $CT::Hyperlink = 'link'
  $CT::ComboBox = 'dropdown'; $CT::Edit = 'box'; $CT::TreeItem = 'tree item'; $CT::DataItem = 'item'
}
$conds = foreach ($t in $kinds.Keys) { New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $t) }
$wanted = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)),
  (New-Object System.Windows.Automation.OrCondition([System.Windows.Automation.Condition[]]$conds)))

$cr = New-Object System.Windows.Automation.CacheRequest
foreach ($p in @($AE::NameProperty, $AE::ControlTypeProperty, $AE::BoundingRectangleProperty, $AE::AutomationIdProperty,
    $AE::IsEnabledProperty, $AE::HelpTextProperty, $AE::IsInvokePatternAvailableProperty, $AE::IsSelectionItemPatternAvailableProperty,
    $AE::IsTogglePatternAvailableProperty, $AE::IsExpandCollapsePatternAvailableProperty, $AE::IsValuePatternAvailableProperty,
    $AE::IsPasswordProperty)) { $cr.Add($p) }
$cr.AutomationElementMode = [System.Windows.Automation.AutomationElementMode]::Full

$last = @()   # the elements of the last list, by number - 1

function Out-Line($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 6)); [Console]::Out.Flush() }

function Get-Windows {
  $procs = @{}; Get-Process | ForEach-Object { $procs[$_.Id] = $_.ProcessName }
  $kids = $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($w in $kids) {
    try {
      $c = $w.Current
      if (-not $c.Name -or $c.IsOffscreen) { continue }
      [pscustomobject]@{ title = $c.Name; process = $procs[$c.ProcessId]; pid = $c.ProcessId; hwnd = $c.NativeWindowHandle }
    } catch { }
  }
}

# Some apps (File Explorer, WhatsApp and other WinUI / WebView2 apps) don't pass their content up to the top window:
# it is only found by asking their child windows. Those are asked too when the top window shows almost nothing.
function Find-In($hwnd, $cond, $few) {
  $root = $AE::FromHandle([IntPtr][long]$hwnd)
  # a minimized window shows nothing (all of it counts as off screen): bring it back first (a window command, not input)
  $wp = $null
  if ($root.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$wp) -and $wp.Current.WindowVisualState -eq 'Minimized') {
    $wp.SetWindowVisualState('Normal'); Start-Sleep -Milliseconds 500
  }
  $act = $cr.Activate()
  try {
    $found = @($root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond))
    if ($found.Count -ge $few) { return $found }
    # the same item can come back through a child window under another id: also match it by name and place
    $seen = @{}; foreach ($e in $found) { $seen[($e.GetRuntimeId() -join '.')] = 1; $seen["$($e.Cached.Name)|$($e.Cached.BoundingRectangle)"] = 1 }
    $kids = New-Object System.Collections.ArrayList
    [void][Kids.Win]::EnumChildWindows([IntPtr][long]$hwnd, { param($h, $l) [void]$kids.Add($h); $true }, [IntPtr]::Zero)
    foreach ($h in $kids) {
      try { $more = $AE::FromHandle($h).FindAll([System.Windows.Automation.TreeScope]::Subtree, $cond) } catch { continue }
      foreach ($e in $more) {
        $k = $e.GetRuntimeId() -join '.'; $k2 = "$($e.Cached.Name)|$($e.Cached.BoundingRectangle)"
        if (-not $seen[$k] -and -not $seen[$k2]) { $seen[$k] = 1; $seen[$k2] = 1; $found += $e }
      }
    }
    return $found
  } finally { $act.Dispose() }
}

function Get-Buttons($hwnd, $max) {
  $found = Find-In $hwnd $wanted 15
  $script:last = @()
  $out = @()
  foreach ($e in $found) {
    if ($out.Count -ge $max) { break }
    $r = $e.Cached.BoundingRectangle
    if ($r.IsEmpty -or $r.Width -lt 2 -or $r.Height -lt 2) { continue }
    $name = $e.Cached.Name; if (-not $name) { $name = $e.Cached.HelpText }
    $can = @()
    if ($e.GetCachedPropertyValue($AE::IsInvokePatternAvailableProperty)) { $can += 'press' }
    if ($e.GetCachedPropertyValue($AE::IsSelectionItemPatternAvailableProperty)) { $can += 'select' }
    if ($e.GetCachedPropertyValue($AE::IsTogglePatternAvailableProperty)) { $can += 'toggle' }
    if ($e.GetCachedPropertyValue($AE::IsExpandCollapsePatternAvailableProperty)) { $can += 'expand' }
    if ($e.GetCachedPropertyValue($AE::IsValuePatternAvailableProperty)) { $can += 'fill' }
    $script:last += $e
    $out += [pscustomobject]@{
      n = $script:last.Count; name = [string]$name; kind = $kinds[$e.Cached.ControlType]; aid = [string]$e.Cached.AutomationId
      enabled = [bool]$e.Cached.IsEnabled; can = $can; secret = [bool]$e.GetCachedPropertyValue($AE::IsPasswordProperty); box = @([int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height)
    }
  }
  $out
}

# The text a window shows (labels, headings, a calculator's display, messages): names of its text parts, in order.
$textCond = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)),
  (New-Object System.Windows.Automation.OrCondition([System.Windows.Automation.Condition[]]@(
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Text)),
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Document)),
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Header)),
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::StatusBar))))))
function Get-Texts($hwnd, $max) {
  $found = Find-In $hwnd $textCond 5
  $out = @()
  foreach ($e in $found) {
    if ($out.Count -ge $max) { break }
    $name = [string]$e.Cached.Name
    if ($name.Trim()) { $out += $name.Trim() }
  }
  $out
}

function Get-Last($n) {
  if ($n -lt 1 -or $n -gt $script:last.Count) { throw "there is no button $n in the last list (list the buttons again)" }
  $script:last[$n - 1]
}

function Invoke-Press($n) {
  $e = Get-Last $n
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return 'pressed' }
  if ($e.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); return 'selected' }
  if ($e.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle(); return "switched $($p.Current.ToggleState)".ToLower() }
  if ($e.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) {
    if ($p.Current.ExpandCollapseState -eq 'Expanded') { $p.Collapse(); return 'closed' } else { $p.Expand(); return 'opened' }
  }
  throw "Windows has no way to press that one without the mouse"
}

function Set-Fill($n, $text) {
  $e = Get-Last $n
  $p = $null
  if ($e.Current.IsPassword) { throw 'that is a password box: Chris types passwords himself' }
  if (-not $e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { throw "that one isn't a box Windows lets me type into" }
  if ($p.Current.IsReadOnly) { throw 'that box is read-only' }
  $p.SetValue([string]$text)
  'filled'
}

function Close-Window($hwnd) { # the same as its own X: an app with unsaved work asks first
  $e = $AE::FromHandle([IntPtr][long]$hwnd); $p = $null
  if (-not $e.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$p)) { throw "Windows can't close that one this way" }
  $p.Close(); 'closed'
}

# Brings a window to the front with window commands only (no mouse or keyboard). Windows may refuse to change the front
# window for a helper in the background; folding it away and back always works, so that is the second try.
Use-NativeCalls -Name 'front' -Namespace 'Front' -Class 'Win' -Members '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();'
function Show-Window($hwnd) {
  $h = [IntPtr][long]$hwnd; $e = $AE::FromHandle($h); $p = $null
  if ([Front.Win]::GetForegroundWindow() -eq $h) { return 'in front' }
  $can = $e.TryGetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern, [ref]$p)
  if ($can -and $p.Current.WindowVisualState -eq 'Minimized') { $p.SetWindowVisualState('Normal'); Start-Sleep -Milliseconds 250 }
  try { $e.SetFocus() } catch { }
  Start-Sleep -Milliseconds 200
  if ([Front.Win]::GetForegroundWindow() -eq $h) { return 'in front' }
  if ($can -and $p.Current.CanMinimize) {
    $was = $p.Current.WindowVisualState; $p.SetWindowVisualState('Minimized'); Start-Sleep -Milliseconds 200; $p.SetWindowVisualState($was); Start-Sleep -Milliseconds 300
  }
  $(if ([Front.Win]::GetForegroundWindow() -eq $h) { 'in front' } else { 'behind' })
}

function Start-Target($target) {
  $t = [string]$target
  if ($t -match '^[a-z][a-z0-9+.-]*:' -or (Test-Path -LiteralPath $t)) { Start-Process $t; return $t }
  $app = Get-StartApps | Where-Object { $_.Name -eq $t } | Select-Object -First 1
  if (-not $app) { $app = Get-StartApps | Where-Object { $_.Name -like "*$t*" } | Sort-Object { $_.Name.Length } | Select-Object -First 1 }
  if ($app) { Start-Process "shell:AppsFolder\$($app.AppID)"; return $app.Name }
  $cmd = Get-Command $t -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd) { Start-Process $cmd.Source; return $cmd.Name }
  throw "no program, file, link or Start-menu app called `"$t`""
}

Out-Line @{ event = 'ready' }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $m = $line | ConvertFrom-Json
    $id = $m.id
    switch ($m.op) {
      'windows' { Out-Line @{ id = $id; ok = $true; windows = @(Get-Windows) } }
      'list' { $max = if ($m.max) { [int]$m.max } else { 150 }; Out-Line @{ id = $id; ok = $true; buttons = @(Get-Buttons $m.hwnd $max) } }
      'texts' { $max = if ($m.max) { [int]$m.max } else { 200 }; Out-Line @{ id = $id; ok = $true; texts = @(Get-Texts $m.hwnd $max) } }
      'press' { Out-Line @{ id = $id; ok = $true; how = (Invoke-Press ([int]$m.n)) } }
      'fill' { Out-Line @{ id = $id; ok = $true; how = (Set-Fill ([int]$m.n) $m.text) } }
      'apps' { Out-Line @{ id = $id; ok = $true; names = @(Get-StartApps | ForEach-Object { [string]$_.Name }) } }
      'show' { Out-Line @{ id = $id; ok = $true; how = (Show-Window $m.hwnd) } }
      'close' { Out-Line @{ id = $id; ok = $true; how = (Close-Window $m.hwnd) } }
      'open' { Out-Line @{ id = $id; ok = $true; opened = (Start-Target $m.target) } }
      default { throw "unknown op $($m.op)" }
    }
  } catch {
    Out-Line @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
}
