-- ============================================================
-- Washio — Μετρήσεις απόκτησης ανά μέρα (ώρα Ελλάδας): εγγραφές, από διαφήμιση,
-- κρατήσεις από διαφήμιση, μέσο καλάθι. Admin → «Μετρήσεις». Idempotent.
-- «Από διαφήμιση» = χρήστης με raw_user_meta_data.acq_ad (ήρθε από link διαφήμισης).
-- ============================================================
create or replace function public.metrics_acq(p_days int default 21)
returns table (
  d date, signups int, ad_signups int, ad_bookings int, ad_new_bookings int,
  ad_commission numeric, gmv numeric, avg_basket numeric
) language sql stable security definer set search_path = public, auth as $$
  with days as (
    select gs::date d from generate_series((now() at time zone 'Europe/Athens')::date - (p_days - 1),
                                           (now() at time zone 'Europe/Athens')::date, '1 day') gs
  ),
  u as (
    select id, (created_at at time zone 'Europe/Athens')::date d, (raw_user_meta_data->>'acq_ad') is not null is_ad
    from auth.users
    where created_at >= now() - make_interval(days => p_days + 1)
      and lower(coalesce(email,'')) !~ '(withinsuccess|prokopis71|giwrgos2070|alexandr\.sph|sk5vhy6dhz|g7cbwtydrr|appreview@washio|\+test)'
  ),
  b as (
    select (b.created_at at time zone 'Europe/Athens')::date d, b.total_amount, b.platform_fee,
           (au.raw_user_meta_data->>'acq_ad') is not null is_ad,
           (b.created_at - au.created_at) < interval '7 days' is_new
    from public.bookings b left join auth.users au on au.id = b.user_id
    where b.status <> 'cancelled' and coalesce(b.source,'') <> 'manual'
      and b.created_at >= now() - make_interval(days => p_days + 1)
      and lower(coalesce(au.email,'')) !~ '(withinsuccess|prokopis71|giwrgos2070|alexandr\.sph|sk5vhy6dhz|g7cbwtydrr|appreview@washio|\+test)'
  )
  select days.d,
    (select count(*) from u where u.d = days.d)::int,
    (select count(*) from u where u.d = days.d and u.is_ad)::int,
    (select count(*) from b where b.d = days.d and b.is_ad)::int,
    (select count(*) from b where b.d = days.d and b.is_ad and b.is_new)::int,
    coalesce((select sum(platform_fee) from b where b.d = days.d and b.is_ad), 0),
    coalesce((select sum(total_amount) from b where b.d = days.d), 0),
    (select round(avg(total_amount), 2) from b where b.d = days.d)
  from days order by days.d desc
$$;
revoke all on function public.metrics_acq(int) from public, anon, authenticated;
