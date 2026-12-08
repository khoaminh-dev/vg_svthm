# Việc cần làm trên máy demo: đóng gói lại ViegrandROI.exe (để gửi được ảnh camera)

Cập nhật 09/12. Người (hoặc Claude) trên laptop demo đọc file này rồi làm theo thứ tự.

## Vì sao
Bản exe trên laptop (release `roi-demo-v1`) được đóng gói **trước khi** có tính năng gửi ảnh. Mã mới đã ở nhánh `main`:
`alert_client.py` (gửi `image`), `roi_monitor.py` (`encode_snapshot`, chụp khung hình đã vẽ khung người). Máy chủ và app đã sẵn sàng.

## Lưu ý an toàn (repo này CÔNG KHAI)
- KHÔNG commit `config.json`, `.alert_key`, `rois.json`, `status.json`, `*.log`, `*.pt`, `build/`, `dist/`, `build_env/`.
- KHÔNG in hay dán khoá cảnh báo vào chat, commit, issue.

## Các bước
1. **Giữ bản sửa trên laptop.** Chủ dự án đã sửa một lỗi nhỏ trên máy này mà chưa đưa lên git. Chép các file đã sửa ra
   một thư mục tạm trước. Nếu không biết đã sửa file nào, hỏi chủ dự án, đừng đoán.
2. **Lấy mã mới:**
   ```powershell
   git clone https://github.com/khoaminh-dev/vg_svthm.git
   ```
   (đã có repo thì `git checkout main` rồi `git pull`). Làm việc trong thư mục `vg_svthm\roi_monitor`.
3. **Ghép bản sửa** vào mã mới (so từng chỗ, không chép đè cả file: `alert_client.py` và `roi_monitor.py` vừa đổi).
4. **Tạo môi trường đóng gói** (một lần, tải khoảng vài GB). Máy đã dùng để đóng gói bản cũ: Python 3.14.7.
   ```powershell
   python -m venv build_env
   ```
   ```powershell
   .\build_env\Scripts\python.exe -m pip install torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cu126
   ```
   ```powershell
   .\build_env\Scripts\python.exe -m pip install ultralytics==8.4.222 opencv-python numpy pyinstaller==6.22.3 pytest
   ```
5. **Chép 2 mô hình** `yolo11m.pt`, `yolo11n.pt` từ thư mục chương trình đang cài (ví dụ `C:\ViegrandROI`) vào `roi_monitor\`.
6. **Chạy test** (phải đạt hết):
   ```powershell
   .\build_env\Scripts\python.exe -m pytest -q test_alert_client.py
   ```
7. **Đóng gói** (kết quả ở `dist\ViegrandROI`):
   ```powershell
   powershell -ExecutionPolicy Bypass -File build.ps1
   ```
8. **Thay bản cũ:** đổi tên `C:\ViegrandROI` thành `C:\ViegrandROI_cu` (để quay lại được), chép `dist\ViegrandROI` thành
   `C:\ViegrandROI`, rồi chép `config.json` và `rois.json` từ bản cũ sang.
9. **Thử thật:** mở chương trình, bấm "1. Vẽ vùng" (nếu chưa có), "2. Gửi thử cảnh báo", "3. Bắt đầu giám sát", đứng vào
   vùng nguy hiểm quá 5 giây. Điện thoại (app bản 58 trở lên) phải hú còi và **màn đỏ hiện ảnh camera** sau vài giây.
   Nút "Gửi thử" không kèm ảnh; chỉ cảnh báo thật khi giám sát mới có ảnh.
10. **Đưa bản sửa lên git** (chỉ file mã nguồn), nhánh riêng rồi mở pull request vào `main`.

## Xong khi
- Cảnh báo thật từ webcam tới điện thoại có ảnh.
- Bản sửa của laptop đã nằm trong git.
- Nếu đóng gói lỗi: dùng lại `C:\ViegrandROI_cu` (cảnh báo vẫn chạy, chỉ không có ảnh) và báo lại kèm `roi_monitor.log`
  (xem log trước khi gửi, không được chứa khoá).

## Không thuộc việc này
Đo nhịp tim, nhịp thở bằng WiFi là chương trình khác, ở repo riêng `viegrand-wifi-sensing`.
