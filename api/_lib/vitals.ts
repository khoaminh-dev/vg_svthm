// Nhịp tim / nhịp thở THỬ NGHIỆM (WiFi CSI): kiểm tra nội dung gửi lên. Không phải dữ liệu y tế.

export const VITALS_SOURCE = 'wifi_csi_experimental';

export type Vitals = {
  deviceId: string;
  ts: string;
  heart: number | null;
  heartQuality: 'weak' | 'peak';
  breath: number | null;
  breathQuality: 'weak' | 'peak';
  moving: boolean;
  simulated: boolean;
};

export type ParsedVitals = { ok: true; v: Vitals } | { ok: false; error: string };

const DEVICE = /^[A-Za-z0-9_-]{2,40}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export function parseVitals(b: Record<string, unknown> | null): ParsedVitals {
  if (!b) return { ok: false, error: 'bad_json' };
  const bad = (field: string): ParsedVitals => ({ ok: false, error: `bad_${field}` });
  const { device_id: device, ts } = b;
  if (typeof device !== 'string' || !DEVICE.test(device)) return bad('device_id');
  if (typeof ts !== 'string' || !ISO.test(ts) || Number.isNaN(Date.parse(ts))) return bad('ts');
  if (b.source !== VITALS_SOURCE) return bad('source');
  const bpm = (v: unknown, lo: number, hi: number) =>
    v === null ? null : typeof v === 'number' && v >= lo && v <= hi ? v : undefined;
  const heart = bpm(b.heart_bpm, 20, 250);
  if (heart === undefined) return bad('heart_bpm');
  const breath = bpm(b.breath_bpm, 2, 80);
  if (breath === undefined) return bad('breath_bpm');
  const q = (v: unknown) => (v === 'weak' || v === 'peak' ? v : null);
  const heartQuality = q(b.heart_quality);
  const breathQuality = q(b.breath_quality);
  if (!heartQuality) return bad('heart_quality');
  if (!breathQuality) return bad('breath_quality');
  if (typeof b.moving !== 'boolean') return bad('moving');
  // Bắt buộc nói rõ thật hay giả lập: thiếu thì không đoán.
  if (typeof b.simulated !== 'boolean') return bad('simulated');
  return { ok: true, v: { deviceId: device, ts, heart, heartQuality, breath, breathQuality, moving: b.moving, simulated: b.simulated } };
}
