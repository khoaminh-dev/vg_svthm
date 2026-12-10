"""Chon mang WiFi cho laptop (dung netsh cua Windows). Mang khong mat khau (vd. "Studio 1") duoc tu them neu chua co."""
import os
import re
import subprocess
import sys
import tempfile
import time

KEEP = "(giu nguyen)"
CHOICES = [KEEP, "iPhone", "Studio 1"]
OPEN_NETWORKS = {"Studio 1"}        # mang mo, khong mat khau
_FLAGS = 0x08000000 if sys.platform == "win32" else 0


def _netsh(*args, timeout=15):
    r = subprocess.run(["netsh", "wlan", *args], capture_output=True, timeout=timeout, creationflags=_FLAGS)
    return r.returncode, r.stdout.decode("utf-8", "replace") + r.stderr.decode("utf-8", "replace")


def current_ssid():
    _, out = _netsh("show", "interfaces")
    m = re.search(r"^\s*SSID\s*:\s*(.+?)\s*$", out, re.M)
    return m.group(1) if m else None


def _has_profile(name):
    _, out = _netsh("show", "profiles")
    return any(line.split(":", 1)[-1].strip() == name for line in out.splitlines() if ":" in line)


def _add_open_profile(name):
    xml = f"""<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
<name>{name}</name><SSIDConfig><SSID><name>{name}</name></SSID></SSIDConfig>
<connectionType>ESS</connectionType><connectionMode>auto</connectionMode>
<MSM><security><authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption></security></MSM>
</WLANProfile>"""
    fd, path = tempfile.mkstemp(suffix=".xml")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(xml)
        return _netsh("add", "profile", f"filename={path}", "user=current")
    finally:
        os.remove(path)


def connect(name, wait=15):
    """Noi laptop vao mang `name`. Tra ve (True/False, thong bao)."""
    name = (name or "").strip()
    if not name or name == KEEP:
        return True, "Giu nguyen mang WiFi hien tai."
    if current_ssid() == name:
        return True, f"Laptop da o mang {name}."
    if not _has_profile(name):
        if name in OPEN_NETWORKS:
            code, out = _add_open_profile(name)
            if code != 0:
                return False, f"Khong them duoc mang {name}: {out.strip()[:120]}"
        else:
            return False, f"Windows chua luu mang {name}. Hay noi thu cong mot lan (can mat khau) roi chon lai."
    code, out = _netsh("connect", f"name={name}", f"ssid={name}")
    if code != 0:
        return False, f"Khong noi duoc {name}: {out.strip()[:120]}"
    end = time.time() + wait
    while time.time() < end:
        if current_ssid() == name:
            return True, f"Da noi laptop vao mang {name}."
        time.sleep(1)
    return False, f"Khong thay mang {name} (chua co song, hoac sai mat khau)."


if __name__ == "__main__":
    print("hien tai:", current_ssid())
    if len(sys.argv) > 1:
        print(connect(sys.argv[1]))
