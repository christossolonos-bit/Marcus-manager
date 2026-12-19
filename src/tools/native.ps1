# Windows' own calls for the helper scripts, compiled ONCE into a named file in Marcus's folder (data\native\) and
# loaded from there afterwards. Compiling on the spot every time writes a new, randomly named DLL into the temp
# folder, which security programs (Bitdefender) rightly treat as suspicious and block. A fixed file in Marcus's own
# folder is built once, and one antivirus exception for that folder covers it.
#   . "$PSScriptRoot\native.ps1"
#   Use-Native -Name 'glow' -Type 'Glow' -Source $cs -References System.Drawing, System.Windows.Forms
#   Use-NativeCalls -Name 'deskcalls' -Namespace 'Desk' -Class 'Win' -Members $declarations
function Use-Native([string]$Name, [string]$Type, [string]$Source, [string[]]$References = @()) {
  if ($Type -as [type]) { return } # already loaded in this session
  $dir = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\data\native'))
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $sha = [Security.Cryptography.SHA1]::Create()
  $hash = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Source + '|' + ($References -join ','))) | Select-Object -First 6 | ForEach-Object { $_.ToString('x2') })
  $dll = Join-Path $dir "$Name-$hash.dll"
  if (-not (Test-Path -LiteralPath $dll)) {
    # older builds of the same piece are no longer needed
    Get-ChildItem -LiteralPath $dir -Filter "$Name-*.dll" -ErrorAction SilentlyContinue | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }
    $building = Join-Path $dir "$Name-$hash.building.dll"
    $args_ = @{ TypeDefinition = $Source; OutputAssembly = $building; OutputType = 'Library' }
    if ($References.Count) { $args_.ReferencedAssemblies = $References }
    try { Add-Type @args_ } catch { throw "could not build $Name in $dir (if your antivirus blocked it, allow that folder): $($_.Exception.Message)" }
    if (Test-Path -LiteralPath $dll) { Remove-Item -LiteralPath $building -Force -ErrorAction SilentlyContinue } # another helper built it meanwhile
    else { Move-Item -LiteralPath $building -Destination $dll -Force }
  }
  if (-not ($Type -as [type])) { Add-Type -Path $dll }
}

# A few [DllImport] declarations, as a small class of their own.
function Use-NativeCalls([string]$Name, [string]$Namespace, [string]$Class, [string]$Members) {
  $src = "using System;`nusing System.Runtime.InteropServices;`nnamespace $Namespace {`npublic static class $Class {`n$Members`n}`n}"
  Use-Native -Name $Name -Type "$Namespace.$Class" -Source $src
}
