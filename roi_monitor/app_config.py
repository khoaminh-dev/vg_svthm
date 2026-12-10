"""config.json canh chuong trinh. Nguoi nhan chi can mo file nay (hoac cua so thiet lap) la xong."""
import json

from app_paths import APP_DIR

CONFIG_FILE = APP_DIR / "config.json"

DEFAULTS = {
    "alert_url": "https://vgsvthm.vercel.app",
    "alert_key": "",
    "camera_name": "Webcam laptop",
    "source": "0",              # 0 = webcam; hoac duong dan video, rtsp://...
    "model": "yolo11m.pt",
    "device": "auto",           # auto: GPU neu co, khong thi CPU; hoac "cpu", "0"
    "imgsz": 960,
    "conf": 0.35,
    "smooth": 5,
    "analyze_sec": 3.0,
    "alert_after_sec": 5.0,
    "beep": True,
    "alert_enabled": True,
    "wifi_name": "(giu nguyen)",  # mang WiFi cho laptop: ten mang, hoac (giu nguyen)
    "esp_mode": "auto",         # cam bien ESP: auto (WiFi hoac cap USB, cai nao co du lieu), wifi, cable (chi cap USB)
}


def load():
    cfg = dict(DEFAULTS)
    if CONFIG_FILE.exists():
        try:
            cfg.update({k: v for k, v in json.loads(CONFIG_FILE.read_text(encoding="utf-8")).items() if k in DEFAULTS})
        except (ValueError, OSError):
            pass                 # file hong -> dung mac dinh, khong lam sap
    return cfg


def save(cfg):
    out = {k: cfg.get(k, DEFAULTS[k]) for k in DEFAULTS}
    CONFIG_FILE.write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")


def resolve_device(device):
    """'auto' -> '0' neu CUDA san sang, nguoc lai 'cpu'."""
    if str(device).lower() != "auto":
        return str(device)
    try:
        import torch
        return "0" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "cpu"
