# The wake word: when Chris has been away from the mouse and keyboard for a while (so the screens may have gone to
# standby), listens with Windows' own offline speech recognizer (no audio leaves the PC) for "Marcus, wake up",
# "Hey Marcus" or "Marcus, I'm back", and then nudges the mouse by one pixel and back, which turns the screens on
# again exactly as they were. While Chris is using the PC it doesn't listen at all.
# Prints: ready | woke <confidence> <phrase> | error <text>
param(
  [string]$Names = 'Marcus',      # the main agent's name(s), separated by |
  [int]$IdleSec = 60,             # listen only after this many seconds without mouse or keyboard
  [double]$MinConfidence = 0.72,  # how sure the recognizer must be
  [string]$WaveFile = '',         # tests: recognise this WAV file once instead of the microphone
  [int]$ParentPid = 0             # Marcus's server: this helper stops when it stops
)
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Speech
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class WakeNative {
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public MOUSEINPUT mi; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);
  public static uint IdleSeconds() {
    var i = new LASTINPUTINFO(); i.cbSize = (uint)Marshal.SizeOf(i);
    if (!GetLastInputInfo(ref i)) return 0;
    return ((uint)Environment.TickCount - i.dwTime) / 1000;
  }
  public static void WakeScreens() {
    SetThreadExecutionState(0x00000002); // ES_DISPLAY_REQUIRED: the screens on, once
    var a = new INPUT[2];
    a[0].type = 0; a[0].mi.dx = 1;  a[0].mi.dwFlags = 0x0001; // MOUSEEVENTF_MOVE, one pixel
    a[1].type = 0; a[1].mi.dx = -1; a[1].mi.dwFlags = 0x0001; // and back
    SendInput(2, a, Marshal.SizeOf(typeof(INPUT)));
  }
}
'@

  $culture = New-Object System.Globalization.CultureInfo('en-US')
  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($culture)
  # [hey | hello | wake up] Marcus [wake up | I'm back | are you there]: only phrases with the name count
  $nameChoices = New-Object System.Speech.Recognition.Choices
  foreach ($n in ($Names -split '\|' | Where-Object { $_.Trim() })) { $nameChoices.Add($n.Trim()) }
  $before = New-Object System.Speech.Recognition.Choices; foreach ($w in 'hey', 'hello', 'wake up', 'okay') { $before.Add($w) }
  $after = New-Object System.Speech.Recognition.Choices; foreach ($w in 'wake up', "I'm back", 'I am back', 'are you there', 'wake the screens', 'turn the screens on') { $after.Add($w) }
  $gb = New-Object System.Speech.Recognition.GrammarBuilder; $gb.Culture = $culture
  $gb.Append($before.ToGrammarBuilder(), 0, 1)
  $gb.Append($nameChoices)
  $gb.Append($after.ToGrammarBuilder(), 0, 1)
  $wake = New-Object System.Speech.Recognition.Grammar($gb); $wake.Name = 'wake'
  $engine.LoadGrammar($wake)
  # wait a moment after the name, so "Marcus... wake up" with a pause is heard as one phrase
  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(700)
  $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1200)

  # The recognizer throws out phrases it isn't sure of; the best of those is kept too, because a name with a
  # second part ("Marcus... wake up") is hard to say by accident even when it scores lower.
  $st = @{ rej = $null }
  $engine.add_SpeechRecognitionRejected({ param($s, $a) $best = $a.Result.Alternates | Select-Object -First 1; if ($best -and $best.Text) { $st.rej = $best } })
  $nameOnly = '^(' + (($Names -split '\|' | Where-Object { $_.Trim() } | ForEach-Object { [regex]::Escape($_.Trim()) }) -join '|') + ')$'
  # returns the phrase that counts, or $null
  $listen = {
    param($timeout)
    $st.rej = $null
    $r = if ($timeout) { $engine.Recognize($timeout) } else { $engine.Recognize() }
    foreach ($c in @(@{ r = $r; sure = $true }, @{ r = $st.rej; sure = $false })) {
      $x = $c.r
      if (-not $x -or -not $x.Text) { continue }
      $alone = $x.Text -match $nameOnly
      $need = if ($alone) { $MinConfidence } elseif ($c.sure) { 0.5 } else { 0.45 }
      if ($alone -and -not $c.sure) { continue } # the name on its own only when the recognizer is sure
      if ($x.Confidence -ge $need) { return $x }
    }
    return $null
  }

  if ($WaveFile) {
    $engine.SetInputToWaveFile($WaveFile)
    $w = & $listen $null
    if ($w) { "woke $([math]::Round($w.Confidence, 2)) $($w.Text)" }
    elseif ($st.rej) { "heard (not enough) $([math]::Round($st.rej.Confidence, 2)) $($st.rej.Text)" }
    else { 'heard nothing' }
    exit 0
  }

  $engine.SetInputToDefaultAudioDevice()
  'ready'
  [Console]::Out.Flush()
  $listening = $false
  while ($true) {
    if ($ParentPid -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { exit 0 }
    $idle = [WakeNative]::IdleSeconds()
    if ($idle -ge $IdleSec) {
      if (-not $listening) { $listening = $true }
      # short listens, so a move of the mouse stops the listening within a few seconds
      try { $w = & $listen ([TimeSpan]::FromSeconds(4)) } catch { $w = $null; Start-Sleep -Seconds 2 }
      if ($w) {
        [WakeNative]::WakeScreens()
        "woke $([math]::Round($w.Confidence, 2)) $($w.Text)"
        [Console]::Out.Flush()
        Start-Sleep -Seconds 5
      }
    } else {
      $listening = $false
      Start-Sleep -Milliseconds ([math]::Min(5000, [math]::Max(500, ($IdleSec - $idle) * 1000)))
    }
  }
} catch {
  "error $($_.Exception.Message)"
  exit 1
}
