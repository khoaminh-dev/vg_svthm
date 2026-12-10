import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:vg_svthm/features/auth/presentation/providers/auth_providers.dart';
import 'package:vg_svthm/features/bp/domain/bp_models.dart';
import 'package:vg_svthm/features/bp/domain/bp_repository.dart';
import 'package:vg_svthm/features/bp/presentation/providers/bp_demo.dart';
import 'package:vg_svthm/features/bp/presentation/providers/bp_providers.dart';
import 'package:vg_svthm/features/bp/presentation/providers/measure_controller.dart';
import 'package:vg_svthm/features/health/data/advice_speaker.dart';
import 'package:vg_svthm/features/health/presentation/providers/health_providers.dart';

import 'measure_charts_test.dart' show FakeRunner, FakeSpeaker;

class _SpeakOn extends SpeakAdviceNotifier {
  @override
  Future<bool> build() async => true;
}

class _Repo implements BpRepository {
  @override
  Future<void> add(BpReading r) async {}
  @override
  Future<void> delete(String id) async {}
  @override
  Future<List<BpReading>> list({int limit = 200, String? ownerId}) async => const [];
  @override
  Future<void> markSymptoms(String sessionId, List<String> symptoms) async {}
  @override
  Future<void> markContext(String sessionId, List<String> context) async {}
}

void main() {
  test('cờ trên máy chủ → đúng số 118/78, nhịp 70, mức bình thường', () {
    final scan = bpDemoScan({'sys': 118, 'dia': 78, 'pulse': 70})!;
    final r = BpExtractor.fromValues(scan.values, source: 'ocr_ai')!;
    expect((r.systolic, r.diastolic, r.pulse), (118, 78, 70));
    expect(r.category.code, 'normal');
  });

  test('tài khoản thường (không có cờ hoặc cờ thiếu số) không bao giờ nhận số giả', () {
    for (final flag in [null, true, 'x', <String, dynamic>{}, {'sys': 118}]) {
      expect(bpDemoScan(flag), isNull, reason: '$flag');
    }
  });

  test('chưa đăng nhập / không đọc được cờ thì đọc ảnh thật', () async {
    final c = ProviderContainer(overrides: [currentUserProvider.overrideWithValue(null)]);
    addTearDown(c.dispose);
    expect(await c.read(bpDemoProvider.future), isNull);
  });

  test('chụp trong chế độ trình diễn: ra kết quả ngay, không gọi AI đọc ảnh, lưu lỗi vẫn giữ kết quả', () async {
    final speaker = FakeSpeaker();
    // Không có máy đọc ảnh và kho ảnh nào được cắm vào: gọi tới là hỏng, nên đạt nghĩa là không cần chúng.
    final c = ProviderContainer(overrides: [
      bpDemoProvider.overrideWith((ref) => bpDemoScan({'sys': 118, 'dia': 78, 'pulse': 70})),
      bpRepositoryProvider.overrideWithValue(_Repo()),
      adviceSpeakerProvider.overrideWithValue(speaker),
      speakAdviceProvider.overrideWith(_SpeakOn.new),
      riskRunnerProvider.overrideWith(() => FakeRunner(null)),
    ]);
    addTearDown(c.dispose);
    final ctl = c.read(measureControllerProvider.notifier);
    ctl.startFromPrep(const {});
    await ctl.process('khong-co-anh.jpg');
    final m = c.read(measureControllerProvider);
    expect(m.step, MeasureStep.done);
    expect((m.reading!.systolic, m.reading!.diastolic, m.reading!.pulse), (118, 78, 70));
    expect(m.advice, contains('bình thường'));
    expect(m.error, isNull);
  });
}
