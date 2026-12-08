import type { VercelRequest, VercelResponse } from './vercel-types.js';
import { dbRpc } from './db.js';
import { bodyOf, keyFrom, keyOk } from './alert.js';
import { parseVitals } from './vitals.js';

// POST /api/alert/vitals — máy đo WiFi CSI gửi nhịp tim/nhịp thở THỬ NGHIỆM. Cùng khoá với cảnh báo.
// Chỉ lưu bản mới nhất để app hiển thị; không đụng hồ sơ sức khoẻ, không phát cảnh báo.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return void res.status(405).json({ error: 'method' });

  const env = process.env.ALERT_API_KEY;
  if (!env || !env.split(',').some((k) => k.trim().length >= 24)) return void res.status(503).json({ error: 'alert_disabled' });
  if (!keyOk(keyFrom(req.headers), env)) return void res.status(401).json({ error: 'unauthorized' });

  const p = parseVitals(bodyOf(req.body));
  if (!p.ok) return void res.status(400).json({ error: p.error });
  const v = p.v;
  try {
    const r = await dbRpc<string>('demo_vitals_put', {
      p_device: v.deviceId, p_ts: v.ts, p_heart: v.heart, p_heart_quality: v.heartQuality,
      p_breath: v.breath, p_breath_quality: v.breathQuality, p_moving: v.moving, p_simulated: v.simulated,
    });
    if (r === 'too_fast') return void res.status(429).json({ error: 'too_fast' });
    return void res.status(200).json({ ok: true });
  } catch (e) {
    console.error('alert_vitals', e instanceof Error ? e.message : e);
    return void res.status(502).json({ error: 'upstream' });
  }
}
