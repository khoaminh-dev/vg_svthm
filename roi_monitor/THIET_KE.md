# Thiết kế ROI Monitor (dành cho người sẽ sửa/mở rộng)

Cách dùng xem [README.md](README.md). Tài liệu này giải thích code và các quyết định thiết kế.

## 1. Yêu cầu ban đầu

- Chương trình cho phép **vẽ ROI (vùng quan tâm)**, nhận diện người trong vùng đó.
- Có **2 ROI**, mỗi ROI có trạng thái trả về riêng; thêm trạng thái thứ 3 chung là **không có người**.
- ROI tự chọn bằng **4 điểm**, bấm **lưu**.
- Model nhận diện người: YOLO hoặc model tốt nhất hiện tại.
- Người ở vùng 1 → "đang ngủ, bình thường". Người ở vùng 2 → "nguy hiểm, cần kiểm tra".

## 2. Cấu trúc file

```
roi_monitor/
├─ roi_monitor.py    # toàn bộ chương trình (một file)
├─ requirements.txt  # thư viện cần cài
├─ README.md         # hướng dẫn dùng
├─ THIET_KE.md       # tài liệu này
├─ rois.json         # (sinh ra) toạ độ 2 vùng, do lệnh draw ghi
└─ status.json       # (sinh ra) trạng thái mới nhất, do lệnh run ghi
```

`rois.json`, `status.json` và các file `*.pt` (model tải về) là file sinh ra khi chạy, không phải mã nguồn.

## 3. Các thành phần trong `roi_monitor.py`

| Hàm | Vai trò |
|---|---|
| `open_source(src)` | Mở webcam (chuỗi số), file video hoặc RTSP bằng `cv2.VideoCapture` |
| `draw_mode(args)` | Cửa sổ vẽ vùng: bắt click chuột, vẽ đa giác, lưu `rois.json` |
| `load_rois(w, h)` | Đọc `rois.json`, đổi toạ độ chuẩn hoá 0–1 sang pixel theo kích thước video |
| `person_in_zone(...)` | Quyết định một khung người có "trong vùng" không |
| `decide(in1, in2)` | Ánh xạ (có người vùng 1?, có người vùng 2?) → trạng thái |
| `run_mode(args)` | Vòng lặp chính: đọc khung → YOLO → trạng thái → vẽ → ghi `status.json` |

Hằng số `ZONES` (màu từng vùng) và `STATUS` (chữ + màu từng trạng thái) nằm ở đầu file; muốn đổi tên trạng thái hay màu chỉ cần sửa ở đó.

## 4. Quyết định thiết kế và lý do

**Toạ độ vùng lưu dạng chuẩn hoá (0–1).** Cùng một `rois.json` dùng được khi video đổi độ phân giải. Khi camera dời chỗ hay đổi góc nhìn thì vẫn phải vẽ lại.

**Điều kiện "trong vùng" gồm hai luật (tâm khung HOẶC ≥ 40% diện tích).** Dùng riêng điểm chân sẽ sai với người nằm trên giường (chân có thể nằm ngoài vùng); dùng riêng tâm khung có thể sót người nằm vắt ngang mép vùng. Hai luật kết hợp bao được cả hai trường hợp. Ngưỡng 40% có thể chỉnh bằng `--overlap`.

**`DANGER` ưu tiên hơn `SLEEPING`.** Khi có người ở cả hai vùng, báo nguy hiểm để không bỏ sót (thà báo thừa hơn báo thiếu).

**Làm mượt bằng đa số trong `--smooth` khung.** YOLO đôi khi bỏ sót người ở một vài khung (nhất là khi người nằm, bị chăn che). Nếu phản ứng ngay theo từng khung, trạng thái sẽ nhấp nháy. Đổi lại, trạng thái chậm phản ứng khoảng vài khung hình.

**`status.json` chỉ ghi khi trạng thái đổi.** Giảm ghi đĩa; chương trình khác đọc file này để biết trạng thái hiện tại và thời điểm đổi gần nhất (`time`).

**Pha "ANALYZING" khi từ `DANGER` sang `SLEEPING` (`StatusTracker`).** Yêu cầu: trước khi báo an toàn phải phân tích 3 giây, để một lần nhận diện sai/nhảy vùng thoáng qua không xoá cảnh báo nguy hiểm. Máy trạng thái: đang `DANGER` mà ứng viên là `SLEEPING` → vào `ANALYZING`, ghi mốc thời gian; đủ `--analyze-sec` giây mà ứng viên vẫn `SLEEPING` → báo `SLEEPING`; nếu giữa chừng ứng viên khác `SLEEPING` thì huỷ (về `DANGER` hoặc `NO_PERSON`). `DANGER → NO_PERSON` báo ngay vì không phải "sang vùng an toàn". Dùng `time.monotonic()` nên đúng 3 giây thật dù video/camera chạy nhanh hay chậm. Lớp này tách riêng để test không cần camera hay YOLO.

**Ẩn/hiện vùng chỉ là lớp vẽ.** Cờ `ui["show_roi"]` chỉ quyết định có vẽ vùng và tô màu khung người theo vùng hay không; đa giác vẫn nạp và dùng để tính trạng thái. Khi ẩn, khung người dùng màu trung tính để không lộ vị trí vùng. Nút bấm vẽ lên bản sao dùng để hiển thị, nên video `--save` không có nút.

**Báo động (`alert_client.py`).** Hai lớp: `AlertClient` (2 endpoint `POST /api/alert/trigger` và `GET /api/alert/status`, header `x-alert-key`, chỉ dùng `urllib` nên không thêm thư viện) và `AlertManager` (quy tắc: ngưỡng thời gian, một `event_id` cho mỗi đợt, thử lại, hỏi trạng thái mỗi 2 giây, đợt mới sau khi hết nguy hiểm, sự kiện mới sau 120 giây). Mạng chạy ở luồng nền nên không làm đứng vòng lặp hình ảnh. Vòng lặp chính chỉ gọi `AlertManager.update(tracker.reported, now)` mỗi khung. Khoá và URL đọc từ biến môi trường, khoá không bao giờ được in ra log. Logic nằm trong `step()` nhận thời gian truyền vào nên test được bằng đồng hồ giả (`test_alert_client.py`, chạy `python test_alert_client.py`).

**Lọc chỉ lớp `person` (`classes=[0]`).** Giảm nhiễu và tăng tốc.

**Model mặc định `yolo11m.pt`.** Cân bằng tốc độ/độ chính xác. Với "chính xác nhất" dùng `yolo11x.pt` (cần GPU để chạy mượt). Đổi sang thế hệ YOLO khác chỉ cần truyền tên file khác vào `--model` (miễn thư viện `ultralytics` hỗ trợ).

## 5. Luồng dữ liệu của `run`

```
nguồn video ─► khung hình ─► YOLO (chỉ lớp person) ─► các khung bao người
                                                          │
                       rois.json ─► 2 đa giác ────────────┤
                                                          ▼
                                       person_in_zone cho từng người, từng vùng
                                                          ▼
                                       decide ─► trạng thái của khung
                                                          ▼
                                       làm mượt (đa số trong N khung)
                                          │                    │
                                          ▼                    ▼
                                  vẽ lên khung hình       status.json + console
```

## 6. Kết quả thử nghiệm đã làm

- Môi trường: Windows 11, Python 3.14, `ultralytics` 8.4.x, `torch` 2.13 (CPU), `opencv-python` 5.0.
- Chạy `run --headless` trên `docs/camera_demo/phong_1.mp4` với `yolo11n.pt`: chạy hết video, không lỗi, ghi được `status.json`.
- Lần thử đó dùng 2 vùng **tạm** (chia đôi khung hình trái/phải) nên kết quả `DANGER` chỉ chứng minh luồng chạy được, **chưa** chứng minh độ chính xác thực tế.

- Webcam: `open_source('0')` đọc được khung 720×1280 (dùng backend DirectShow trên Windows, ép độ phân giải 1280×720).

**Chưa kiểm tra:** chế độ `draw` bằng tay (xem trực tiếp + Space + click vẽ), độ chính xác với vùng vẽ thật, nhận diện người thật qua webcam, camera RTSP, GPU, model `yolo11x`, người nằm bị chăn che.

- `StatusTracker` đã được chạy thử bằng chuỗi trạng thái giả: `DANGER` → `SLEEPING` giữ 3 giây thì ra `ANALYZING` rồi `SLEEPING`; quay lại `DANGER` giữa chừng thì huỷ; `DANGER` → `NO_PERSON` báo ngay. Chạy `run --headless --hide-roi` trên video mẫu 60 giây không lỗi.
- Báo động: 8 test với máy chủ giả và đồng hồ giả đều đạt (ngưỡng, một event cho mỗi đợt, ack tắt chuông, đợt mới, lỗi mạng, 429, lỗi cấu hình, quá 120 giây, 404 not_found). Lớp HTTP đã thử với máy chủ giả trên localhost. **Chưa gọi máy chủ Viegrand thật** vì chưa deploy.
- **Chưa kiểm tra bằng tay:** nút bấm ẩn/hiện và phím `H` trên cửa sổ thật, hiển thị đếm ngược `ANALYZING` với người thật.

**Về webcam:** nguồn là chuỗi số (`0`, `1`…) thì coi là webcam. Khi `draw` với webcam có bước xem trực tiếp (`grab_frame_for_drawing`) để chỉnh góc máy trước khi chụp.

## 7. Hướng mở rộng

- Giao diện đồ hoạ (Tkinter/PyQt hoặc web) có nút mở nguồn, vẽ vùng, bắt đầu/dừng, danh sách sự kiện.
- Nhận biết tư thế (nằm/ngồi/đứng/ngã) để phân biệt "đang ngủ" thật với "nằm trên sàn": dùng model pose của YOLO hoặc tỉ lệ khung hình.
- Báo động: gửi thông báo (push, tin nhắn, webhook) khi `DANGER` kéo dài quá N giây.
- Nhiều vùng hơn, đa giác nhiều điểm hơn, nhiều camera.
- Tích hợp vào app Viegrand: tài liệu kế hoạch camera trong `docs/KE_HOACH_CAMERA.md` mô tả hướng dữ liệu nhận diện dạng JSON cho app đọc.
