-- Ảnh chụp từ camera đi kèm cảnh báo khẩn cấp DEMO. Chỉ người nhận đúng cảnh báo đó đọc được (qua hàm, không đọc thẳng bảng).
-- Ảnh cũ hơn 1 ngày bị xoá mỗi khi có ảnh mới; xoá cảnh báo thì ảnh mất theo.

create table if not exists public.demo_alert_images (
  alert_id   uuid primary key references public.demo_alerts(id) on delete cascade,
  jpeg       text not null check (length(jpeg) between 100 and 420000),  -- base64 của JPEG, tối đa ~300 KB
  created_at timestamptz not null default now()
);
alter table public.demo_alert_images enable row level security;
revoke all on public.demo_alert_images from public, anon, authenticated;

create or replace function public.demo_alert_set_image(p_id uuid, p_image text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  delete from public.demo_alert_images where created_at < now() - interval '1 day';
  insert into public.demo_alert_images (alert_id, jpeg) values (p_id, p_image) on conflict (alert_id) do nothing;
  return true;
end $$;
revoke all on function public.demo_alert_set_image(uuid, text) from public, anon, authenticated;
grant execute on function public.demo_alert_set_image(uuid, text) to service_role;

create or replace function public.demo_alert_image(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_img text;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  select i.jpeg into v_img
    from public.demo_alert_images i join public.demo_alerts a on a.id = i.alert_id
   where a.id = p_id and auth.uid() = any(a.recipient_ids);
  return v_img;
end $$;
revoke all on function public.demo_alert_image(uuid) from public, anon;
grant execute on function public.demo_alert_image(uuid) to authenticated;
