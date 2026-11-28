-- ============================================================================
-- Migration: Signal Performance & Learning Logs (WIN / LOSS / INCONCLUSIVE)
-- Run this once in Supabase -> SQL Editor.
-- ============================================================================

create table if not exists public.signal_logs (
  id uuid primary key default gen_random_uuid(),
  market text not null check (market in ('pocket_option', 'forex')),
  pair text not null,
  timeframe text not null,
  expiration_sec integer not null check (expiration_sec > 0),
  direction text not null check (direction in ('CALL', 'PUT', 'BUY', 'SELL')),
  entry_price double precision not null,
  exit_price double precision,
  result text not null default 'PENDING' check (result in ('PENDING', 'WIN', 'LOSS', 'INCONCLUSIVE')),
  technical_score integer not null check (technical_score between 0 and 100),
  config_tag text not null default 'CONFLUENCE_V2',
  candle_start_ms bigint not null,
  emitted_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (market, pair, timeframe, candle_start_ms)
);

create index if not exists signal_logs_lookup_idx
  on public.signal_logs (timeframe, market, pair, emitted_at desc);

create index if not exists signal_logs_result_idx
  on public.signal_logs (result, config_tag);

alter table public.signal_logs enable row level security;

drop policy if exists "signal_logs_select_authenticated" on public.signal_logs;
create policy "signal_logs_select_authenticated"
  on public.signal_logs for select
  to authenticated
  using (
    (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin')
    or exists (
      select 1 from public.subscriptions sub
      where sub.user_id = (select auth.uid())
        and sub.status = 'active'
        and sub.expires_at > now()
    )
  );

drop policy if exists "signal_logs_admin_manage" on public.signal_logs;
create policy "signal_logs_admin_manage"
  on public.signal_logs for all
  to authenticated
  using ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'))
  with check ((((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'));
