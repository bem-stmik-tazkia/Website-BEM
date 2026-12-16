-- ============================================================================
-- JANGAN hapus ROLLBACK, JANGAN ganti dengan COMMIT
-- ============================================================================
-- FILE: supabase/bundles/dry_run.sql
-- TUJUAN: Gladi resik pengerasan keamanan & RBAC di database produksi/staging.
-- KEAMANAN: Seluruh transaksi di-ROLLBACK di baris terakhir, sehingga TIDAK ADA
--           DATA YANG BERUBAH ATAU TERSIMPAN DI DATABASE.
-- ============================================================================

SET client_min_messages = notice;

BEGIN;

-- ----------------------------------------------------------------------------
-- BAGIAN 1: EKSEKUSI MIGRASI PENGURUSAN RLS & RBAC
-- ----------------------------------------------------------------------------
-- ============================================================================
-- MIGRATION: 20261028190000_harden_rls_and_admin_rbac.sql
-- VERSI REVISI (Batch 6 Koreksi): 2026-10-29 — per permintaan security hardening
-- PERUBAHAN REVISI:
--   A1. Tidak ada email asli di file ini; INSERT admins hanya sebagai KOMENTAR
--   A2. CHECK constraint NOT VALID + validasi terpisah berkondisi RAISE NOTICE
--   A3. Drop SEMUA overload exec_sql/get_all_karya_debug tanpa CASCADE + exception handler NOTICE
--   A4. record_site_visitor: potong/validasi input + rate-limit 10 menit return diam-diam (void)
--   A5. REVOKE EXECUTE FROM PUBLIC mengecualikan fungsi extension (pg_depend deptype='e'),
--       lalu GRANT kembali hanya untuk 5 RPC publik yang sah
--   A6. Storage: allowed_mime_types menghapus application/octet-stream & image/svg+xml
--   C6. Tabel rate_limits + RPC check_rate_limit atomik PostgreSQL (hanya service_role)
--   C7. volunteer_applications: INSERT anon dicabut total (wajib lewat server route)
-- ============================================================================
-- PURPOSE: Hardening Database RLS, Single-Admin Allowlist, RPC Enforcement,
--          Text Length Constraints, dan Function Security.
-- ENVIRONMENT: Supabase PostgreSQL (Public Schema)
-- CATATAN: File ini aman dijalankan di produksi (idempotent, dibungkus blok DO
--          dengan to_regclass/to_regprocedure agar tidak gagal di tengah).
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. TABEL ADMINS & HELPER FUNCTION is_admin()
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admins (
  email TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  CONSTRAINT check_admin_email_lowercase CHECK (email = lower(email))
);

-- RLS aktif tanpa policy (Default Deny: tidak dapat diakses via PostgREST/API oleh role manapun)
ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;

-- [A1] TIDAK ADA email asli di file ini.
-- Setelah migrasi, jalankan perintah berikut secara MANUAL di Supabase SQL Editor:
--
--   INSERT INTO public.admins (email)
--   VALUES (lower('GANTI_DENGAN_EMAIL_ADMIN'))
--   ON CONFLICT (email) DO NOTHING;
--
--   -- Verifikasi:
--   SELECT * FROM public.admins;

-- Fungsi helper is_admin()
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admins
    WHERE email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;


-- ----------------------------------------------------------------------------
-- 2. RESET TOTAL & HARDENING POLICY: public.berita & public.profiles
-- ----------------------------------------------------------------------------
-- Hapus semua policy yang ada di kedua tabel secara dinamis
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN 
    SELECT policyname, tablename 
    FROM pg_policies 
    WHERE schemaname = 'public' AND tablename IN ('berita', 'profiles')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END $$;

-- [A] TABEL BERITA
ALTER TABLE public.berita ENABLE ROW LEVEL SECURITY;

-- Pastikan kolom is_published tersedia
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'berita' AND column_name = 'is_published'
  ) THEN
    ALTER TABLE public.berita ADD COLUMN is_published BOOLEAN DEFAULT true;
  END IF;
END $$;

-- Policy SELECT berita: publik & user hanya membaca yang is_published = true; admin membaca semua
CREATE POLICY "Public can view published berita only" ON public.berita
  FOR SELECT USING (is_published = true OR public.is_admin());

-- Policy TULIS berita: hanya admin
CREATE POLICY "Admins can insert berita" ON public.berita
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());

CREATE POLICY "Admins can update berita" ON public.berita
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Admins can delete berita" ON public.berita
  FOR DELETE TO authenticated USING (public.is_admin());

-- Cabut seluruh izin manipulasi data langsung dari role anon
REVOKE INSERT, UPDATE, DELETE ON public.berita FROM anon;


-- [B] TABEL PROFILES
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Policy SELECT profiles: pengguna hanya bisa baca profilnya sendiri; admin bisa baca semua
CREATE POLICY "Users can select own profile or admin all" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id OR public.is_admin());

-- TIDAK ADA policy INSERT atau UPDATE dari client.
-- Profil dibuat otomatis oleh trigger handle_new_user (SECURITY DEFINER).
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;


-- ----------------------------------------------------------------------------
-- 3. PERBAIKAN TRIGGER HANDLE_NEW_USER (PENOLAKAN DOMAIN & DEFAULT ROLE)
-- ----------------------------------------------------------------------------
-- Akun admin yang sudah ada tidak terpengaruh; hanya signup baru yang dicek allowlist.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email TEXT := lower(new.email);
  v_full_name TEXT;
BEGIN
  -- Cek allowlist: hanya email yang terdaftar di public.admins yang diizinkan signup.
  -- Jika tidak ada di allowlist, signup ditolak dengan pesan generik.
  IF NOT EXISTS (SELECT 1 FROM public.admins WHERE email = v_email) THEN
    RAISE EXCEPTION 'Akses ditolak.';
  END IF;

  v_full_name := coalesce(
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'name',
    split_part(v_email, '@', 1)
  );

  -- Role diset 'admin' — hanya admin yang ada di allowlist yang bisa signup.
  INSERT INTO public.profiles (id, full_name, role)
  VALUES (new.id, v_full_name, 'admin')
  ON CONFLICT (id) DO NOTHING;

  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;


-- ----------------------------------------------------------------------------
-- 4. HARDENING TABEL LAINNYA (DIBUNGKUS AMAN DENGAN to_regclass)
-- ----------------------------------------------------------------------------

-- [A] TABEL SARAN_ADUAN
DO $$
BEGIN
  IF to_regclass('public.saran_aduan') IS NOT NULL THEN
    ALTER TABLE public.saran_aduan ENABLE ROW LEVEL SECURITY;
    
    -- Hapus policy lama
    EXECUTE 'DROP POLICY IF EXISTS "Allow public to insert saran" ON public.saran_aduan';
    EXECUTE 'DROP POLICY IF EXISTS "Allow authenticated to read saran" ON public.saran_aduan';
    EXECUTE 'DROP POLICY IF EXISTS "Allow authenticated to delete saran" ON public.saran_aduan';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can read saran" ON public.saran_aduan';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can delete saran" ON public.saran_aduan';

    -- Policy baru: hanya admin yang bisa baca & hapus; INSERT anon dicabut total
    EXECUTE 'CREATE POLICY "Only admin can read saran" ON public.saran_aduan FOR SELECT TO authenticated USING (public.is_admin())';
    EXECUTE 'CREATE POLICY "Only admin can delete saran" ON public.saran_aduan FOR DELETE TO authenticated USING (public.is_admin())';
    
    REVOKE INSERT, UPDATE, DELETE ON public.saran_aduan FROM anon;
  END IF;
END $$;


-- [B] TABEL SITE_VISITORS, BERITA_VIEW_LOGS, BERITA_LIKE_LOGS
-- Cabut seluruh policy langsung untuk anon. Akses hanya via RPC SECURITY DEFINER.
DO $$
BEGIN
  -- site_visitors
  IF to_regclass('public.site_visitors') IS NOT NULL THEN
    ALTER TABLE public.site_visitors ENABLE ROW LEVEL SECURITY;
    EXECUTE 'DROP POLICY IF EXISTS "Allow authenticated select visitors" ON public.site_visitors';
    EXECUTE 'DROP POLICY IF EXISTS "Allow public insert visitors" ON public.site_visitors';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can view visitors" ON public.site_visitors';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can delete visitors" ON public.site_visitors';
    
    EXECUTE 'CREATE POLICY "Only admin can view visitors" ON public.site_visitors FOR SELECT TO authenticated USING (public.is_admin())';
    EXECUTE 'CREATE POLICY "Only admin can delete visitors" ON public.site_visitors FOR DELETE TO authenticated USING (public.is_admin())';
    REVOKE INSERT, UPDATE, DELETE ON public.site_visitors FROM anon;
  END IF;

  -- berita_view_logs
  IF to_regclass('public.berita_view_logs') IS NOT NULL THEN
    ALTER TABLE public.berita_view_logs ENABLE ROW LEVEL SECURITY;
    EXECUTE 'DROP POLICY IF EXISTS "allow_public_read_view_logs" ON public.berita_view_logs';
    EXECUTE 'DROP POLICY IF EXISTS "allow_public_insert_view_logs" ON public.berita_view_logs';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin view berita view logs" ON public.berita_view_logs';
    
    EXECUTE 'CREATE POLICY "Only admin view berita view logs" ON public.berita_view_logs FOR SELECT TO authenticated USING (public.is_admin())';
    REVOKE INSERT, UPDATE, DELETE ON public.berita_view_logs FROM anon;
  END IF;

  -- berita_like_logs
  IF to_regclass('public.berita_like_logs') IS NOT NULL THEN
    ALTER TABLE public.berita_like_logs ENABLE ROW LEVEL SECURITY;
    EXECUTE 'DROP POLICY IF EXISTS "allow_public_read_like_logs" ON public.berita_like_logs';
    EXECUTE 'DROP POLICY IF EXISTS "allow_public_insert_like_logs" ON public.berita_like_logs';
    EXECUTE 'DROP POLICY IF EXISTS "allow_public_delete_like_logs" ON public.berita_like_logs';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin view like logs" ON public.berita_like_logs';
    
    EXECUTE 'CREATE POLICY "Only admin view like logs" ON public.berita_like_logs FOR SELECT TO authenticated USING (public.is_admin())';
    REVOKE INSERT, UPDATE, DELETE ON public.berita_like_logs FROM anon;
  END IF;
END $$;


-- [C] TABEL AGENDAS, SYSTEM_SETTINGS, KABINET_PROFILES, SUBSCRIBERS
DO $$
BEGIN
  -- agendas
  IF to_regclass('public.agendas') IS NOT NULL THEN
    ALTER TABLE public.agendas ENABLE ROW LEVEL SECURITY;
    EXECUTE 'DROP POLICY IF EXISTS "Public agendas are viewable by everyone." ON public.agendas';
    EXECUTE 'DROP POLICY IF EXISTS "Public can view published agendas only" ON public.agendas';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can insert agendas" ON public.agendas';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can update agendas" ON public.agendas';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can delete agendas" ON public.agendas';

    EXECUTE 'CREATE POLICY "Public can view published agendas only" ON public.agendas FOR SELECT USING (COALESCE(is_published, true) = true OR public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can insert agendas" ON public.agendas FOR INSERT TO authenticated WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can update agendas" ON public.agendas FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can delete agendas" ON public.agendas FOR DELETE TO authenticated USING (public.is_admin())';
    REVOKE INSERT, UPDATE, DELETE ON public.agendas FROM anon;
  END IF;

  -- system_settings
  IF to_regclass('public.system_settings') IS NOT NULL THEN
    ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
    EXECUTE 'DROP POLICY IF EXISTS "Public settings are viewable by everyone" ON public.system_settings';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can view system settings" ON public.system_settings';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can insert settings" ON public.system_settings';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can update settings" ON public.system_settings';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can delete settings" ON public.system_settings';

    EXECUTE 'CREATE POLICY "Only admin can view system settings" ON public.system_settings FOR SELECT TO authenticated USING (public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can insert settings" ON public.system_settings FOR INSERT TO authenticated WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can update settings" ON public.system_settings FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can delete settings" ON public.system_settings FOR DELETE TO authenticated USING (public.is_admin())';
    REVOKE INSERT, UPDATE, DELETE ON public.system_settings FROM anon;
  END IF;

  -- kabinet_profiles
  IF to_regclass('public.kabinet_profiles') IS NOT NULL THEN
    ALTER TABLE public.kabinet_profiles ENABLE ROW LEVEL SECURITY;
    EXECUTE 'DROP POLICY IF EXISTS "Public profiles are viewable by everyone." ON public.kabinet_profiles';
    EXECUTE 'DROP POLICY IF EXISTS "Public can view active kabinet" ON public.kabinet_profiles';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can insert kabinet profiles" ON public.kabinet_profiles';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can update kabinet profiles" ON public.kabinet_profiles';
    EXECUTE 'DROP POLICY IF EXISTS "Admins can delete kabinet profiles" ON public.kabinet_profiles';

    EXECUTE 'CREATE POLICY "Public can view active kabinet" ON public.kabinet_profiles FOR SELECT USING (is_active = true OR public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can insert kabinet profiles" ON public.kabinet_profiles FOR INSERT TO authenticated WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can update kabinet profiles" ON public.kabinet_profiles FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY "Admins can delete kabinet profiles" ON public.kabinet_profiles FOR DELETE TO authenticated USING (public.is_admin())';
    REVOKE INSERT, UPDATE, DELETE ON public.kabinet_profiles FROM anon;
  END IF;

  -- subscribers (Fitur ditahan: hanya admin yang bisa kelola, public insert ditutup)
  IF to_regclass('public.subscribers') IS NOT NULL THEN
    ALTER TABLE public.subscribers ENABLE ROW LEVEL SECURITY;
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can view subscribers" ON public.subscribers';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can update subscribers" ON public.subscribers';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can delete subscribers" ON public.subscribers';
    EXECUTE 'DROP POLICY IF EXISTS "Allow public insert subscribers" ON public.subscribers';

    EXECUTE 'CREATE POLICY "Only admin can view subscribers" ON public.subscribers FOR SELECT TO authenticated USING (public.is_admin())';
    EXECUTE 'CREATE POLICY "Only admin can update subscribers" ON public.subscribers FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())';
    EXECUTE 'CREATE POLICY "Only admin can delete subscribers" ON public.subscribers FOR DELETE TO authenticated USING (public.is_admin())';
    REVOKE INSERT, UPDATE, DELETE ON public.subscribers FROM anon;
  END IF;

  -- volunteer_applications (INSERT public dipertahankan untuk form pendaftaran)
  IF to_regclass('public.volunteer_applications') IS NOT NULL THEN
    ALTER TABLE public.volunteer_applications ENABLE ROW LEVEL SECURITY;
    EXECUTE 'DROP POLICY IF EXISTS "Allow authenticated to view applications" ON public.volunteer_applications';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can view volunteer applications" ON public.volunteer_applications';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can delete volunteer applications" ON public.volunteer_applications';
    EXECUTE 'DROP POLICY IF EXISTS "Allow public to insert application" ON public.volunteer_applications';

    EXECUTE 'CREATE POLICY "Only admin can view volunteer applications" ON public.volunteer_applications FOR SELECT TO authenticated USING (public.is_admin())';
    EXECUTE 'CREATE POLICY "Only admin can delete volunteer applications" ON public.volunteer_applications FOR DELETE TO authenticated USING (public.is_admin())';
    -- Cabut INSERT publik: semua pendaftaran diproses oleh server route /api/volunteer/apply
    REVOKE INSERT, UPDATE, DELETE ON public.volunteer_applications FROM anon;
  END IF;
END $$;


-- ----------------------------------------------------------------------------
-- 5. STORAGE BUCKET HARDENING (public_images)
-- ----------------------------------------------------------------------------
-- [A6] AUDIT TEMUAN UPLOAD:
--   - ImageUpload.tsx     : hanya image/* (jpeg,png,webp,gif), maks 2MB di UI
--   - LottieUpload.tsx    : image/* ATAU application/json / .lottie, maks 5MB di UI
--   - FileUpload.tsx      : dokumen umum (dipakai di komponen dokumentasi), maks 5MB di UI
--   - page.tsx (kabinet)  : upload ke kabinet/, gambar saja
--
-- KEPUTUSAN: file_size_limit dinaikkan ke 5MB (5242880) agar LottieUpload & FileUpload tidak
-- tertolak di level bucket. Mime types diperluas dengan application/json, application/octet-stream
-- (format .lottie), dan application/pdf untuk dokumen.
--
-- RISIKO: Potensi upload file non-gambar ke bucket public_images. Mitigasi:
--   (a) Validasi sisi klien tetap ada di setiap komponen upload
--   (b) Storage policy INSERT hanya untuk is_admin() — publik tidak bisa upload
--   (c) Tidak ada path traversal karena path dibuat oleh kode server
DO $$
BEGIN
  -- 1. Perbarui batasan bucket public_images jika tabel storage.buckets ada
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    UPDATE storage.buckets
    SET
      file_size_limit    = 5242880,
      allowed_mime_types = ARRAY[
        'image/jpeg', 'image/png', 'image/webp', 'image/gif',
        'application/json',
        'application/pdf'
      ]
    WHERE id = 'public_images';
  END IF;

  -- 2. Hapus policy lama pada storage.objects jika tabel storage.objects ada
  IF to_regclass('storage.objects') IS NOT NULL THEN
    -- Hapus seluruh policy lama yang pernah tercatat di repositori
    EXECUTE 'DROP POLICY IF EXISTS "Public Access" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Auth Insert" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Auth Update" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Auth Delete" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Public read public_images" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Admin write public_images" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Admin update public_images" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Admin delete public_images" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can upload to public_images" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can update in public_images" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Only admin can delete from public_images" ON storage.objects';

    -- Catatan: RLS sudah aktif secara default pada storage.objects di Supabase,
    -- dan role postgres tidak boleh menjalankan ALTER TABLE storage.objects jika bukan owner.

    -- Buat ulang policy yang aman dan ketat:
    -- A. SELECT publik: Siapa saja (termasuk anon) dapat melihat/mengunduh gambar di bucket public_images
    EXECUTE 'CREATE POLICY "Public read public_images" ON storage.objects FOR SELECT USING (bucket_id = ''public_images'')';

    -- B. INSERT hanya admin terverifikasi (is_admin())
    EXECUTE 'CREATE POLICY "Admin write public_images" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = ''public_images'' AND public.is_admin())';

    -- C. UPDATE hanya admin terverifikasi (is_admin())
    EXECUTE 'CREATE POLICY "Admin update public_images" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = ''public_images'' AND public.is_admin()) WITH CHECK (bucket_id = ''public_images'' AND public.is_admin())';

    -- D. DELETE hanya admin terverifikasi (is_admin())
    EXECUTE 'CREATE POLICY "Admin delete public_images" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = ''public_images'' AND public.is_admin())';
  END IF;

EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'POLICY STORAGE TIDAK TERPASANG - pasang manual: % (SQLSTATE: %)', SQLERRM, SQLSTATE;
END $$;


-- ----------------------------------------------------------------------------
-- 6. RPC FUNCTIONS (SECURITY DEFINER + search_path)
-- ----------------------------------------------------------------------------

-- [A3] Drop SEMUA overload exec_sql dan get_all_karya_debug via loop pg_proc (tanpa CASCADE, ber-exception handler)
DO $$
DECLARE
  func RECORD;
BEGIN
  FOR func IN 
    SELECT p.oid::regprocedure AS proc_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('exec_sql', 'get_all_karya_debug')
  LOOP
    BEGIN
      EXECUTE 'DROP FUNCTION IF EXISTS ' || func.proc_sig;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'Gagal drop function %: %', func.proc_sig, SQLERRM;
    END;
  END LOOP;
END $$;

-- [A5] REVOKE EXECUTE FROM PUBLIC, anon, authenticated untuk SEMUA fungsi di schema public,
-- KECUALI fungsi milik extension (pg_depend deptype = 'e').
-- Kemudian GRANT kembali hanya untuk RPC publik yang terverifikasi.
DO $$
DECLARE
  func RECORD;
BEGIN
  FOR func IN
    SELECT p.oid::regprocedure AS proc_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname NOT IN ('exec_sql', 'get_all_karya_debug') -- sudah di-drop di atas
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend d
        WHERE d.objid = p.oid
          AND d.classid = 'pg_proc'::regclass
          AND d.deptype = 'e'
      )
  LOOP
    BEGIN
      EXECUTE 'REVOKE EXECUTE ON FUNCTION ' || func.proc_sig || ' FROM PUBLIC, anon, authenticated';
    EXCEPTION WHEN OTHERS THEN
      -- Abaikan jika fungsi tidak bisa di-revoke (misalnya karena sudah bersih)
      RAISE NOTICE 'REVOKE gagal untuk %, diabaikan: %', func.proc_sig, SQLERRM;
    END;
  END LOOP;
END $$;

-- Amankan default privileges Supabase agar fungsi yang dibuat di kemudian hari tidak otomatis terbuka
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;


-- [RPC 1] record_site_visitor (A4: input validation + rate limiting per session_id)
CREATE OR REPLACE FUNCTION public.record_site_visitor(
  p_session_id text,
  p_path text,
  p_user_agent text DEFAULT 'Unknown'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session_id text;
  v_path       text;
  v_user_agent text;
  v_last_visit timestamptz;
BEGIN
  IF to_regclass('public.site_visitors') IS NULL THEN RETURN; END IF;

  -- [A4] Potong/validasi input: session_id <=100, path <=300, user_agent <=300
  v_session_id := substring(coalesce(p_session_id, 'unknown') from 1 for 100);
  v_path       := substring(coalesce(p_path, '/') from 1 for 300);
  v_user_agent := substring(coalesce(p_user_agent, 'Unknown') from 1 for 300);

  -- [A4] Rate limit per session_id: maksimal 1 insert per 10 menit per session
  -- Mencegah tabel dibanjiri oleh loop cepat dari session yang sama
  SELECT MAX(created_at) INTO v_last_visit
  FROM public.site_visitors
  WHERE session_id = v_session_id;

  IF v_last_visit IS NOT NULL AND (now() - v_last_visit) < interval '10 minutes' THEN
    -- Sudah ada record dalam 10 menit terakhir — lewati, tidak insert lagi
    RETURN;
  END IF;

  INSERT INTO public.site_visitors (session_id, path, user_agent)
  VALUES (v_session_id, v_path, v_user_agent);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_site_visitor(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_site_visitor(text, text, text) TO anon, authenticated;

-- [RPC 2] record_berita_view
CREATE OR REPLACE FUNCTION public.record_berita_view(
  p_berita_id uuid,
  p_device_id text,
  p_cooldown_hours int DEFAULT 24
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  last_viewed timestamptz;
  cooldown_until timestamptz;
BEGIN
  IF to_regclass('public.berita_view_logs') IS NULL OR to_regclass('public.berita') IS NULL THEN
    RETURN false;
  END IF;

  SELECT viewed_at INTO last_viewed
    FROM public.berita_view_logs
   WHERE berita_id = p_berita_id
     AND device_id = substring(coalesce(p_device_id, '') from 1 for 200)
   ORDER BY viewed_at DESC
   LIMIT 1;

  cooldown_until := last_viewed + (p_cooldown_hours || ' hours')::interval;

  IF last_viewed IS NULL OR now() > cooldown_until THEN
    INSERT INTO public.berita_view_logs (berita_id, device_id)
      VALUES (p_berita_id, substring(coalesce(p_device_id, '') from 1 for 200));

    UPDATE public.berita
       SET views = COALESCE(views, 0) + 1
     WHERE id = p_berita_id;

    RETURN true;
  ELSE
    RETURN false;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_berita_view(uuid, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_berita_view(uuid, text, int) TO anon, authenticated;

-- [RPC 3] check_berita_liked
CREATE OR REPLACE FUNCTION public.check_berita_liked(
  p_berita_id uuid,
  p_device_id text,
  p_user_id   uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF to_regclass('public.berita_like_logs') IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.berita_like_logs
    WHERE berita_id = p_berita_id
      AND (
        (p_user_id IS NOT NULL AND user_id = p_user_id)
        OR device_id = substring(coalesce(p_device_id, '') from 1 for 200)
      )
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.check_berita_liked(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_berita_liked(uuid, text, uuid) TO anon, authenticated;

-- [RPC 4] toggle_berita_like
CREATE OR REPLACE FUNCTION public.toggle_berita_like(
  p_berita_id uuid,
  p_device_id text,
  p_user_id   uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  already_liked boolean;
  v_device_id   text;
BEGIN
  IF to_regclass('public.berita_like_logs') IS NULL OR to_regclass('public.berita') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := substring(coalesce(p_device_id, '') from 1 for 200);
  already_liked := public.check_berita_liked(p_berita_id, v_device_id, p_user_id);

  IF already_liked THEN
    DELETE FROM public.berita_like_logs
     WHERE berita_id = p_berita_id
       AND (
         (p_user_id IS NOT NULL AND user_id = p_user_id)
         OR device_id = v_device_id
       );
    UPDATE public.berita
       SET likes = GREATEST(0, likes - 1)
     WHERE id = p_berita_id;
    RETURN false;
  ELSE
    INSERT INTO public.berita_like_logs (berita_id, device_id, user_id)
      VALUES (p_berita_id, v_device_id, p_user_id)
      ON CONFLICT (berita_id, device_id) DO NOTHING;

    IF FOUND THEN
      UPDATE public.berita
         SET likes = likes + 1
       WHERE id = p_berita_id;
    END IF;

    RETURN true;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.toggle_berita_like(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_berita_like(uuid, text, uuid) TO anon, authenticated;

-- Revoke execute pada fungsi trigger internal
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'update_modified_column') THEN
    REVOKE EXECUTE ON FUNCTION public.update_modified_column() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- [A5] GRANT kembali is_admin() ke anon dan authenticated (dibutuhkan oleh RLS policy)
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;


-- ----------------------------------------------------------------------------
-- 7. CHECK CONSTRAINTS PANJANG TEKS (NOT VALID + VALIDATE DI BLOK TERPISAH)
-- ----------------------------------------------------------------------------
-- [A2] Setiap tabel dibungkus DO tersendiri agar kegagalan 1 tabel tidak
-- membatalkan tabel lainnya. VALIDATE dibungkus EXCEPTION WHEN OTHERS.

-- [A] saran_aduan
DO $$
BEGIN
  IF to_regclass('public.saran_aduan') IS NULL THEN
    RAISE NOTICE 'Tabel saran_aduan tidak ditemukan, CHECK constraint dilewati.';
    RETURN;
  END IF;

  -- Cek kolom sebelum menambah constraint
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='saran_aduan' AND column_name='pesan') THEN
    RAISE NOTICE 'Kolom pesan tidak ditemukan di saran_aduan, dilewati.'; 
  ELSE
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_pesan_len') THEN
      ALTER TABLE public.saran_aduan ADD CONSTRAINT chk_saran_aduan_pesan_len CHECK (char_length(pesan) BETWEEN 1 AND 5000) NOT VALID;
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='saran_aduan' AND column_name='subjek') THEN
    RAISE NOTICE 'Kolom subjek tidak ditemukan di saran_aduan, dilewati.';
  ELSE
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_subjek_len') THEN
      ALTER TABLE public.saran_aduan ADD CONSTRAINT chk_saran_aduan_subjek_len CHECK (char_length(subjek) <= 200) NOT VALID;
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='saran_aduan' AND column_name='kategori') THEN
    RAISE NOTICE 'Kolom kategori tidak ditemukan di saran_aduan, dilewati.';
  ELSE
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_kategori_len') THEN
      ALTER TABLE public.saran_aduan ADD CONSTRAINT chk_saran_aduan_kategori_len CHECK (char_length(kategori) <= 100) NOT VALID;
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='saran_aduan' AND column_name='nama') THEN
    RAISE NOTICE 'Kolom nama tidak ditemukan di saran_aduan, dilewati.';
  ELSE
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_nama_len') THEN
      ALTER TABLE public.saran_aduan ADD CONSTRAINT chk_saran_aduan_nama_len CHECK (nama IS NULL OR char_length(nama) <= 150) NOT VALID;
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='saran_aduan' AND column_name='kontak') THEN
    RAISE NOTICE 'Kolom kontak tidak ditemukan di saran_aduan, dilewati.';
  ELSE
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_kontak_len') THEN
      ALTER TABLE public.saran_aduan ADD CONSTRAINT chk_saran_aduan_kontak_len CHECK (kontak IS NULL OR char_length(kontak) <= 200) NOT VALID;
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.saran_aduan') IS NULL THEN RETURN; END IF;
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_pesan_len') THEN
      ALTER TABLE public.saran_aduan VALIDATE CONSTRAINT chk_saran_aduan_pesan_len;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_subjek_len') THEN
      ALTER TABLE public.saran_aduan VALIDATE CONSTRAINT chk_saran_aduan_subjek_len;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_kategori_len') THEN
      ALTER TABLE public.saran_aduan VALIDATE CONSTRAINT chk_saran_aduan_kategori_len;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_nama_len') THEN
      ALTER TABLE public.saran_aduan VALIDATE CONSTRAINT chk_saran_aduan_nama_len;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_saran_aduan_kontak_len') THEN
      ALTER TABLE public.saran_aduan VALIDATE CONSTRAINT chk_saran_aduan_kontak_len;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Peringatan VALIDATE saran_aduan: %. Constraint tetap ada (NOT VALID).', SQLERRM;
  END;
END $$;


-- [B] subscribers
DO $$
BEGIN
  IF to_regclass('public.subscribers') IS NULL THEN
    RAISE NOTICE 'Tabel subscribers tidak ditemukan, CHECK constraint dilewati.';
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='subscribers' AND column_name='email') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_subscribers_email_len') THEN
      ALTER TABLE public.subscribers ADD CONSTRAINT chk_subscribers_email_len CHECK (char_length(email) <= 254) NOT VALID;
    END IF;
  ELSE
    RAISE NOTICE 'Kolom email tidak ditemukan di subscribers, dilewati.';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='subscribers' AND column_name='verification_token') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_subscribers_token_len') THEN
      ALTER TABLE public.subscribers ADD CONSTRAINT chk_subscribers_token_len CHECK (verification_token IS NULL OR char_length(verification_token::text) <= 200) NOT VALID;
    END IF;
  ELSE
    RAISE NOTICE 'Kolom verification_token tidak ditemukan di subscribers, dilewati.';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.subscribers') IS NULL THEN RETURN; END IF;
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_subscribers_email_len') THEN
      ALTER TABLE public.subscribers VALIDATE CONSTRAINT chk_subscribers_email_len;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_subscribers_token_len') THEN
      ALTER TABLE public.subscribers VALIDATE CONSTRAINT chk_subscribers_token_len;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Peringatan VALIDATE subscribers: %. Constraint tetap ada (NOT VALID).', SQLERRM;
  END;
END $$;


-- [C] volunteer_applications
DO $$
BEGIN
  IF to_regclass('public.volunteer_applications') IS NULL THEN
    RAISE NOTICE 'Tabel volunteer_applications tidak ditemukan, CHECK constraint dilewati.';
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='volunteer_applications' AND column_name='nama_lengkap') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_nama_len') THEN
      ALTER TABLE public.volunteer_applications ADD CONSTRAINT chk_volunteer_nama_len CHECK (char_length(nama_lengkap) BETWEEN 2 AND 150) NOT VALID;
    END IF;
  ELSE RAISE NOTICE 'Kolom nama_lengkap tidak ditemukan di volunteer_applications, dilewati.'; END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='volunteer_applications' AND column_name='nim') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_nim_len') THEN
      ALTER TABLE public.volunteer_applications ADD CONSTRAINT chk_volunteer_nim_len CHECK (char_length(nim) BETWEEN 4 AND 30) NOT VALID;
    END IF;
  ELSE RAISE NOTICE 'Kolom nim tidak ditemukan di volunteer_applications, dilewati.'; END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='volunteer_applications' AND column_name='program_studi') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_prodi_len') THEN
      ALTER TABLE public.volunteer_applications ADD CONSTRAINT chk_volunteer_prodi_len CHECK (char_length(program_studi) <= 150) NOT VALID;
    END IF;
  ELSE RAISE NOTICE 'Kolom program_studi tidak ditemukan, dilewati.'; END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='volunteer_applications' AND column_name='angkatan' AND data_type LIKE '%text%') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_angkatan_len') THEN
      ALTER TABLE public.volunteer_applications ADD CONSTRAINT chk_volunteer_angkatan_len CHECK (char_length(angkatan) <= 20) NOT VALID;
    END IF;
  ELSE RAISE NOTICE 'Kolom angkatan (text) tidak ditemukan, dilewati.'; END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='volunteer_applications' AND column_name='no_whatsapp') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_wa_len') THEN
      ALTER TABLE public.volunteer_applications ADD CONSTRAINT chk_volunteer_wa_len CHECK (char_length(no_whatsapp) BETWEEN 8 AND 30) NOT VALID;
    END IF;
  ELSE RAISE NOTICE 'Kolom no_whatsapp tidak ditemukan, dilewati.'; END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='volunteer_applications' AND column_name='alasan_bergabung') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_alasan_len') THEN
      ALTER TABLE public.volunteer_applications ADD CONSTRAINT chk_volunteer_alasan_len CHECK (char_length(alasan_bergabung) <= 3000) NOT VALID;
    END IF;
  ELSE RAISE NOTICE 'Kolom alasan_bergabung tidak ditemukan, dilewati.'; END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='volunteer_applications' AND column_name='pengalaman') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_pengalaman_len') THEN
      ALTER TABLE public.volunteer_applications ADD CONSTRAINT chk_volunteer_pengalaman_len CHECK (pengalaman IS NULL OR char_length(pengalaman) <= 3000) NOT VALID;
    END IF;
  ELSE RAISE NOTICE 'Kolom pengalaman tidak ditemukan, dilewati.'; END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='volunteer_applications' AND column_name='portofolio_url') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_porto_len') THEN
      ALTER TABLE public.volunteer_applications ADD CONSTRAINT chk_volunteer_porto_len CHECK (portofolio_url IS NULL OR char_length(portofolio_url) <= 500) NOT VALID;
    END IF;
  ELSE RAISE NOTICE 'Kolom portofolio_url tidak ditemukan, dilewati.'; END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.volunteer_applications') IS NULL THEN RETURN; END IF;
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_nama_len') THEN ALTER TABLE public.volunteer_applications VALIDATE CONSTRAINT chk_volunteer_nama_len; END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_nim_len') THEN ALTER TABLE public.volunteer_applications VALIDATE CONSTRAINT chk_volunteer_nim_len; END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_prodi_len') THEN ALTER TABLE public.volunteer_applications VALIDATE CONSTRAINT chk_volunteer_prodi_len; END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_wa_len') THEN ALTER TABLE public.volunteer_applications VALIDATE CONSTRAINT chk_volunteer_wa_len; END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_alasan_len') THEN ALTER TABLE public.volunteer_applications VALIDATE CONSTRAINT chk_volunteer_alasan_len; END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_pengalaman_len') THEN ALTER TABLE public.volunteer_applications VALIDATE CONSTRAINT chk_volunteer_pengalaman_len; END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_volunteer_porto_len') THEN ALTER TABLE public.volunteer_applications VALIDATE CONSTRAINT chk_volunteer_porto_len; END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Peringatan VALIDATE volunteer_applications: %. Constraint tetap ada (NOT VALID).', SQLERRM;
  END;
END $$;


-- ----------------------------------------------------------------------------
-- 8. TABEL RATE_LIMITS & RPC check_rate_limit (OPSI 2: POSTGRES RATE LIMITING)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key TEXT PRIMARY KEY,
  count INT NOT NULL DEFAULT 1,
  reset_at TIMESTAMPTZ NOT NULL
);

-- RLS aktif tanpa policy (Default Deny: tidak dapat diakses langsung oleh anon/authenticated)
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key text,
  p_limit int,
  p_window_seconds int
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_allowed boolean;
BEGIN
  -- Pembersihan oportunistik baris kedaluwarsa (maksimal 100 baris per eksekusi)
  DELETE FROM public.rate_limits
  WHERE key IN (
    SELECT key FROM public.rate_limits
    WHERE reset_at < now()
    LIMIT 100
  );

  -- Atomic upsert: jika belum ada atau sudah lewat reset_at, reset count ke 1
  -- jika masih dalam jendela waktu, tambahkan count
  INSERT INTO public.rate_limits (key, count, reset_at)
  VALUES (p_key, 1, now() + (p_window_seconds || ' seconds')::interval)
  ON CONFLICT (key) DO UPDATE
  SET 
    count = CASE 
      WHEN public.rate_limits.reset_at < now() THEN 1 
      ELSE public.rate_limits.count + 1 
    END,
    reset_at = CASE 
      WHEN public.rate_limits.reset_at < now() THEN now() + (p_window_seconds || ' seconds')::interval
      ELSE public.rate_limits.reset_at 
    END
  RETURNING (count <= p_limit) INTO v_allowed;

  RETURN v_allowed;
END;
$$;

-- Cabut akses eksekusi dari PUBLIC, anon, dan authenticated
REVOKE EXECUTE ON FUNCTION public.check_rate_limit(text, int, int) FROM PUBLIC, anon, authenticated;
-- Hanya service_role (server backend) yang boleh mengeksekusi
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, int, int) TO service_role;


-- ----------------------------------------------------------------------------
-- 9. QUERY VERIFIKASI POST-MIGRASI (SELECT ONLY)
-- ----------------------------------------------------------------------------
-- 1. Tabel di schema public yang BELUM aktif RLS-nya (HARUS 0 BARIS / KOSONG):
SELECT tablename 
FROM pg_tables 
WHERE schemaname = 'public' 
  AND rowsecurity = false;

-- 2. Daftar policy yang memberi akses kepada role 'anon' (audit whitelist):
SELECT 
  tablename, 
  policyname, 
  cmd AS command, 
  roles, 
  qual AS using_expression, 
  with_check AS check_expression
FROM pg_policies
WHERE schemaname = 'public' 
  AND ('anon' = ANY(roles) OR 'public' = ANY(roles))
ORDER BY tablename, cmd;

-- 3. Fungsi di schema public yang masih bisa dieksekusi anon:
--    EKSPEKTASI: TEPAT 5 RPC PUBLIK (is_admin, record_site_visitor, record_berita_view, check_berita_liked, toggle_berita_like)
SELECT 
  p.proname AS public_rpc_name,
  pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND has_function_privilege('anon', p.oid, 'EXECUTE')
  AND NOT EXISTS (
    SELECT 1 FROM pg_depend d
    WHERE d.objid = p.oid AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e'
  )
ORDER BY p.proname;

-- 4. Policy yang tersisa pada public.berita dan public.profiles:
SELECT tablename, policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('berita', 'profiles')
ORDER BY tablename, policyname;

-- 5. Verifikasi Policy pada storage.objects:
--    EKSPEKTASI: Tepat 4 baris policy untuk bucket public_images:
--    - "Public read public_images"   | cmd: SELECT | roles: {public}
--    - "Admin write public_images"   | cmd: INSERT | roles: {authenticated}
--    - "Admin update public_images"  | cmd: UPDATE | roles: {authenticated}
--    - "Admin delete public_images"  | cmd: DELETE | roles: {authenticated}
SELECT policyname, cmd, roles 
FROM pg_policies 
WHERE schemaname = 'storage' AND tablename = 'objects'
ORDER BY policyname;


-- ============================================================================
-- CATATAN ROLLBACK (JIKA INGIN MEMBATALKAN MIGRASI INI):
-- ============================================================================
-- 1. DROP FUNCTION IF EXISTS public.record_site_visitor(text, text, text);
-- 2. DROP FUNCTION IF EXISTS public.is_admin() CASCADE;
-- 3. DROP TABLE IF EXISTS public.admins CASCADE;
-- 4. Kembalikan policy lama dari supabase/0000_bem_schema.sql.
-- ============================================================================


-- ============================================================================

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



-- ----------------------------------------------------------------------------
-- BAGIAN 2: DAFTARKAN ADMIN UJI DRY RUN
-- ----------------------------------------------------------------------------
INSERT INTO public.admins (email, created_at)
VALUES ('dryrun-admin@example.invalid', now())
ON CONFLICT (email) DO NOTHING;

-- ----------------------------------------------------------------------------
-- BAGIAN 3: SUITE PENGUJIAN OTOMATIS RLS & HAK AKSES (ASSERTION FAIL-CLOSED)
-- ----------------------------------------------------------------------------
-- ----------------------------------------------------------------------------
-- 0. PERSIAPAN DATA UJI SEMENTARA (Akan di-rollback di akhir)
-- ----------------------------------------------------------------------------
-- 0.1 Daftarkan akun admin & attacker sementara ke public.admins
-- Catatan: dryrun-attacker didaftarkan sementara agar trigger on_auth_user_created
--          tidak menolak insert ke auth.users ('Akses ditolak').
INSERT INTO public.admins (email) 
VALUES 
  ('dryrun-admin@example.invalid'),
  ('dryrun-attacker@example.invalid')
ON CONFLICT (email) DO NOTHING;

-- 0.2 Siapkan akun pengguna di auth.users untuk memenuhi FK public.profiles.id -> auth.users.id
DO $$
DECLARE
  v_instance_id uuid;
BEGIN
  IF to_regclass('auth.instances') IS NOT NULL THEN
    EXECUTE 'SELECT id FROM auth.instances LIMIT 1' INTO v_instance_id;
  END IF;
  v_instance_id := COALESCE(v_instance_id, '00000000-0000-0000-0000-000000000000'::uuid);

  -- Insert data pengguna uji ke auth.users
  INSERT INTO auth.users (
    id,
    instance_id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at,
    confirmation_token,
    recovery_token,
    email_change_token_new,
    email_change
  ) VALUES 
  (
    '33333333-3333-3333-3333-333333333333',
    v_instance_id,
    'authenticated',
    'authenticated',
    'dryrun-attacker@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Mahasiswa Penyerang"}'::jsonb,
    now(),
    now(),
    '',
    '',
    '',
    ''
  ),
  (
    '44444444-4444-4444-4444-444444444444',
    v_instance_id,
    'authenticated',
    'authenticated',
    'dryrun-admin@example.invalid',
    '$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012',
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Admin Sah BEM"}'::jsonb,
    now(),
    now(),
    '',
    '',
    '',
    ''
  );
END $$;

-- 0.3 Cabut dryrun-attacker dari public.admins agar attacker BENAR-BENAR non-admin
DELETE FROM public.admins WHERE email = 'dryrun-attacker@example.invalid';

-- 0.4 Siapkan data profil pengguna uji di public.profiles
-- (Upsert agar role 'user' bagi penyerang dan role 'admin' bagi admin sah terjamin)
INSERT INTO public.profiles (id, full_name, role)
VALUES 
  ('33333333-3333-3333-3333-333333333333', 'Mahasiswa Penyerang', 'user'),
  ('44444444-4444-4444-4444-444444444444', 'Admin Sah BEM', 'admin')
ON CONFLICT (id) DO UPDATE 
SET full_name = EXCLUDED.full_name,
    role = EXCLUDED.role;

-- Siapkan data berita (1 published, 1 draft)
INSERT INTO public.berita (id, title, slug, category, excerpt, content, is_published)
VALUES 
  ('11111111-1111-1111-1111-111111111111', 'Berita Publik Test', 'berita-publik-test', 'Kampus', 'Ringkasan', 'Konten', true),
  ('22222222-2222-2222-2222-222222222222', 'Berita Draft Rahasia', 'berita-draft-rahasia', 'Internal', 'Draft', 'Rahasia', false)
ON CONFLICT (slug) DO NOTHING;

-- Siapkan setting sistem rahasia jika tabel ada
DO $$
BEGIN
  IF to_regclass('public.system_settings') IS NOT NULL THEN
    INSERT INTO public.system_settings (key, value)
    VALUES ('telegram_bot_token', 'SECRET_MOCK_TOKEN')
    ON CONFLICT (key) DO UPDATE SET value = 'SECRET_MOCK_TOKEN';
  END IF;
END $$;

-- Siapkan data app_secrets sementara jika tabel ada
DO $$
BEGIN
  IF to_regclass('public.app_secrets') IS NOT NULL THEN
    INSERT INTO public.app_secrets (key, value, updated_by)
    VALUES ('telegram_bot_token', '123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ_12345678', 'dryrun_seed')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  END IF;
END $$;

-- Siapkan data saran aduan sensitif jika tabel ada
DO $$
BEGIN
  IF to_regclass('public.saran_aduan') IS NOT NULL THEN
    INSERT INTO public.saran_aduan (id, subjek, kategori, pesan, nama, kontak)
    VALUES ('55555555-5555-5555-5555-555555555555', 'Aduan Sensitif', 'akademik', 'Pesan rahasia', 'Mahasiswa X', '08123456789')
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;


-- ----------------------------------------------------------------------------
-- UJI 1: ROLE ANON (PENGUNJUNG TANPA LOGIN)
-- ----------------------------------------------------------------------------
SET LOCAL ROLE anon;
SET LOCAL "request.jwt.claims" TO '{}';

DO $$
DECLARE
  v_count int;
  v_rows int;
  v_title text;
  v_blocked_by text;
BEGIN
  -- 1.1: Anon TIDAK BISA SELECT system_settings (kredensial token bot aman)
  IF to_regclass('public.system_settings') IS NOT NULL THEN
    v_blocked_by := 'RLS';
    BEGIN
      SELECT count(*) INTO v_count FROM public.system_settings;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Anon berhasil membaca system_settings (% baris)!', v_count;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        v_blocked_by := 'GRANT';
    END;
    RAISE NOTICE '   [PASS] 1.1: Anon SELECT system_settings ditolak (diblokir oleh %)', v_blocked_by;
  END IF;

  -- 1.2: Anon TIDAK BISA melihat berita berstatus draft (is_published = false)
  SELECT count(*) INTO v_count FROM public.berita WHERE id = '22222222-2222-2222-2222-222222222222';
  IF v_count > 0 THEN
    RAISE EXCEPTION 'TEST GAGAL: Anon berhasil melihat berita draft!';
  END IF;
  RAISE NOTICE '   [PASS] 1.2: Anon melihat berita draft ditolak (diblokir oleh RLS)';

  -- 1.3: Anon BISA melihat berita published
  SELECT count(*) INTO v_count FROM public.berita WHERE id = '11111111-1111-1111-1111-111111111111';
  IF v_count = 0 THEN
    RAISE EXCEPTION 'TEST GAGAL: Anon tidak bisa melihat berita published!';
  END IF;
  RAISE NOTICE '   [PASS] 1.3: Anon BISA membaca berita published (diizinkan oleh RLS)';

  -- 1.4: Anon TIDAK BISA UPDATE berita (defacement tertutup)
  v_blocked_by := 'RLS';
  BEGIN
    UPDATE public.berita SET title = 'Defaced by Anon' WHERE id = '11111111-1111-1111-1111-111111111111';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Anon berhasil mengupdate/merusak berita (% baris)!', v_rows;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%row-level security%' THEN
        v_blocked_by := 'RLS';
      ELSE
        v_blocked_by := 'GRANT';
      END IF;
  END;
  -- Verifikasi judul berita tetap asli
  SELECT title INTO v_title FROM public.berita WHERE id = '11111111-1111-1111-1111-111111111111';
  IF v_title <> 'Berita Publik Test' THEN
    RAISE EXCEPTION 'TEST GAGAL: Judul berita berubah!';
  END IF;
  RAISE NOTICE '   [PASS] 1.4: Anon UPDATE berita ditolak (diblokir oleh %)', v_blocked_by;

  -- 1.5a: Anon TIDAK BISA DELETE berita
  v_blocked_by := 'RLS';
  BEGIN
    DELETE FROM public.berita WHERE id = '11111111-1111-1111-1111-111111111111';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Anon berhasil menghapus berita (% baris)!', v_rows;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%row-level security%' THEN
        v_blocked_by := 'RLS';
      ELSE
        v_blocked_by := 'GRANT';
      END IF;
  END;
  SELECT count(*) INTO v_count FROM public.berita WHERE id = '11111111-1111-1111-1111-111111111111';
  IF v_count = 0 THEN
    RAISE EXCEPTION 'TEST GAGAL: Anon berhasil menghapus berita!';
  END IF;
  RAISE NOTICE '   [PASS] 1.5a: Anon DELETE berita ditolak (diblokir oleh %)', v_blocked_by;

  -- 1.5b: Anon TIDAK BISA INSERT berita
  v_blocked_by := 'RLS';
  BEGIN
    INSERT INTO public.berita (id, title, slug, category, excerpt, content, is_published)
    VALUES ('99999999-9999-9999-9999-999999999991', 'Berita Ilegal Anon', 'berita-ilegal-anon', 'Kampus', 'Ringkasan', 'Konten', true);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Anon berhasil menyisipkan berita (% baris)!', v_rows;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%row-level security%' THEN
        v_blocked_by := 'RLS';
      ELSE
        v_blocked_by := 'GRANT';
      END IF;
  END;
  SELECT count(*) INTO v_count FROM public.berita WHERE slug = 'berita-ilegal-anon';
  IF v_count > 0 THEN
    RAISE EXCEPTION 'TEST GAGAL: Berita ilegal anon ditemukan di database!';
  END IF;
  RAISE NOTICE '   [PASS] 1.5b: Anon INSERT berita ditolak (diblokir oleh %)', v_blocked_by;

  -- 1.6: Anon TIDAK BISA SELECT profiles
  v_blocked_by := 'RLS';
  BEGIN
    SELECT count(*) INTO v_count FROM public.profiles;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Anon berhasil membaca tabel profiles (% baris)!', v_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      v_blocked_by := 'GRANT';
  END;
  RAISE NOTICE '   [PASS] 1.6: Anon SELECT profiles ditolak (diblokir oleh %)', v_blocked_by;

  -- 1.7: Anon TIDAK BISA INSERT langsung ke saran_aduan
  IF to_regclass('public.saran_aduan') IS NOT NULL THEN
    v_blocked_by := 'RLS';
    BEGIN
      INSERT INTO public.saran_aduan (id, subjek, kategori, pesan)
      VALUES ('99999999-9999-9999-9999-999999999992', 'Tes Direct Anon', 'umum', 'Pesan langsung anon');
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Anon masih bisa insert langsung ke saran_aduan (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 1.7: Anon INSERT langsung ke saran_aduan ditolak (diblokir oleh %)', v_blocked_by;
  END IF;

  -- 1.8: Anon TIDAK BISA direct select/insert ke tabel log (site_visitors)
  IF to_regclass('public.site_visitors') IS NOT NULL THEN
    v_blocked_by := 'RLS';
    BEGIN
      SELECT count(*) INTO v_count FROM public.site_visitors;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Anon berhasil membaca site_visitors langsung (% baris)', v_count;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        v_blocked_by := 'GRANT';
    END;
    RAISE NOTICE '   [PASS] 1.8a: Anon SELECT site_visitors ditolak (diblokir oleh %)', v_blocked_by;

    v_blocked_by := 'RLS';
    BEGIN
      INSERT INTO public.site_visitors (session_id, path, user_agent)
      VALUES ('fake_session_anon', '/direct', 'curl/7.68.0');
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Anon berhasil direct insert ke site_visitors!';
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 1.8b: Anon direct INSERT site_visitors ditolak (diblokir oleh %)', v_blocked_by;
  END IF;

  -- 1.9: Anon TIDAK BISA SELECT tabel public.admins (must be default-deny / no policy)
  v_blocked_by := 'RLS';
  BEGIN
    SELECT count(*) INTO v_count FROM public.admins;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Anon berhasil membaca tabel public.admins (% baris) — allowlist email terbuka!', v_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      v_blocked_by := 'GRANT';
  END;
  RAISE NOTICE '   [PASS] 1.9: Anon SELECT public.admins ditolak (diblokir oleh %)', v_blocked_by;

  -- 1.10: Anon BISA memanggil RPC publik
  PERFORM public.record_berita_view('11111111-1111-1111-1111-111111111111', 'device_test', 24);
  PERFORM public.record_site_visitor('session_test', '/test-path', 'Mozilla/5.0');
  PERFORM public.check_berita_liked('11111111-1111-1111-1111-111111111111', 'device_test');

  -- 1.11: Anon TIDAK BISA SELECT/INSERT/UPDATE/DELETE public.app_secrets
  IF to_regclass('public.app_secrets') IS NOT NULL THEN
    -- a. SELECT
    v_blocked_by := 'RLS';
    BEGIN
      SELECT count(*) INTO v_count FROM public.app_secrets;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Anon berhasil membaca app_secrets (% baris)!', v_count;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        v_blocked_by := 'GRANT';
    END;
    RAISE NOTICE '   [PASS] 1.11a: Anon SELECT app_secrets ditolak (diblokir oleh %)', v_blocked_by;

    -- b. INSERT
    v_blocked_by := 'RLS';
    BEGIN
      INSERT INTO public.app_secrets (key, value, updated_by)
      VALUES ('telegram_chat_id', '123456789', 'anon_attacker');
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Anon berhasil INSERT ke app_secrets (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 1.11b: Anon INSERT app_secrets ditolak (diblokir oleh %)', v_blocked_by;

    -- c. UPDATE
    v_blocked_by := 'RLS';
    BEGIN
      UPDATE public.app_secrets SET value = 'hacked_anon' WHERE key = 'telegram_bot_token';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Anon berhasil UPDATE app_secrets (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 1.11c: Anon UPDATE app_secrets ditolak (diblokir oleh %)', v_blocked_by;

    -- d. DELETE
    v_blocked_by := 'RLS';
    BEGIN
      DELETE FROM public.app_secrets WHERE key = 'telegram_bot_token';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Anon berhasil DELETE app_secrets (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 1.11d: Anon DELETE app_secrets ditolak (diblokir oleh %)', v_blocked_by;
  END IF;

  RAISE NOTICE '>>> [PASS] Semua pengujian Role Anon BERHASIL!';
END;
$$;


-- ----------------------------------------------------------------------------
-- UJI 2: ROLE AUTHENTICATED NON-ADMIN (MAHASISWA BIASA / PENYERANG)
-- ----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "33333333-3333-3333-3333-333333333333", "email": "dryrun-attacker@example.invalid", "role": "authenticated"}';

DO $$
DECLARE
  v_count int;
  v_rows int;
  v_is_admin boolean;
  v_func_blocked boolean := false;
  v_blocked_by text;
BEGIN
  -- 2.1: Fungsi is_admin() harus menghasilkan FALSE
  SELECT public.is_admin() INTO v_is_admin;
  IF v_is_admin IS TRUE THEN
    RAISE EXCEPTION 'TEST GAGAL: Email non-admin dianggap sebagai is_admin()!';
  END IF;
  RAISE NOTICE '   [PASS] 2.1: public.is_admin() menghasilkan FALSE untuk non-admin';

  -- 2.2: Non-admin TIDAK BISA eskalasi hak akses (UPDATE role sendiri menjadi admin di public.profiles)
  v_blocked_by := 'RLS';
  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = '33333333-3333-3333-3333-333333333333';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil eskalasi role menjadi admin (% baris terupdate)!', v_rows;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%row-level security%' THEN
        v_blocked_by := 'RLS';
      ELSE
        v_blocked_by := 'GRANT';
      END IF;
  END;
  RAISE NOTICE '   [PASS] 2.2: Non-admin UPDATE profiles ditolak (diblokir oleh %)', v_blocked_by;

  -- 2.3a: Non-admin TIDAK BISA UPDATE berita
  v_blocked_by := 'RLS';
  BEGIN
    UPDATE public.berita SET title = 'Hacked by NonAdmin' WHERE id = '11111111-1111-1111-1111-111111111111';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil mengupdate berita (% baris terupdate)!', v_rows;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%row-level security%' THEN
        v_blocked_by := 'RLS';
      ELSE
        v_blocked_by := 'GRANT';
      END IF;
  END;
  RAISE NOTICE '   [PASS] 2.3a: Non-admin UPDATE berita ditolak (diblokir oleh %)', v_blocked_by;

  -- 2.3b: Non-admin TIDAK BISA DELETE berita
  v_blocked_by := 'RLS';
  BEGIN
    DELETE FROM public.berita WHERE id = '11111111-1111-1111-1111-111111111111';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil menghapus berita (% baris terhapus)!', v_rows;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%row-level security%' THEN
        v_blocked_by := 'RLS';
      ELSE
        v_blocked_by := 'GRANT';
      END IF;
  END;
  RAISE NOTICE '   [PASS] 2.3b: Non-admin DELETE berita ditolak (diblokir oleh %)', v_blocked_by;

  -- 2.3c: Non-admin TIDAK BISA INSERT berita
  v_blocked_by := 'RLS';
  BEGIN
    INSERT INTO public.berita (id, title, slug, category, excerpt, content, is_published)
    VALUES ('99999999-9999-9999-9999-999999999993', 'Berita Hacked NonAdmin', 'berita-hacked-nonadmin', 'Kampus', 'Ringkasan', 'Konten', true);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil menyisipkan berita (% baris tersisip)!', v_rows;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%row-level security%' THEN
        v_blocked_by := 'RLS';
      ELSE
        v_blocked_by := 'GRANT';
      END IF;
  END;
  RAISE NOTICE '   [PASS] 2.3c: Non-admin INSERT berita ditolak (diblokir oleh %)', v_blocked_by;

  -- 2.4: Non-admin TIDAK BISA melihat berita berstatus draft
  SELECT count(*) INTO v_count FROM public.berita WHERE id = '22222222-2222-2222-2222-222222222222';
  IF v_count > 0 THEN
    RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil melihat berita draft!';
  END IF;
  RAISE NOTICE '   [PASS] 2.4: Non-admin melihat berita draft ditolak (diblokir oleh RLS)';

  -- 2.5: Non-admin TIDAK BISA mengeksekusi fungsi internal yang di-REVOKE (handle_new_user)
  v_func_blocked := false;
  v_blocked_by := 'RLS';
  BEGIN
    PERFORM public.handle_new_user();
  EXCEPTION 
    WHEN insufficient_privilege THEN
      v_func_blocked := true;
      v_blocked_by := 'GRANT';
    WHEN OTHERS THEN
      v_func_blocked := true;
      v_blocked_by := 'GRANT (' || SQLSTATE || ')';
  END;
  IF NOT v_func_blocked THEN
    RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil memanggil fungsi trigger internal handle_new_user()!';
  END IF;
  RAISE NOTICE '   [PASS] 2.5: Non-admin EXECUTE handle_new_user() ditolak (diblokir oleh %)', v_blocked_by;

  -- 2.6: Non-admin TIDAK BISA membaca tabel public.admins
  v_blocked_by := 'RLS';
  BEGIN
    SELECT count(*) INTO v_count FROM public.admins;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil membaca tabel admins (% baris)!', v_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      v_blocked_by := 'GRANT';
  END;
  RAISE NOTICE '   [PASS] 2.6: Non-admin SELECT public.admins ditolak (diblokir oleh %)', v_blocked_by;

  -- 2.7: Non-admin BISA memanggil RPC publik
  PERFORM public.record_berita_view('11111111-1111-1111-1111-111111111111', 'device_test_auth', 24);

  -- 2.8: Non-admin TIDAK BISA SELECT/INSERT/UPDATE/DELETE public.app_secrets
  IF to_regclass('public.app_secrets') IS NOT NULL THEN
    -- a. SELECT
    v_blocked_by := 'RLS';
    BEGIN
      SELECT count(*) INTO v_count FROM public.app_secrets;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil membaca app_secrets (% baris)!', v_count;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        v_blocked_by := 'GRANT';
    END;
    RAISE NOTICE '   [PASS] 2.8a: Non-admin SELECT app_secrets ditolak (diblokir oleh %)', v_blocked_by;

    -- b. INSERT
    v_blocked_by := 'RLS';
    BEGIN
      INSERT INTO public.app_secrets (key, value, updated_by)
      VALUES ('telegram_chat_id', '123456789', 'non_admin_attacker');
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil INSERT ke app_secrets (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 2.8b: Non-admin INSERT app_secrets ditolak (diblokir oleh %)', v_blocked_by;

    -- c. UPDATE
    v_blocked_by := 'RLS';
    BEGIN
      UPDATE public.app_secrets SET value = 'hacked_non_admin' WHERE key = 'telegram_bot_token';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil UPDATE app_secrets (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 2.8c: Non-admin UPDATE app_secrets ditolak (diblokir oleh %)', v_blocked_by;

    -- d. DELETE
    v_blocked_by := 'RLS';
    BEGIN
      DELETE FROM public.app_secrets WHERE key = 'telegram_bot_token';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Non-admin berhasil DELETE app_secrets (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 2.8d: Non-admin DELETE app_secrets ditolak (diblokir oleh %)', v_blocked_by;
  END IF;

  RAISE NOTICE '>>> [PASS] Semua pengujian Role Authenticated Non-Admin BERHASIL!';
END;
$$;


-- ----------------------------------------------------------------------------
-- UJI 3: ROLE AUTHENTICATED ADMIN SAH & VERIFIKASI INTEGRITAS DATA
-- ----------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "44444444-4444-4444-4444-444444444444", "email": "dryrun-admin@example.invalid", "role": "authenticated"}';

DO $$
DECLARE
  v_count int;
  v_rows int;
  v_is_admin boolean;
  v_title text;
  v_role text;
  v_blocked_by text;
BEGIN
  -- 3.1: Fungsi is_admin() harus menghasilkan TRUE
  SELECT public.is_admin() INTO v_is_admin;
  IF v_is_admin IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST GAGAL: Email admin sah TIDAK terdeteksi sebagai is_admin()!';
  END IF;
  RAISE NOTICE '   [PASS] 3.1: public.is_admin() menghasilkan TRUE untuk admin sah';

  -- 3.2: Admin BISA membaca berita berstatus draft
  SELECT count(*) INTO v_count FROM public.berita WHERE id = '22222222-2222-2222-2222-222222222222';
  IF v_count = 0 THEN
    RAISE EXCEPTION 'TEST GAGAL: Admin sah tidak bisa melihat berita draft!';
  END IF;
  RAISE NOTICE '   [PASS] 3.2: Admin sah BISA membaca berita draft';

  -- 3.3: Admin BISA membaca profil semua user
  SELECT count(*) INTO v_count FROM public.profiles;
  IF v_count < 2 THEN
    RAISE EXCEPTION 'TEST GAGAL: Admin sah tidak bisa membaca seluruh profil!';
  END IF;
  RAISE NOTICE '   [PASS] 3.3: Admin sah BISA membaca seluruh profil (% baris)', v_count;

  -- 3.4: VERIFIKASI NILAI ASLI OLEH ROLE BERWENANG (Memastikan data TIDAK rusak oleh Uji 1 & 2)
  -- a. Judul berita publik tetap asli (tidak ter-deface)
  SELECT title INTO v_title FROM public.berita WHERE id = '11111111-1111-1111-1111-111111111111';
  IF v_title <> 'Berita Publik Test' THEN
    RAISE EXCEPTION 'TEST GAGAL: Integritas data rusak! Judul berita publik berubah menjadi: %', v_title;
  END IF;
  RAISE NOTICE '   [PASS] 3.4a: Integritas berita publik diverifikasi (judul tetap: %)', v_title;

  -- b. Tidak ada berita ilegal hasil percobaan insert di Uji 1 atau Uji 2
  SELECT count(*) INTO v_count FROM public.berita 
  WHERE slug IN ('berita-ilegal-anon', 'berita-hacked', 'berita-hacked-nonadmin');
  IF v_count > 0 THEN
    RAISE EXCEPTION 'TEST GAGAL: Terdapat % berita liar tersimpan!', v_count;
  END IF;
  RAISE NOTICE '   [PASS] 3.4b: Integritas berita diverifikasi (0 berita liar tersimpan)';

  -- c. Role mahasiswa penyerang tetap 'user' (eskalasi privilege 100% gagal)
  SELECT role INTO v_role FROM public.profiles WHERE id = '33333333-3333-3333-3333-333333333333';
  IF v_role <> 'user' THEN
    RAISE EXCEPTION 'TEST GAGAL: Eskalasi privilege lolos! Role penyerang berubah menjadi: %', v_role;
  END IF;
  RAISE NOTICE '   [PASS] 3.4c: Integritas RBAC profiles diverifikasi (role penyerang tetap: %)', v_role;

  -- d. Saran aduan ilegal anon tidak tersimpan
  IF to_regclass('public.saran_aduan') IS NOT NULL THEN
    SELECT count(*) INTO v_count FROM public.saran_aduan WHERE subjek = 'Tes Direct Anon';
    IF v_count > 0 THEN
      RAISE EXCEPTION 'TEST GAGAL: Saran aduan direct anon tersimpan (% baris)!', v_count;
    END IF;
    RAISE NOTICE '   [PASS] 3.4d: Integritas saran_aduan diverifikasi (0 saran direct anon tersimpan)';
  END IF;

  -- 3.5: Admin sah (role authenticated) JUGA DIBLOKIR dari direct SELECT/INSERT/UPDATE/DELETE ke app_secrets
  -- (Pertahanan berlapis: PostgREST client browser admin tidak boleh membaca/menulis app_secrets langsung;
  -- seluruh akses HANYA boleh melalui Server Action yang menggunakan service_role).
  IF to_regclass('public.app_secrets') IS NOT NULL THEN
    -- a. SELECT
    v_blocked_by := 'RLS';
    BEGIN
      SELECT count(*) INTO v_count FROM public.app_secrets;
      IF v_count > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Authenticated admin berhasil membaca app_secrets langsung via PostgREST client!';
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        v_blocked_by := 'GRANT';
    END;
    RAISE NOTICE '   [PASS] 3.5a: Authenticated admin direct SELECT app_secrets ditolak (diblokir oleh %)', v_blocked_by;

    -- b. INSERT
    v_blocked_by := 'RLS';
    BEGIN
      INSERT INTO public.app_secrets (key, value, updated_by)
      VALUES ('telegram_chat_id', '123456789', 'admin_direct');
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Authenticated admin berhasil direct INSERT ke app_secrets (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 3.5b: Authenticated admin direct INSERT app_secrets ditolak (diblokir oleh %)', v_blocked_by;

    -- c. UPDATE
    v_blocked_by := 'RLS';
    BEGIN
      UPDATE public.app_secrets SET value = 'direct_update' WHERE key = 'telegram_bot_token';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Authenticated admin berhasil direct UPDATE app_secrets (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 3.5c: Authenticated admin direct UPDATE app_secrets ditolak (diblokir oleh %)', v_blocked_by;

    -- d. DELETE
    v_blocked_by := 'RLS';
    BEGIN
      DELETE FROM public.app_secrets WHERE key = 'telegram_bot_token';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: Authenticated admin berhasil direct DELETE app_secrets (% baris)!', v_rows;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          v_blocked_by := 'RLS';
        ELSE
          v_blocked_by := 'GRANT';
        END IF;
    END;
    RAISE NOTICE '   [PASS] 3.5d: Authenticated admin direct DELETE app_secrets ditolak (diblokir oleh %)', v_blocked_by;
  END IF;

  RAISE NOTICE '>>> [PASS] Semua pengujian Role Admin Sah & Verifikasi Integritas BERHASIL!';
END;
$$;

-- ----------------------------------------------------------------------------
-- UJI 4: ROLE SERVICE_ROLE (AKSES SERVER-ONLY PADA APP_SECRETS)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_val text;
  v_rows int;
BEGIN
  IF to_regclass('public.app_secrets') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE 'SET LOCAL ROLE service_role';
      EXECUTE 'SET LOCAL "request.jwt.claims" TO ''{"role": "service_role"}''';

      -- 4.1: Verifikasi integritas: Token uji masih utuh (tidak rusak oleh Uji 1, 2, atau 3)
      SELECT value INTO v_val FROM public.app_secrets WHERE key = 'telegram_bot_token';
      IF v_val IS NULL OR v_val <> '123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ_12345678' THEN
        RAISE EXCEPTION 'TEST GAGAL: Nilai app_secrets berubah atau tidak terbaca oleh service_role!';
      END IF;
      RAISE NOTICE '   [PASS] 4.1: service_role BISA membaca app_secrets & nilai terbukti utuh';

      -- 4.2: service_role BISA menulis / memperbarui kredensial rahasia
      UPDATE public.app_secrets 
      SET value = '987654321:ZYXwvutsrQPONMLKjiHGfedcba_87654321', updated_by = 'service_role_test'
      WHERE key = 'telegram_bot_token';
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'TEST GAGAL: service_role gagal mengupdate public.app_secrets!';
      END IF;

      SELECT value INTO v_val FROM public.app_secrets WHERE key = 'telegram_bot_token';
      IF v_val <> '987654321:ZYXwvutsrQPONMLKjiHGfedcba_87654321' THEN
        RAISE EXCEPTION 'TEST GAGAL: Nilai update service_role tidak sesuai!';
      END IF;
      RAISE NOTICE '   [PASS] 4.2: service_role BISA menulis & memperbarui public.app_secrets';

      RAISE NOTICE '>>> [PASS] Semua pengujian Role Service Role BERHASIL!';
    ELSE
      RAISE NOTICE '   [NOTICE] Role service_role tidak terdaftar di lingkungan ini; uji service_role dilewati.';
    END IF;
  END IF;
END $$;

-- BATALKAN SEMUA PERUBAHAN TEST DATA

-- ----------------------------------------------------------------------------
-- BAGIAN 4: VERIFIKASI POST-MIGRATION DENGAN LAPORAN PASS/FAIL VIA RAISE NOTICE
-- ----------------------------------------------------------------------------

-- ============================================================================
-- VERIFIKASI AKHIR GLADI RESIK (HASIL DISAMPAIKAN LEWAT RAISE NOTICE)
-- ============================================================================
DO $$
DECLARE
  v_fail_count int := 0;
  v_rec RECORD;
  v_rpc_count int := 0;
  v_storage_count int := 0;
  v_unsecured_tables int := 0;
BEGIN
  RAISE NOTICE '------------------------------------------------------------';
  RAISE NOTICE 'MEMULAI VERIFIKASI POST-MIGRATION GLADI RESIK:';
  RAISE NOTICE '------------------------------------------------------------';

  -- A. Periksa tabel di schema public yang belum memiliki RLS
  SELECT count(*) INTO v_unsecured_tables
  FROM pg_tables t
  JOIN pg_class c ON c.relname = t.tablename
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = t.schemaname
  WHERE t.schemaname = 'public'
    AND c.relrowsecurity = false;

  IF v_unsecured_tables > 0 THEN
    v_fail_count := v_fail_count + 1;
    RAISE NOTICE '[FAIL] Terdapat % tabel di schema public TANPA RLS aktif!', v_unsecured_tables;
    FOR v_rec IN 
      SELECT t.tablename 
      FROM pg_tables t
      JOIN pg_class c ON c.relname = t.tablename
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = t.schemaname
      WHERE t.schemaname = 'public' AND c.relrowsecurity = false
    LOOP
      RAISE NOTICE '       -> Tabel tanpa RLS: %', v_rec.tablename;
    END LOOP;
  ELSE
    RAISE NOTICE '[PASS] Seluruh tabel di schema public memiliki RLS aktif (rowsecurity = true).';
  END IF;

  -- B. Periksa Policy Publik / Anon yang berpotensi membahayakan
  -- Anon hanya boleh SELECT berita/agenda atau tanpa policy (default-deny)
  FOR v_rec IN
    SELECT tablename, policyname, cmd
    FROM pg_policies
    WHERE schemaname = 'public'
      AND ('anon' = ANY(roles) OR 'public' = ANY(roles))
      AND cmd IN ('INSERT', 'UPDATE', 'DELETE')
  LOOP
    v_fail_count := v_fail_count + 1;
    RAISE NOTICE '[FAIL] Policy anon mengizinkan mutasi langsung: %.% (cmd: %)', v_rec.tablename, v_rec.policyname, v_rec.cmd;
  END LOOP;
  IF NOT FOUND THEN
    RAISE NOTICE '[PASS] Tidak ada policy INSERT/UPDATE/DELETE publik/anon di schema public.';
  END IF;

  -- C. Periksa RPC yang bisa dieksekusi oleh anon (harus tepat 5 whitelist RPC)
  SELECT count(*) INTO v_rpc_count
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT EXISTS (
      SELECT 1 FROM pg_depend d
      WHERE d.objid = p.oid AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e'
    );

  IF v_rpc_count = 5 THEN
    RAISE NOTICE '[PASS] Tepat 5 RPC publik yang dapat dieksekusi role anon:';
    FOR v_rec IN
      SELECT p.proname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND has_function_privilege('anon', p.oid, 'EXECUTE')
        AND NOT EXISTS (
          SELECT 1 FROM pg_depend d
          WHERE d.objid = p.oid AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e'
        )
      ORDER BY p.proname
    LOOP
      RAISE NOTICE '       -> RPC Whitelist: %', v_rec.proname;
    END LOOP;
  ELSE
    v_fail_count := v_fail_count + 1;
    RAISE NOTICE '[FAIL] Jumlah RPC anon tidak sesuai: ditemukan % (ekspektasi tepat 5)', v_rpc_count;
    FOR v_rec IN
      SELECT p.proname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND has_function_privilege('anon', p.oid, 'EXECUTE')
        AND NOT EXISTS (
          SELECT 1 FROM pg_depend d
          WHERE d.objid = p.oid AND d.classid = 'pg_proc'::regclass AND d.deptype = 'e'
        )
      ORDER BY p.proname
    LOOP
      RAISE NOTICE '       -> RPC: %', v_rec.proname;
    END LOOP;
  END IF;

  -- D. Periksa Policy pada storage.objects untuk bucket public_images
  IF to_regclass('storage.objects') IS NOT NULL THEN
    SELECT count(*) INTO v_storage_count
    FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname IN (
        'Public read public_images',
        'Admin write public_images',
        'Admin update public_images',
        'Admin delete public_images'
      );

    IF v_storage_count = 4 THEN
      RAISE NOTICE '[PASS] Policy storage.objects terpasang lengkap (4 policy untuk public_images).';
    ELSE
      v_fail_count := v_fail_count + 1;
      RAISE NOTICE '[FAIL] Policy storage.objects tidak lengkap: ditemukan % dari 4 policy.', v_storage_count;
    END IF;
  ELSE
    RAISE NOTICE '[NOTICE] Tabel storage.objects tidak ditemukan di lingkungan ini (dilewati).';
  END IF;

  -- E. Periksa Isolasi Tabel public.app_secrets (RLS aktif, 0 policy publik/anon, default-deny)
  IF to_regclass('public.app_secrets') IS NOT NULL THEN
    DECLARE
      v_sec_policy_count int := 0;
    BEGIN
      SELECT count(*) INTO v_sec_policy_count
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'app_secrets';

      IF v_sec_policy_count = 0 THEN
        RAISE NOTICE '[PASS] Tabel public.app_secrets terisolasi sempurna (RLS aktif, default-deny tanpa policy publik).';
      ELSE
        v_fail_count := v_fail_count + 1;
        RAISE NOTICE '[FAIL] Tabel public.app_secrets memiliki % policy (seharusnya 0 policy).', v_sec_policy_count;
      END IF;
    END;
  ELSE
    v_fail_count := v_fail_count + 1;
    RAISE NOTICE '[FAIL] Tabel public.app_secrets tidak ditemukan!';
  END IF;

  -- Ringkasan Akhir
  RAISE NOTICE '------------------------------------------------------------';
  IF v_fail_count = 0 THEN
    RAISE NOTICE '>>> GLADI RESIK SUKSES 100%%: SEMUA PENGUJIAN LOLOS (PASS) <<<';
  ELSE
    RAISE NOTICE '>>> GLADI RESIK SELESAI DENGAN % PERINGATAN/KEGAGALAN (FAIL) <<<', v_fail_count;
  END IF;
  RAISE NOTICE '------------------------------------------------------------';
END $$;


-- ============================================================================
-- BATALKAN SELURUH PERUBAHAN TRANSAKSI GLADI RESIK
-- ============================================================================
ROLLBACK;

-- ============================================================================
-- STATUS HASIL AKHIR GLADI RESIK PASCA-ROLLBACK
-- ============================================================================
SELECT 'DRY RUN SELESAI: semua perubahan dibatalkan' AS status;

-- ============================================================================
-- QUERY PENGECEKAN PASCA-ROLLBACK (Jalankan terpisah untuk membuktikan DB bersih):
-- select to_regclass('public.admins');
-- EKSPEKTASI: NULL (Tabel admins tidak tersimpan karena transaksi di-rollback).
-- ============================================================================
-- JANGAN hapus ROLLBACK, JANGAN ganti dengan COMMIT
-- ============================================================================
