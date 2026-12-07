"""Thu muc cua chuong trinh: canh file .exe khi da dong goi, canh file .py khi chay tu ma nguon.
rois.json, config.json, status.json, nhat ky deu nam o day (nguoi dung de sua/sao chep)."""
import sys
from pathlib import Path

FROZEN = getattr(sys, "frozen", False)
APP_DIR = Path(sys.executable).resolve().parent if FROZEN else Path(__file__).resolve().parent
# Du lieu di kem (mo hinh yolo): PyInstaller onedir dat trong _internal; neu khong co thi tim canh exe.
BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", APP_DIR))


def find_model(name):
    """Tra ve duong dan model: ten dung ngay canh exe, trong goi dong goi, hoac de nguyen (ultralytics tu tai)."""
    p = Path(name)
    if p.is_absolute() and p.exists():
        return str(p)
    for base in (APP_DIR, BUNDLE_DIR, APP_DIR / "models"):
        cand = base / name
        if cand.exists():
            return str(cand)
    return name
