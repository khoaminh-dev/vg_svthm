import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/supabase/supabase_providers.dart';
import '../../../core/theme/app_spacing.dart';
import '../../../core/theme/app_theme.dart';

/// Nhịp tim, nhịp thở THỬ NGHIỆM đo bằng sóng WiFi. Không phải số đo y tế: không lưu vào hồ sơ, không cảnh báo.
class DemoVitals {
  const DemoVitals({
    required this.deviceId,
    required this.heart,
    required this.heartWeak,
    required this.breath,
    required this.breathWeak,
    required this.moving,
    required this.simulated,
    required this.ageSec,
    required this.fetchedAt,
  });

  /// Quá số giây này không có gói mới thì coi như mất tín hiệu và ẩn số.
  static const staleSec = 10;

  final String deviceId;
  final double? heart;
  final bool heartWeak;
  final double? breath;
  final bool breathWeak;
  final bool moving;
  final bool simulated;
  final int ageSec;
  final DateTime fetchedAt;

  /// Tính cả thời gian từ lúc đọc, để mất mạng thì số cũ không đứng mãi trên màn.
  bool staleAt(DateTime now) => ageSec + now.difference(fetchedAt).inSeconds > staleSec;

  factory DemoVitals.fromJson(Map<String, dynamic> j, DateTime now) => DemoVitals(
    deviceId: (j['device_id'] as String?) ?? '',
    heart: (j['heart_bpm'] as num?)?.toDouble(),
    heartWeak: j['heart_quality'] != 'peak',
    breath: (j['breath_bpm'] as num?)?.toDouble(),
    breathWeak: j['breath_quality'] != 'peak',
    moving: j['moving'] == true,
    simulated: j['simulated'] != false, // không rõ thì coi là giả lập, không trình bày như số thật
    ageSec: (j['age_sec'] as num?)?.toInt() ?? staleSec + 1,
    fetchedAt: now,
  );
}

/// Bản mới nhất của thiết bị vừa gửi gần đây nhất; null nếu chưa có.
final demoVitalsProvider = FutureProvider.autoDispose<DemoVitals?>(retry: (_, _) => null, (ref) async {
  final r = await ref.watch(supabaseClientProvider).rpc('demo_vitals_latest');
  if (r is! List || r.isEmpty) return null;
  return DemoVitals.fromJson(Map<String, dynamic>.from(r.first as Map), DateTime.now());
});

class DemoVitalsScreen extends ConsumerStatefulWidget {
  const DemoVitalsScreen({super.key});

  @override
  ConsumerState<DemoVitalsScreen> createState() => _DemoVitalsScreenState();
}

class _DemoVitalsScreenState extends ConsumerState<DemoVitalsScreen> {
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _poll = Timer.periodic(const Duration(seconds: 3), (_) {
      if (!mounted) return;
      ref.invalidate(demoVitalsProvider);
      setState(() {});
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final v = ref.watch(demoVitalsProvider).value;
    final lost = v != null && v.staleAt(DateTime.now());
    return Scaffold(
      appBar: AppBar(title: const Text('Đo thử bằng WiFi')),
      body: ListView(
        padding: const EdgeInsets.all(AppSpacing.md),
        children: [
          Container(
            key: const Key('vitals-disclaimer'),
            padding: const EdgeInsets.all(AppSpacing.md),
            decoration: BoxDecoration(
              border: Border.all(color: AppColors.levelDanger, width: 2),
              borderRadius: BorderRadius.circular(16),
            ),
            child: Text(
              'Thử nghiệm, không dùng cho y tế. Số đo bằng sóng WiFi chưa được kiểm chứng và có thể sai hoàn toàn.',
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          if (v == null)
            const Padding(
              key: Key('vitals-empty'),
              padding: EdgeInsets.all(AppSpacing.lg),
              child: Text('Chưa có dữ liệu. Hãy chạy chương trình đo trên máy tính.', textAlign: TextAlign.center),
            )
          else if (lost)
            Padding(
              key: const Key('vitals-lost'),
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: Text('Mất tín hiệu', textAlign: TextAlign.center, style: theme.textTheme.headlineSmall),
            )
          else ...[
            if (v.simulated)
              Container(
                key: const Key('vitals-simulated'),
                margin: const EdgeInsets.only(bottom: AppSpacing.md),
                padding: const EdgeInsets.all(AppSpacing.md),
                decoration: BoxDecoration(color: AppColors.levelDanger, borderRadius: BorderRadius.circular(16)),
                child: Text(
                  'DỮ LIỆU GIẢ LẬP, không phải số đo của ai',
                  textAlign: TextAlign.center,
                  style: theme.textTheme.titleLarge?.copyWith(color: Colors.white, fontWeight: FontWeight.w800),
                ),
              ),
            _Reading(label: 'Nhịp tim', unit: 'lần/phút', value: v.heart, weak: v.heartWeak, simulated: v.simulated),
            const SizedBox(height: AppSpacing.md),
            _Reading(label: 'Nhịp thở', unit: 'lần/phút', value: v.breath, weak: v.breathWeak, simulated: v.simulated),
            if (v.moving)
              const Padding(
                padding: EdgeInsets.only(top: AppSpacing.md),
                child: Text('Đang có cử động, số càng kém tin cậy.', textAlign: TextAlign.center),
              ),
          ],
        ],
      ),
    );
  }
}

class _Reading extends StatelessWidget {
  const _Reading({required this.label, required this.unit, required this.value, required this.weak, required this.simulated});

  final String label;
  final String unit;
  final double? value;
  final bool weak;
  final bool simulated;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final faded = weak || value == null || simulated;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.lg),
        child: Column(
          children: [
            Text(simulated ? '$label (giả lập)' : label, style: theme.textTheme.titleMedium),
            Text(
              value == null ? '—' : value!.round().toString(),
              style: theme.textTheme.displayLarge?.copyWith(
                fontWeight: FontWeight.w800,
                color: faded ? theme.disabledColor : null,
              ),
            ),
            Text(weak ? '$unit · tín hiệu yếu' : unit),
          ],
        ),
      ),
    );
  }
}
