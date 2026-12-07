# ROI Monitor – nhận diện người theo vùng

Chương trình đọc video/camera, cho người dùng **tự vẽ 2 vùng (mỗi vùng 4 điểm)**, rồi dùng YOLO để biết **có người trong vùng nào** và trả về trạng thái tương ứng.

| Tình huống | Trạng thái (`status`) | Ý nghĩa |
|---|---|---|
| Có người trong **vùng 1** (xanh) | `SLEEPING` | Đang ngủ, bình thường |
| Có người trong **vùng 2** (đỏ) | `DANGER` | Nguy hiểm, cần kiểm tra |
| Không có người ở vùng nào | `NO_PERSON` | Không có người |
| Đang chuyển từ nguy hiểm sang vùng 1 | `ANALYZING` | Đang phân tích (tối đa 3 giây, xem mục 2b) |

Nếu có người ở **cả hai vùng**, chương trình ưu tiên `DANGER`.

> Ý tưởng sử dụng: vùng 1 là giường/chỗ ngủ, vùng 2 là khu vực nguy hiểm (sàn nhà cạnh giường, nhà tắm, cầu thang…). Vùng nào mang ý nghĩa gì do người vẽ quyết định.

---

## 1. Cài đặt

Yêu cầu: Python 3.10 trở lên (đã chạy thử với Python 3.14).

```powershell
cd roi_monitor
pip install -r requirements.txt
```

Lần chạy đầu tiên, `ultralytics` tự tải file model (ví dụ `yolo11m.pt`) từ GitHub, nên cần có mạng.

Máy không có GPU vẫn chạy được bằng CPU nhưng chậm; nên dùng model nhỏ (`yolo11n.pt`, `yolo11s.pt`) khi chạy CPU.

---

## 2. Cách dùng

Có 2 bước: **vẽ vùng** rồi **nhận diện**.

### Bước 1 – Vẽ vùng

```powershell
python roi_monitor.py draw
```

Mặc định dùng **camera máy tính (webcam, `--source 0`)**. Máy có nhiều camera thì thử `--source 1`, `2`… Muốn dùng nguồn khác: file video (`--source video.mp4`) hoặc camera IP (`--source rtsp://...`).

Với webcam, chương trình mở cửa sổ **xem trực tiếp** để bạn chỉnh góc máy; bấm **Space** (hoặc Enter) để chụp hình, rồi vẽ vùng trên hình đó. Với video thì tự lấy khung đầu. **Sau khi vẽ xong không được xê dịch camera**, vì vùng gắn với góc nhìn lúc vẽ.

| Thao tác | Phím / chuột |
|---|---|
| Đặt 1 điểm | Click chuột trái (đủ 4 điểm thì vùng đóng lại) |
| Vùng 1 → vùng 2 | Tự chuyển sau khi vẽ đủ 4 điểm vùng 1 |
| Hoàn tác điểm cuối | `U` |
| Xoá hết, vẽ lại | `R` |
| **Lưu** | `S` (chỉ lưu được khi cả 2 vùng đủ 4 điểm) |
| Thoát | `Q` hoặc `Esc` |

Kết quả lưu vào `rois.json`. Chạy lại `draw` sẽ nạp vùng cũ để chỉnh sửa.

**Mẹo vẽ:** vẽ vùng 4 điểm theo thứ tự đi vòng quanh (không bắt chéo, nếu không hình sẽ bị thắt nút). Vùng nên bao trọn cả cơ thể người ở tư thế bình thường (ví dụ trọn tấm giường).

### Bước 2 – Nhận diện

```powershell
python roi_monitor.py run
```

(Mặc định là webcam máy tính. Dùng file video thì thêm `--source video.mp4`.)

Cửa sổ hiện video với: vùng được tô màu, khung quanh từng người, và dải trạng thái ở trên cùng. Bấm `Q` hoặc `Esc` để thoát.

Một số ví dụ:

```powershell
# Webcam máy tính, model nhẹ cho máy yếu
python roi_monitor.py run --model yolo11n.pt

# Máy có 2 camera, dùng camera thứ hai
python roi_monitor.py run --source 1

# Camera IP, model chính xác nhất, chạy trên GPU
python roi_monitor.py run --source rtsp://user:pass@192.168.1.10/stream --model yolo11x.pt --device 0

# Xử lý video, ghi ra file kết quả, không mở cửa sổ
python roi_monitor.py run --source video.mp4 --headless --save ket_qua.mp4
```

### 2a. Ẩn/hiện vùng

Trong cửa sổ nhận diện có **nút "An ROI [H] / Hien ROI [H]"** ở góc trên bên phải; click vào nút hoặc bấm phím `H` để ẩn/hiện.

- **Ẩn:** không vẽ vùng, không ghi tên vùng, và khung quanh người cũng đổi sang màu trung tính (nếu không, màu khung sẽ lộ vùng nào đang có người). Người xem không biết vị trí vùng.
- **Vùng vẫn hoạt động đầy đủ khi ẩn:** nhận diện, trạng thái, `status.json` không đổi.
- Muốn khởi động ở chế độ ẩn: thêm `--hide-roi`.
- Video ghi bằng `--save` phản ánh trạng thái ẩn/hiện lúc đó và không chứa nút bấm.
- Lưu ý: dải trạng thái phía trên (`SLEEPING`/`DANGER`) vẫn hiện, nên người xem biết *có* người ở vùng an toàn hay nguy hiểm, chỉ không biết vùng nằm ở đâu.

### 2b. Từ nguy hiểm sang vùng an toàn: "đang phân tích" 3 giây

Khi trạng thái đang `DANGER` rồi người chuyển sang vùng 1:

1. Màn hình hiện `ANALYZING: Dang phan tich... (2.4s)` đếm ngược; chưa báo `SLEEPING` ngay.
2. Nếu sau **3 giây** người vẫn ở vùng 1 → báo `SLEEPING`.
3. Nếu trong 3 giây đó người quay lại vùng 2 → huỷ phân tích, trở về `DANGER`.
4. Nếu người rời khỏi cả hai vùng → báo `NO_PERSON` ngay, không chờ.

Đổi thời gian bằng `--analyze-sec` (mặc định 3). Các chuyển trạng thái khác (vào `DANGER`, từ `NO_PERSON` vào `SLEEPING`…) vẫn báo ngay, chỉ chịu làm mượt vài khung. Thời gian đo bằng đồng hồ thật, không phụ thuộc tốc độ xử lý.

### 2c. Báo động tới điện thoại (tuỳ chọn)

Khi `DANGER` kéo dài, chương trình gửi báo động tới app Viegrand trên điện thoại người nhận, kêu chuông trên máy tính cho đến khi có người bấm "Tôi đã nhận" trong app. Phần máy chủ do nhánh Viegrand API làm; file [alert_client.py](alert_client.py) là phía client.

Cấu hình bằng **biến môi trường** (không ghi vào code, không đưa khoá vào git):

```powershell
$env:ALERT_URL = "https://<ten-du-an>.vercel.app"
$env:ALERT_API_KEY = "<khoa-do-chu-du-an-dat>"
python roi_monitor.py run --alert --camera-name "Phong ngu"
```

Thử không gửi thật: thêm `--alert-dry-run`. Tắt tiếng chuông trên máy: `--no-beep`.

Quy tắc:
- Chỉ gửi khi `DANGER` kéo dài từ `--alert-after-sec` giây (mặc định 5). Giai đoạn `ANALYZING` vẫn tính là đang nguy hiểm.
- **Một `event_id` cho cả đợt nguy hiểm** (dạng `roi-<mã ngẫu nhiên>`). Lỗi mạng thì thử lại cùng `event_id`.
- Cứ ~2 giây hỏi máy chủ đã có người nhận chưa. Có người nhận thì tắt chuông và **không gửi lại** trong cùng đợt.
- Trạng thái về bình thường (không còn `DANGER`) rồi lại nguy hiểm thì mới mở đợt mới, `event_id` mới.
- Quá 120 giây vẫn chưa ai nhận: gửi sự kiện mới (`kind: "danger"`), chuông tiếp tục.
- Gặp 429 (cooldown 10 giây) là bình thường: đợi rồi thử lại cùng `event_id`.
- Gặp 401 / 404 `no_target` / 503 `alert_disabled` là lỗi cấu hình: chỉ ghi log, chuông trên máy vẫn kêu.
- Mỗi request tối đa 8 giây, mọi lỗi đều được bắt nên chương trình không bị sập.

Thiếu `ALERT_URL`/`ALERT_API_KEY` khi bật `--alert` thì chương trình báo lỗi và thoát ngay.

### Tham số của `run`

| Tham số | Mặc định | Ý nghĩa |
|---|---|---|
| `--source` | `0` | Webcam, file video hoặc `rtsp://` |
| `--model` | `yolo11m.pt` | Model YOLO: `yolo11n/s/m/l/x.pt` (n nhanh nhất, x chính xác nhất) |
| `--conf` | `0.35` | Ngưỡng tin cậy tối thiểu để tính là người |
| `--imgsz` | `960` | Kích thước ảnh đưa vào model (lớn → chính xác hơn, chậm hơn) |
| `--device` | tự chọn | `cpu` hoặc `0` (GPU đầu tiên) |
| `--overlap` | `0.4` | Tỉ lệ khung người nằm trong vùng để tính "trong vùng" (xem mục 4) |
| `--smooth` | `5` | Số khung dùng để làm mượt trạng thái |
| `--analyze-sec` | `3` | Số giây "đang phân tích" khi chuyển từ nguy hiểm sang vùng an toàn |
| `--hide-roi` | tắt | Khởi động ở chế độ ẩn vùng |
| `--alert` | tắt | Gửi báo động tới điện thoại (cần `ALERT_URL`, `ALERT_API_KEY`, xem mục 2c) |
| `--alert-after-sec` | `5` | `DANGER` phải kéo dài bao nhiêu giây mới gửi |
| `--camera-name` | `Webcam` | Tên camera hiện trong tin báo động (tối đa 60 ký tự) |
| `--no-beep` | tắt | Không kêu chuông trên máy tính |
| `--alert-dry-run` | tắt | Gửi kèm `dry_run`, máy chủ không gửi thật |
| `--save` | không | Ghi video kết quả ra file `.mp4` |
| `--headless` | tắt | Không mở cửa sổ (chạy nền/trên server) |

---

## 3. Kết quả đầu ra

- **Màn hình console:** mỗi khi trạng thái **thay đổi** thì in một dòng, ví dụ `[13:30:34] DANGER - NGUY HIEM - can kiem tra`.
- **`status.json`:** luôn chứa trạng thái mới nhất, để chương trình khác đọc:

```json
{"status": "DANGER", "text": "NGUY HIEM - can kiem tra", "time": 1795415434.65}
```

`time` là thời điểm Unix (giây). `status` là một trong `NO_PERSON`, `SLEEPING`, `DANGER`, `ANALYZING`. Chương trình khác đọc file này nên coi `ANALYZING` là "chưa kết luận" (đừng hiểu là an toàn), và chỉ coi là an toàn khi thấy `SLEEPING`.

- **`rois.json`:** toạ độ 2 vùng, chuẩn hoá 0–1 theo kích thước khung hình, nên dùng lại được khi đổi độ phân giải (nhưng nếu đổi góc camera thì phải vẽ lại).

```json
{
  "1": [[0.10, 0.20], [0.55, 0.20], [0.55, 0.80], [0.10, 0.80]],
  "2": [[0.60, 0.20], [0.95, 0.20], [0.95, 0.80], [0.60, 0.80]],
  "frame_size": [1280, 720]
}
```

---

## 4. Chương trình hoạt động thế nào

1. Mỗi khung hình được đưa vào YOLO, chỉ giữ lớp `person` (người).
2. Với mỗi người, kiểm tra người đó có "trong vùng" không. Người được coi là **trong vùng** nếu thoả **một trong hai**:
   - tâm của khung bao quanh người nằm trong vùng; hoặc
   - ít nhất `--overlap` (mặc định 40%) diện tích khung người nằm trong vùng.
3. Tổng hợp thành trạng thái của khung: có ai trong vùng 2 → `DANGER`; không thì có ai trong vùng 1 → `SLEEPING`; còn lại `NO_PERSON`.
4. **Làm mượt:** trạng thái hiển thị là trạng thái xuất hiện nhiều nhất trong `--smooth` khung gần nhất, để không nhấp nháy khi model bỏ sót người ở vài khung.

---

## 5. Xử lý sự cố

| Vấn đề | Cách xử lý |
|---|---|
| `Chua co rois.json` | Chạy `draw` và bấm `S` để lưu vùng trước |
| `Khong mo duoc nguon` | Kiểm tra đường dẫn file / số webcam / link RTSP. Với webcam: tắt app khác đang dùng camera (Zoom, Teams, trình duyệt…), thử `--source 1`, và kiểm tra Windows cho phép ứng dụng truy cập camera (Settings → Privacy → Camera) |
| Hình webcam tối khi vẽ | Dùng chế độ xem trực tiếp, đợi camera tự chỉnh sáng vài giây rồi mới bấm Space |
| Chạy rất chậm | Dùng model nhỏ hơn (`yolo11n.pt`), giảm `--imgsz` (vd `640`), hoặc dùng GPU (`--device 0`) |
| Không thấy người nằm (người ngủ bị bỏ sót) | Giảm `--conf` (vd `0.25`), tăng `--imgsz`, hoặc dùng model lớn hơn |
| Trạng thái nhảy qua lại | Tăng `--smooth` |
| Người đứng sát mép vùng bị tính nhầm | Chỉnh lại vùng cho vừa, hoặc tăng `--overlap` |
| Không có cửa sổ (server không màn hình) | Thêm `--headless` (khi đó `draw` cần máy có màn hình) |

---

## 6. Giới hạn hiện tại

- Chỉ có 2 vùng cố định, mỗi vùng đúng 4 điểm.
- Chỉ phát hiện **có người ở trong vùng**, **không** nhận biết tư thế (ngủ thật hay ngã). "Đang ngủ" nghĩa là "có người ở vùng 1".
- Giao diện là cửa sổ OpenCV đơn giản, thiết lập qua dòng lệnh; chưa có giao diện đồ hoạ đầy đủ.
- Chưa gửi thông báo ra ngoài; chương trình khác cần đọc `status.json` để phản ứng.
- Đã chạy thử trên video mẫu `docs/camera_demo/phong_1.mp4` với model `yolo11n.pt` trên CPU, và đã kiểm tra webcam máy này mở được (1280×720). Chưa chạy trọn vòng `draw` → `run` bằng webcam có người thật, nên độ chính xác thực tế chưa được kiểm chứng.

Xem thêm thiết kế chi tiết trong [THIET_KE.md](THIET_KE.md).
