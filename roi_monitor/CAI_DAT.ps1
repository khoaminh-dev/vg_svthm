# Cai dat va kiem tra may demo cho Viegrand ROI Monitor (chay qua CAI_DAT.bat, dat canh ViegrandROI.exe).
# Khong cai gi them vao Windows: chi kiem tra may va tao loi tat ngoai Desktop. Khong in khoa canh bao.
$ErrorActionPreference = 'Continue'
$dir = $PSScriptRoot
$script:loi = 0
$script:canhBao = 0

function Write-Ok($t)   { Write-Host "[ OK ]  $t" -ForegroundColor Green }
function Write-Warn($t) { Write-Host "[ ?? ]  $t" -ForegroundColor Yellow; $script:canhBao++ }
function Write-Bad($t)  { Write-Host "[ LOI ] $t" -ForegroundColor Red; $script:loi++ }

Write-Host "=== Viegrand ROI Monitor - cai dat va kiem tra may ===" -ForegroundColor Cyan
Write-Host "May: $env:COMPUTERNAME"
Write-Host ""

# 1. Du file
$exe = Join-Path $dir 'ViegrandROI.exe'
$thieu = @('ViegrandROI.exe', '_internal', 'yolo11m.pt', 'yolo11n.pt', 'config.json') |
    Where-Object { -not (Test-Path (Join-Path $dir $_)) }
if ($thieu) { Write-Bad "Thieu file: $($thieu -join ', '). Hay GIAI NEN CA THU MUC roi chay lai." }
else { Write-Ok "Du file chuong trinh." }
if ($dir -like "$env:TEMP*") { Write-Bad "Dang chay trong thu muc tam (mo thang tu file zip). Hay giai nen ra o dia truoc." }

# 2. Card do hoa
$gpu = @((Get-CimInstance Win32_VideoController).Name)
$nv = $gpu | Where-Object { $_ -match 'NVIDIA' }
if ($nv) { Write-Ok "Card NVIDIA: $($nv -join ', ')" }
else { Write-Warn "Khong co card NVIDIA ($($gpu -join ', ')). Chay bang CPU, se cham: chon mo hinh yolo11n.pt." }

# 3. Camera
$cam = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
    Where-Object { $_.Class -in 'Camera', 'Image' -and $_.Status -eq 'OK' })
if ($cam.Count) { Write-Ok "Camera: $(($cam.FriendlyName) -join ', ')" }
else { Write-Bad "Khong thay camera nao. Cam webcam hoac bat camera cua laptop." }

# 4. Mang, khoa canh bao, dien thoai nhan (gui thu kieu KHONG ban that)
try {
    $cfg = Get-Content (Join-Path $dir 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $cfg.alert_key) {
        # Ban tai tu GitHub khong kem khoa: hoi mot lan roi luu vao config.json (UTF-8 khong BOM).
        $k = (Read-Host "Dan KHOA CANH BAO roi bam Enter (de trong de bo qua)").Trim()
        if ($k) {
            $cfg.alert_key = $k
            [IO.File]::WriteAllText((Join-Path $dir 'config.json'), ($cfg | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
        }
    }
    if (-not $cfg.alert_key) { Write-Bad "Chua co khoa canh bao: chay lai CAI_DAT.bat hoac dien trong chuong trinh." }
    else {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $body = @{ event_id = "check-$([guid]::NewGuid().ToString('N').Substring(0,10))"; kind = 'test'; dry_run = $true } | ConvertTo-Json
        $r = Invoke-RestMethod -Method Post -Uri ($cfg.alert_url.TrimEnd('/') + '/api/alert/trigger') `
            -Headers @{ 'x-alert-key' = $cfg.alert_key } -ContentType 'application/json' -Body $body -TimeoutSec 20
        if ($r.recipients -ge 1) { Write-Ok "Ket noi he thong tot, $($r.recipients) tai khoan se nhan canh bao." }
        else { Write-Warn "Ket noi duoc nhung chua ai nhan: bat 'Nhan canh bao thu nghiem' trong app." }
    }
} catch {
    $code = $null
    if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
    if ($code -eq 401) { Write-Bad "Khoa canh bao sai." }
    elseif ($code -eq 404) { Write-Bad "Chua co dien thoai nao bat 'Nhan canh bao thu nghiem'." }
    elseif ($code) { Write-Bad "He thong tra loi ma $code." }
    else { Write-Bad "Khong ket noi duoc. Kiem tra mang. ($($_.Exception.Message))" }
}

# 5. Nguon dien
if (Get-CimInstance Win32_Battery) { Write-Host "[ i ]   Khi demo nen cam sac va tat che do ngu cua laptop." }

# 6. Loi tat ngoai Desktop
if (Test-Path $exe) {
    try {
        $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Viegrand ROI Monitor.lnk'
        $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
        $s.TargetPath = $exe
        $s.WorkingDirectory = $dir
        $s.Save()
        Write-Ok "Da tao loi tat 'Viegrand ROI Monitor' ngoai Desktop."
    } catch { Write-Warn "Khong tao duoc loi tat: $($_.Exception.Message)" }
}

Write-Host ""
if ($script:loi) { Write-Host "KET QUA: con $($script:loi) loi can xu ly truoc khi demo." -ForegroundColor Red }
elseif ($script:canhBao) { Write-Host "KET QUA: chay duoc, co $($script:canhBao) diem nen xem lai." -ForegroundColor Yellow }
else { Write-Host "KET QUA: may san sang. Mo loi tat ngoai Desktop: Ve vung -> Gui thu -> Bat dau." -ForegroundColor Green }
