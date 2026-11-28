-- ============================================================================
-- Migration: Admin Revenue Counter Reset Timestamp
-- Run this once in Supabase -> SQL Editor.
-- ============================================================================

alter table public.pwa_config
  add column if not exists revenue_reset_at timestamptz;
