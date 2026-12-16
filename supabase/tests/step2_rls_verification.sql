-- ============================================================================
-- TEST SCRIPT: step2_rls_verification.sql
-- DESKRIPSI: Verifikasi Lengkap Row Level Security (RLS) & Moderasi Admin
--            Menggunakan 2 Akun Mahasiswa & 1 Akun Admin:
--            - Mahasiswa A (ID: 11111111-1111-1111-1111-111111111111)
--            - Mahasiswa B (ID: 22222222-2222-2222-2222-222222222222)
--            - Admin Sah   (ID: 33333333-3333-3333-3333-333333333333, in public.admins)
-- PENGUJIAN DETAIL:
--   1. View author_profiles: Hanya profil yang punya artikel published yang terbaca anon
--   2. Isolasi Draft & IDOR (Mahasiswa B & Anon tidak bisa akses draft Mahasiswa A)
--   3. Penguncian Status Pending & Visibilitas Publik
--   4. Visibilitas Publik & Proteksi Kolom Sensitif (anon & Mahasiswa B ditolak SELECT review_note)
--   5. Penolakan Seluruh Fungsi Admin untuk Mahasiswa B DAN Anon (5 fungsi)
--   6. Aturan Revisi, Larangan Mahasiswa B Merevisi Artikel Mahasiswa A, & Larangan Edit review_note
--   7. admin_unpublish_article Menutup Otomatis Revisi Terbuka
--   8. Penulis Membaca Catatan Review via my_articles & Admin Menghapus Artikel (Audit Log Utuh)
--   9. Asersi Urutan Aksi Audit Log yang Eksak (Deterministic Assertion)
-- CATATAN: Dijalankan dalam transaksi ROLLBACK otomatis (100% aman di SQL Editor).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. PERSIAPAN DATA AWAL (SEBAGAI POSTGRES / SERVICE ROLE)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_instance_id UUID := '00000000-0000-0000-0000-000000000000'::uuid;
BEGIN
  IF to_regclass('auth.instances') IS NOT NULL THEN
    EXECUTE 'SELECT id FROM auth.instances LIMIT 1' INTO v_instance_id;
    v_instance_id := coalesce(v_instance_id, '00000000-0000-0000-0000-000000000000'::uuid);
  END IF;

  INSERT INTO public.admins (email)
  VALUES ('admin_sah@bem.stmik.tazkia.ac.id')
  ON CONFLICT (email) DO NOTHING;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES 
    ('11111111-1111-1111-1111-111111111111', v_instance_id, 'authenticated', 'authenticated', 'mahasiswa_a@student.stmik.tazkia.ac.id', 'x', now(), '{"provider":"google"}'::jsonb, '{"email_verified":true,"full_name":"Mahasiswa A"}'::jsonb, now(), now()),
    ('22222222-2222-2222-2222-222222222222', v_instance_id, 'authenticated', 'authenticated', 'mahasiswa_b@student.stmik.tazkia.ac.id', 'x', now(), '{"provider":"google"}'::jsonb, '{"email_verified":true,"full_name":"Mahasiswa B"}'::jsonb, now(), now()),
    ('33333333-3333-3333-3333-333333333333', v_instance_id, 'authenticated', 'authenticated', 'admin_sah@bem.stmik.tazkia.ac.id', 'x', now(), '{"provider":"google"}'::jsonb, '{"email_verified":true,"full_name":"Admin Sah"}'::jsonb, now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES 
    ('11111111-1111-1111-1111-111111111111', 'mahasiswa_a@student.stmik.tazkia.ac.id', 'Mahasiswa A', 'mahasiswa'),
    ('22222222-2222-2222-2222-222222222222', 'mahasiswa_b@student.stmik.tazkia.ac.id', 'Mahasiswa B', 'mahasiswa'),
    ('33333333-3333-3333-3333-333333333333', 'admin_sah@bem.stmik.tazkia.ac.id', 'Admin Sah', 'admin')
  ON CONFLICT (id) DO UPDATE 
  SET role = EXCLUDED.role, email = EXCLUDED.email, full_name = EXCLUDED.full_name;
END $$;


-- ----------------------------------------------------------------------------
-- UJI 1: VIEW AUTHOR_PROFILES (HANYA PROFIL YANG MEMILIKI ARTIKEL PUBLISHED)
-- ----------------------------------------------------------------------------
SET LOCAL ROLE anon;
SET LOCAL "request.jwt.claims" TO '{}';

DO $$
DECLARE
  v_count INT;
BEGIN
  RAISE NOTICE '=== MEMULAI VERIFIKASI RLS LANGKAH 2 (MULTI-USER) ===';

  -- 1.1 Profil Mahasiswa A & B belum punya artikel published, tidak boleh muncul ke publik
  SELECT COUNT(*) INTO v_count FROM public.author_profiles WHERE id = '11111111-1111-1111-1111-111111111111';
  IF v_count <> 0 THEN 
    RAISE EXCEPTION 'GAGAL: Profil tanpa artikel published dapat dilihat di author_profiles!'; 
  END IF;
  RAISE NOTICE '[PASS] 1.1 Profil tanpa artikel published tidak terbaca di author_profiles oleh anon.';
END $$;


-- ----------------------------------------------------------------------------
-- UJI 2: DRAFT ISOLASI & PENCEGAHAN ESCALATION
-- ----------------------------------------------------------------------------
-- Switch ke Mahasiswa A
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "11111111-1111-1111-1111-111111111111", "email": "mahasiswa_a@student.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_caught BOOLEAN := false;
BEGIN
  -- 2.1 Mahasiswa A membuat draft artikel
  INSERT INTO public.articles (id, author_id, title, slug, content, status)
  VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'Draft Riset Mahasiswa A', 'draft-riset-mhs-a', 'Isi awal draf riset mahasiswa A.', 'draft');
  RAISE NOTICE '[PASS] 2.1 Mahasiswa A berhasil membuat draft artikel miliknya.';

  -- 2.2 Mahasiswa A mencoba insert dengan status published (harus ditolak RLS)
  v_caught := false;
  BEGIN
    INSERT INTO public.articles (author_id, title, slug, content, status)
    VALUES ('11111111-1111-1111-1111-111111111111', 'Artikel Ilegal Pub', 'art-ilegal-pub', repeat('Konten valid di atas 300 char ', 15), 'published');
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa A dapat insert dengan status published!'; END IF;
  RAISE NOTICE '[PASS] 2.2 Percobaan bypass status published oleh mahasiswa ditolak RLS.';
END $$;

-- Switch ke Mahasiswa B
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "22222222-2222-2222-2222-222222222222", "email": "mahasiswa_b@student.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_count INT;
  v_updated INT;
  v_deleted INT;
BEGIN
  -- 2.3 Mahasiswa B SELECT draft Mahasiswa A (0 baris)
  SELECT COUNT(*) INTO v_count FROM public.articles WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  IF v_count <> 0 THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat membaca draft Mahasiswa A!'; END IF;
  RAISE NOTICE '[PASS] 2.3 Mahasiswa B tidak dapat melihat draft Mahasiswa A.';

  -- 2.4 Mahasiswa B UPDATE draft Mahasiswa A (0 baris)
  UPDATE public.articles SET title = 'Bajak Judul' WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 0 THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat mengupdate draft Mahasiswa A!'; END IF;
  RAISE NOTICE '[PASS] 2.4 Mahasiswa B tidak dapat mengupdate draft Mahasiswa A.';

  -- 2.5 Mahasiswa B DELETE draft Mahasiswa A (0 baris)
  DELETE FROM public.articles WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> 0 THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat menghapus draft Mahasiswa A!'; END IF;
  RAISE NOTICE '[PASS] 2.5 Mahasiswa B tidak dapat menghapus draft Mahasiswa A.';
END $$;


-- ----------------------------------------------------------------------------
-- UJI 3: PENGAJUAN PENDING & PENGUNCIAN STATUS PENDING
-- ----------------------------------------------------------------------------
-- Switch ke Mahasiswa A
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "11111111-1111-1111-1111-111111111111", "email": "mahasiswa_a@student.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_caught BOOLEAN := false;
BEGIN
  -- 3.1 Ajukan ke pending
  UPDATE public.articles 
  SET status = 'pending',
      content = repeat('Konten penelitian mahasiswa A lengkap dan valid di atas 300 karakter ', 12)
  WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  RAISE NOTICE '[PASS] 3.1 Mahasiswa A berhasil mengajukan artikel ke status pending.';

  -- 3.2 Percobaan edit saat pending (ditolak RLS/trigger penguncian)
  v_caught := false;
  BEGIN
    UPDATE public.articles SET title = 'Edit Saat Pending' WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Artikel pending dapat diedit oleh penulis!'; END IF;
  RAISE NOTICE '[PASS] 3.2 Artikel pending terkunci total dari pengeditan penulis.';
END $$;


-- ----------------------------------------------------------------------------
-- UJI 4: VISIBILITAS PUBLIK & PROTEKSI KOLOM SENSITIF (ANON & NON-ADMIN)
-- ----------------------------------------------------------------------------
-- Switch ke Admin Sah
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "33333333-3333-3333-3333-333333333333", "email": "admin_sah@bem.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
BEGIN
  PERFORM public.admin_approve_article('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  RAISE NOTICE '[PASS] 4.1 Admin berhasil menyetujui artikel (status published).';
END $$;

-- Switch ke Anon (Publik)
SET LOCAL ROLE anon;
SET LOCAL "request.jwt.claims" TO '{}';

DO $$
DECLARE
  v_count INT;
  v_title TEXT;
  v_author_name TEXT;
  v_caught BOOLEAN := false;
BEGIN
  -- 4.2 Publik membaca artikel via published_articles (kolom aman)
  SELECT title INTO v_title FROM public.published_articles WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  IF v_title <> 'Draft Riset Mahasiswa A' THEN RAISE EXCEPTION 'GAGAL: Publik tidak dapat membaca published_articles!'; END IF;
  RAISE NOTICE '[PASS] 4.2 Publik berhasil membaca artikel via published_articles.';

  -- 4.3 Profil penulis Mahasiswa A sekarang muncul di author_profiles karena sudah punya artikel published
  SELECT full_name INTO v_author_name FROM public.author_profiles WHERE id = '11111111-1111-1111-1111-111111111111';
  IF v_author_name <> 'Mahasiswa A' THEN RAISE EXCEPTION 'GAGAL: author_profiles tidak menampilkan penulis artikel published!'; END IF;
  RAISE NOTICE '[PASS] 4.3 Profil penulis yang memiliki artikel published muncul di author_profiles tanpa email.';

  -- 4.4 Percobaan anon membaca review_note langsung dari tabel articles ditolak (permission denied)
  v_caught := false;
  BEGIN
    EXECUTE 'SELECT review_note FROM public.articles WHERE id = ''aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa''';
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Anon dapat men-SELECT kolom review_note pada articles!'; END IF;
  RAISE NOTICE '[PASS] 4.4 Anon ditolak saat mencoba men-SELECT kolom review_note pada tabel articles.';
END $$;

-- Switch ke Mahasiswa B (authenticated non-admin)
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "22222222-2222-2222-2222-222222222222", "email": "mahasiswa_b@student.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_caught BOOLEAN := false;
  v_count INT;
BEGIN
  -- 4.5 Mahasiswa B mencoba men-SELECT kolom review_note pada tabel articles (ditolak permission denied)
  v_caught := false;
  BEGIN
    EXECUTE 'SELECT review_note FROM public.articles WHERE id = ''aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa''';
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat men-SELECT review_note pada articles!'; END IF;
  RAISE NOTICE '[PASS] 4.5 Mahasiswa B (authenticated) ditolak saat men-SELECT kolom review_note pada tabel articles.';

  -- 4.6 Mahasiswa B mencari artikel Mahasiswa A di view my_articles (harus 0 baris)
  SELECT COUNT(*) INTO v_count FROM public.my_articles WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  IF v_count <> 0 THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat melihat artikel Mahasiswa A via my_articles!'; END IF;
  RAISE NOTICE '[PASS] 4.6 Mahasiswa B tidak dapat melihat artikel Mahasiswa A melalui my_articles (0 baris).';
END $$;


-- ----------------------------------------------------------------------------
-- UJI 5: PENOLAKAN SELURUH FUNGSI ADMIN UNTUK MAHASISWA DAN ANON (5 FUNGSI)
-- ----------------------------------------------------------------------------
-- A. Uji untuk Mahasiswa B (authenticated non-admin)
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "22222222-2222-2222-2222-222222222222", "email": "mahasiswa_b@student.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_caught BOOLEAN := false;
BEGIN
  -- 1. admin_approve_article ditolak
  v_caught := false;
  BEGIN PERFORM public.admin_approve_article('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'); EXCEPTION WHEN raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat mengeksekusi admin_approve_article!'; END IF;

  -- 2. admin_reject_article ditolak
  v_caught := false;
  BEGIN PERFORM public.admin_reject_article('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Catatan tolak'); EXCEPTION WHEN raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat mengeksekusi admin_reject_article!'; END IF;

  -- 3. admin_approve_revision ditolak
  v_caught := false;
  BEGIN PERFORM public.admin_approve_revision(gen_random_uuid()); EXCEPTION WHEN raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat mengeksekusi admin_approve_revision!'; END IF;

  -- 4. admin_reject_revision ditolak
  v_caught := false;
  BEGIN PERFORM public.admin_reject_revision(gen_random_uuid(), 'Catatan tolak'); EXCEPTION WHEN raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat mengeksekusi admin_reject_revision!'; END IF;

  -- 5. admin_unpublish_article ditolak
  v_caught := false;
  BEGIN PERFORM public.admin_unpublish_article('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'); EXCEPTION WHEN raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat mengeksekusi admin_unpublish_article!'; END IF;

  RAISE NOTICE '[PASS] 5.1 Seluruh 5 fungsi RPC admin ditolak saat dipanggil oleh mahasiswa.';
END $$;

-- B. Uji untuk Anon (role: anon)
SET LOCAL ROLE anon;
SET LOCAL "request.jwt.claims" TO '{}';

DO $$
DECLARE
  v_caught BOOLEAN := false;
BEGIN
  -- 1. admin_approve_article ditolak anon
  v_caught := false;
  BEGIN PERFORM public.admin_approve_article('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'); EXCEPTION WHEN insufficient_privilege OR raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Anon dapat mengeksekusi admin_approve_article!'; END IF;

  -- 2. admin_reject_article ditolak anon
  v_caught := false;
  BEGIN PERFORM public.admin_reject_article('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Catatan tolak'); EXCEPTION WHEN insufficient_privilege OR raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Anon dapat mengeksekusi admin_reject_article!'; END IF;

  -- 3. admin_approve_revision ditolak anon
  v_caught := false;
  BEGIN PERFORM public.admin_approve_revision(gen_random_uuid()); EXCEPTION WHEN insufficient_privilege OR raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Anon dapat mengeksekusi admin_approve_revision!'; END IF;

  -- 4. admin_reject_revision ditolak anon
  v_caught := false;
  BEGIN PERFORM public.admin_reject_revision(gen_random_uuid(), 'Catatan tolak'); EXCEPTION WHEN insufficient_privilege OR raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Anon dapat mengeksekusi admin_reject_revision!'; END IF;

  -- 5. admin_unpublish_article ditolak anon
  v_caught := false;
  BEGIN PERFORM public.admin_unpublish_article('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'); EXCEPTION WHEN insufficient_privilege OR raise_exception THEN v_caught := true; END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Anon dapat mengeksekusi admin_unpublish_article!'; END IF;

  RAISE NOTICE '[PASS] 5.2 Seluruh 5 fungsi RPC admin ditolak saat dipanggil oleh anon.';
END $$;


-- ----------------------------------------------------------------------------
-- UJI 6: ATURAN KEAMANAN REVISI & LARANGAN MANIPULASI
-- ----------------------------------------------------------------------------
-- Switch ke Mahasiswa B
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "22222222-2222-2222-2222-222222222222", "email": "mahasiswa_b@student.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_caught BOOLEAN := false;
BEGIN
  -- 6.1 Mahasiswa B mencoba membuat revisi untuk artikel milik Mahasiswa A (ditolak RLS)
  v_caught := false;
  BEGIN
    INSERT INTO public.article_revisions (article_id, author_id, title, content, status)
    VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '22222222-2222-2222-2222-222222222222', 'Revisi Ilegal Mahasiswa B', repeat('Konten revisi di atas 300 char ', 15), 'draft');
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa B dapat membuat revisi untuk artikel Mahasiswa A!'; END IF;
  RAISE NOTICE '[PASS] 6.1 Mahasiswa B ditolak saat mencoba membuat revisi untuk artikel milik Mahasiswa A.';
END $$;

-- Switch ke Mahasiswa A
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "11111111-1111-1111-1111-111111111111", "email": "mahasiswa_a@student.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_caught BOOLEAN := false;
  v_rev_id UUID := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
BEGIN
  -- 6.2 Mahasiswa A mencoba membuat revisi langsung berstatus approved (ditolak RLS)
  v_caught := false;
  BEGIN
    INSERT INTO public.article_revisions (id, article_id, author_id, title, content, status)
    VALUES (v_rev_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'Revisi Ilegal Approved', repeat('Konten revisi di atas 300 char ', 15), 'approved');
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa A dapat insert revisi berstatus approved!'; END IF;
  RAISE NOTICE '[PASS] 6.2 Pembuatan revisi langsung berstatus approved ditolak RLS.';

  -- 6.3 Mahasiswa A membuat revisi draft yang sah
  INSERT INTO public.article_revisions (id, article_id, author_id, title, content, status)
  VALUES (v_rev_id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'Judul Revisi Sah', repeat('Konten revisi sah di atas 300 char ', 12), 'draft');
  RAISE NOTICE '[PASS] 6.3 Mahasiswa A berhasil membuat draf revisi yang sah.';

  -- 6.4 Mahasiswa A mencoba memodifikasi review_note pada artikel (ditolak trigger)
  v_caught := false;
  BEGIN
    UPDATE public.articles SET review_note = 'Diubah sendiri' WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'GAGAL: Mahasiswa dapat memodifikasi review_note!'; END IF;
  RAISE NOTICE '[PASS] 6.4 Mahasiswa ditolak saat mencoba memodifikasi review_note.';

  -- Ajukan revisi ke pending
  UPDATE public.article_revisions SET status = 'pending' WHERE id = v_rev_id;
END $$;


-- ----------------------------------------------------------------------------
-- UJI 7: ADMIN_UNPUBLISH_ARTICLE MENUTUP OTOMATIS REVISI TERBUKA
-- ----------------------------------------------------------------------------
-- Switch ke Admin Sah
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "33333333-3333-3333-3333-333333333333", "email": "admin_sah@bem.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_art_status TEXT;
  v_rev_status TEXT;
  v_rev_note TEXT;
BEGIN
  -- Unpublish artikel yang sedang memiliki revisi pending
  PERFORM public.admin_unpublish_article('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

  -- Verifikasi status artikel menjadi draft
  SELECT status INTO v_art_status FROM public.articles WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  IF v_art_status <> 'draft' THEN RAISE EXCEPTION 'GAGAL: Status artikel bukan draft setelah di-unpublish!'; END IF;

  -- Verifikasi revisi otomatis ditutup menjadi rejected dengan catatan sistem
  SELECT status, review_note INTO v_rev_status, v_rev_note 
  FROM public.article_revisions WHERE id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  IF v_rev_status <> 'rejected' OR v_rev_note NOT LIKE '%Revisi ditutup otomatis%' THEN
    RAISE EXCEPTION 'GAGAL: Revisi terbuka tidak ditutup otomatis saat artikel di-unpublish!';
  END IF;

  RAISE NOTICE '[PASS] 7.1 admin_unpublish_article berhasil menutup otomatis revisi terbuka dengan catatan sistem.';
END $$;


-- ----------------------------------------------------------------------------
-- UJI 8: PENULIS MEMBACA CATATAN REVIEW VIA MY_ARTICLES & ADMIN MENGHAPUS ARTIKEL
-- ----------------------------------------------------------------------------
-- Switch ke Mahasiswa A
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "11111111-1111-1111-1111-111111111111", "email": "mahasiswa_a@student.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_note TEXT;
  v_title TEXT;
BEGIN
  -- 8.1 Mahasiswa A membaca artikel miliknya via view my_articles
  SELECT title INTO v_title FROM public.my_articles WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  IF v_title IS NULL THEN RAISE EXCEPTION 'GAGAL: Mahasiswa A tidak dapat membaca artikelnya di my_articles!'; END IF;
  RAISE NOTICE '[PASS] 8.1 Penulis berhasil membaca artikel miliknya melalui view my_articles.';

  -- Membaca review_note pada revisi yang ditutup sistem
  SELECT review_note INTO v_note FROM public.article_revisions WHERE id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  IF v_note IS NULL THEN RAISE EXCEPTION 'GAGAL: Penulis tidak dapat membaca review_note revisinya!'; END IF;
  RAISE NOTICE '[PASS] 8.2 Penulis berhasil membaca review_note pada revisi miliknya.';
END $$;

-- Switch ke Admin Sah: Hapus artikel & verifikasi audit log tetap utuh (ON DELETE SET NULL)
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" TO '{"sub": "33333333-3333-3333-3333-333333333333", "email": "admin_sah@bem.stmik.tazkia.ac.id", "role": "authenticated"}';

DO $$
DECLARE
  v_art_count INT;
  v_log_count INT;
  v_null_art_id_count INT;
BEGIN
  -- Admin menghapus artikel
  DELETE FROM public.articles WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  
  -- Artikel harus terhapus
  SELECT COUNT(*) INTO v_art_count FROM public.articles WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  IF v_art_count <> 0 THEN RAISE EXCEPTION 'GAGAL: Artikel tidak terhapus!'; END IF;

  -- Audit log HARUS TETAP ADA (tidak hilang karena cascade)
  SELECT COUNT(*) INTO v_log_count 
  FROM public.article_audit_log 
  WHERE author_id = '11111111-1111-1111-1111-111111111111';
  IF v_log_count = 0 THEN 
    RAISE EXCEPTION 'GAGAL: Audit log ikut terhapus saat artikel dihapus!'; 
  END IF;

  -- article_id pada log harus menjadi NULL (ON DELETE SET NULL) tetapi snapshot judul tetap tersimpan
  SELECT COUNT(*) INTO v_null_art_id_count
  FROM public.article_audit_log
  WHERE author_id = '11111111-1111-1111-1111-111111111111'
    AND article_id IS NULL
    AND article_title = 'Draft Riset Mahasiswa A';
  IF v_null_art_id_count = 0 THEN
    RAISE EXCEPTION 'GAGAL: article_id tidak diset NULL atau snapshot judul artikel hilang!';
  END IF;

  RAISE NOTICE '[PASS] 8.3 Admin berhasil menghapus artikel dan jejak audit log tetap utuh (ON DELETE SET NULL dengan snapshot judul).';
END $$;


-- ----------------------------------------------------------------------------
-- UJI 9: ASERSI URUTAN AKSI AUDIT LOG YANG EKSAK (DETERMINISTIC ASSERTION)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_actual_actions TEXT[];
  v_expected_actions TEXT[] := ARRAY[
    'created_draft',
    'status_pending',
    'status_published',
    'revision_created_draft',
    'revision_pending',
    'revision_rejected',
    'status_draft'
  ];
BEGIN
  -- Ambil seluruh aksi yang dicatat trigger untuk artikel Mahasiswa A secara urut
  SELECT pg_catalog.array_agg(action ORDER BY id ASC) INTO v_actual_actions
  FROM public.article_audit_log
  WHERE author_id = '11111111-1111-1111-1111-111111111111';

  IF v_actual_actions IS DISTINCT FROM v_expected_actions THEN
    RAISE EXCEPTION 'GAGAL: Urutan aksi audit log tidak sesuai! Diharapkan: %, Ditemukan: %', v_expected_actions, v_actual_actions;
  END IF;

  RAISE NOTICE '[PASS] 9.1 Urutan aksi audit log terverifikasi persis: %', pg_catalog.array_to_string(v_actual_actions, ' -> ');
END $$;

RAISE NOTICE '=======================================================';
RAISE NOTICE '>>> SEMUA PENGUJIAN RLS LANGKAH 2 LENGKAP LOLOS (PASS) <<<';
RAISE NOTICE '=======================================================';

ROLLBACK;
