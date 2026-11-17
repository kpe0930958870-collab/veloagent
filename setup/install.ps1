# VeloAgent — สร้างไอคอน + ทางลัดบนเดสก์ท็อป (รันซ้ำได้)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Add-Type -AssemblyName System.Drawing

# ---------- วาดไอคอน 256x256 ----------
$size = 256
$bmp = New-Object System.Drawing.Bitmap $size, $size
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.Clear([System.Drawing.Color]::Transparent)

$r = 56
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$path.AddArc(0, 0, $r, $r, 180, 90)
$path.AddArc($size - $r - 1, 0, $r, $r, 270, 90)
$path.AddArc($size - $r - 1, $size - $r - 1, $r, $r, 0, 90)
$path.AddArc(0, $size - $r - 1, $r, $r, 90, 90)
$path.CloseFigure()
$bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point $size, $size), ([System.Drawing.Color]::FromArgb(255, 109, 93, 252)), ([System.Drawing.Color]::FromArgb(255, 34, 211, 238))
$g.FillPath($bg, $path)

# เส้นความเร็ว
$speed = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(150, 255, 255, 255)), 12
$speed.StartCap = 'Round'; $speed.EndCap = 'Round'
$g.DrawLine($speed, 34, 92, 78, 92)
$g.DrawLine($speed, 22, 128, 72, 128)
$g.DrawLine($speed, 34, 164, 70, 164)

# ตัว V
$v = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 30
$v.StartCap = 'Round'; $v.EndCap = 'Round'; $v.LineJoin = 'Round'
$pts = [System.Drawing.Point[]]@((New-Object System.Drawing.Point 98, 70), (New-Object System.Drawing.Point 156, 190), (New-Object System.Drawing.Point 214, 70))
$g.DrawLines($v, $pts)

# จุดเชื่อม (สื่อถึงหลาย AI)
$dot = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 255, 214, 102))
$g.FillEllipse($dot, 199, 55, 30, 30)
$g.Dispose()

$png = Join-Path $root 'public\icon.png'
$bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

# ---------- PNG -> ICO (ICO แบบฝัง PNG รองรับตั้งแต่ Windows Vista) ----------
$pngBytes = [System.IO.File]::ReadAllBytes($png)
$ms = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $ms
$w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]1)
$w.Write([Byte]0); $w.Write([Byte]0); $w.Write([Byte]0); $w.Write([Byte]0)
$w.Write([UInt16]1); $w.Write([UInt16]32)
$w.Write([UInt32]$pngBytes.Length); $w.Write([UInt32]22)
$w.Write($pngBytes)
$w.Flush()
$ico = Join-Path $root 'VeloAgent.ico'
[System.IO.File]::WriteAllBytes($ico, $ms.ToArray())

# ---------- ทางลัดบนเดสก์ท็อป ----------
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'VeloAgent.lnk'
$sh = New-Object -ComObject WScript.Shell
$s = $sh.CreateShortcut($lnk)
$s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$s.Arguments = '"' + (Join-Path $root 'VeloAgent.vbs') + '"'
$s.WorkingDirectory = $root
$s.IconLocation = "$ico,0"
$s.Description = 'VeloAgent - Multi-AI hub'
$s.Save()
Write-Output "icon: $ico"
Write-Output "shortcut: $lnk"
