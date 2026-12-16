-- ============================================================================
-- SUITE TEST RLS & KEAMANAN: supabase/tests/rls_checks.sql
-- CARA PENGGUNAAN: Jalankan file ini di Supabase Dashboard > SQL Editor.
-- CATATAN: Seluruh transaksi dibungkus dalam BEGIN ... ROLLBACK sehingga
--          TIDAK ADA DATA YANG TERSIMPAN/BERUBAH DI DATABASE PRODUKSI.
-- ============================================================================

BEGIN;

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
ROLLBACK;

SELECT 'DRY RUN SELESAI: semua perubahan dibatalkan' AS status;
