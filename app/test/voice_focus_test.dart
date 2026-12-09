import 'package:flutter_test/flutter_test.dart';
import 'package:vg_svthm/core/voice_focus.dart';

void main() {
  test('một lúc chỉ một giọng: claim ngắt giọng khác', () async {
    final a = Object(), b = Object();
    var aStops = 0, bStops = 0;
    VoiceFocus.register(a, () => aStops++);
    VoiceFocus.register(b, () => bStops++);
    addTearDown(() {
      VoiceFocus.unregister(a);
      VoiceFocus.unregister(b);
    });

    await VoiceFocus.claim(a);
    expect(bStops, 1);
    expect(aStops, 0);
    expect(VoiceFocus.busyWithOther(b), isTrue);
    expect(VoiceFocus.busyWithOther(a), isFalse);

    VoiceFocus.release(a);
    expect(VoiceFocus.busyWithOther(b), isFalse);

    await VoiceFocus.claim(b);
    expect(aStops, 1);
  });

  test('release của giọng không giữ quyền thì không làm gì', () async {
    final a = Object(), b = Object();
    VoiceFocus.register(a, () {});
    VoiceFocus.register(b, () {});
    addTearDown(() {
      VoiceFocus.unregister(a);
      VoiceFocus.unregister(b);
    });
    await VoiceFocus.claim(a);
    await VoiceFocus.claim(b);
    VoiceFocus.release(a); // a đã bị b chiếm quyền
    expect(VoiceFocus.busyWithOther(a), isTrue);
  });
}
