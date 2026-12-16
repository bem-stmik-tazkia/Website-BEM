-- ============================================================================
-- TEST SCRIPT: supabase/tests/test_sync_admin_role_trigger.sql
-- DESKRIPSI: Pengujian otomatis trigger trg_sync_admin_profile_role pada public.admins.
--            Menguji integritas foreign key profiles.id -> auth.users,
--            sinkronisasi role 'admin' saat INSERT, dan pemulihan ke 'mahasiswa' saat DELETE.
-- PENGGUNAAN: Dijalankan di Supabase SQL Editor.
-- KEAMANAN: Memakai transaksi BEGIN ... ROLLBACK otomatis (tanpa mengubah data asli).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_instance_id UUID := '00000000-0000-0000-0000-000000000000'::uuid;
  v_test_user_id UUID := gen_random_uuid();
  v_test_email TEXT := 'test_trigger_admin@student.stmik.tazkia.ac.id';
  v_role TEXT;
BEGIN
  RAISE NOTICE '=======================================================';
  RAISE NOTICE '=== MEMULAI TEST TRIGGER SINKRONISASI ADMIN ROLE ===';
  RAISE NOTICE '=======================================================';

  -- Ambil instance_id dari auth.instances jika tersedia
  IF to_regclass('auth.instances') IS NOT NULL THEN
    EXECUTE 'SELECT id FROM auth.instances LIMIT 1' INTO v_instance_id;
    v_instance_id := coalesce(v_instance_id, '00000000-0000-0000-0000-000000000000'::uuid);
  END IF;

  -- 1. Buat record pengguna di auth.users untuk memenuhi FK profiles.id -> auth.users(id)
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES (
    v_test_user_id, v_instance_id, 'authenticated', 'authenticated',
    v_test_email, 'dummy_hash', now(),
    '{"provider":"google"}'::jsonb, '{"email_verified":true,"full_name":"Test Trigger User"}'::jsonb,
    now(), now()
  );

  -- 2. Pastikan profil dibuat dengan role 'mahasiswa'
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (v_test_user_id, v_test_email, 'Test Trigger User', 'mahasiswa')
  ON CONFLICT (id) DO UPDATE SET role = 'mahasiswa', email = EXCLUDED.email;

  SELECT role INTO v_role FROM public.profiles WHERE id = v_test_user_id;
  IF v_role <> 'mahasiswa' THEN
    RAISE EXCEPTION 'GAGAL: Kondisi awal role harus mahasiswa, didapat %', v_role;
  END IF;
  RAISE NOTICE '[PASS] 1. Akun uji dan profil mahasiswa berhasil disiapkan';

  -- 3. Uji INSERT pada public.admins -> trigger harus mengubah profiles.role menjadi 'admin'
  INSERT INTO public.admins (email) VALUES (v_test_email);

  SELECT role INTO v_role FROM public.profiles WHERE id = v_test_user_id;
  IF v_role <> 'admin' THEN
    RAISE EXCEPTION 'GAGAL: Role tidak tersinkron ke admin setelah INSERT ke public.admins, didapat %', v_role;
  END IF;
  RAISE NOTICE '[PASS] 2. INSERT ke public.admins berhasil memutakhirkan profiles.role menjadi admin';

  -- 4. Uji DELETE dari public.admins -> trigger harus mengembalikan profiles.role ke 'mahasiswa'
  DELETE FROM public.admins WHERE email = v_test_email;

  SELECT role INTO v_role FROM public.profiles WHERE id = v_test_user_id;
  IF v_role <> 'mahasiswa' THEN
    RAISE EXCEPTION 'GAGAL: Role tidak kembali ke mahasiswa setelah DELETE dari public.admins, didapat %', v_role;
  END IF;
  RAISE NOTICE '[PASS] 3. DELETE dari public.admins berhasil mengembalikan profiles.role ke mahasiswa';

  -- 5. Uji INSERT admin yang email-nya belum terdaftar di profiles (tidak boleh menggagalkan insert admin)
  BEGIN
    INSERT INTO public.admins (email) VALUES ('unregistered_admin@stmik.tazkia.ac.id');
    DELETE FROM public.admins WHERE email = 'unregistered_admin@stmik.tazkia.ac.id';
    RAISE NOTICE '[PASS] 4. INSERT admin tanpa baris profil sebelumnya tidak menyebabkan error';
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'GAGAL: INSERT admin tanpa profil menyebabkan error: %', SQLERRM;
  END;

  RAISE NOTICE '=======================================================';
  RAISE NOTICE '=== SEMUA PENGUJIAN TRIGGER BERHASIL (PASSED) ===';
  RAISE NOTICE '=======================================================';
END $$;

-- Batalkan seluruh transaksi pengujian agar database tetap bersih
ROLLBACK;

