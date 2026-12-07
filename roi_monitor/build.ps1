# Dong goi Viegrand ROI Monitor thanh thu muc chay duoc tren Windows (khong can cai Python).
# Chay: powershell -ExecutionPolicy Bypass -File build.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$py = ".\build_env\Scripts\python.exe"
if (-not (Test-Path $py)) { throw "Chua co build_env. Xem README muc 'Dong goi'." }

& $py -c "import torch; print('torch', torch.__version__, 'cuda build:', torch.version.cuda)"
Remove-Item -Recurse -Force build, dist -ErrorAction SilentlyContinue

& $py -m PyInstaller --noconfirm --onedir --windowed --name ViegrandROI `
    --collect-data ultralytics --collect-all torchvision --hidden-import tkinter --hidden-import winsound `
    viegrand_roi.py

$out = "dist\ViegrandROI"
# Mo hinh dat canh exe de nguoi dung thay duoc / thay duoc
foreach ($m in "yolo11m.pt", "yolo11n.pt") {
    $src = if (Test-Path $m) { $m } elseif (Test-Path "..\$m") { "..\$m" } else { $null }
    if ($src) { Copy-Item $src $out } else { Write-Warning "Khong thay $m" }
}
Copy-Item README_NGUOI_NHAN.txt $out -ErrorAction SilentlyContinue
# config mau (khoa de trong; dien khi giao may)
if (Test-Path "config.json") { Copy-Item config.json $out }
Write-Host "Xong: $out"
