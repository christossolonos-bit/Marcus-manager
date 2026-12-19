# Screen glow: a soft neon light around the edges of every screen while an agent is looking at Chris's screen,
# so he always knows. Click-through and always on top; it never takes the focus and isn't in the taskbar.
# src/tools/screen.js talks to it one line at a time:
#   on [colour]     show the glow (colour: #rrggbb, optional)
#   off             hide it
#   labels n,x,y,w,h;...   a numbered badge on each of these buttons (screen pixels), until "labels clear"
#   quit
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'native.ps1')
$cs = @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using System.Collections.Generic;

public class GlowForm : Form {
  [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref Point pptDst, ref Size psize, IntPtr hdcSrc, ref Point pprSrc, int crKey, ref BLEND pblend, int dwFlags);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hWnd);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr hDC);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr hdc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr hObject);
  [StructLayout(LayoutKind.Sequential, Pack = 1)] struct BLEND { public byte Op, Flags, Alpha, Format; }
  Bitmap bmp; Rectangle area;
  public GlowForm(Rectangle r) {
    area = r; FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true;
    StartPosition = FormStartPosition.Manual; Bounds = r;
  }
  protected override CreateParams CreateParams { get {
    var cp = base.CreateParams;
    cp.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8000000 | 0x8; // layered, click-through, tool window, no activate, topmost
    return cp; } }
  protected override bool ShowWithoutActivation { get { return true; } }
  [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr hwnd, uint affinity);
  // seen by Chris, left out of every screen picture (the agent's, and his own screenshots and screen shares)
  // (SCREEN_OVERLAY_IN_PICTURES=1 lets them show, for testing where the numbers land)
  protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); if (Environment.GetEnvironmentVariable("SCREEN_OVERLAY_IN_PICTURES") != "1") SetWindowDisplayAffinity(Handle, 0x11); }
  public void Render(Color c) {
    if (bmp != null) bmp.Dispose();
    bmp = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppPArgb);
    using (var g = Graphics.FromImage(bmp)) {
      g.Clear(Color.Transparent);
      int depth = Math.Max(18, Math.Min(area.Width, area.Height) / 40);
      // soft light from each edge inward: bright at the edge, fading to nothing
      for (int i = 0; i < depth; i++) {
        double f = 1.0 - (double)i / depth;
        int a = (int)(235 * f * f);
        using (var p = new Pen(Color.FromArgb(a, c), 1)) g.DrawRectangle(p, i, i, area.Width - 1 - 2 * i, area.Height - 1 - 2 * i);
      }
      // a thin bright line at the very edge
      using (var p = new Pen(Color.FromArgb(255, Color.FromArgb(Math.Min(255, c.R + 90), Math.Min(255, c.G + 90), Math.Min(255, c.B + 90))), 2)) g.DrawRectangle(p, 1, 1, area.Width - 3, area.Height - 3);
    }
  }
  // the app's buttons, numbered on the screen itself: a thin outline round each, and its number in a badge
  public void RenderLabels(List<int[]> items) {
    if (bmp != null) bmp.Dispose();
    bmp = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppPArgb);
    using (var g = Graphics.FromImage(bmp))
    using (var font = new Font("Segoe UI", 9.5f, FontStyle.Bold, GraphicsUnit.Point))
    using (var outline = new Pen(Color.FromArgb(200, 255, 214, 0), 1.5f))
    using (var badge = new SolidBrush(Color.FromArgb(240, 255, 214, 0)))
    using (var edge = new Pen(Color.FromArgb(255, 30, 30, 30), 1))
    using (var ink = new SolidBrush(Color.FromArgb(255, 15, 15, 15))) {
      g.Clear(Color.Transparent);
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
      foreach (var it in items) {
        int x = it[1] - area.Left, y = it[2] - area.Top, w = it[3], h = it[4];
        if (x + w < 0 || y + h < 0 || x > area.Width || y > area.Height) continue;
        g.DrawRectangle(outline, x, y, Math.Max(1, w - 1), Math.Max(1, h - 1));
      }
      foreach (var it in items) {
        int x = it[1] - area.Left, y = it[2] - area.Top;
        if (x < -40 || y < -30 || x > area.Width || y > area.Height) continue;
        string n = it[0].ToString();
        var sz = g.MeasureString(n, font);
        float bw = Math.Max(sz.Width + 4, sz.Height), bh = sz.Height;
        float bx = Math.Max(0, Math.Min(area.Width - bw, x - 2)), by = Math.Max(0, Math.Min(area.Height - bh, y - 2));
        using (var path = Round(bx, by, bw, bh, 4)) { g.FillPath(badge, path); g.DrawPath(edge, path); }
        g.DrawString(n, font, ink, bx + (bw - sz.Width) / 2, by);
      }
    }
  }
  static GraphicsPath Round(float x, float y, float w, float h, float r) {
    var p = new GraphicsPath(); float d = r * 2;
    p.AddArc(x, y, d, d, 180, 90); p.AddArc(x + w - d, y, d, d, 270, 90); p.AddArc(x + w - d, y + h - d, d, d, 0, 90); p.AddArc(x, y + h - d, d, d, 90, 90);
    p.CloseFigure(); return p;
  }
  public void Light(byte alpha) {
    if (!Visible) { Show(); }
    IntPtr screen = GetDC(IntPtr.Zero), mem = CreateCompatibleDC(screen), hb = bmp.GetHbitmap(Color.FromArgb(0)), old = SelectObject(mem, hb);
    try {
      var size = new Size(bmp.Width, bmp.Height); var src = new Point(0, 0); var dst = new Point(area.Left, area.Top);
      var b = new BLEND { Op = 0, Flags = 0, Alpha = alpha, Format = 1 };
      UpdateLayeredWindow(Handle, screen, ref dst, ref size, mem, ref src, 0, ref b, 2);
    } finally { SelectObject(mem, old); DeleteObject(hb); DeleteDC(mem); ReleaseDC(IntPtr.Zero, screen); }
  }
}

public static class Glow {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  static List<GlowForm> forms = new List<GlowForm>();
  static List<GlowForm> labelForms = new List<GlowForm>();
  static Control ui; static System.Windows.Forms.Timer pulse; static double t;
  static Color colour = Color.FromArgb(0, 229, 255);
  public static void Run() {
    // real screen pixels on every monitor, the same as the button helper reads them
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch { SetProcessDPIAware(); }
    ui = new Control(); ui.CreateControl();
    pulse = new System.Windows.Forms.Timer { Interval = 50 };
    pulse.Tick += (s, e) => { t += 0.05; byte a = (byte)(150 + 105 * (0.5 + 0.5 * Math.Sin(t * 3.2))); foreach (var f in forms) f.Light(a); };
    new Thread(Read) { IsBackground = true }.Start();
    Console.Out.WriteLine("ready"); Console.Out.Flush();
    Application.Run();
  }
  static void Read() {
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      var l = line.Trim(); if (l.Length == 0) continue;
      string answer = "ok";
      try {
        if (l == "quit") { ui.Invoke((Action)(() => Application.Exit())); return; }
        if (l.StartsWith("on")) { var arg = l.Substring(2).Trim(); ui.Invoke((Action)(() => TurnOn(arg))); }
        else if (l == "off") ui.Invoke((Action)TurnOff);
        else if (l.StartsWith("labels")) { var arg = l.Substring(6).Trim(); ui.Invoke((Action)(() => Labels(arg))); }
        else answer = "error unknown " + l;
      } catch (Exception e) { answer = "error " + e.Message.Replace("\n", " "); }
      Console.Out.WriteLine(answer); Console.Out.Flush();
    }
    ui.Invoke((Action)(() => Application.Exit()));
  }
  static void TurnOn(string arg) {
    if (arg.StartsWith("#") && arg.Length == 7) colour = ColorTranslator.FromHtml(arg);
    foreach (var f in forms) { f.Hide(); f.Dispose(); }
    forms.Clear();
    foreach (var s in Screen.AllScreens) { var f = new GlowForm(s.Bounds); f.Render(colour); f.Light((byte)200); forms.Add(f); }
    t = 0; pulse.Start();
  }
  static void Labels(string arg) {
    foreach (var f in labelForms) { f.Hide(); f.Dispose(); }
    labelForms.Clear();
    if (arg == "clear" || arg.Length == 0) return;
    var items = new List<int[]>();
    foreach (var part in arg.Split(';')) {
      var v = part.Split(',');
      if (v.Length != 5) continue;
      var it = new int[5]; bool ok = true;
      for (int i = 0; i < 5; i++) ok &= int.TryParse(v[i], out it[i]);
      if (ok) items.Add(it);
    }
    foreach (var s in Screen.AllScreens) { var f = new GlowForm(s.Bounds); f.RenderLabels(items); f.Light((byte)255); labelForms.Add(f); }
  }
  static void TurnOff() { pulse.Stop(); foreach (var f in forms) { f.Hide(); f.Dispose(); } forms.Clear(); }

}
'@
Use-Native -Name 'glow' -Type 'Glow' -Source $cs -References System.Windows.Forms, System.Drawing
[Glow]::Run()
