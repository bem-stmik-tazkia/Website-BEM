-- ============================================================================
-- TEST SCRIPT: step1_schema_verification.sql
-- DESKRIPSI: Verifikasi Komprehensif Skema Database Langkah 1
--            - Penolakan domain email asing
--            - Penolakan domain email spoofing/palsu (...contoh.com)
--            - Penolakan email belum terverifikasi
--            - Penetapan role 'admin' bagi email di public.admins
--            - Penetapan role 'mahasiswa' bagi domain kampus
--            - Penguncian slug setelah artikel dipublikasikan
--            - Penegakan kuota draft (maks 10, ke-11 ditolak)
--            - Penegakan kuota pending serentak (maks 3, ke-4 ditolak)
--            - Penegakan kuota pending pada revisi
--            - Penegakan kuota pengajuan harian (maks 5/hari Asia/Jakarta, ke-6 ditolak)
--            - Pengecualian kuota bagi admin
--            - Batasan panjang judul, isi, format slug, catatan review
--            - Partial unique index one_open_revision
-- CATATAN: Dijalankan dalam transaksi ROLLBACK otomatis (100% aman di SQL Editor).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_instance_id UUID := '00000000-0000-0000-0000-000000000000'::uuid;
  v_mhs_user_id UUID := gen_random_uuid();
  v_admin_user_id UUID := gen_random_uuid();
  v_article_id UUID := gen_random_uuid();
  v_pub_article_id UUID := gen_random_uuid();
  v_role TEXT;
  v_caught BOOLEAN := false;
  i INT;
BEGIN
  RAISE NOTICE '=======================================================';
  RAISE NOTICE '=== MEMULAI PENGUJIAN SKEMA LANGKAH 1 (VERIFIKASI LENGKAP) ===';
  RAISE NOTICE '=======================================================';

  -- Ambil instance_id dari auth.instances jika ada
  IF to_regclass('auth.instances') IS NOT NULL THEN
    EXECUTE 'SELECT id FROM auth.instances LIMIT 1' INTO v_instance_id;
    v_instance_id := coalesce(v_instance_id, '00000000-0000-0000-0000-000000000000'::uuid);
  END IF;

  -- --------------------------------------------------------------------------
  -- UJI 1: PENOLAKAN DOMAIN ASING
  -- --------------------------------------------------------------------------
  v_caught := false;
  BEGIN
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), v_instance_id, 'authenticated', 'authenticated',
      'hacker@gmail.com', 'dummy_hash', now(),
      '{"provider":"google"}'::jsonb, '{"email_verified":true,"full_name":"Hacker Luar"}'::jsonb,
      now(), now()
    );
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Email domain asing (gmail.com) tidak ditolak!'; END IF;
  RAISE NOTICE '[PASS] 1. Email domain asing (gmail.com) berhasil ditolak.';

  -- --------------------------------------------------------------------------
  -- UJI 2: PENOLAKAN DOMAIN PALSU / SPOOFING SUBDOMAIN (...contoh.com)
  -- --------------------------------------------------------------------------
  v_caught := false;
  BEGIN
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), v_instance_id, 'authenticated', 'authenticated',
      'penyerang@student.stmik.tazkia.ac.id.contoh.com', 'dummy_hash', now(),
      '{"provider":"google"}'::jsonb, '{"email_verified":true,"full_name":"Penyerang Spoof"}'::jsonb,
      now(), now()
    );
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Email akhiran palsu (.contoh.com) tidak ditolak!'; END IF;
  RAISE NOTICE '[PASS] 2. Email subdomain palsu (...student.stmik.tazkia.ac.id.contoh.com) berhasil ditolak.';

  -- --------------------------------------------------------------------------
  -- UJI 3: PENOLAKAN EMAIL BELUM TERVERIFIKASI
  -- --------------------------------------------------------------------------
  v_caught := false;
  BEGIN
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), v_instance_id, 'authenticated', 'authenticated',
      'unverified@student.stmik.tazkia.ac.id', 'dummy_hash', null,
      '{"provider":"google"}'::jsonb, '{"email_verified":false,"full_name":"Unverified User"}'::jsonb,
      now(), now()
    );
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Email belum diverifikasi tidak ditolak!'; END IF;
  RAISE NOTICE '[PASS] 3. Email belum diverifikasi Google (email_verified=false) berhasil ditolak.';

  -- --------------------------------------------------------------------------
  -- UJI 4: PENETAPAN ROLE 'ADMIN' BAGI EMAIL DI PUBLIC.ADMINS
  -- --------------------------------------------------------------------------
  INSERT INTO public.admins (email) 
  VALUES ('admin-test-langkah1@bem.stmik.tazkia.ac.id')
  ON CONFLICT (email) DO NOTHING;

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES (
    v_admin_user_id, v_instance_id, 'authenticated', 'authenticated',
    'admin-test-langkah1@bem.stmik.tazkia.ac.id', 'dummy_hash', now(),
    '{"provider":"google"}'::jsonb, '{"email_verified":true,"full_name":"Admin Sah"}'::jsonb,
    now(), now()
  );

  SELECT role INTO v_role FROM public.profiles WHERE id = v_admin_user_id;
  IF v_role <> 'admin' THEN 
    RAISE EXCEPTION 'GAGAL: Email di public.admins tidak mendapat role admin (didapat: %)!', v_role; 
  END IF;
  RAISE NOTICE '[PASS] 4. Email di public.admins otomatis mendapat role admin.';

  -- --------------------------------------------------------------------------
  -- UJI 5: PENDAFTARAN MAHASISWA SAH (@student.stmik.tazkia.ac.id)
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) VALUES (
    v_mhs_user_id, v_instance_id, 'authenticated', 'authenticated',
    'mahasiswa1@student.stmik.tazkia.ac.id', 'dummy_hash', now(),
    '{"provider":"google"}'::jsonb, '{"email_verified":true,"full_name":"Ahmad Mahasiswa"}'::jsonb,
    now(), now()
  );

  SELECT role INTO v_role FROM public.profiles WHERE id = v_mhs_user_id;
  IF v_role <> 'mahasiswa' THEN 
    RAISE EXCEPTION 'GAGAL: Mahasiswa sah tidak mendapat role mahasiswa (didapat: %)!', v_role; 
  END IF;
  RAISE NOTICE '[PASS] 5. Mahasiswa sah berhasil terdaftar dengan role mahasiswa.';

  -- --------------------------------------------------------------------------
  -- UJI 6: CHECK CONSTRAINT BATASAN INPUT ARTIKEL (JUDUL, ISI, SLUG, REVIEW_NOTE)
  -- --------------------------------------------------------------------------
  -- Judul > 120 ditolak
  v_caught := false;
  BEGIN
    INSERT INTO public.articles (author_id, title, slug, content, status)
    VALUES (v_mhs_user_id, repeat('J', 121), 'judul-terlalu-panjang', 'Isi draft', 'draft');
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Judul >120 char tidak ditolak!'; END IF;

  -- Isi pending < 300 ditolak
  v_caught := false;
  BEGIN
    INSERT INTO public.articles (author_id, title, slug, content, status)
    VALUES (v_mhs_user_id, 'Judul Valid 10 Char', 'slug-valid-1', 'Isi cuma pendek <300', 'pending');
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Isi pending <300 char tidak ditolak!'; END IF;

  -- Slug reserved ('admin', 'baru', 'edit', 'api') ditolak
  v_caught := false;
  BEGIN
    INSERT INTO public.articles (author_id, title, slug, content, status)
    VALUES (v_mhs_user_id, 'Judul Artikel', 'admin', 'Isi draft', 'draft');
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Reserved slug (admin) tidak ditolak!'; END IF;

  -- Rejection tanpa catatan review >= 10 char ditolak
  v_caught := false;
  BEGIN
    INSERT INTO public.articles (author_id, title, slug, content, status, review_note)
    VALUES (v_mhs_user_id, 'Artikel Ditolak', 'art-tolak', repeat('Konten valid di atas 300 char ', 15), 'rejected', 'Pendek');
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Status rejected tanpa review_note valid tidak ditolak!'; END IF;
  RAISE NOTICE '[PASS] 6. Seluruh CHECK constraint batasan input artikel bekerja sempurna.';

  -- --------------------------------------------------------------------------
  -- UJI 7: PROTEKSI KEABADIAN SLUG SETELAH STATUS 'PUBLISHED'
  -- --------------------------------------------------------------------------
  INSERT INTO public.articles (id, author_id, title, slug, content, status, published_at)
  VALUES (
    v_pub_article_id, v_mhs_user_id, 'Artikel Terbit Pertama',
    'artikel-terbit-pertama', repeat('Konten artikel yang sudah terbit di publik ', 15),
    'published', now()
  );

  v_caught := false;
  BEGIN
    UPDATE public.articles
    SET slug = 'ganti-slug-yang-sudah-terbit'
    WHERE id = v_pub_article_id;
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Slug artikel published dapat diubah!'; END IF;
  RAISE NOTICE '[PASS] 7. Slug terkunci permanen setelah artikel published.';

  -- --------------------------------------------------------------------------
  -- UJI 8: KUOTA DRAFT MAHASISWA (MAKSIMAL 10 DRAFT AKTIF)
  -- --------------------------------------------------------------------------
  -- Buat 10 draft untuk v_mhs_user_id
  FOR i IN 1..10 LOOP
    INSERT INTO public.articles (author_id, title, slug, content, status)
    VALUES (v_mhs_user_id, 'Draft ' || i, 'draft-ke-' || i, 'Isi draft ' || i, 'draft');
  END LOOP;

  -- Draft ke-11 harus ditolak trigger
  v_caught := false;
  BEGIN
    INSERT INTO public.articles (author_id, title, slug, content, status)
    VALUES (v_mhs_user_id, 'Draft Ke-11 Melebihi Kuota', 'draft-ke-11', 'Isi draft 11', 'draft');
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Draft ke-11 tidak ditolak trigger kuota draft!'; END IF;
  RAISE NOTICE '[PASS] 8. Kuota 10 draft aktif mahasiswa berhasil ditegakkan (ke-11 ditolak).';

  -- --------------------------------------------------------------------------
  -- UJI 9: KUOTA PENDING ARTIKEL & REVISI (MAKSIMAL 3 PENDING BERSAMAAN)
  -- --------------------------------------------------------------------------
  -- Ubah 2 draft menjadi pending
  UPDATE public.articles SET status = 'pending', content = repeat('Konten artikel pending panjang ', 15)
  WHERE slug = 'draft-ke-1';
  UPDATE public.articles SET status = 'pending', content = repeat('Konten artikel pending panjang ', 15)
  WHERE slug = 'draft-ke-2';

  -- Buat 1 revisi berstatus pending pada artikel published (total 3 pending: 2 artikel + 1 revisi)
  INSERT INTO public.article_revisions (article_id, author_id, title, content, status)
  VALUES (v_pub_article_id, v_mhs_user_id, 'Revisi Judul', repeat('Konten revisi di atas 300 char ', 15), 'pending');

  -- Coba ajukan artikel pending ke-4 (harus ditolak)
  v_caught := false;
  BEGIN
    UPDATE public.articles 
    SET status = 'pending', content = repeat('Konten artikel pending panjang ', 15)
    WHERE slug = 'draft-ke-3';
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Pengajuan pending ke-4 tidak ditolak trigger kuota!'; END IF;

  -- Coba buat revisi pending ke-4 pada revisi (harus ditolak juga)
  -- (buat artikel published kedua untuk menguji revisi)
  INSERT INTO public.articles (author_id, title, slug, content, status, published_at)
  VALUES (v_mhs_user_id, 'Artikel Publik 2', 'artikel-publik-2', repeat('Konten valid di atas 300 karakter ', 15), 'published', now());

  v_caught := false;
  BEGIN
    INSERT INTO public.article_revisions (article_id, author_id, title, content, status)
    VALUES (
      (SELECT id FROM public.articles WHERE slug = 'artikel-publik-2'),
      v_mhs_user_id, 'Revisi 2', repeat('Konten revisi kedua di atas 300 char ', 15), 'pending'
    );
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Revisi pending ke-4 tidak ditolak trigger kuota pending revisi!'; END IF;
  RAISE NOTICE '[PASS] 9. Kuota maksimal 3 pengajuan pending (kombinasi artikel & revisi) berhasil ditegakkan.';

  -- --------------------------------------------------------------------------
  -- UJI 10: KUOTA PENGAJUAN HARIAN (MAKSIMAL 5 DALAM 1 HARI ASIA/JAKARTA)
  -- --------------------------------------------------------------------------
  -- Hapus pembatas pending dengan menyetujui artikel pending sebelumnya
  UPDATE public.articles SET status = 'published' WHERE status = 'pending';
  DELETE FROM public.article_revisions WHERE status = 'pending';

  -- Saat ini sudah ada 2 pengajuan yang submitted_at-nya hari ini ('draft-ke-1' dan 'draft-ke-2')
  -- Ajukan 3 lagi sehingga total pengajuan hari ini mencapai 5
  UPDATE public.articles SET status = 'pending', content = repeat('Konten artikel harian ', 15) WHERE slug = 'draft-ke-4';
  UPDATE public.articles SET status = 'pending', content = repeat('Konten artikel harian ', 15) WHERE slug = 'draft-ke-5';
  UPDATE public.articles SET status = 'pending', content = repeat('Konten artikel harian ', 15) WHERE slug = 'draft-ke-6';

  -- Ubah statusnya agar kuota pending tidak memicu error sebelum kuota harian
  UPDATE public.articles SET status = 'published' WHERE slug IN ('draft-ke-4', 'draft-ke-5', 'draft-ke-6');

  -- Sekarang total pengajuan hari ini = 5. Pengajuan ke-6 harus ditolak oleh kuota harian!
  v_caught := false;
  BEGIN
    UPDATE public.articles 
    SET status = 'pending', content = repeat('Konten artikel harian ke-6 ', 15) 
    WHERE slug = 'draft-ke-7';
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Pengajuan ke-6 dalam sehari tidak ditolak kuota harian!'; END IF;
  RAISE NOTICE '[PASS] 10. Kuota maksimal 5 pengajuan per hari (Asia/Jakarta) berhasil ditegakkan.';

  -- --------------------------------------------------------------------------
  -- UJI 11: PENGECUALIAN ADMIN DARI BATASAN KUOTA
  -- --------------------------------------------------------------------------
  -- Admin harus bebas membuat draf melebihi 10 dan pengajuan melebihi kuota
  FOR i IN 1..15 LOOP
    INSERT INTO public.articles (author_id, title, slug, content, status)
    VALUES (v_admin_user_id, 'Admin Draft ' || i, 'admin-draft-' || i, 'Konten admin', 'draft');
  END LOOP;
  RAISE NOTICE '[PASS] 11. Admin berhasil dikecualikan dari batasan kuota mahasiswa (dapat membuat >10 draft).';

  -- --------------------------------------------------------------------------
  -- UJI 12: UNIQUE INDEX ONE_OPEN_REVISION (MAKSIMAL 1 REVISI TERBUKA PER ARTIKEL)
  -- --------------------------------------------------------------------------
  -- v_pub_article_id saat ini sudah tidak memiliki revisi (dihapus sebelumnya)
  INSERT INTO public.article_revisions (article_id, author_id, title, content, status)
  VALUES (v_pub_article_id, v_mhs_user_id, 'Revisi Pertama', repeat('Konten revisi 1 ', 25), 'draft');

  v_caught := false;
  BEGIN
    INSERT INTO public.article_revisions (article_id, author_id, title, content, status)
    VALUES (v_pub_article_id, v_mhs_user_id, 'Revisi Kedua Terbuka', repeat('Konten revisi 2 ', 25), 'draft');
  EXCEPTION WHEN unique_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Dua revisi terbuka diperbolehkan pada 1 artikel!'; END IF;
  RAISE NOTICE '[PASS] 12. Unique index one_open_revision berhasil mencegah revisi ganda terbuka.';

  RAISE NOTICE '=======================================================';
  RAISE NOTICE '>>> SEMUA PENGUJIAN SKEMA LANGKAH 1 LENGKAP LOLOS (PASS) <<<';
  RAISE NOTICE '=======================================================';
END $$;

ROLLBACK;
