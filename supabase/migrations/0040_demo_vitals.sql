-- Nhịp tim / nhịp thở THỬ NGHIỆM đo bằng WiFi CSI. KHÔNG phải dữ liệu y tế: bảng riêng, không nối hồ sơ sức khoẻ,
-- không kích hoạt cảnh báo hay SOS. Chỉ giữ BẢN MỚI NHẤT của mỗi thiết bị.

create table if not exists public.demo_vitals (
  device_id      text primary key check (device_id ~ '^[A-Za-z0-9_-]{2,40}$'),
  ts             timestamptz not null,
  heart_bpm      numeric(5,1),
  heart_quality  text not null check (heart_quality in ('weak', 'peak')),
  breath_bpm     numeric(5,1),
  breath_quality text not null check (breath_quality in ('weak', 'peak')),
  moving         boolean not null,
  simulated      boolean not null,
  received_at    timestamptz not null default now()
);
alter table public.demo_vitals enable row level security;
revoke all on public.demo_vitals from public, anon, authenticated;

-- Chỉ máy chủ gọi. Trả 'too_fast' nếu cùng thiết bị gửi dưới 2 giây một lần.
create or replace function public.demo_vitals_put(
  p_device text, p_ts timestamptz, p_heart numeric, p_heart_quality text,
  p_breath numeric, p_breath_quality text, p_moving boolean, p_simulated boolean)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.demo_vitals where device_id = p_device and received_at > now() - interval '2 seconds') then
    return 'too_fast';
  end if;
  delete from public.demo_vitals where received_at < now() - interval '1 day';
  insert into public.demo_vitals as v (device_id, ts, heart_bpm, heart_quality, breath_bpm, breath_quality, moving, simulated)
  values (p_device, p_ts, p_heart, p_heart_quality, p_breath, p_breath_quality, p_moving, p_simulated)
  on conflict (device_id) do update set ts = excluded.ts, heart_bpm = excluded.heart_bpm,
    heart_quality = excluded.heart_quality, breath_bpm = excluded.breath_bpm, breath_quality = excluded.breath_quality,
    moving = excluded.moving, simulated = excluded.simulated, received_at = now();
  return 'ok';
end $$;
revoke all on function public.demo_vitals_put(text, timestamptz, numeric, text, numeric, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.demo_vitals_put(text, timestamptz, numeric, text, numeric, text, boolean, boolean) to service_role;

-- App đọc: chỉ tài khoản đang bật "Nhận cảnh báo thử nghiệm". Tuổi dữ liệu tính ở máy chủ (đồng hồ điện thoại có thể lệch).
create or replace function public.demo_vitals_latest()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if not exists (select 1 from public.demo_alert_targets where user_id = auth.uid() and enabled) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('device_id', device_id, 'heart_bpm', heart_bpm, 'heart_quality', heart_quality,
      'breath_bpm', breath_bpm, 'breath_quality', breath_quality, 'moving', moving, 'simulated', simulated,
      'age_sec', extract(epoch from now() - received_at)::int) order by received_at desc)
    from public.demo_vitals), '[]'::jsonb);
end $$;
revoke all on function public.demo_vitals_latest() from public, anon;
grant execute on function public.demo_vitals_latest() to authenticated;
