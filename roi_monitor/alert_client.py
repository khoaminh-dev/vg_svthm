"""
Client bao dong cho ROI monitor -> Viegrand API (dien thoai nguoi than).

Hop dong (do phia may chu dinh nghia):
  POST {ALERT_URL}/api/alert/trigger   gui bao dong (header x-alert-key)
  GET  {ALERT_URL}/api/alert/status?event_id=...   hoi da co nguoi bam "Toi da nhan" chua

Cau hinh bang BIEN MOI TRUONG (khong ghi cung trong code, khong in khoa ra log):
  ALERT_URL      vi du https://ten-du-an.vercel.app
  ALERT_API_KEY  khoa do chu du an dat

Hanh vi (AlertManager):
  * Chi gui khi DANGER keo dai >= after_sec giay.
  * MOT event_id cho ca dot nguy hiem; loi mang thi thu lai voi CUNG event_id.
  * Sau khi gui, hoi trang thai moi ~2 giay; acked -> tat chuong, khong gui lai trong cung dot.
  * Chi mo dot moi khi trang thai ve binh thuong roi lai nguy hiem.
  * Qua 120 giay van pending -> gui event moi (kind "danger"), cach lan gui truoc >= 10 giay.
  * 429 cooldown la binh thuong: doi retry_after roi thu lai CUNG event_id (khong tao id moi de ne).
  * 401 / 404 no_target / 503 alert_disabled la loi cau hinh: chi ghi log, van keu chuong cuc bo.
  * Moi request timeout 8 giay; moi loi deu duoc bat, khong lam sap chuong trinh.
"""
import base64
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

TIMEOUT_SEC = 8
POLL_SEC = 2.0
PENDING_LIMIT_SEC = 120
MIN_RESEND_SEC = 10
NETWORK_RETRY_SEC = 3
CONFIG_RETRY_SEC = 30
SOURCE = "roi_monitor"


def _parse(raw):
    try:
        return json.loads(raw.decode("utf-8")) if raw else {}
    except (ValueError, UnicodeDecodeError):
        return {}


class AlertClient:
    """Goi 2 endpoint. Moi ham tra (http_status, du_lieu_json); loi mang tra (0, {"error": "network"})."""

    def __init__(self, base_url, api_key, timeout=TIMEOUT_SEC):
        self.base_url = base_url.rstrip("/")
        self._api_key = api_key
        self.timeout = timeout

    @classmethod
    def from_env(cls):
        url = os.environ.get("ALERT_URL", "").strip()
        key = os.environ.get("ALERT_API_KEY", "").strip()
        if not url or not key:
            return None
        return cls(url, key)

    def _request(self, method, path, body=None):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            self.base_url + path, data=data, method=method,
            headers={"x-alert-key": self._api_key, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                return r.status, _parse(r.read())
        except urllib.error.HTTPError as e:
            return e.code, _parse(e.read())
        except (urllib.error.URLError, OSError, ValueError) as e:   # mang / timeout / URL hong
            return 0, {"error": "network", "detail": type(e).__name__}

    def trigger(self, event_id, kind, message, camera, dry_run=False, image=None):
        body = {"event_id": event_id, "kind": kind, "message": message[:200],
                "camera": camera[:60], "source": SOURCE}
        if dry_run:
            body["dry_run"] = True
        if image:
            body["image"] = base64.b64encode(image).decode("ascii")
        return self._request("POST", "/api/alert/trigger", body)

    def status(self, event_id):
        return self._request("GET", "/api/alert/status?event_id=" + urllib.parse.quote(event_id, safe=""))


class _Episode:
    """Mot dot nguy hiem."""

    def __init__(self, now):
        self.started = now
        self.event_id = self.new_id()
        self.sent = False
        self.acked = False
        self.sent_at = None
        self.last_send_at = None
        self.next_try = now
        self.next_poll = now
        self.last_log = None
        self.manual = False             # True: nguoi bam nut B, khong phai nhan dien tu dong

    @staticmethod
    def new_id():
        return "roi-" + uuid.uuid4().hex[:12]


class AlertManager:
    def __init__(self, client, camera="Webcam", after_sec=5.0, beep=True,
                 dry_run=False, log=None, clock=time.monotonic):
        self.client = client
        self.camera = camera
        self.after_sec = after_sec
        self.beep = beep
        self.dry_run = dry_run
        self._log = log or (lambda m: print(f"[alert {time.strftime('%H:%M:%S')}] {m}", flush=True))
        self._clock = clock
        self.snapshot = None            # ham tra ve anh JPEG (bytes) cua khung hinh hien tai, hoac None
        self._lock = threading.Lock()
        self._danger_since = None
        self._ep = None
        self._stop = threading.Event()
        self._threads = []

    # ---- phia vong lap chinh: goi moi khung hinh, rat nhe ----------------
    def update(self, state, now=None):
        now = self._clock() if now is None else now
        with self._lock:
            if state == "DANGER":
                if self._danger_since is None:
                    self._danger_since = now
                if self._ep is None and now - self._danger_since >= self.after_sec:
                    self._ep = _Episode(now)
                    self._log(f"Nguy hiem keo dai {self.after_sec:.0f}s -> bat dau dot bao dong {self._ep.event_id}")
            else:
                self._danger_since = None
                if self._ep is not None:
                    self._log("Het nguy hiem, ket thuc dot bao dong")
                    self._ep = None

    def trigger_now(self, now=None):
        """Bao thu cong (phim B): gui ngay, khong cho nguong nguy hiem. Dang co dot bao dong thi giu nguyen."""
        now = self._clock() if now is None else now
        with self._lock:
            if self._ep is None:
                self._ep = _Episode(now)
                self._ep.manual = True
                self._log(f"Bao dong thu cong -> bat dau dot bao dong {self._ep.event_id}")

    def cancel(self):
        """Ket thuc dot bao dong hien tai (tat bao thu cong, quay lai nhan dien tu dong)."""
        with self._lock:
            if self._ep is not None:
                self._log("Het bao dong thu cong")
            self._ep = None
            self._danger_since = None

    @property
    def ringing(self):
        ep = self._ep
        return ep is not None and not ep.acked

    def status_text(self):
        ep = self._ep
        if ep is None:
            return ""
        if ep.acked:
            return "Da co nguoi nhan bao dong"
        return "Da gui bao dong, cho nguoi nhan..." if ep.sent else "Dang gui bao dong..."

    # ---- phia luong nen ---------------------------------------------------
    def step(self, now=None):
        """Mot nhip xu ly mang. Tach rieng de test duoc."""
        now = self._clock() if now is None else now
        ep = self._ep
        if ep is None or ep.acked:
            return
        if not ep.sent:
            if now >= ep.next_try:
                self._send(ep, now)
            return
        if now >= ep.next_poll:
            self._poll(ep, now)
        if (not ep.acked and ep.sent and now - ep.sent_at >= PENDING_LIMIT_SEC
                and now - ep.last_send_at >= MIN_RESEND_SEC):
            ep.event_id = _Episode.new_id()
            ep.sent = False
            ep.next_try = now
            self._log(f"Qua {PENDING_LIMIT_SEC}s chua ai nhan -> gui su kien moi {ep.event_id}")

    def _note(self, ep, msg):
        if ep.last_log != msg:          # tranh in lap lai moi vai giay
            ep.last_log = msg
            self._log(msg)

    def _send(self, ep, now):
        text = ("Cảnh báo khẩn cấp, kích hoạt thủ công" if ep.manual
                else "Phát hiện tình huống nguy hiểm, cần kiểm tra ngay")
        image = None
        if self.snapshot:
            try:
                image = self.snapshot()
            except Exception as e:                  # khong co anh thi van phai gui canh bao
                self._log(f"Khong chup duoc anh: {type(e).__name__}")
        extra = {"image": image} if image else {}
        code, data = self.client.trigger(ep.event_id, "danger", text, self.camera, self.dry_run, **extra)
        if code == 200:
            ep.sent, ep.sent_at, ep.last_send_at, ep.next_poll = True, now, now, now + POLL_SEC
            dup = " (event_id da gui truoc do)" if data.get("duplicate") else ""
            self._note(ep, f"Da gui {ep.event_id}, nguoi nhan: {data.get('recipients')}{dup}, anh: {'co' if image else 'khong'}, may chu luu anh: {data.get('image_saved')}")
        elif code == 429:
            wait = float(data.get("retry_after", MIN_RESEND_SEC))
            ep.next_try = now + wait
            self._note(ep, f"Cooldown 429, thu lai {ep.event_id} sau {wait:.0f}s")
        elif code == 0:
            ep.next_try = now + NETWORK_RETRY_SEC
            self._note(ep, f"Loi mang khi gui ({data.get('detail')}), giu chuong, thu lai")
        else:
            ep.next_try = now + CONFIG_RETRY_SEC
            self._note(ep, f"Loi cau hinh/may chu HTTP {code} {data.get('error')}: kiem tra ALERT_URL, "
                           f"ALERT_API_KEY, nguoi nhan; van keu chuong cuc bo")

    def _poll(self, ep, now):
        code, data = self.client.status(ep.event_id)
        ep.next_poll = now + POLL_SEC
        if code == 200 and data.get("acked"):
            ep.acked = True
            self._log(f"Da co nguoi nhan ({data.get('acked_by')}), tat chuong")
        elif code == 404 and data.get("error") == "not_found":
            ep.sent, ep.next_try = False, now          # may chu chua co su kien nay -> gui lai CUNG event_id
            self._log("May chu chua ghi nhan event nay, gui lai")
        # pending / loi mang / loi khac: giu chuong, lan sau hoi tiep

    def start(self):
        def worker():
            while not self._stop.is_set():
                try:
                    self.step()
                except Exception as e:                  # khong de luong nen lam sap chuong trinh
                    self._log(f"Loi bat ngo trong luong bao dong: {type(e).__name__}: {e}")
                self._stop.wait(0.5)
        self._threads.append(threading.Thread(target=worker, daemon=True))

        if self.beep and sys.platform == "win32":
            import winsound

            def bell():
                while not self._stop.is_set():
                    if self.ringing:
                        try:
                            winsound.Beep(1000, 250)
                        except RuntimeError:
                            pass
                        self._stop.wait(0.75)
                    else:
                        self._stop.wait(0.2)
            self._threads.append(threading.Thread(target=bell, daemon=True))
        for t in self._threads:
            t.start()

    def stop(self):
        self._stop.set()
