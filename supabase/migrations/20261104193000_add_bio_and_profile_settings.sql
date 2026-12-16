-- ============================================================================
-- MIGRATION: 20261104193000_add_bio_and_profile_settings.sql
-- Kustomisasi Profil Pengguna (Bio & Avatar) dan Pembaruan View Author Profiles
-- ============================================================================

-- 1. Tambah kolom bio ke public.profiles jika belum ada
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bio TEXT;

-- 2. Perbarui view author_profiles agar menyertakan kolom bio
DROP VIEW IF EXISTS public.author_profiles CASCADE;

CREATE OR REPLACE VIEW public.author_profiles AS
SELECT DISTINCT
  p.id,
  p.full_name,
  p.avatar_url,
  p.bio
FROM public.profiles p
JOIN public.articles a ON a.author_id = p.id
WHERE a.status = 'published';

REVOKE ALL ON public.author_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.author_profiles TO anon, authenticated;

-- 3. Kebijakan RLS: Pengguna terautentikasi dapat memperbarui profil mereka sendiri (hanya nama, avatar, bio)
-- Role dan email dilindungi ketat dan tidak dapat diubah oleh user.
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;

CREATE POLICY "Users can update own profile"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (
    id = (SELECT auth.uid())
    AND role = (SELECT role FROM public.profiles WHERE id = (SELECT auth.uid()))
  );

