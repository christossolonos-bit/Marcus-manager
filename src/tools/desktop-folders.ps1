# Folders inside the desktop theme (dot-sourced by desktop-theme.ps1, which has the drawing helpers): a glowing,
# bordered panel over the core with the folder's contents as tiles. Click a folder to go into it, a file to open it.
# Back, Up, and "Open in Explorer" are at the top; Esc, a right-click or the core close it. "thispc" lists the drives,
# "recyclebin" what was deleted. Pictures, text, videos and music open in the panel's own viewer; anything else opens
# in its app, which is then framed in the middle of the theme (desktop-frames.ps1).
$script:folderOpen = $false
$script:folderPath = ''
$script:folderBack = New-Object System.Collections.Generic.List[string]
$fileIcons = @{}

function Get-FileIcon([string]$path, [bool]$isDir) {
  if ($isDir) { return $null } # folders get the drawn folder shape
  $ext = [IO.Path]::GetExtension($path).ToLower()
  $key = if ($ext -in '.exe', '.lnk', '.ico', '.url', '.msc', '.cpl', '.scr') { $path } else { "ext:$ext" }
  if ($fileIcons.ContainsKey($key)) { return $fileIcons[$key] }
  $img = $null
  try {
    $ico = [System.Drawing.Icon]::ExtractAssociatedIcon($path)
    if ($ico) {
      $img = [System.Windows.Interop.Imaging]::CreateBitmapSourceFromHIcon($ico.Handle, [System.Windows.Int32Rect]::Empty, [System.Windows.Media.Imaging.BitmapSizeOptions]::FromEmptyOptions())
      $img.Freeze(); $ico.Dispose()
    }
  } catch { }
  $fileIcons[$key] = $img
  $img
}

function New-FolderShape([double]$size, [string]$kind = 'folder') {
  $p = New-Object System.Windows.Shapes.Path
  $p.Data = if ($kind -eq 'drive') { [System.Windows.Media.Geometry]::Parse('M2,8 L30,8 L30,22 L2,22 Z M6,16 L10,16 M24,15 A1.5,1.5 0 1 1 24,15.1') } else { [System.Windows.Media.Geometry]::Parse('M1,5 L12,5 L15,8 L31,8 L31,26 L1,26 Z') }
  $p.Stretch = 'Uniform'; $p.Width = $size; $p.Height = $size * 0.8
  $p.Fill = Relief 235 60; $p.Stroke = Brush 255 $hot; $p.StrokeThickness = 1.6 * $k
  $p.IsHitTestVisible = $false
  $p
}

# the panel: made once, filled for each folder
$fpW = [Math]::Min(940 * $k, $W - 1040 * $k); if ($fpW -lt 640 * $k) { $fpW = 640 * $k }
$fpH = [Math]::Min(700 * $k, $H - 200 * $k)
$folderPanel = New-Object System.Windows.Controls.Border
$folderPanel.Width = $fpW; $folderPanel.Height = $fpH
$folderPanel.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(232, 2, 12, 22))
$folderPanel.BorderBrush = Brush 235 $hot; $folderPanel.BorderThickness = New-Object System.Windows.Thickness (2 * $k)
$folderPanel.CornerRadius = New-Object System.Windows.CornerRadius (6 * $k)
Glow $folderPanel 34 230
if ($scene) { $folderPanel.Effect = $null; $folderPanel.BorderThickness = New-Object System.Windows.Thickness 0; $folderPanel.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(150, 2, 12, 22)) }
$folderPanel.Visibility = 'Collapsed'
Place $folderPanel ($cx - $fpW / 2) ($cy - $fpH / 2)
$folderPanel.RenderTransformOrigin = New-Object System.Windows.Point 0.5, 0.5
$fpScale = New-Object System.Windows.Media.ScaleTransform 1, 1; $folderPanel.RenderTransform = $fpScale
if ($scene) { $fpSlab = Add-Slab $folderPanel }

$fpDock = New-Object System.Windows.Controls.DockPanel
$fpDock.Margin = New-Object System.Windows.Thickness (18 * $k), (12 * $k), (18 * $k), (14 * $k)
$folderPanel.Child = $fpDock

function New-FpButton([string]$label, [string]$tip) {
  $b = New-Object System.Windows.Controls.Border
  $b.Padding = New-Object System.Windows.Thickness (12 * $k), (5 * $k), (12 * $k), (5 * $k)
  $b.Margin = New-Object System.Windows.Thickness 0, 0, (8 * $k), 0
  $b.BorderBrush = Brush 170; $b.BorderThickness = New-Object System.Windows.Thickness 1
  $b.CornerRadius = New-Object System.Windows.CornerRadius (3 * $k)
  $b.Background = Relief 100 22
  $b.Cursor = [System.Windows.Input.Cursors]::Hand; $b.ToolTip = $tip
  $t = Text $label (15 * $k) $white 'SemiBold'; $b.Child = $t
  $b.Add_MouseEnter({ param($s) $s.BorderBrush = Brush 255 $hot; $s.Background = Relief 190 60 })
  $b.Add_MouseLeave({ param($s) $s.BorderBrush = Brush 170; $s.Background = Relief 100 22 })
  $b
}
$fpHead = New-Object System.Windows.Controls.DockPanel
$fpHead.Margin = New-Object System.Windows.Thickness 0, 0, 0, (10 * $k)
[System.Windows.Controls.DockPanel]::SetDock($fpHead, 'Top')
$fpClose = New-FpButton '✕' 'Close (Esc)'; $fpClose.Margin = New-Object System.Windows.Thickness 0
[System.Windows.Controls.DockPanel]::SetDock($fpClose, 'Right')
$fpClose.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; Close-Folder })
[void]$fpHead.Children.Add($fpClose)
$fpExplorer = New-FpButton 'Open in Explorer' 'Open this folder in a normal Explorer window'
[System.Windows.Controls.DockPanel]::SetDock($fpExplorer, 'Right')
$fpExplorer.Add_MouseLeftButtonUp({ param($s, $e)
  $e.Handled = $true
  if ($script:previewOpen) { Open-InApp $script:previewPath (Split-Path -Leaf $script:previewPath); return }
  $target = switch ($script:folderPath) { 'thispc' { 'shell:MyComputerFolder' } 'recyclebin' { 'shell:RecycleBinFolder' } default { "`"$($script:folderPath)`"" } }
  Open-InApp 'explorer.exe' 'Explorer' $target
})
[void]$fpHead.Children.Add($fpExplorer)
$fpBackBtn = New-FpButton '◀' 'Back'
$fpBackBtn.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; Folder-Back })
[void]$fpHead.Children.Add($fpBackBtn)
$fpUpBtn = New-FpButton '▲' 'Up one folder (Backspace)'
$fpUpBtn.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; Folder-Up })
[void]$fpHead.Children.Add($fpUpBtn)
$fpTitle = New-Object System.Windows.Controls.StackPanel; $fpTitle.VerticalAlignment = 'Center'; $fpTitle.Margin = New-Object System.Windows.Thickness (6 * $k), 0, 0, 0
$fpName = Text '' (21 * $k) $hot 'Bold'; $fpName.TextTrimming = 'CharacterEllipsis'
$fpPathText = Text '' (12.5 * $k) ([System.Windows.Media.Color]::FromRgb(150, 200, 215)); $fpPathText.TextTrimming = 'CharacterEllipsis'
[void]$fpTitle.Children.Add($fpName); [void]$fpTitle.Children.Add($fpPathText)
[void]$fpHead.Children.Add($fpTitle)
[void]$fpDock.Children.Add($fpHead)

$fpLine = New-Object System.Windows.Shapes.Rectangle; $fpLine.Height = 1; $fpLine.Fill = Brush 120; $fpLine.Margin = New-Object System.Windows.Thickness 0, 0, 0, (10 * $k)
[System.Windows.Controls.DockPanel]::SetDock($fpLine, 'Top'); [void]$fpDock.Children.Add($fpLine)
$fpFoot = Text '' (13 * $k) ([System.Windows.Media.Color]::FromRgb(150, 200, 215)); $fpFoot.Margin = New-Object System.Windows.Thickness 0, (8 * $k), 0, 0
[System.Windows.Controls.DockPanel]::SetDock($fpFoot, 'Bottom'); [void]$fpDock.Children.Add($fpFoot)

$fpScroll = New-Object System.Windows.Controls.ScrollViewer
$fpScroll.VerticalScrollBarVisibility = 'Auto'; $fpScroll.HorizontalScrollBarVisibility = 'Disabled'
$fpWrap = New-Object System.Windows.Controls.WrapPanel
$fpScroll.Content = $fpWrap
$fpBody = New-Object System.Windows.Controls.Grid
[void]$fpBody.Children.Add($fpScroll)
$fpViewer = New-Object System.Windows.Controls.DockPanel; $fpViewer.Visibility = 'Collapsed'
[void]$fpBody.Children.Add($fpViewer)
[void]$fpDock.Children.Add($fpBody)
$script:previewOpen = $false
[void]$root.Children.Add($folderPanel)

function New-FolderTile($entry) {
  $tw = 112 * $k; $th = 112 * $k
  $t = New-Object System.Windows.Controls.Border
  $t.Width = $tw; $t.Height = $th; $t.Margin = New-Object System.Windows.Thickness (4 * $k)
  $t.CornerRadius = New-Object System.Windows.CornerRadius (4 * $k)
  $t.BorderThickness = New-Object System.Windows.Thickness 1, 1, 1, (4 * $k); $t.BorderBrush = Relief 150 45
  $t.Background = Relief 58 12
  $t.Cursor = [System.Windows.Input.Cursors]::Hand; $t.Tag = $entry; $t.ToolTip = $entry.Name
  $sp = New-Object System.Windows.Controls.StackPanel; $sp.VerticalAlignment = 'Center'; $sp.HorizontalAlignment = 'Center'
  $img = if ($entry.Kind -eq 'file') { Get-FileIcon $entry.Path $false } else { $null }
  if ($img) { $im = New-Object System.Windows.Controls.Image; $im.Source = $img; $im.Width = 42 * $k; $im.Height = 42 * $k; $im.IsHitTestVisible = $false; [void]$sp.Children.Add($im) }
  else { [void]$sp.Children.Add((New-FolderShape (44 * $k) $(if ($entry.Kind -eq 'drive') { 'drive' } else { 'folder' }))) }
  $lab = Text $entry.Name (12.5 * $k) $white 'SemiBold'; $lab.TextAlignment = 'Center'; $lab.TextWrapping = 'Wrap'; $lab.MaxWidth = $tw - 10 * $k; $lab.MaxHeight = 34 * $k; $lab.TextTrimming = 'CharacterEllipsis'; $lab.HorizontalAlignment = 'Center'; $lab.Margin = New-Object System.Windows.Thickness 0, (6 * $k), 0, 0
  [void]$sp.Children.Add($lab)
  if ($entry.Note) { $n = Text $entry.Note (11 * $k) (Col 220); $n.HorizontalAlignment = 'Center'; [void]$sp.Children.Add($n) }
  $t.Child = $sp
  $t.Add_MouseEnter({ param($s) $s.BorderBrush = Brush 230 $hot; $s.Background = Relief 130 40; $s.RenderTransform = New-Object System.Windows.Media.TranslateTransform 0, (-4 * $k) })
  $t.Add_MouseLeave({ param($s) $s.BorderBrush = Relief 150 45; $s.Background = Relief 58 12; $s.RenderTransform = $null })
  $t.Add_MouseLeftButtonUp({ param($s, $e)
    $e.Handled = $true
    $en = $s.Tag
    if ($en.Kind -eq 'binitem') { $fpFoot.Text = "$($en.Name) is in the Recycle Bin. To put it back, use Open in Explorer and choose Restore."; return }
    if ($en.Kind -ne 'file') { Show-Folder $en.Path $true; return }
    if (Show-Preview $en) { return }
    if ($script:mate) { Use-Mate "file $($en.Path)" $s 0.75 { param($a) Open-InApp $a.Path $a.Name } $en } else { Open-InApp $en.Path $en.Name }
  })
  $t
}

function Get-FolderEntries([string]$path) {
  $list = New-Object System.Collections.ArrayList
  if ($path -eq 'recyclebin') {
    try {
      foreach ($it in @((New-Object -ComObject Shell.Application).NameSpace(10).Items())) {
        [void]$list.Add([pscustomobject]@{ Name = $it.Name; Path = $it.Path; Kind = $(if ($it.IsFolder) { 'binfolder' } else { 'binitem' }); Note = '' })
      }
    } catch { }
    foreach ($en in $list) { if ($en.Kind -eq 'binfolder') { $en.Kind = 'binitem' } }
    return , $list
  }
  if ($path -eq 'thispc') {
    foreach ($d in [IO.DriveInfo]::GetDrives()) {
      if (-not $d.IsReady) { continue }
      $label = if ($d.VolumeLabel) { "$($d.VolumeLabel) ($($d.Name.TrimEnd('\')))" } else { "Drive $($d.Name.TrimEnd('\'))" }
      [void]$list.Add([pscustomobject]@{ Name = $label; Path = $d.RootDirectory.FullName; Kind = 'drive'; Note = ('{0:N0} GB free' -f ($d.AvailableFreeSpace / 1GB)) })
    }
    foreach ($f in @(@('Desktop', [Environment]::GetFolderPath('Desktop')), @('Documents', [Environment]::GetFolderPath('MyDocuments')), @('Downloads', $script:downloads), @('Pictures', [Environment]::GetFolderPath('MyPictures')), @('Music', [Environment]::GetFolderPath('MyMusic')), @('Videos', [Environment]::GetFolderPath('MyVideos')))) {
      if ($f[1] -and (Test-Path -LiteralPath $f[1])) { [void]$list.Add([pscustomobject]@{ Name = $f[0]; Path = $f[1]; Kind = 'dir'; Note = '' }) }
    }
    return , $list
  }
  $all = @(Get-ChildItem -LiteralPath $path -Force -ErrorAction SilentlyContinue | Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::Hidden) -and $_.Name -ne 'desktop.ini' })
  foreach ($f in @($all | Where-Object PSIsContainer | Sort-Object Name) + @($all | Where-Object { -not $_.PSIsContainer } | Sort-Object Name)) {
    $name = if ($f.PSIsContainer -or $f.Extension -notin '.lnk', '.url') { $f.Name } else { $f.BaseName }
    [void]$list.Add([pscustomobject]@{ Name = $name; Path = $f.FullName; Kind = $(if ($f.PSIsContainer) { 'dir' } else { 'file' }); Note = '' })
  }
  , $list
}

$maxTiles = 240
function Show-Folder([string]$path, [bool]$remember = $false) {
  if ($path -notin 'thispc', 'recyclebin' -and -not (Test-Path -LiteralPath $path -PathType Container)) { $fpFoot.Text = "That folder can't be opened."; return }
  Close-Preview
  if ($remember -and $script:folderPath) { $script:folderBack.Add($script:folderPath) }
  $script:folderPath = $path
  $entries = Get-FolderEntries $path
  $fpWrap.Children.Clear()
  if ($path -eq 'thispc') { $fpName.Text = 'THIS PC'; $fpPathText.Text = 'Drives and your main folders' }
  elseif ($path -eq 'recyclebin') { $fpName.Text = 'RECYCLE BIN'; $fpPathText.Text = 'What you deleted. Open in Explorer to restore or empty it.' }
  else {
    $leaf = Split-Path -Leaf $path; if (-not $leaf) { $leaf = $path }
    $fpName.Text = $leaf.ToUpper(); $fpPathText.Text = $path
  }
  $i = 0
  foreach ($en in $entries) {
    if ($i -ge $maxTiles) { break }
    $tile = New-FolderTile $en
    $tile.Opacity = 0; $tile.BeginAnimation([System.Windows.UIElement]::OpacityProperty, (Anim 0 1 0.25 $false ([Math]::Min(0.6, 0.012 * $i))))
    [void]$fpWrap.Children.Add($tile); $i++
  }
  $n = $entries.Count
  $folders = @($entries | Where-Object Kind -ne 'file').Count
  $fpFoot.Text = if ($n -eq 0) { 'This folder is empty.' } elseif ($n -gt $maxTiles) { "Showing the first $maxTiles of $n items. Open in Explorer to see them all." } else { "$folders folder$(if ($folders -ne 1) { 's' }), $($n - $folders) file$(if ($n - $folders -ne 1) { 's' })" }
  $fpScroll.ScrollToTop()
  $fpUpBtn.Opacity = if ($path -in 'thispc', 'recyclebin') { 0.35 } else { 1 }
  $fpBackBtn.Opacity = if ($script:folderBack.Count) { 1 } else { 0.35 }
}

function Open-Folder([string]$path) {
  $script:folderBack.Clear(); $script:folderPath = ''
  Show-Folder $path
  if (-not $script:folderPath) { return }
  $script:folderOpen = $true
  $orbit.Visibility = 'Collapsed'; $unfold.Visibility = 'Collapsed'
  $folderPanel.Visibility = 'Visible'
  if ($scene) { Set-ReactorOpen $true @(1.50, 1.43, 1.36, 0.80, 0.50); $folderPanel.UpdateLayout(); Open-Slab $folderPanel }
  $a = $(if ($scene) { Anim 0.05 1 0.5 } else { Anim 0.86 1 0.32 }); $fpScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleXProperty, $a); $fpScale.BeginAnimation([System.Windows.Media.ScaleTransform]::ScaleYProperty, $a)
  if ($scene) { foreach ($pr in 'ScaleX', 'ScaleY', 'ScaleZ') { $fpSlab.Size.BeginAnimation([System.Windows.Media.Media3D.ScaleTransform3D]::"${pr}Property", $a) } }
  $folderPanel.BeginAnimation([System.Windows.UIElement]::OpacityProperty, (Anim 0 1 0.25))
  $sub.Text = 'ESC OR ✕ TO CLOSE THE FOLDER'
}
function Folder-Up {
  if ($script:previewOpen) { Close-Preview; return }
  if (-not $script:folderOpen -or $script:folderPath -in 'thispc', 'recyclebin') { return }
  $parent = Split-Path -Parent $script:folderPath
  if ($parent) { Show-Folder $parent $true } else { Show-Folder 'thispc' $true }
}
function Folder-Back {
  if ($script:previewOpen) { Close-Preview; return }
  if (-not $script:folderBack.Count) { return }
  $last = $script:folderBack[$script:folderBack.Count - 1]; $script:folderBack.RemoveAt($script:folderBack.Count - 1)
  Show-Folder $last $false
}
function Close-Folder {
  if (-not $script:folderOpen) { return }
  $script:folderOpen = $false
  Close-Preview
  $folderPanel.Visibility = 'Collapsed'; $fpWrap.Children.Clear()
  if ($script:openGroup) { if ($scene) { Set-ReactorOpen $true (Atom-Reach $script:openGroup.Items.Count) }; $unfold.Visibility = 'Visible'; $sub.Text = "$($script:openGroup.Name.ToUpper())  ·  CLICK THE CORE TO GO BACK" }
  else { if ($scene) { Set-ReactorOpen $false }; $orbit.Visibility = 'Visible'; $script:infoStamp = [DateTime]::MinValue; Update-Info }
}

# ---------- the viewer: pictures, text, videos and music, inside the panel ----------
$imageExt = '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.tif', '.tiff', '.webp', '.jfif'
$textExt = '.txt', '.md', '.log', '.json', '.csv', '.xml', '.ini', '.ps1', '.psm1', '.js', '.mjs', '.cjs', '.ts', '.py', '.html', '.htm', '.css', '.bat', '.cmd', '.yml', '.yaml', '.cfg', '.conf', '.srt', '.toml', '.sh', '.c', '.cpp', '.h', '.cs', '.java', '.lua', '.sql', '.env.example'
$mediaExt = '.mp4', '.m4v', '.wmv', '.avi', '.mov', '.mkv', '.webm', '.mp3', '.wav', '.m4a', '.wma', '.aac', '.flac', '.ogg'
$script:previewPath = ''
$script:media = $null
function Close-Preview {
  if (-not $script:previewOpen) { return }
  $script:previewOpen = $false
  if ($script:media) { try { $script:media.Stop(); $script:media.Close() } catch { }; $script:media = $null }
  $fpViewer.Children.Clear(); $fpViewer.Visibility = 'Collapsed'; $fpScroll.Visibility = 'Visible'
  ($fpExplorer.Child).Text = 'Open in Explorer'; $fpExplorer.ToolTip = 'Open this folder in a normal Explorer window'
  # the folder's own title again
  if ($script:folderPath -eq 'thispc') { $fpName.Text = 'THIS PC'; $fpPathText.Text = 'Drives and your main folders' }
  elseif ($script:folderPath -eq 'recyclebin') { $fpName.Text = 'RECYCLE BIN'; $fpPathText.Text = 'What you deleted. Open in Explorer to restore or empty it.' }
  elseif ($script:folderPath) { $leaf = Split-Path -Leaf $script:folderPath; if (-not $leaf) { $leaf = $script:folderPath }; $fpName.Text = $leaf.ToUpper(); $fpPathText.Text = $script:folderPath }
  $fpBackBtn.Opacity = if ($script:folderBack.Count) { 1 } else { 0.35 }
}
function Show-Preview($en) {
  $ext = [IO.Path]::GetExtension($en.Path).ToLower()
  $kind = if ($ext -in $imageExt) { 'image' } elseif ($ext -in $textExt) { 'text' } elseif ($ext -in $mediaExt) { 'media' } else { '' }
  if (-not $kind) { return $false }
  $size = (Get-Item -LiteralPath $en.Path).Length
  $fpViewer.Children.Clear()
  try {
    switch ($kind) {
      'image' {
        $bi = New-Object System.Windows.Media.Imaging.BitmapImage
        $bi.BeginInit(); $bi.UriSource = New-Object Uri $en.Path; $bi.CacheOption = 'OnLoad'; $bi.DecodePixelWidth = [int]([Math]::Min(2400, $fpW * 1.5)); $bi.EndInit(); $bi.Freeze()
        $im = New-Object System.Windows.Controls.Image; $im.Source = $bi; $im.Stretch = 'Uniform'; $im.StretchDirection = 'DownOnly'
        [void]$fpViewer.Children.Add($im)
        $dims = try { $fr = [System.Windows.Media.Imaging.BitmapFrame]::Create((New-Object Uri $en.Path), 'DelayCreation', 'None'); "$($fr.PixelWidth) × $($fr.PixelHeight) · " } catch { '' }
        $fpFoot.Text = "$dims$('{0:N0}' -f ($size / 1KB)) KB"
      }
      'text' {
        $max = 400KB
        $txt = if ($size -gt $max) { $fs = [IO.File]::OpenRead($en.Path); $buf = New-Object byte[] $max; [void]$fs.Read($buf, 0, $max); $fs.Close(); [Text.Encoding]::UTF8.GetString($buf) + "`n`n… (only the first 400 KB is shown)" } else { [IO.File]::ReadAllText($en.Path) }
        $tb = New-Object System.Windows.Controls.TextBox
        $tb.Text = $txt; $tb.IsReadOnly = $true; $tb.TextWrapping = 'Wrap'; $tb.VerticalScrollBarVisibility = 'Auto'
        $tb.FontFamily = New-Object System.Windows.Media.FontFamily 'Cascadia Mono, Consolas'; $tb.FontSize = 13.5 * $k
        $tb.Foreground = New-Object System.Windows.Media.SolidColorBrush $white; $tb.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(160, 0, 6, 12))
        $tb.BorderThickness = New-Object System.Windows.Thickness 0; $tb.Padding = New-Object System.Windows.Thickness (10 * $k); $tb.SelectionBrush = Brush 160
        [void]$fpViewer.Children.Add($tb)
        $lines = ($txt -split "`n").Count
        $fpFoot.Text = "$lines line$(if ($lines -ne 1) { 's' }) · $('{0:N0}' -f ($size / 1KB)) KB · select text and press Ctrl+C to copy it"
      }
      'media' {
        $me = New-Object System.Windows.Controls.MediaElement
        $me.LoadedBehavior = 'Manual'; $me.UnloadedBehavior = 'Stop'; $me.Stretch = 'Uniform'; $me.Volume = 0.8
        $script:media = $me
        $bar = New-Object System.Windows.Controls.DockPanel; $bar.Margin = New-Object System.Windows.Thickness 0, (8 * $k), 0, 0
        [System.Windows.Controls.DockPanel]::SetDock($bar, 'Bottom')
        $play = New-FpButton '⏸ Pause' 'Play or pause (Space)'
        $play.Add_MouseLeftButtonUp({ param($s, $e) $e.Handled = $true; Toggle-Media })
        [System.Windows.Controls.DockPanel]::SetDock($play, 'Left'); [void]$bar.Children.Add($play)
        $script:mediaPlay = $play
        $pos = New-Object System.Windows.Controls.Slider; $pos.Minimum = 0; $pos.Maximum = 1; $pos.VerticalAlignment = 'Center'; $pos.IsMoveToPointEnabled = $true
        $pos.Add_PreviewMouseLeftButtonUp({ param($s, $e) if ($script:media -and $script:media.NaturalDuration.HasTimeSpan) { $script:media.Position = [TimeSpan]::FromSeconds($s.Value) } })
        $script:mediaPos = $pos
        [void]$bar.Children.Add($pos)
        [void]$fpViewer.Children.Add($bar)
        $art = New-Object System.Windows.Controls.Grid
        [void]$art.Children.Add($me)
        if ($ext -in '.mp3', '.wav', '.m4a', '.wma', '.aac', '.flac', '.ogg') { $note = Text '♫' (120 * $k) $hot 'Bold'; $note.HorizontalAlignment = 'Center'; $note.VerticalAlignment = 'Center'; Glow $note 40 230; [void]$art.Children.Add($note) }
        [void]$fpViewer.Children.Add($art)
        $me.Add_MediaOpened({ param($s) if ($s.NaturalDuration.HasTimeSpan) { $script:mediaPos.Maximum = $s.NaturalDuration.TimeSpan.TotalSeconds } })
        $me.Add_MediaFailed({ param($s, $e) $p = $script:previewPath; Close-Preview; $fpFoot.Text = "This one can't play inside the theme, so it opens in its app."; Open-InApp $p (Split-Path -Leaf $p) })
        $me.Add_MediaEnded({ param($s) $s.Stop(); ($script:mediaPlay.Child).Text = '▶ Play' })
        $me.Source = New-Object Uri $en.Path
        $me.Play()
        $fpFoot.Text = "$('{0:N1}' -f ($size / 1MB)) MB · Space plays or pauses"
      }
    }
  } catch {
    $fpViewer.Children.Clear(); $script:media = $null
    return $false
  }
  $script:previewOpen = $true; $script:previewPath = $en.Path
  $fpScroll.Visibility = 'Collapsed'; $fpViewer.Visibility = 'Visible'
  $fpName.Text = $en.Name.ToUpper(); $fpPathText.Text = $en.Path
  ($fpExplorer.Child).Text = 'Open in its app'; $fpExplorer.ToolTip = 'Open this file in the app Windows uses for it'
  $fpBackBtn.Opacity = 1
  $true
}
function Toggle-Media {
  if (-not $script:media) { return }
  $t = $script:mediaPlay.Child
  if ($t.Text -like '⏸*') { $script:media.Pause(); $t.Text = '▶ Play' } else { $script:media.Play(); $t.Text = '⏸ Pause' }
}
