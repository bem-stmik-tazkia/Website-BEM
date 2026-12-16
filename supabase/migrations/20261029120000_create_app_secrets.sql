-- ============================================================================
-- MIGRATION: 20261029120000_create_app_secrets.sql
-- PURPOSE: Tabel app_secrets terisolasi untuk kredensial rahasia aplikasi
--          (Telegram Bot Token, Chat ID, Webhook Make/Sheets, Excel View URL).
-- KEAMANAN: RLS aktif default-deny (tanpa policy). REVOKE ALL dari anon dan
--           authenticated. Hanya service_role yang memiliki akses.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.app_secrets (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_by TEXT,
  CONSTRAINT check_app_secrets_allowed_keys CHECK (
    key IN (
      'telegram_bot_token',
      'telegram_chat_id',
      'google_sheets_webhook_url',
      'excel_view_url'
    )
  )
);

-- 1. Aktifkan Row Level Security (RLS) tanpa policy (Default Deny)
ALTER TABLE public.app_secrets ENABLE ROW LEVEL SECURITY;

-- 2. Cabut semua hak akses dari publik, anon, dan authenticated
REVOKE ALL ON TABLE public.app_secrets FROM PUBLIC, anon, authenticated;

-- 3. Berikan hak akses penuh hanya kepada service_role
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL ON TABLE public.app_secrets TO service_role;
  END IF;
END $$;

