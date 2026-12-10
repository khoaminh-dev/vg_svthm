"""
Viegrand ROI Monitor - chuong trinh chay tren laptop (co GPU cang tot).

  Khong tham so  -> mo cua so thiet lap (nguoi dung bam nut, khong can go lenh)
  draw / run ... -> chay thang che do dong lenh (cung tham so nhu roi_monitor.py)

Cua so thiet lap khong tu chay YOLO ma goi lai chinh chuong trinh nay voi tham so "run",
de cua so camera cua OpenCV chay trong tien trinh rieng (on dinh tren Windows).
"""
import os
import subprocess
import sys
import threading
import time
import uuid

import netchoose
from app_paths import APP_DIR, FROZEN

LOG_FILE = APP_DIR / "roi_monitor.log"


def _fix_streams():
    """Ban dong goi khong cua so dong lenh: sys.stdout/stderr la None -> print() se loi. Ghi vao nhat ky."""
    if sys.stdout is None or sys.stderr is None:
        f = open(LOG_FILE, "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = f
        if sys.stderr is None:
            sys.stderr = f


def _child_cmd(*args):
    return ([sys.executable] if FROZEN else [sys.executable, os.path.abspath(__file__)]) + [str(a) for a in args]


# --------------------------------------------------------------------------- GUI
def gui():
    import tkinter as tk
    from tkinter import messagebox, ttk

    import app_config
    from alert_client import AlertClient

    cfg = app_config.load()
    root = tk.Tk()
    root.title("Viegrand ROI Monitor")
    root.geometry("600x700")
    root.minsize(560, 640)
    pad = {"padx": 10, "pady": 4}

    vars_ = {
        "alert_url": tk.StringVar(value=cfg["alert_url"]),
        "alert_key": tk.StringVar(value=cfg["alert_key"]),
        "camera_name": tk.StringVar(value=cfg["camera_name"]),
        "source": tk.StringVar(value=cfg["source"]),
        "model": tk.StringVar(value=cfg["model"]),
        "device": tk.StringVar(value=cfg["device"]),
        "alert_enabled": tk.BooleanVar(value=cfg["alert_enabled"]),
        "beep": tk.BooleanVar(value=cfg["beep"]),
        "esp_mode": tk.StringVar(value=cfg["esp_mode"]),
        "wifi_name": tk.StringVar(value=cfg["wifi_name"]),
    }

    frm = ttk.LabelFrame(root, text="Cài đặt")
    frm.pack(fill="x", padx=10, pady=8)
    frm.columnconfigure(1, weight=1)

    def row(r, label, key, show=None, values=None):
        ttk.Label(frm, text=label).grid(row=r, column=0, sticky="w", **pad)
        if values:
            w = ttk.Combobox(frm, textvariable=vars_[key], values=values)
        else:
            w = ttk.Entry(frm, textvariable=vars_[key], show=show)
        w.grid(row=r, column=1, sticky="ew", **pad)

    row(0, "Địa chỉ hệ thống", "alert_url")
    row(1, "Khoá cảnh báo", "alert_key", show="•")
    row(2, "Tên camera", "camera_name")
    row(3, "Nguồn (0 = webcam)", "source")
    row(4, "Mô hình", "model", values=["yolo11m.pt", "yolo11n.pt", "yolo11s.pt", "yolo11l.pt"])
    row(5, "Thiết bị", "device", values=["auto", "0", "cpu"])
    row(6, "Mạng WiFi laptop", "wifi_name", values=netchoose.CHOICES)
    ttk.Button(frm, text="Nối mạng", command=lambda: do_wifi()).grid(row=6, column=2, padx=(0, 10))
    row(7, "Cảm biến ESP", "esp_mode", values=["auto", "wifi", "cable"])
    ttk.Label(frm, text="auto: tự chọn · wifi: không dây · cable: cắm dây USB", foreground="#555").grid(
        row=8, column=1, sticky="w", padx=10)
    ttk.Checkbutton(frm, text="Gửi cảnh báo về điện thoại", variable=vars_["alert_enabled"]).grid(
        row=9, column=0, columnspan=2, sticky="w", **pad)
    ttk.Checkbutton(frm, text="Kêu chuông trên máy tính khi cảnh báo", variable=vars_["beep"]).grid(
        row=10, column=0, columnspan=2, sticky="w", **pad)

    status_var = tk.StringVar(value="Chưa chạy")
    note_var = tk.StringVar(value="")
    proc = {"p": None}

    def collect():
        cfg_new = {k: v.get() for k, v in vars_.items()}
        cfg_new.update({k: cfg[k] for k in ("imgsz", "conf", "smooth", "analyze_sec", "alert_after_sec")})
        cfg_new["source"] = str(cfg_new["source"]).strip() or "0"
        cfg_new["alert_url"] = cfg_new["alert_url"].strip()
        cfg_new["alert_key"] = cfg_new["alert_key"].strip()
        app_config.save(cfg_new)
        return cfg_new

    def running():
        return proc["p"] is not None and proc["p"].poll() is None

    def spawn(*args):
        args = [str(a) for a in args]   # config.json co the chua so (imgsz, conf...)
        flags = 0x08000000 if sys.platform == "win32" else 0    # CREATE_NO_WINDOW
        log = open(LOG_FILE, "a", encoding="utf-8", buffering=1)
        log.write(f"\n=== {time.strftime('%Y-%m-%d %H:%M:%S')} {' '.join(args)} ===\n")
        return subprocess.Popen(_child_cmd(*args), stdout=log, stderr=log, creationflags=flags, cwd=str(APP_DIR))

    def do_draw():
        if running():
            messagebox.showinfo("Đang chạy", "Hãy dừng giám sát trước khi vẽ lại vùng.")
            return
        c = collect()
        spawn("draw", "--source", c["source"])
        note_var.set("Cửa sổ vẽ vùng đã mở: chấm 4 điểm vùng 1 (xanh), 4 điểm vùng 2 (đỏ), bấm S để lưu.")

    def do_test():
        c = collect()
        if not c["alert_url"] or not c["alert_key"]:
            messagebox.showwarning("Thiếu thông tin", "Điền địa chỉ hệ thống và khoá cảnh báo trước.")
            return
        note_var.set("Đang gửi thử...")

        def work():
            cl = AlertClient(c["alert_url"], c["alert_key"])
            code, data = cl.trigger("test-" + uuid.uuid4().hex[:10], "test",
                                    "Thử cảnh báo từ ROI Monitor", c["camera_name"])
            if code == 200:
                n = data.get("recipients", 0)
                msg = (f"Đã gửi. {n} điện thoại nhận được." if n else
                       "Kết nối tốt nhưng chưa có ai nhận: bật 'Nhận cảnh báo thử nghiệm' trong app (Hồ sơ → Thông báo).")
            elif code == 401:
                msg = "Khoá cảnh báo sai."
            elif code == 404:
                msg = "Chưa có điện thoại nào bật 'Nhận cảnh báo thử nghiệm'."
            elif code == 429:
                msg = f"Gửi quá nhanh, thử lại sau {data.get('retry_after', 10)} giây."
            elif code == 503:
                msg = "Hệ thống đang tắt tính năng cảnh báo."
            elif code == 0:
                msg = "Không kết nối được. Kiểm tra mạng và địa chỉ hệ thống."
            else:
                msg = f"Lỗi {code}: {data.get('error')}"
            root.after(0, lambda: note_var.set(msg))

        threading.Thread(target=work, daemon=True).start()

    def do_start():
        if running():
            return
        c = collect()
        if not (APP_DIR / "rois.json").exists():
            messagebox.showwarning("Chưa có vùng", "Bấm 'Vẽ vùng' trước.")
            return
        if c["alert_enabled"] and not (c["alert_url"] and c["alert_key"]):
            messagebox.showwarning("Thiếu khoá", "Điền khoá cảnh báo, hoặc bỏ chọn 'Gửi cảnh báo về điện thoại'.")
            return
        args = ["run", "--source", c["source"], "--model", c["model"], "--device", c["device"],
                "--imgsz", c["imgsz"], "--conf", c["conf"], "--smooth", c["smooth"],
                "--analyze-sec", c["analyze_sec"], "--camera-name", c["camera_name"],
                "--alert-after-sec", c["alert_after_sec"]]
        if c["alert_enabled"]:
            args.append("--alert")
        if not c["beep"]:
            args.append("--no-beep")
        proc["p"] = spawn(*args)
        note_var.set("Đang chạy. Cửa sổ camera: Q thoát.")
        refresh_buttons()

    def do_wifi():
        name = vars_["wifi_name"].get()
        note_var.set(f"Đang nối mạng {name}...")

        def work():
            ok, msg = netchoose.connect(name)
            root.after(0, lambda: note_var.set(msg))

        threading.Thread(target=work, daemon=True).start()

    def do_stop():
        p = proc["p"]
        if p and p.poll() is None:
            p.terminate()
        note_var.set("Đã dừng.")
        refresh_buttons()

    btns = ttk.Frame(root)
    btns.pack(fill="x", padx=10, pady=4)
    b_draw = ttk.Button(btns, text="1. Vẽ vùng", command=do_draw)
    b_test = ttk.Button(btns, text="2. Gửi thử cảnh báo", command=do_test)
    b_start = ttk.Button(btns, text="3. Bắt đầu giám sát", command=do_start)
    b_stop = ttk.Button(btns, text="Dừng", command=do_stop)
    for i, b in enumerate((b_draw, b_test, b_start, b_stop)):
        b.grid(row=0, column=i, padx=4, sticky="ew")
        btns.columnconfigure(i, weight=1)

    def refresh_buttons():
        b_start.state(["disabled"] if running() else ["!disabled"])
        b_stop.state(["!disabled"] if running() else ["disabled"])

    ttk.Label(root, textvariable=status_var, font=("Segoe UI", 13, "bold")).pack(anchor="w", padx=12, pady=(10, 0))
    ttk.Label(root, textvariable=note_var, wraplength=520, foreground="#555").pack(anchor="w", padx=12, pady=2)

    ttk.Label(root, text="Nhật ký gần nhất").pack(anchor="w", padx=12, pady=(8, 0))
    logbox = tk.Text(root, height=12, state="disabled", font=("Consolas", 9))
    logbox.pack(fill="both", expand=True, padx=10, pady=(0, 10))

    def tick():
        refresh_buttons()
        try:
            import json
            st = json.loads((APP_DIR / "status.json").read_text(encoding="utf-8"))
            status_var.set(("Trạng thái: " + st.get("text", "")) if running() else "Chưa chạy")
        except Exception:
            status_var.set("Đang khởi động..." if running() else "Chưa chạy")
        try:
            tail = LOG_FILE.read_text(encoding="utf-8", errors="replace").splitlines()[-40:]
        except OSError:
            tail = []
        logbox.configure(state="normal")
        logbox.delete("1.0", "end")
        logbox.insert("end", "\n".join(tail))
        logbox.see("end")
        logbox.configure(state="disabled")
        root.after(1500, tick)

    def on_close():
        if running():
            if not messagebox.askyesno("Thoát", "Đang giám sát. Dừng và thoát?"):
                return
            proc["p"].terminate()
        root.destroy()

    root.protocol("WM_DELETE_WINDOW", on_close)
    refresh_buttons()
    tick()
    root.mainloop()


def main():
    _fix_streams()
    if len(sys.argv) > 1:
        import roi_monitor
        roi_monitor.main()
    else:
        gui()


if __name__ == "__main__":
    main()
