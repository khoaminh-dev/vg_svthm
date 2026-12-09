import 'dart:async';

/// Một lúc chỉ một giọng được nói. Lời khuyên sau đo huyết áp (AdviceSpeaker) và giọng Vy (SpeechPlayer) đều là
/// những bộ đọc riêng, không biết nhau, nên trước đây có thể đọc chồng lên nhau.
///
/// Ai muốn nói thì [claim]: các giọng khác bị ngắt ngay. Nói xong thì [release].
/// Câu "nối thêm" (không bắt buộc) dùng [busyWithOther] để im lặng nếu giọng khác đang nói.
class VoiceFocus {
  VoiceFocus._();

  static final _stops = <Object, FutureOr<void> Function()>{};
  static Object? _holder;

  /// Đăng ký cách ngắt giọng của [owner]. Gọi một lần khi tạo.
  static void register(Object owner, FutureOr<void> Function() stop) {
    _stops[owner] = stop;
  }

  static void unregister(Object owner) {
    _stops.remove(owner);
    if (identical(_holder, owner)) _holder = null;
  }

  /// [owner] lấy quyền nói: mọi giọng khác bị ngắt.
  static Future<void> claim(Object owner) async {
    _holder = owner;
    for (final e in _stops.entries.toList()) {
      if (identical(e.key, owner)) continue;
      try {
        await e.value();
      } catch (_) {}
    }
  }

  /// [owner] nói xong (hoặc bị ngắt): trả quyền nói.
  static void release(Object owner) {
    if (identical(_holder, owner)) _holder = null;
  }

  /// Có giọng khác (không phải [owner]) đang giữ quyền nói không.
  static bool busyWithOther(Object owner) =>
      _holder != null && !identical(_holder, owner);
}
