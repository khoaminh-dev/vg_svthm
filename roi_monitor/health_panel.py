"""Hai khung phu tren cua so camera: song WiFi that tu ESP, va chi so suc khoe DEMO (so ngau nhien, KHONG do).

Chi ve len ban hien thi tren man hinh; anh gui kem canh bao ve dien thoai khong co hai khung nay.
"""
import os
import random
import sys
import threading
import time
from collections import deque
from pathlib import Path

import cv2
import numpy as np

PORT = os.environ.get("CSI_PORT", "COM10")
UDP_PORT = int(os.environ.get("CSI_UDP_PORT", "4210"))   # khop VG_UDP_PORT trong firmware
SENSING_DIR = Path(os.environ.get("CSI_DIR", r"D:\vg\viegrand-wifi-sensing\pc"))
DEMO_UPDATE_SEC = 3.0           # so minh hoa doi moi 3 giay
W, WAVE_H, VITAL_H = 280, 110, 100


class HealthPanel:
    def __init__(self):
        self.points = deque(maxlen=300)     # 6 giay, 50 diem/giay
        self.last_data = 0.0
        self.vitals, self.next_vitals = (76, 118, 76), 0.0
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._read, daemon=True)
        self._thread.start()

    def _handle(self, core, parser, data, state):
        for kind, value in parser.feed(data):
            amp = core.amplitude(value) if kind == "csi" else None
            if amp is None:
                continue
            slow = state.get("slow")
            if slow is None or len(slow) != len(amp):
                slow = state["slow"] = amp.copy()
            slow += 0.02 * (amp - slow)
            state["n"] = state.get("n", 0) + 1
            if state["n"] % 2 == 0:
                self.points.append(float(np.mean(amp - slow) * 4 + np.mean(np.abs(amp - slow))))
                self.last_data = time.monotonic()

    @staticmethod
    def _mode():
        mode = os.environ.get("CSI_MODE")
        if not mode:
            try:
                import app_config
                mode = app_config.load().get("esp_mode", "auto")
            except Exception:
                mode = "auto"
        return mode if mode in ("auto", "wifi", "cable") else "auto"

    def _read(self):
        """auto: nghe WiFi (UDP) va cap USB, cai nao co du lieu thi dung. wifi: chi UDP. cable: chi cap USB."""
        try:
            sys.path.append(str(SENSING_DIR))
            import csi_core as core
        except Exception as e:
            print(f"Khung song: khong nap duoc csi_core ({type(e).__name__}: {e})", flush=True)
            return
        mode = self._mode()
        print(f"Khung song: che do {mode}", flush=True)
        if mode in ("auto", "wifi"):
            threading.Thread(target=self._read_udp, args=(core,), daemon=True).start()
        if mode in ("auto", "cable"):
            self._read_serial(core)

    @staticmethod
    def _candidate_ports():
        try:
            from serial.tools import list_ports
        except Exception:
            return []
        ports = [p.device for p in list_ports.comports() if p.vid in (0x1A86, 0x303A, 0x10C4)]
        return ([PORT] if PORT in ports else []) + [p for p in ports if p != PORT]

    def _read_serial(self, core):
        """Tu tim cong cua bo thu (so COM doi theo o cam), thu den khi thay khung CSI; mat cap thi tim lai."""
        import serial
        while not self._stop.is_set():
            found = None
            for name in self._candidate_ports():
                try:
                    port = serial.Serial()
                    port.port, port.baudrate, port.timeout = name, 921600, 0.05
                    port.dtr = port.rts = False     # tranh keo bo vao che do nap
                    port.open()
                except Exception:
                    continue
                parser, state, end = core.FrameParser(), {}, time.time() + 4
                while time.time() < end and not self._stop.is_set():
                    self._handle(core, parser, port.read(2048), state)
                    if state.get("n", 0) > 0:
                        found = (port, parser, state)
                        break
                if found:
                    break
                port.close()
            if not found:
                self._stop.wait(2)
                continue
            port, parser, state = found
            try:
                with port:
                    while not self._stop.is_set():
                        self._handle(core, parser, port.read(2048), state)
            except Exception:
                pass                                 # rut cap: quay lai tim cong

    def _read_udp(self, core):
        import socket
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("", UDP_PORT))
            sock.settimeout(0.2)
        except OSError as e:
            print(f"Khung song: khong mo duoc cong UDP {UDP_PORT} ({e})", flush=True)
            return
        parser, state = core.FrameParser(), {}
        while not self._stop.is_set():
            try:
                data, _ = sock.recvfrom(2048)
            except socket.timeout:
                continue
            except OSError:
                break
            self._handle(core, parser, data, state)

    def draw(self, frame, show_vitals=True):
        view = frame.copy()
        h, w = view.shape[:2]
        if w < W + 20 or h < WAVE_H + VITAL_H + 70:
            return view
        x = w - W - 10
        self._box(view, x, 50, WAVE_H)
        cv2.putText(view, "Song WiFi", (x + 10, 70), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1)
        if time.monotonic() - self.last_data < 1.5 and len(self.points) > 2:
            v = np.array(self.points)
            v = v - np.median(v)
            v = np.clip(v / max(0.15, float(np.abs(v).max())), -1, 1)
            xs = x + 5 + np.linspace(0, W - 10, len(v))
            ys = 50 + WAVE_H * 0.6 - v * (WAVE_H * 0.35)
            cv2.polylines(view, [np.stack([xs, ys], axis=1).astype(np.int32)], False, (80, 255, 80), 1, cv2.LINE_AA)
        else:
            cv2.putText(view, "Khong co tin hieu", (x + 60, 120), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (150, 150, 150), 1)

        if not show_vitals:                 # an ca khung: so khong bao gio hien ma thieu chu DEMO
            return view
        if time.monotonic() >= self.next_vitals:
            self.vitals = (random.randint(72, 82), random.randint(114, 122), random.randint(74, 80))
            self.next_vitals = time.monotonic() + DEMO_UPDATE_SEC
        heart, sys_bp, dia_bp = self.vitals
        y = 50 + WAVE_H + 8
        self._box(view, x, y, VITAL_H)
        cv2.putText(view, "Suc khoe - DEMO", (x + 10, y + 24), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 215, 255), 2)
        cv2.putText(view, f"Nhip tim: {heart} bpm", (x + 10, y + 56),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 255), 1, cv2.LINE_AA)
        cv2.putText(view, f"Huyet ap: {sys_bp}/{dia_bp} mmHg", (x + 10, y + 86),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.65, (255, 255, 255), 1, cv2.LINE_AA)
        return view

    @staticmethod
    def _box(img, x, y, height):
        roi = img[y:y + height, x:x + W]
        roi[:] = (roi * 0.35).astype(np.uint8)
        cv2.rectangle(img, (x, y), (x + W, y + height), (200, 200, 200), 1)

    def stop(self):
        self._stop.set()
        self._thread.join(timeout=1)
