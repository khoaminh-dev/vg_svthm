import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/supabase/supabase_providers.dart';
import '../../../auth/presentation/providers/auth_providers.dart';
import '../../../ocr/domain/ocr_models.dart';

/// Chế độ TRÌNH DIỄN đo huyết áp: chụp ảnh nào cũng ra ngay số đã đặt sẵn, không gọi AI đọc ảnh.
///
/// Chỉ bật được từ máy chủ (`app_metadata.bp_demo` của tài khoản, người dùng không tự sửa được), nên tài khoản
/// thường không bao giờ nhận số giả. Ví dụ: `{"sys": 118, "dia": 78, "pulse": 70}`.
final bpDemoProvider = FutureProvider<OcrScan?>((ref) async {
  try {
    if (ref.watch(currentUserProvider.select((u) => u?.id)) == null) return null;
    final auth = ref.watch(supabaseClientProvider).auth;
    // Phiên cũ trên máy có thể chưa có cờ: hỏi lại máy chủ một lần.
    var flag = auth.currentUser?.appMetadata['bp_demo'];
    flag ??= (await auth.getUser().timeout(const Duration(seconds: 3)))
        .user
        ?.appMetadata['bp_demo'];
    return bpDemoScan(flag);
  } catch (_) {
    return null; // không chắc thì đọc ảnh thật như bình thường
  }
});

/// Đổi cờ trên máy chủ thành "kết quả quét". Thiếu số thì coi như không bật.
OcrScan? bpDemoScan(Object? flag) {
  if (flag is! Map) return null;
  final sys = flag['sys'], dia = flag['dia'], pulse = flag['pulse'];
  if (sys is! num || dia is! num) return null;
  return OcrScan(
    rawText: 'DEMO',
    values: [
      OcrValue(label: 'SYS', value: '${sys.round()}', unit: 'mmHg'),
      OcrValue(label: 'DIA', value: '${dia.round()}', unit: 'mmHg'),
      if (pulse is num)
        OcrValue(label: 'PULSE', value: '${pulse.round()}', unit: '/min'),
    ],
  );
}
