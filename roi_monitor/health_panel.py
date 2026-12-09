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

    def _read(self):
        try:
            sys.path.append(str(SENSING_DIR))
            import csi_core as core
            import serial
            port = serial.Serial()
            port.port, port.baudrate, port.timeout = PORT, 921600, 0.05
            port.dtr = port.rts = False     # tranh keo bo vao che do nap
            port.open()
            parser, slow, count = core.FrameParser(), None, 0
            with port:
                while not self._stop.is_set():
                    for kind, value in parser.feed(port.read(2048)):
                        amp = core.amplitude(value) if kind == "csi" else None
                        if amp is None:
                            continue
                        if slow is None or len(slow) != len(amp):
                            slow = amp.copy()
                        slow += 0.02 * (amp - slow)
                        count += 1
                        if count % 2 == 0:
                            self.points.append(float(np.mean(amp - slow) * 4 + np.mean(np.abs(amp - slow))))
                            self.last_data = time.monotonic()
        except Exception as e:              # khong co ESP thi camera van chay binh thuong
            print(f"Khung song: khong doc duoc ESP ({type(e).__name__}: {e})", flush=True)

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
