"""Phim V: tat giam sat, chieu video toan man hinh (co tieng), het video thi chieu anh toan man hinh.

Dung trinh duyet Edge/Chrome o che do kiosk, nen khong can cai them trinh phat. Thoat: Esc hoac Q (hoac Alt+F4).
"""
import ctypes
import glob
import html
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

BROWSERS = (
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
)
VIDEO_EXT = (".mp4", ".webm", ".mov", ".mkv")
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp", ".bmp")


def desktop_dir():
    """Thu muc Desktop that (ke ca khi OneDrive doi cho)."""
    try:
        buf = ctypes.c_wchar_p()
        from ctypes import wintypes
        class GUID(ctypes.Structure):
            _fields_ = [("a", wintypes.DWORD), ("b", wintypes.WORD), ("c", wintypes.WORD), ("d", ctypes.c_ubyte * 8)]
        g = GUID(0xB4BFCC3A, 0xDB2C, 0x424C, (ctypes.c_ubyte * 8)(0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41))
        if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(g), 0, None, ctypes.byref(buf)) == 0:
            return Path(buf.value)
    except Exception:
        pass
    return Path(os.environ.get("USERPROFILE", str(Path.home()))) / "Desktop"


def _newest(folder, patterns, exts):
    found = []
    for pat in patterns:
        found += [Path(p) for p in glob.glob(str(folder / pat))]
    found = [p for p in found if p.suffix.lower() in exts and p.is_file()]
    return max(found, key=lambda p: p.stat().st_mtime) if found else None


def find_media(video=None, image=None):
    d = desktop_dir()
    video = Path(video) if video else _newest(d, ("viegrand_phim*", "*film*"), VIDEO_EXT) or _newest(d, ("*",), VIDEO_EXT)
    image = Path(image) if image else _newest(d, ("img.*", "img*"), IMAGE_EXT)
    return video, image


def _file_url(p):
    return "file:///" + quote(str(p).replace("\\", "/"), safe="/:")


def build_page(video, image, out_dir):
    page = Path(out_dir) / "trinh_chieu.html"
    page.write_text(f"""<!doctype html><html><head><meta charset="utf-8"><title>Viegrand</title>
<style>html,body{{margin:0;height:100%;background:#000;overflow:hidden;cursor:none}}
video,img{{position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;background:#000}}
img{{display:none}}</style></head><body>
<video id="v" src="{html.escape(_file_url(video)) if video else ''}" autoplay playsinline></video>
<img id="i" src="{html.escape(_file_url(image)) if image else ''}">
<script>
const v=document.getElementById('v'), i=document.getElementById('i');
const q=new URLSearchParams(location.search), test=q.has('test');
function showImage(){{v.style.display='none'; i.style.display='block'; document.body.dataset.stage='image';}}
v.addEventListener('ended',showImage);
v.addEventListener('error',showImage);
v.addEventListener('loadedmetadata',()=>{{document.body.dataset.video=v.videoWidth+'x'+v.videoHeight+' '+Math.round(v.duration)+'s';
  if(test){{v.muted=true; v.currentTime=Math.max(0,v.duration-0.4); v.play();}}}});
i.addEventListener('load',()=>{{document.body.dataset.image=i.naturalWidth+'x'+i.naturalHeight;}});
if(!{'true' if video else 'false'}) showImage();
addEventListener('keydown',e=>{{if(e.key==='Escape'||e.key==='q'||e.key==='Q')window.close();}});
</script></body></html>""", encoding="utf-8")
    return page


def find_browser():
    return next((b for b in BROWSERS if os.path.exists(b)), None)


def play(video=None, image=None):
    """Mo trinh chieu toan man hinh. Tra ve (True, thong bao) hoac (False, ly do)."""
    video, image = find_media(video, image)
    if not video and not image:
        return False, "Khong thay video hay anh tren Desktop."
    browser = find_browser()
    out = Path(tempfile.gettempdir()) / "viegrand_trinh_chieu"
    out.mkdir(exist_ok=True)
    page = build_page(video, image, out)
    if not browser:
        os.startfile(str(video or image))            # khong co Edge/Chrome: mo bang trinh phat mac dinh
        return True, f"Khong co Edge/Chrome; da mo {Path(video or image).name} bang trinh phat mac dinh."
    args = [browser, "--kiosk", _file_url(page), "--autoplay-policy=no-user-gesture-required",
            f"--user-data-dir={out / 'profile'}", "--no-first-run", "--no-default-browser-check",
            "--disable-session-crashed-bubble", "--disable-infobars", "--disable-features=Translate"]
    if "msedge" in browser.lower():
        args.insert(2, "--edge-kiosk-type=fullscreen")
    subprocess.Popen(args, close_fds=True)
    return True, f"Dang chieu {video.name if video else ''} {'-> ' + image.name if image else ''}".strip()


def self_test():
    """Kiem tra trang tai duoc video va anh, nhay den cuoi video de thay no chuyen sang anh (khong mo cua so)."""
    video, image = find_media()
    print("video:", video, "\nanh:", image)
    browser = find_browser()
    out = Path(tempfile.gettempdir()) / "viegrand_trinh_chieu_test"
    out.mkdir(exist_ok=True)
    page = build_page(video, image, out)
    r = subprocess.run([browser, "--headless=new", "--disable-gpu", f"--user-data-dir={out / 'profile'}",
                        "--autoplay-policy=no-user-gesture-required", "--virtual-time-budget=8000",
                        "--dump-dom", _file_url(page) + "?test=1"], capture_output=True, text=True, timeout=60)
    import re
    m = re.search(r"<body([^>]*)>", r.stdout)
    print("body:", m.group(1).strip() if m else r.stdout[:300] + r.stderr[-300:])


if __name__ == "__main__":
    if "--test" in sys.argv:
        self_test()
    else:
        print(play())
