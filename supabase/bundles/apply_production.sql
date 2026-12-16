-- ============================================================================
-- FILE: supabase/bundles/apply_production.sql
-- TUJUAN: Eksekusi resmi pengerasan keamanan & RBAC di database produksi.
-- PETUNJUK: 
-- 1. Salin seluruh isi file ini ke Supabase Dashboard > SQL Editor.
-- 2. Ganti string 'GANTI_DENGAN_EMAIL_ADMIN' di Bagian 2 dengan email admin Google resmi.
-- 3. JANGAN SIMPAN ATAU COMMIT EMAIL ASLI KE GIT REPOSITORI!
-- 4. Klik tombol Run.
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

-- [RPC 2] record_berita_view (ANTI-CHEAT HARDENED)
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
  v_cooldown_hours int;
  v_device_id text;
BEGIN
  IF to_regclass('public.berita_view_logs') IS NULL OR to_regclass('public.berita') IS NULL THEN
    RETURN false;
  END IF;

  -- Anti-Cheat: validasi device_id tidak boleh kosong atau terlalu pendek
  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  IF length(v_device_id) < 5 THEN
    RETURN false;
  END IF;

  -- KUNCI ANTI-CHEAT: Cooldown dipaksa minimal 12 jam (caller tidak bisa bypass dengan p_cooldown_hours = 0)
  v_cooldown_hours := GREATEST(12, LEAST(COALESCE(p_cooldown_hours, 24), 168));

  SELECT viewed_at INTO last_viewed
    FROM public.berita_view_logs
   WHERE berita_id = p_berita_id
     AND device_id = v_device_id
   ORDER BY viewed_at DESC
   LIMIT 1;

  cooldown_until := last_viewed + (v_cooldown_hours || ' hours')::interval;

  IF last_viewed IS NULL OR now() > cooldown_until THEN
    INSERT INTO public.berita_view_logs (berita_id, device_id)
      VALUES (p_berita_id, v_device_id);

    -- Tandai transaksi bahwa ini adalah sistem RPC resmi
    PERFORM set_config('app.allow_stats_update', 'true', true);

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
DECLARE
  v_device_id text;
BEGIN
  IF to_regclass('public.berita_like_logs') IS NULL THEN
    RETURN false;
  END IF;

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  IF length(v_device_id) < 5 AND p_user_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.berita_like_logs
    WHERE berita_id = p_berita_id
      AND (
        (p_user_id IS NOT NULL AND user_id = p_user_id)
        OR (length(v_device_id) >= 5 AND device_id = v_device_id)
      )
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.check_berita_liked(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_berita_liked(uuid, text, uuid) TO anon, authenticated;

-- [RPC 4] toggle_berita_like (ANTI-CHEAT HARDENED)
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

  v_device_id := trim(substring(coalesce(p_device_id, '') from 1 for 100));
  IF length(v_device_id) < 5 AND p_user_id IS NULL THEN
    RETURN false;
  END IF;

  already_liked := public.check_berita_liked(p_berita_id, v_device_id, p_user_id);

  IF already_liked THEN
    DELETE FROM public.berita_like_logs
     WHERE berita_id = p_berita_id
       AND (
         (p_user_id IS NOT NULL AND user_id = p_user_id)
         OR (length(v_device_id) >= 5 AND device_id = v_device_id)
       );

    -- Tandai transaksi bahwa ini adalah sistem RPC resmi
    PERFORM set_config('app.allow_stats_update', 'true', true);

    UPDATE public.berita
       SET likes = GREATEST(0, likes - 1)
     WHERE id = p_berita_id;
    RETURN false;
  ELSE
    INSERT INTO public.berita_like_logs (berita_id, device_id, user_id)
      VALUES (p_berita_id, v_device_id, p_user_id)
      ON CONFLICT (berita_id, device_id) DO NOTHING;

    IF FOUND THEN
      -- Tandai transaksi bahwa ini adalah sistem RPC resmi
      PERFORM set_config('app.allow_stats_update', 'true', true);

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

-- [RPC 5] TRIGGER ANTI-MANIPULASI / TRANSPARANSI DATA ADMIN
-- Menjamin admin TIDAK BISA mengubah views dan likes (baik saat INSERT maupun UPDATE)
CREATE OR REPLACE FUNCTION public.protect_berita_stats_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Setiap berita baru WAJIB mulai dari 0 views dan 0 likes (tidak bisa dipre-load)
    IF current_setting('app.allow_stats_update', true) IS DISTINCT FROM 'true' THEN
      NEW.views := 0;
      NEW.likes := 0;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    -- Jika ada percobaan mengubah views atau likes di luar RPC resmi:
    IF (NEW.views IS DISTINCT FROM OLD.views OR NEW.likes IS DISTINCT FROM OLD.likes) THEN
      IF current_setting('app.allow_stats_update', true) IS DISTINCT FROM 'true' THEN
        -- KUNCI TRANSPARANSI: Kembalikan secara paksa ke data autentik lama (OLD)
        NEW.views := OLD.views;
        NEW.likes := OLD.likes;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_berita_stats ON public.berita;
CREATE TRIGGER trg_protect_berita_stats
BEFORE INSERT OR UPDATE ON public.berita
FOR EACH ROW
EXECUTE FUNCTION public.protect_berita_stats_integrity();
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
-- BAGIAN 2: PENDAFTARAN ADMINISTRATOR PRODUKSI
-- ----------------------------------------------------------------------------
INSERT INTO public.admins (email, created_at)
VALUES (lower('bem@stmik.tazkia.ac.id'), now())
ON CONFLICT (email) DO NOTHING;

-- Blok validasi pengaman (GAGAL TERTUTUP jika placeholder belum diganti)
DO $$
DECLARE
  v_admin_count int;
  v_has_placeholder boolean;
BEGIN
  SELECT count(*) INTO v_admin_count FROM public.admins;
  SELECT EXISTS (
    SELECT 1 FROM public.admins 
    WHERE email = 'bem@stmik.tazkia.ac.id' 
       OR email LIKE '%placeholder%' 
       OR email LIKE '%example%'
  ) INTO v_has_placeholder;

  IF v_admin_count = 0 OR v_has_placeholder THEN
    RAISE EXCEPTION 'Email admin belum diganti, seluruh migrasi dibatalkan! Silakan ganti GANTI_DENGAN_EMAIL_ADMIN dengan email asli sebelum menjalankan.';
  END IF;

  RAISE NOTICE '>>> Verifikasi Admin Sukses: % admin resmi terdaftar di public.admins.', v_admin_count;
END $$;

-- ----------------------------------------------------------------------------
-- BAGIAN 3: COMMIT TRANSAKSI PRODUKSI
-- ----------------------------------------------------------------------------
COMMIT;
