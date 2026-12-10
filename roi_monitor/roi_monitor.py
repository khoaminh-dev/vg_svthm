"""
ROI monitor: ve 2 vung (moi vung 4 diem), nhan dien nguoi bang YOLO, tra ve trang thai.

  Vung 1 co nguoi -> SLEEPING   (dang ngu, binh thuong)
  Vung 2 co nguoi -> DANGER     (nguy hiem, can kiem tra)
  DANGER -> vung 1: hien ANALYZING (dang phan tich) 3 giay roi moi bao SLEEPING
  Phim H hoac nut tren man hinh: an/hien vung (vung van hoat dong khi an)
  Khong vung nao  -> NO_PERSON  (khong co nguoi)
  (Co nguoi o ca 2 vung -> uu tien DANGER)

Cach dung:
  python roi_monitor.py draw --source video.mp4      # ve vung, bam S de luu
  python roi_monitor.py run  --source video.mp4      # nhan dien
  python roi_monitor.py run  --source 0              # webcam
  python roi_monitor.py run  --source rtsp://...     # camera IP
"""
import argparse
import json
import sys
import time
from collections import Counter, deque
from pathlib import Path

import cv2
import numpy as np

from app_paths import APP_DIR

ROI_FILE = APP_DIR / "rois.json"
STATUS_FILE = APP_DIR / "status.json"

ZONES = {
    1: {"name": "Vung 1", "color": (0, 200, 0)},   # BGR xanh
    2: {"name": "Vung 2", "color": (0, 0, 255)},   # BGR do
}
STATUS = {
    "NO_PERSON": {"text": "Khong co nguoi", "color": (160, 160, 160)},
    "SLEEPING": {"text": "Dang ngu - binh thuong", "color": (0, 200, 0)},
    "DANGER": {"text": "NGUY HIEM - can kiem tra", "color": (0, 0, 255)},
    "ANALYZING": {"text": "Dang phan tich...", "color": (0, 215, 255)},
}


def is_webcam(src):
    return str(src).isdigit()


def open_source(src):
    if is_webcam(src):
        idx = int(src)
        # Windows: DirectShow mo webcam nhanh va on dinh hon backend mac dinh
        cap = cv2.VideoCapture(idx, cv2.CAP_DSHOW) if sys.platform == "win32" else cv2.VideoCapture(idx)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    else:
        cap = cv2.VideoCapture(src)
    if not cap.isOpened():
        hint = " (thu --source 1 neu may co nhieu camera, va dong app khac dang dung camera)" if is_webcam(src) else ""
        raise SystemExit(f"Khong mo duoc nguon: {src}{hint}")
    return cap


def grab_frame_for_drawing(cap, src, skip):
    """Webcam: hien hinh truc tiep de chinh goc may, bam SPACE/ENTER de chup. Video: lay khung dau."""
    if not is_webcam(src):
        for _ in range(skip):
            cap.read()
        ok, frame = cap.read()
        return frame if ok else None
    win = "Chinh camera - SPACE de chup, Q de thoat"
    frame = None
    while True:
        ok, img = cap.read()
        if not ok:
            continue
        frame = img
        view = img.copy()
        cv2.putText(view, "Chinh goc camera, bam SPACE de chup hinh ve vung", (10, 28),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
        cv2.imshow(win, view)
        k = cv2.waitKey(1) & 0xFF
        if k in (32, 13):
            break
        if k in (ord("q"), 27) or cv2.getWindowProperty(win, cv2.WND_PROP_VISIBLE) < 1:
            frame = None
            break
    cv2.destroyWindow(win)
    return frame


# --------------------------------------------------------------------------- ROI
def load_rois(width, height):
    if not ROI_FILE.exists():
        raise SystemExit("Chua co rois.json. Chay 'draw' truoc de ve vung.")
    data = json.loads(ROI_FILE.read_text(encoding="utf-8"))
    rois = {}
    for zid in (1, 2):
        pts = data.get(str(zid))
        if not pts or len(pts) != 4:
            raise SystemExit(f"rois.json thieu vung {zid}. Ve lai bang 'draw'.")
        rois[zid] = np.array([[x * width, y * height] for x, y in pts], np.int32)
    return rois


def draw_mode(args):
    cap = open_source(args.source)
    frame = grab_frame_for_drawing(cap, args.source, args.skip)
    cap.release()
    if frame is None:
        raise SystemExit("Khong lay duoc khung hinh de ve vung.")
    h, w = frame.shape[:2]
    points = {1: [], 2: []}
    if ROI_FILE.exists():               # nap lai vung cu de chinh sua
        old = json.loads(ROI_FILE.read_text(encoding="utf-8"))
        for zid in (1, 2):
            if old.get(str(zid)):
                points[zid] = [(int(x * w), int(y * h)) for x, y in old[str(zid)]]

    current = [1 if len(points[1]) < 4 else 2]

    def on_mouse(event, x, y, *_):
        if event != cv2.EVENT_LBUTTONDOWN:
            return
        zid = current[0]
        if len(points[zid]) < 4:
            points[zid].append((x, y))
            if len(points[zid]) == 4 and zid == 1 and len(points[2]) < 4:
                current[0] = 2

    win = "Ve vung (click 4 diem moi vung)"
    cv2.namedWindow(win)
    cv2.setMouseCallback(win, on_mouse)
    msg = ""
    while True:
        img = frame.copy()
        for zid, pts in points.items():
            col = ZONES[zid]["color"]
            if len(pts) >= 2:
                cv2.polylines(img, [np.array(pts, np.int32)], len(pts) == 4, col, 2)
            if len(pts) == 4:
                overlay = img.copy()
                cv2.fillPoly(overlay, [np.array(pts, np.int32)], col)
                img = cv2.addWeighted(overlay, 0.25, img, 0.75, 0)
            for i, p in enumerate(pts):
                cv2.circle(img, p, 5, col, -1)
                cv2.putText(img, f"{zid}.{i + 1}", (p[0] + 6, p[1] - 6),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.5, col, 2)
        done = len(points[1]) == 4 and len(points[2]) == 4
        hint = (f"Dang ve {ZONES[current[0]]['name']} ({len(points[current[0]])}/4)"
                if not done else "Du 2 vung. Bam S de luu")
        cv2.putText(img, hint + "  |  U:undo  R:ve lai  S:luu  Q:thoat", (10, 24),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2)
        if msg:
            cv2.putText(img, msg, (10, 52), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 255, 255), 2)
        cv2.imshow(win, img)
        k = cv2.waitKey(30) & 0xFF
        if k in (ord("q"), 27):
            break
        elif k == ord("u"):
            zid = current[0]
            if not points[zid] and zid == 2:
                zid = current[0] = 1
            if points[zid]:
                points[zid].pop()
        elif k == ord("r"):
            points[1].clear()
            points[2].clear()
            current[0] = 1
        elif k == ord("s"):
            if not done:
                msg = "Chua du 4 diem cho ca 2 vung!"
            else:
                data = {str(z): [[round(x / w, 5), round(y / h, 5)] for x, y in p]
                        for z, p in points.items()}
                data["frame_size"] = [w, h]
                ROI_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")
                msg = f"Da luu -> {ROI_FILE.name}"
                print(msg)
        if cv2.getWindowProperty(win, cv2.WND_PROP_VISIBLE) < 1:
            break
    cv2.destroyAllWindows()


# --------------------------------------------------------------------- detection
def person_in_zone(box, zone_poly, frame_shape, min_overlap):
    """Nguoi coi la trong vung neu tam bbox nam trong vung, hoac >= min_overlap dien tich bbox nam trong vung."""
    x1, y1, x2, y2 = box
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    if cv2.pointPolygonTest(zone_poly.astype(np.float32), (float(cx), float(cy)), False) >= 0:
        return True
    h, w = frame_shape[:2]
    x1, y1, x2, y2 = max(int(x1), 0), max(int(y1), 0), min(int(x2), w), min(int(y2), h)
    if x2 <= x1 or y2 <= y1:
        return False
    mask = np.zeros((h, w), np.uint8)
    cv2.fillPoly(mask, [zone_poly], 255)
    inside = cv2.countNonZero(mask[y1:y2, x1:x2])
    return inside / float((x2 - x1) * (y2 - y1)) >= min_overlap


def decide(in_zone1, in_zone2):
    if in_zone2:
        return "DANGER"          # uu tien canh bao
    if in_zone1:
        return "SLEEPING"
    return "NO_PERSON"


class StatusTracker:
    """Trang thai bao ra ngoai. Tu DANGER sang SLEEPING (vung an toan) phai qua pha
    "ANALYZING" du `analyze_sec` giay moi bao SLEEPING. Neu trong luc do quay lai
    DANGER thi huy; chuyen sang NO_PERSON thi bao ngay."""

    def __init__(self, analyze_sec):
        self.analyze_sec = analyze_sec
        self.reported = "NO_PERSON"
        self.analyzing_since = None

    def update(self, cand, now):
        if self.reported == "DANGER":
            if cand == "SLEEPING":
                if self.analyzing_since is None:
                    self.analyzing_since = now
                if now - self.analyzing_since >= self.analyze_sec:
                    self.reported, self.analyzing_since = "SLEEPING", None
            else:
                self.analyzing_since = None
                self.reported = cand
        else:
            self.reported = cand
        return "ANALYZING" if self.analyzing_since is not None else self.reported


def encode_snapshot(frame, max_width=960, max_bytes=300_000):
    """Khung hinh -> JPEG nho de gui kem canh bao; None neu khong nen duoc du nho."""
    if frame is None:
        return None
    h, w = frame.shape[:2]
    if w > max_width:
        frame = cv2.resize(frame, (max_width, int(h * max_width / w)))
    for quality in (75, 55, 35):
        ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
        if ok and len(buf) <= max_bytes:
            return buf.tobytes()
    return None


def run_mode(args):
    from ultralytics import YOLO

    from app_config import resolve_device
    from app_paths import find_model

    args.device = resolve_device(args.device) if args.device else None
    print(f"Thiet bi: {args.device or 'mac dinh'}", flush=True)
    model = YOLO(find_model(args.model))
    cap = open_source(args.source)
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    rois = load_rois(w, h)
    writer = None
    if args.save:
        fps = cap.get(cv2.CAP_PROP_FPS) or 25
        writer = cv2.VideoWriter(args.save, cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))

    history = deque(maxlen=args.smooth)   # lam muot: lay trang thai da so de khong nhay
    tracker = StatusTracker(args.analyze_sec)
    alerts = None
    if args.alert:
        from alert_client import AlertClient, AlertManager
        client = AlertClient.from_env()
        if client is None:                       # khong co bien moi truong -> doc config.json canh chuong trinh
            from app_config import load
            cfg = load()
            if cfg["alert_url"] and cfg["alert_key"]:
                client = AlertClient(cfg["alert_url"], cfg["alert_key"])
        if client is None:
            raise SystemExit("--alert can ALERT_URL + ALERT_API_KEY (bien moi truong) hoac alert_url + alert_key trong config.json.")
        alerts = AlertManager(client, camera=args.camera_name, after_sec=args.alert_after_sec,
                              beep=not args.no_beep, dry_run=args.alert_dry_run)
        latest = {"frame": None}            # khung hinh da ve khung nguoi, de chup gui kem canh bao
        alerts.snapshot = lambda: encode_snapshot(latest["frame"])
        alerts.start()
    analyzing_since = None
    last_print = None
    play_film = False                     # V: thoat giam sat roi chieu phim + anh toan man hinh
    # Mac dinh luc mo: an vung ROI (H) va tat thong bao tu dong (G); bam H / G de bat lai. Phim B van gui duoc.
    ui = {"show_roi": False, "alerts_on": False, "manual": False}  # an/hien vung (vung van hoat dong khi an)
    win = "ROI monitor"

    if not args.headless:
        cv2.namedWindow(win)
        from health_panel import HealthPanel
        panel = HealthPanel()

    while True:
        ok, frame = cap.read()
        if not ok:
            break
        manual = ui["manual"]                 # B: bao thu cong, tat nhan dien ROI tu dong de khong bao trung
        # van chay mo hinh de ve khung nguoi (bbox); khi bao thu cong chi bo phan quyet dinh theo vung va canh bao
        res = model.predict(frame, classes=[0], conf=args.conf, imgsz=args.imgsz,
                            device=args.device, verbose=False)[0]
        boxes = res.boxes.xyxy.cpu().numpy() if res.boxes is not None else []
        in1 = in2 = False
        person_marks = []
        for b in boxes:
            z1 = person_in_zone(b, rois[1], frame.shape, args.overlap)
            z2 = person_in_zone(b, rois[2], frame.shape, args.overlap)
            in1 |= z1
            in2 |= z2
            person_marks.append((b, z1, z2))
        now = time.monotonic()
        if not manual:
            history.append(decide(in1, in2))
            cand = Counter(history).most_common(1)[0][0]
            shown = tracker.update(cand, now)
            analyzing_since = tracker.analyzing_since
        else:
            shown = "MANUAL"
        if alerts and not manual:
            # G: tat thong bao (khong gui, khong keu chuong); ANALYZING van tinh la dang nguy hiem khi dang bat
            alerts.update(tracker.reported if ui["alerts_on"] else "MUTED", now)

        if shown != last_print and not manual:
            print(f"[{time.strftime('%H:%M:%S')}] {shown} - {STATUS[shown]['text']}")
            STATUS_FILE.write_text(json.dumps(
                {"status": shown, "text": STATUS[shown]["text"], "time": time.time()},
                ensure_ascii=False), encoding="utf-8")
            last_print = shown

        if ui["show_roi"] and not manual:
            for zid, poly in rois.items():
                col = ZONES[zid]["color"]
                overlay = frame.copy()
                cv2.fillPoly(overlay, [poly], col)
                frame = cv2.addWeighted(overlay, 0.18, frame, 0.82, 0)
                cv2.polylines(frame, [poly], True, col, 2)
                cv2.putText(frame, ZONES[zid]["name"], tuple(poly[0]), cv2.FONT_HERSHEY_SIMPLEX, 0.6, col, 2)
        for b, z1, z2 in person_marks:
            # an vung thi khung nguoi cung khong to mau theo vung (tranh lo vi tri vung)
            col = (ZONES[2]["color"] if z2 else ZONES[1]["color"] if z1 else (200, 200, 200)) \
                if ui["show_roi"] and not manual else (200, 200, 200)
            cv2.rectangle(frame, (int(b[0]), int(b[1])), (int(b[2]), int(b[3])), col, 2)
        st = STATUS[shown] if not manual else {"text": "", "color": (0, 0, 255)}
        label = f"{shown}: {st['text']}" if not manual else ""
        if shown == "ANALYZING":
            left = max(0.0, args.analyze_sec - (now - analyzing_since))
            label = f"{shown}: {st['text']} ({left:.1f}s)"
        cv2.rectangle(frame, (0, 0), (w, 40), (0, 0, 0), -1)
        cv2.putText(frame, label, (10, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.8, st["color"], 2)
        if alerts and ui["alerts_on"] and alerts.status_text():
            cv2.putText(frame, alerts.status_text(), (10, h - 14), cv2.FONT_HERSHEY_SIMPLEX, 0.7,
                        (0, 215, 255), 2)

        if alerts:
            latest["frame"] = frame
        if writer:
            writer.write(frame)          # video ghi ra khong co nut bam
        if not args.headless:
            cv2.imshow(win, panel.draw(frame, ui["show_roi"]))
            k = cv2.waitKey(1) & 0xFF
            if k in (ord("q"), 27):
                break
            if k in (ord("v"), ord("V")):
                play_film = True
                break
            if k in (ord("b"), ord("B")) and alerts:
                ui["manual"] = not ui["manual"]
                if ui["manual"]:
                    alerts.trigger_now()
                else:                          # tro lai tu dong: bo trang thai cu, doi nhan dien moi
                    alerts.cancel()
                    history.clear()
                    tracker = StatusTracker(args.analyze_sec)
            if k in (ord("g"), ord("G")) and alerts:
                ui["alerts_on"] = not ui["alerts_on"]
            if k == ord("h"):
                ui["show_roi"] = not ui["show_roi"]
    cap.release()
    if alerts:
        alerts.stop()
    if writer:
        writer.release()
    cv2.destroyAllWindows()
    if play_film:                          # camera, khung so, canh bao da tat o tren
        import presenter
        ok, msg = presenter.play()
        print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    d = sub.add_parser("draw", help="ve 2 vung")
    d.add_argument("--source", default="0", help="webcam (0), file video hoac rtsp://")
    d.add_argument("--skip", type=int, default=5, help="so khung bo qua truoc khi chup")
    d.set_defaults(fn=draw_mode)

    r = sub.add_parser("run", help="nhan dien nguoi")
    r.add_argument("--source", default="0")
    r.add_argument("--model", default="yolo11m.pt",
                   help="yolo11n/s/m/l/x.pt (x chinh xac nhat, can GPU cho muot)")
    r.add_argument("--conf", type=float, default=0.35)
    r.add_argument("--imgsz", type=int, default=960)
    r.add_argument("--device", default=None, help="cpu / 0 (GPU)")
    r.add_argument("--overlap", type=float, default=0.4,
                   help="ti le bbox nam trong vung de tinh la 'trong vung' (ngoai quy tac tam bbox)")
    r.add_argument("--smooth", type=int, default=5, help="so khung lam muot trang thai")
    r.add_argument("--analyze-sec", type=float, default=3.0,
                   help="giay 'dang phan tich' khi chuyen tu NGUY HIEM sang vung an toan, het thoi gian moi bao")
    r.add_argument("--alert", action="store_true",
                   help="gui bao dong toi dien thoai khi DANGER keo dai (can ALERT_URL, ALERT_API_KEY)")
    r.add_argument("--alert-after-sec", type=float, default=5.0,
                   help="DANGER phai keo dai bao nhieu giay moi gui bao dong")
    r.add_argument("--camera-name", default="Webcam", help="ten camera hien trong tin bao dong (toi da 60 ky tu)")
    r.add_argument("--no-beep", action="store_true", help="khong keu chuong tren may tinh")
    r.add_argument("--alert-dry-run", action="store_true", help="gui kem dry_run:true (may chu khong gui that)")
    r.add_argument("--hide-roi", action="store_true", help="khoi dong o che do an vung (bam H de hien)")
    r.add_argument("--save", default=None, help="ghi video ket qua ra file .mp4")
    r.add_argument("--headless", action="store_true", help="khong mo cua so")
    r.set_defaults(fn=run_mode)

    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
