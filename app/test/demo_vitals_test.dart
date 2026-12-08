import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:vg_svthm/core/theme/app_theme.dart';
import 'package:vg_svthm/features/safety/presentation/demo_vitals_screen.dart';

DemoVitals sample({bool simulated = false, int age = 1, bool weak = false}) => DemoVitals.fromJson({
  'device_id': 'esp-1',
  'heart_bpm': 72.4,
  'heart_quality': weak ? 'weak' : 'peak',
  'breath_bpm': null,
  'breath_quality': 'weak',
  'moving': false,
  'simulated': simulated,
  'age_sec': age,
}, DateTime.now());

Future<void> show(WidgetTester t, DemoVitals? v) async {
  await t.pumpWidget(ProviderScope(
    key: UniqueKey(),
    overrides: [demoVitalsProvider.overrideWith((ref) async => v)],
    child: MaterialApp(theme: AppTheme.light, home: const DemoVitalsScreen()),
  ));
  await t.pump();
}

void main() {
  testWidgets('luôn ghi thử nghiệm; hiện số, dấu — khi không có', (t) async {
    await show(t, sample());
    expect(find.byKey(const Key('vitals-disclaimer')), findsOneWidget);
    expect(find.text('72'), findsOneWidget);
    expect(find.text('—'), findsOneWidget);
    expect(find.byKey(const Key('vitals-simulated')), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('giả lập có nhãn lớn; quá 10 giây thì ẩn số; chưa có dữ liệu thì nói rõ', (t) async {
    await show(t, sample(simulated: true));
    expect(find.byKey(const Key('vitals-simulated')), findsOneWidget);
    expect(find.textContaining('(giả lập)'), findsNWidgets(2));
    await show(t, sample(age: 11));
    expect(find.byKey(const Key('vitals-lost')), findsOneWidget);
    expect(find.text('72'), findsNothing);
    await show(t, null);
    expect(find.byKey(const Key('vitals-empty')), findsOneWidget);
    expect(find.byKey(const Key('vitals-disclaimer')), findsOneWidget);
    await t.pumpWidget(const SizedBox());
  });

  test('thiếu cờ simulated thì coi là giả lập', () {
    expect(DemoVitals.fromJson({'age_sec': 1}, DateTime.now()).simulated, isTrue);
  });
}
