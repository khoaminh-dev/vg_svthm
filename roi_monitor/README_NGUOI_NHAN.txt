VIEGRAND ROI MONITOR - HUONG DAN NHANH
======================================

Chuong trinh dung camera cua laptop de phat hien nguoi o 2 vung (vung 1 = binh thuong, vung 2 = nguy hiem).
Khi vung nguy hiem keo dai, no gui canh bao ve dien thoai nguoi than qua app Viegrand.

YEU CAU
- Windows 10/11 64-bit. Khong can cai Python.
- Laptop co card NVIDIA (RTX/GTX) va driver moi de chay muot. Khong co card van chay duoc nhung cham.
- Co mang Internet.

CACH DUNG (lan dau)
1. Giai nen ca thu muc (vd. ra C:\ViegrandROI). Bam doi CAI_DAT.bat: no kiem tra card, camera, mang
   va tao loi tat ngoai Desktop. Sau do mo loi tat (hoac ViegrandROI.exe).
   (Windows co the hoi "Windows protected your PC": bam "More info" -> "Run anyway".)
2. Dien "Khoa canh bao" (nguoi giao may se gui). Dia chi he thong da dien san.
3. Bam "1. Ve vung": cua so camera mo ra, chinh goc may, bam SPACE de chup.
   Cham 4 diem cho vung 1 (xanh), tiep 4 diem cho vung 2 (do), bam S de luu, Q de dong.
4. Bam "2. Gui thu canh bao": phai bao "Da gui. ... dien thoai nhan duoc".
   (Dien thoai nguoi than can cai app Viegrand ban moi va bat "Nhan canh bao thu nghiem"
   trong Ho so -> Thong bao.)
5. Bam "3. Bat dau giam sat". Cua so camera: Q = thoat, H = an/hien vung.

CAC LAN SAU: chi can mo chuong trinh va bam "3. Bat dau giam sat" (vung da duoc luu).

GHI CHU
- Khoa canh bao nam trong file config.json canh chuong trinh. Khong gui file nay cho nguoi la.
- Nhat ky: roi_monitor.log. Neu loi, gui file nay cho nguoi lam.
- Doi camera khac: sua o "Nguon" (0 = webcam mac dinh, 1 = camera thu hai) roi ve lai vung.
- Neu khung hinh giat: chon "Mo hinh" yolo11n.pt (nhe hon) trong cua so thiet lap.
