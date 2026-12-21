# The HUD wallpaper: while the assistant runs, the desktop shows a holographic "AI online" screen (an original design:
# glowing rings, the assistant's name, live panels for the PC and the agents). Chris's own wallpaper comes back when
# the assistant stops, however it stops (a small watcher waits for it). src/tools/wallpaper.js runs this:
#   wallpaper.ps1 apply   <info.json> <state.json> <out.png>   draw the HUD and put it up (Chris's own is saved first)
#   wallpaper.ps1 restore <state.json>                          put Chris's own wallpaper back
#   wallpaper.ps1 watch   <pid> <state.json>                    restore when that process (the server) ends
#   wallpaper.ps1 draw    <info.json> <out.png> [w] [h]          only draw (for testing)
param([string]$op, [string]$a1, [string]$a2, [string]$a3, [int]$w = 0, [int]$h = 0)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'native.ps1')
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
$cs = @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Text;

public static class Hud {

  static Color A(int a, Color c) { return Color.FromArgb(Math.Max(0, Math.Min(255, a)), c); }
  static Font F(float px, FontStyle st) {
    foreach (var name in new[] { "Bahnschrift", "Segoe UI" }) {
      var f = new Font(name, px, st, GraphicsUnit.Pixel); if (f.Name == name) return f; f.Dispose();
    }
    return new Font(FontFamily.GenericSansSerif, px, st, GraphicsUnit.Pixel);
  }
  static void Spaced(Graphics g, string s, Font f, Brush b, float cx, float y, float spacing) {
    float total = 0; var sizes = new float[s.Length];
    for (int i = 0; i < s.Length; i++) { sizes[i] = g.MeasureString(s[i].ToString(), f, PointF.Empty, StringFormat.GenericTypographic).Width; total += sizes[i] + (i < s.Length - 1 ? spacing : 0); }
    float x = cx - total / 2;
    for (int i = 0; i < s.Length; i++) { g.DrawString(s[i].ToString(), f, b, x, y, StringFormat.GenericTypographic); x += sizes[i] + spacing; }
  }

  // title, subtitle, accent "#rrggbb", seed (turns the rings a little each time), left/right panels: title + rows "label|value|pct"
  public static void Draw(string file, int W, int H, string title, string subtitle, string accentHex, int seed, string[] leftRows, string leftTitle, string[] rightRows, string rightTitle, string footer, string[] icons) {
    Color ac = ColorTranslator.FromHtml(accentHex);
    Color hot = Color.FromArgb(Math.Min(255, ac.R + 120), Math.Min(255, ac.G + 60), Math.Min(255, ac.B + 30));
    float k = H / 1080f;
    using (var bmp = new Bitmap(W, H))
    using (var g = Graphics.FromImage(bmp)) {
      g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
      // deep space background, lighter in the middle
      using (var path = new GraphicsPath()) {
        path.AddEllipse(-W * 0.25f, -H * 0.35f, W * 1.5f, H * 1.7f);
        using (var pg = new PathGradientBrush(path) { CenterColor = Color.FromArgb(255, 6, 26, 40), SurroundColors = new[] { Color.FromArgb(255, 1, 5, 10) } })
          g.FillRectangle(pg, 0, 0, W, H);
      }
      // a fine grid, fading towards the edges
      float cell = 44 * k; float cx = W / 2f, cy = H * 0.46f;
      for (float x = cx % cell; x < W; x += cell) using (var p = new Pen(A((int)(26 - 20 * Math.Abs(x - cx) / W), ac), 1)) g.DrawLine(p, x, 0, x, H);
      for (float y = cy % cell; y < H; y += cell) using (var p = new Pen(A((int)(26 - 20 * Math.Abs(y - cy) / H), ac), 1)) g.DrawLine(p, 0, y, W, y);

      float R = 300 * k;
      // the theme's 3D reactor, from the picture it saved of itself (none yet: the flat rings below)
      string reactor = System.IO.Path.Combine(System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(file)), "reactor-" + accentHex.TrimStart('#').ToLower() + ".png");
      bool solid = System.IO.File.Exists(reactor);
      if (solid) {
        cy = H * 0.47f; float hr = R * 1.55f;
        using (var path = new GraphicsPath()) {
          path.AddEllipse(cx - hr, cy - hr, 2 * hr, 2 * hr);
          using (var pg = new PathGradientBrush(path) { CenterColor = A(110, ac), SurroundColors = new[] { A(0, ac) }, FocusScales = new PointF(0.4f, 0.4f) }) g.FillPath(pg, path);
        }
        using (var p = new Pen(A(60, ac), 1f * k)) foreach (float r in new[] { R * 1.06f, R * 1.22f, R * 1.30f }) g.DrawEllipse(p, cx - r, cy - r, 2 * r, 2 * r);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic; float rw = 2 * R * 0.88f * 1.12f;
        using (var img = Image.FromFile(reactor)) g.DrawImage(img, cx - rw / 2, cy - rw / 2, rw, rw);
      }
      if (!solid) {
      // the core: a soft glow
      for (int i = 14; i > 0; i--) {
        float r = R * 0.34f * i / 14f;
        using (var b = new SolidBrush(A((int)(10 + 4 * (14 - i)), ac))) g.FillEllipse(b, cx - r, cy - r, 2 * r, 2 * r);
      }
      using (var b = new SolidBrush(A(230, hot))) { float r = 26 * k; g.FillEllipse(b, cx - r, cy - r, 2 * r, 2 * r); }
      using (var b = new SolidBrush(Color.FromArgb(250, 235, 252, 255))) { float r = 12 * k; g.FillEllipse(b, cx - r, cy - r, 2 * r, 2 * r); }

      var rnd = new Random(seed);
      // rings, each with its own pattern
      Action<float, float, int> ring = (r, wdt, a) => { using (var p = new Pen(A(a, ac), wdt)) g.DrawEllipse(p, cx - r, cy - r, 2 * r, 2 * r); };
      ring(R * 1.00f, 1.2f * k, 120); ring(R * 1.06f, 0.8f * k, 60); ring(R * 0.62f, 1.0f * k, 110); ring(R * 0.36f, 1.4f * k, 160);
      // tick marks round the outer ring
      for (int d = 0; d < 360; d += 3) {
        double t = d * Math.PI / 180; float len = (d % 30 == 0 ? 18 : d % 15 == 0 ? 11 : 6) * k;
        using (var p = new Pen(A(d % 30 == 0 ? 220 : 110, ac), d % 30 == 0 ? 2f * k : 1f * k))
          g.DrawLine(p, cx + (float)Math.Cos(t) * (R * 0.94f), cy + (float)Math.Sin(t) * (R * 0.94f), cx + (float)Math.Cos(t) * (R * 0.94f - len), cy + (float)Math.Sin(t) * (R * 0.94f - len));
      }
      // bright arcs, turned a little on every refresh
      Action<float, float, float, float, int> arc = (r, wdt, start, sweep, a) => { using (var p = new Pen(A(a, ac), wdt) { StartCap = LineCap.Flat, EndCap = LineCap.Flat }) g.DrawArc(p, cx - r, cy - r, 2 * r, 2 * r, start, sweep); };
      float rot = rnd.Next(360);
      for (int i = 0; i < 3; i++) arc(R * 0.82f, 10 * k, rot + i * 120, 70, 150);
      for (int i = 0; i < 3; i++) arc(R * 0.82f, 3 * k, rot + i * 120 + 78, 26, 220);
      float rot2 = rnd.Next(360);
      for (int i = 0; i < 8; i++) arc(R * 0.50f, 16 * k, rot2 + i * 45, 30, 90 + (i % 2) * 60);
      for (int i = 0; i < 24; i++) arc(R * 0.44f, 4 * k, i * 15 + rot, 9, 200);
      arc(R * 1.13f, 2.5f * k, rot2 + 200, 110, 200); arc(R * 1.13f, 2.5f * k, rot2 + 20, 40, 140);
      arc(R * 1.22f, 1.2f * k, rot + 90, 150, 90);
      // small markers on the outer ring
      for (int i = 0; i < 4; i++) {
        double t = (rot + 45 + i * 90) * Math.PI / 180; float r = R * 1.13f;
        float x = cx + (float)Math.Cos(t) * r, y = cy + (float)Math.Sin(t) * r, s = 7 * k;
        using (var b = new SolidBrush(A(240, hot))) g.FillPolygon(b, new[] { new PointF(x, y - s), new PointF(x + s, y), new PointF(x, y + s), new PointF(x - s, y) });
      }

      }

      // the name and its line
      using (var big = F(86 * k, FontStyle.Bold))
      using (var sub = F(22 * k, FontStyle.Regular))
      using (var white = new SolidBrush(Color.FromArgb(245, 225, 250, 255)))
      using (var soft = new SolidBrush(A(210, ac))) {
        float ty = cy + R * 1.30f;
        using (var glow = new SolidBrush(A(40, ac))) for (int i = 1; i <= 3; i++) Spaced(g, title.ToUpper(), big, glow, cx + i, ty + i, 22 * k);
        Spaced(g, title.ToUpper(), big, white, cx, ty, 22 * k);
        Spaced(g, subtitle.ToUpper(), sub, soft, cx, ty + 104 * k, 6 * k);
      }

      // panels: a frame with cut corners, a title, and rows with bars
      Action<float, float, string, string[]> panel = (px, py, ttl, rows) => {
        float pw = 400 * k, rowH = 46 * k, ph = 64 * k + rows.Length * rowH;
        float c = 18 * k;
        var pts = new[] { new PointF(px + c, py), new PointF(px + pw, py), new PointF(px + pw, py + ph - c), new PointF(px + pw - c, py + ph), new PointF(px, py + ph), new PointF(px, py + c) };
        using (var b = new SolidBrush(Color.FromArgb(150, 2, 12, 20))) g.FillPolygon(b, pts);
        using (var p = new Pen(A(150, ac), 1.3f * k)) g.DrawPolygon(p, pts);
        using (var p = new Pen(A(255, hot), 3 * k)) { g.DrawLine(p, px + c, py, px + c + 70 * k, py); g.DrawLine(p, px + pw - c - 70 * k, py + ph, px + pw - c, py + ph); }
        using (var tf = F(19 * k, FontStyle.Bold)) using (var tb = new SolidBrush(A(255, hot))) g.DrawString(ttl.ToUpper(), tf, tb, px + 26 * k, py + 16 * k);
        using (var lf = F(17 * k, FontStyle.Regular)) using (var vf = F(17 * k, FontStyle.Bold))
        using (var lb = new SolidBrush(Color.FromArgb(220, 170, 215, 228))) using (var vb = new SolidBrush(Color.FromArgb(250, 230, 250, 255))) {
          for (int i = 0; i < rows.Length; i++) {
            var parts = rows[i].Split('|');
            float ry = py + 54 * k + i * rowH;
            g.DrawString(parts[0], lf, lb, px + 26 * k, ry);
            string val = parts.Length > 1 ? parts[1] : "";
            var vs = g.MeasureString(val, vf);
            g.DrawString(val, vf, vb, px + pw - 24 * k - vs.Width, ry);
            float pct; if (parts.Length > 2 && float.TryParse(parts[2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out pct)) {
              float bx = px + 26 * k, bw = pw - 50 * k, by = ry + 26 * k, bh = 5 * k;
              using (var bb = new SolidBrush(A(45, ac))) g.FillRectangle(bb, bx, by, bw, bh);
              Color fill = pct >= 90 ? Color.FromArgb(255, 255, 90, 90) : pct >= 75 ? Color.FromArgb(255, 255, 190, 70) : ac;
              using (var fb = new SolidBrush(A(230, fill))) g.FillRectangle(fb, bx, by, bw * Math.Max(0, Math.Min(100, pct)) / 100f, bh);
            }
          }
        }
      };
      float side = W - 400 * k - 70 * k;
      if (leftRows.Length > 0) panel(side, 90 * k, leftTitle, leftRows);
      if (rightRows.Length > 0) panel(side, 90 * k + (64 * k + leftRows.Length * 46 * k) + 34 * k, rightTitle, rightRows);

      // the desktop's own icons sit on top of the wallpaper: each gets a glowing frame behind it, lined up exactly
      foreach (var ic in icons) {
        var v = ic.Split('|'); if (v.Length < 5) continue;
        float x, y, iw, ih;
        if (!float.TryParse(v[1], out x) || !float.TryParse(v[2], out y) || !float.TryParse(v[3], out iw) || !float.TryParse(v[4], out ih)) continue;
        if (iw < 8 || ih < 8 || x > W || y > H) continue;
        float pad = 3 * k, c = Math.Min(iw, ih) * 0.18f;
        float l = x + pad, t = y + pad, r = x + iw - pad, b = y + ih - pad;
        var pts = new[] { new PointF(l + c, t), new PointF(r - c, t), new PointF(r, t + c), new PointF(r, b - c), new PointF(r - c, b), new PointF(l + c, b), new PointF(l, b - c), new PointF(l, t + c) };
        using (var glow = new Pen(A(28, ac), 7 * k)) g.DrawPolygon(glow, pts);
        using (var fill = new LinearGradientBrush(new PointF(l, t), new PointF(l, b), A(40, ac), Color.FromArgb(90, 2, 12, 20))) g.FillPolygon(fill, pts);
        using (var edge = new Pen(A(170, ac), 1.2f * k)) g.DrawPolygon(edge, pts);
        using (var tip = new Pen(A(255, hot), 2.2f * k)) { g.DrawLine(tip, l + c, t, l + c + (r - l) * 0.3f, t); g.DrawLine(tip, r - c - (r - l) * 0.3f, b, r - c, b); }
      }

      // corner brackets and the footer
      using (var p = new Pen(A(160, ac), 2 * k)) {
        float m = 28 * k, L = 60 * k;
        if (icons.Length == 0) g.DrawLines(p, new[] { new PointF(m, m + L), new PointF(m, m), new PointF(m + L, m) });
        g.DrawLines(p, new[] { new PointF(W - m - L, m), new PointF(W - m, m), new PointF(W - m, m + L) });
        if (icons.Length == 0) g.DrawLines(p, new[] { new PointF(m, H - m - L), new PointF(m, H - m), new PointF(m + L, H - m) });
        g.DrawLines(p, new[] { new PointF(W - m - L, H - m), new PointF(W - m, H - m), new PointF(W - m, H - m - L) });
      }
      using (var ff = F(15 * k, FontStyle.Regular)) using (var fb = new SolidBrush(A(150, ac))) {
        var fs = g.MeasureString(footer, ff);
        float below = 90 * k + (leftRows.Length > 0 ? 64 * k + leftRows.Length * 46 * k + 34 * k : 0) + (rightRows.Length > 0 ? 64 * k + rightRows.Length * 46 * k : 0) + 18 * k;
        g.DrawString(footer, ff, fb, W - 70 * k - fs.Width, below);
      }
      bmp.Save(file, System.Drawing.Imaging.ImageFormat.Png);
    }
  }
}
'@
Use-Native -Name 'hud' -Type 'Hud' -Source $cs -References System.Drawing, System.Windows.Forms
# Windows' own calls (kept apart from the drawing code): real screen pixels, and reading / setting the wallpaper
Use-NativeCalls -Name 'wallcalls' -Namespace 'Wall' -Class 'Win' -Members @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SystemParametersInfo(int action, int param, System.Text.StringBuilder v, int flags);
[DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SystemParametersInfoW")] public static extern bool SetParam(int action, int param, string v, int flags);
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(System.IntPtr v);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern System.IntPtr FindWindowEx(System.IntPtr p, System.IntPtr a, string c, string t);
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int cmd);
'@
try { if (-not [Wall.Win]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))) { [void][Wall.Win]::SetProcessDPIAware() } } catch { [void][Wall.Win]::SetProcessDPIAware() }
function Get-Current { $sb = New-Object System.Text.StringBuilder 1024; [void][Wall.Win]::SystemParametersInfo(0x73, $sb.Capacity, $sb, 0); $sb.ToString() }
function Set-Wall($path) { [void][Wall.Win]::SetParam(20, 0, [string]$path, 3) }

function Read-Info($file) {
  $i = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
  $i
}
function Draw-Hud($info, $out, $W, $H) {
  if (-not $W -or -not $H) { $s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $W = $s.Width; $H = $s.Height }
  [Hud]::Draw($out, $W, $H, [string]$info.title, [string]$info.subtitle, [string]$info.accent, [int]$info.seed,
    [string[]]@($info.left.rows), [string]$info.left.title, [string[]]@($info.right.rows), [string]$info.right.title, [string]$info.footer, [string[]]@(Get-DesktopIcons))
}
# Where the desktop's icons are, asked from Explorer itself (its folder view, the documented way desktop organisers
# use; nothing is moved): "|x|y|w|h" in the main screen's pixels.
$cs = @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
[ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IServiceProvider2 { [PreserveSig] int QueryService(ref Guid sid, ref Guid iid, out IntPtr obj); }
[ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IShellBrowser2 {
  void GetWindow(out IntPtr h); void ContextSensitiveHelp(int f);
  void InsertMenusSB(IntPtr a, IntPtr b); void SetMenuSB(IntPtr a, IntPtr b, IntPtr c); void RemoveMenusSB(IntPtr a);
  void SetStatusTextSB(IntPtr a); void EnableModelessSB(int a); void TranslateAcceleratorSB(IntPtr a, short b);
  void BrowseObject(IntPtr a, uint b); void GetViewStateStream(uint a, out IntPtr b); void GetControlWindow(uint a, out IntPtr b);
  void SendControlMsg(uint a, uint b, IntPtr c, IntPtr d, out IntPtr e);
  [PreserveSig] int QueryActiveShellView(out IntPtr view);
}
[StructLayout(LayoutKind.Sequential)] public struct PT { public int X, Y; }
[ComImport, Guid("CDE725B0-CCC9-4519-917E-325D72FAB4CE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IFolderView2 {
  void GetCurrentViewMode(out uint m); void SetCurrentViewMode(uint m); void GetFolder(ref Guid iid, out IntPtr p);
  [PreserveSig] int Item(int i, out IntPtr pidl); [PreserveSig] int ItemCount(uint flags, out int n); void Items(uint f, ref Guid iid, out IntPtr p);
  void GetSelectionMarkedItem(out int i); void GetFocusedItem(out int i);
  [PreserveSig] int GetItemPosition(IntPtr pidl, out PT pt); [PreserveSig] int GetSpacing(ref PT pt);
}
public static class DeskIcons {
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref PT p);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  // icon boxes in screen pixels: "x|y|w|h"
  public static List<string> Boxes(object desktopDispatch) {
    var outList = new List<string>();
    var sp = (IServiceProvider2)desktopDispatch;
    Guid sid = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"), iid = typeof(IShellBrowser2).GUID;
    IntPtr pb; if (sp.QueryService(ref sid, ref iid, out pb) != 0) return outList;
    var browser = (IShellBrowser2)Marshal.GetObjectForIUnknown(pb); Marshal.Release(pb);
    IntPtr pv; if (browser.QueryActiveShellView(out pv) != 0) return outList;
    var view = (IFolderView2)Marshal.GetObjectForIUnknown(pv); Marshal.Release(pv);
    IntPtr hwnd; browser.GetWindow(out hwnd);
    PT spacing = new PT(); view.GetSpacing(ref spacing);
    // item positions are in the icon list's own coordinates: its top-left on the screen is found from a known point
    int n; view.ItemCount(2, out n);
    PT origin = new PT { X = 0, Y = 0 }; ScreenToClient(hwnd, ref origin); // client coords of screen (0,0)
    for (int i = 0; i < n; i++) {
      IntPtr pidl; if (view.Item(i, out pidl) != 0) continue;
      PT p; int hr = view.GetItemPosition(pidl, out p); Marshal.FreeCoTaskMem(pidl);
      if (hr != 0) continue;
      outList.Add((p.X - origin.X) + "|" + (p.Y - origin.Y) + "|" + spacing.X + "|" + spacing.Y);
    }
    return outList;
  }
}
'@
Use-Native -Name 'deskicons' -Type 'DeskIcons' -Source $cs
function Get-DesktopIcons {
  try {
    $scr = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $h = 0
    $desk = (New-Object -ComObject Shell.Application).Windows().FindWindowSW(0, $null, 8, [ref]$h, 1)
    if (-not $desk) { return @() }
    foreach ($b in [DeskIcons]::Boxes($desk)) {
      $v = $b.Split('|') | ForEach-Object { [int]$_ }
      if ($v[0] -lt $scr.X -or $v[1] -lt $scr.Y -or $v[0] + $v[2] -gt $scr.Right -or $v[1] + $v[3] -gt $scr.Bottom) { continue }
      '|{0}|{1}|{2}|{3}' -f ($v[0] - $scr.X), ($v[1] - $scr.Y), $v[2], $v[3]
    }
  } catch { @() }
}
$desk = 'HKCU:\Control Panel\Desktop'
# the desktop icons (the animated theme hides them while it runs)
function Show-DesktopIcons {
  $n = [NullString]::Value
  foreach ($top in @('Progman', 'WorkerW')) {
    $w = [IntPtr]::Zero
    do {
      $w = [Wall.Win]::FindWindowEx([IntPtr]::Zero, $w, $top, $n)
      if ($w -ne [IntPtr]::Zero) {
        $def = [Wall.Win]::FindWindowEx($w, [IntPtr]::Zero, 'SHELLDLL_DefView', $n)
        if ($def -ne [IntPtr]::Zero) { $lv = [Wall.Win]::FindWindowEx($def, [IntPtr]::Zero, 'SysListView32', $n); if ($lv -ne [IntPtr]::Zero) { [void][Wall.Win]::ShowWindow($lv, 5); return } }
      }
    } while ($w -ne [IntPtr]::Zero)
  }
}
function Restore-Own($stateFile) {
  Show-DesktopIcons
  if (-not (Test-Path -LiteralPath $stateFile)) { return 'nothing to restore' }
  $st = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
  # the copy made before the HUD went up: Windows keeps the current wallpaper as one file (TranscodedWallpaper) and
  # overwrites it with the HUD, so the original path may no longer hold Chris's picture
  $img = if ($st.copy -and (Test-Path -LiteralPath $st.copy)) { $st.copy } elseif ($st.path -and (Test-Path -LiteralPath $st.path) -and $st.path -notlike '*TranscodedWallpaper*') { $st.path } else { '' }
  if ($null -ne $st.style) { Set-ItemProperty $desk -Name WallpaperStyle -Value ([string]$st.style) }
  if ($null -ne $st.tile) { Set-ItemProperty $desk -Name TileWallpaper -Value ([string]$st.tile) }
  Set-Wall ($img)
  Remove-Item -LiteralPath $stateFile -Force
  Remove-Item -LiteralPath (Join-Path (Split-Path $stateFile) 'hud-is-up') -Force -ErrorAction SilentlyContinue
  "restored $img"
}

switch ($op) {
  'draw' { Draw-Hud (Read-Info $a1) $a2 $w $h; "drew $a2" }
  'apply' {
    $info = Read-Info $a1; $stateFile = $a2; $out = $a3
    $flag = Join-Path (Split-Path $stateFile) 'hud-is-up'
    if (-not (Test-Path -LiteralPath $stateFile)) {
      # Chris's own wallpaper, kept (with a copy, in case the original file goes away) until it is put back.
      # If the HUD is still up from last time (the PC was switched off before it was put back), the current
      # wallpaper is the HUD: the copy made then is his, so it is kept.
      $cur = (Get-Current)
      $copy = Get-ChildItem -LiteralPath (Split-Path $stateFile) -Filter 'your-own-wallpaper.*' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
      if (-not (Test-Path -LiteralPath $flag) -and $cur -and (Test-Path -LiteralPath $cur) -and $cur -notlike '*hud-wallpaper*') {
        $ext = [IO.Path]::GetExtension($cur); if (-not $ext) { $ext = '.jpg' } # TranscodedWallpaper has none (it's a JPEG)
        if ($copy) { Remove-Item -LiteralPath $copy -Force }
        $copy = Join-Path (Split-Path $stateFile) ('your-own-wallpaper' + $ext)
        Copy-Item -LiteralPath $cur -Destination $copy -Force
      }
      if (-not $copy) { $copy = '' }
      $p = Get-ItemProperty $desk
      @{ path = $cur; copy = $copy; style = $p.WallpaperStyle; tile = $p.TileWallpaper; at = (Get-Date).ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8
    }
    Draw-Hud $info $out 0 0
    Set-ItemProperty $desk -Name WallpaperStyle -Value '10'   # fill
    Set-ItemProperty $desk -Name TileWallpaper -Value '0'
    Set-Wall ($out)
    Set-Content -LiteralPath $flag -Value (Get-Date).ToString('o')
    "applied $out"
  }
  'restore' { Restore-Own $a1 }
  'watch' {
    $pid0 = [int]$a1
    while (Get-Process -Id $pid0 -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 3 }
    Restore-Own $a2 | Out-Null
  }
  default { throw "unknown op $op" }
}
