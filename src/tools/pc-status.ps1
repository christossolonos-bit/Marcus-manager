# PC readings for the agents: one JSON object on one line. Only reads; needs no administrator rights.
# Parts: gpu (NVIDIA driver's nvidia-smi), cpu, memory, disks (space and health), processes (the heaviest),
# network (adapters and current traffic), security (antivirus state), problems (Windows errors in the last 24 hours).
param([string]$Parts = 'all')
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$want = if ($Parts -eq 'all') { @('gpu', 'cpu', 'memory', 'disks', 'processes', 'network', 'security', 'problems') } else { $Parts -split ',' }
$out = [ordered]@{ at = (Get-Date).ToString('s') }

if ($want -contains 'gpu') {
  $smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
  if ($smi) {
    $out.gpu = @(& $smi.Source --query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,fan.speed,power.draw,power.limit,clocks.gr --format=csv,noheader,nounits | ForEach-Object {
      $v = $_ -split ',\s*'
      [ordered]@{ name = $v[0]; tempC = [int]$v[1]; loadPct = [int]$v[2]; memUsedMB = [int]$v[3]; memTotalMB = [int]$v[4]; fanPct = $v[5]; powerW = $v[6]; powerLimitW = $v[7]; clockMHz = $v[8] }
    })
    # the programs using the card (names only: without administrator rights the driver hides how much each uses)
    $out.gpuApps = @(& $smi.Source --query-compute-apps=process_name --format=csv,noheader | Where-Object { $_ -and $_ -notmatch 'Insufficient' } | ForEach-Object { (Split-Path $_.Trim() -Leaf) -replace '\.exe$', '' } | Select-Object -Unique -First 10)
  } else {
    $out.gpu = @(Get-CimInstance Win32_VideoController | ForEach-Object { [ordered]@{ name = $_.Name } })
  }
}

if ($want -contains 'cpu') {
  $p = Get-CimInstance Win32_Processor | Select-Object -First 1
  $load = (Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average
  $out.cpu = [ordered]@{ name = $p.Name.Trim(); cores = $p.NumberOfCores; threads = $p.NumberOfLogicalProcessors; loadPct = [int]$load; clockMHz = $p.CurrentClockSpeed; maxMHz = $p.MaxClockSpeed; tempC = $null }
  # CPU temperature: Windows only gives it to administrators (and many boards report a fixed value)
  $tz = Get-CimInstance -Namespace root/wmi MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($tz) { $out.cpu.tempC = [math]::Round($tz.CurrentTemperature / 10 - 273.15, 1) }
}

if ($want -contains 'memory') {
  $os = Get-CimInstance Win32_OperatingSystem
  $out.memory = [ordered]@{ totalGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1); freeGB = [math]::Round($os.FreePhysicalMemory / 1MB, 1); usedPct = [int](100 - 100 * $os.FreePhysicalMemory / $os.TotalVisibleMemorySize); upSince = $os.LastBootUpTime.ToString('s') }
}

if ($want -contains 'disks') {
  $out.drives = @(Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null -and ($_.Used + $_.Free) -gt 0 } | ForEach-Object {
    [ordered]@{ drive = "$($_.Name):"; freeGB = [math]::Round($_.Free / 1GB); totalGB = [math]::Round(($_.Used + $_.Free) / 1GB); freePct = [int](100 * $_.Free / ($_.Used + $_.Free)) } })
  $out.disks = @(Get-PhysicalDisk | ForEach-Object {
    $r = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue
    [ordered]@{ name = $_.FriendlyName; type = "$($_.MediaType)"; health = "$($_.HealthStatus)"; tempC = $r.Temperature; wearPct = $r.Wear } })
}

if ($want -contains 'processes') {
  $cores = (Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors
  $perf = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.Name -notin '_Total', 'Idle' }
  $out.topCpu = @($perf | Group-Object { $_.Name -replace '#\d+$', '' } | ForEach-Object { [ordered]@{ name = $_.Name; cpuPct = [math]::Round(($_.Group | Measure-Object PercentProcessorTime -Sum).Sum / $cores, 1) } } | Sort-Object { $_.cpuPct } -Descending | Select-Object -First 6)
  $out.topMemory = @(Get-Process | Group-Object ProcessName | ForEach-Object { [ordered]@{ name = $_.Name; memMB = [int](($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB); count = $_.Count } } | Sort-Object { $_.memMB } -Descending | Select-Object -First 8)
}

if ($want -contains 'network') {
  $out.network = @(Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    $s = $_ | Get-NetAdapterStatistics
    [ordered]@{ name = $_.Name; link = $_.LinkSpeed; receivedGB = [math]::Round($s.ReceivedBytes / 1GB, 1); sentGB = [math]::Round($s.SentBytes / 1GB, 1) } })
  $nic = Get-CimInstance Win32_PerfFormattedData_Tcpip_NetworkInterface | Sort-Object BytesTotalPersec -Descending | Select-Object -First 1
  if ($nic) { $out.networkNow = [ordered]@{ downKBps = [int]($nic.BytesReceivedPersec / 1KB); upKBps = [int]($nic.BytesSentPersec / 1KB) } }
}

if ($want -contains 'security') {
  $out.antivirus = @(Get-CimInstance -Namespace root/SecurityCenter2 AntiVirusProduct | ForEach-Object {
    $hex = '{0:X6}' -f $_.productState
    [ordered]@{ name = $_.displayName; on = ($hex.Substring(2, 2) -in '10', '11'); upToDate = ($hex.Substring(4, 2) -eq '00') } })
  $fw = Get-NetFirewallProfile | ForEach-Object { "$($_.Name)=$(if ($_.Enabled) {'on'} else {'off'})" }
  $out.firewall = ($fw -join ', ')
  $out.updatesPendingRestart = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired'
}

if ($want -contains 'problems') {
  $since = (Get-Date).AddHours(-24)
  $ev = Get-WinEvent -FilterHashtable @{ LogName = 'System', 'Application'; Level = 1, 2; StartTime = $since } -MaxEvents 200 -ErrorAction SilentlyContinue
  $out.problems = @($ev | Group-Object ProviderName | Sort-Object Count -Descending | Select-Object -First 8 | ForEach-Object {
    $e = $_.Group | Select-Object -First 1
    [ordered]@{ source = $_.Name; count = $_.Count; last = $e.TimeCreated.ToString('s'); message = (($e.Message -split "`n")[0]).Trim().Substring(0, [Math]::Min(160, (($e.Message -split "`n")[0]).Trim().Length)) } })
  $out.crashesToday = @($ev | Where-Object { $_.Id -in 41, 1001, 6008 -or $_.ProviderName -eq 'Application Error' }).Count
}

$out | ConvertTo-Json -Compress -Depth 5
