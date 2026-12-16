-- ============================================================================
-- MIGRATION: 20261209100000_fix_articles_update_rls.sql
-- DESKRIPSI:
--   Memperbaiki error "new row violates row-level security policy for table
--   articles" saat mahasiswa mengedit artikel draft yang sebelumnya pernah
--   dipublikasikan (ditarik kembali) atau ditolak admin (rejected).
--   Penyebab: WITH CHECK pada policy UPDATE mensyaratkan reviewed_by IS NULL
--   dan review_note IS NULL, padahal kolom tersebut masih terisi riwayat
--   moderasi admin sebelumnya.
--   Keamanan tetap terjaga penuh oleh trigger enforce_article_update_rules
--   dan enforce_revision_update_rules yang melarang mahasiswa memalsukan
--   reviewed_by / review_note.
-- ============================================================================

DROP POLICY IF EXISTS "Authors can update own draft or rejected articles" ON public.articles;
CREATE POLICY "Authors can update own draft or rejected articles"
  ON public.articles FOR UPDATE TO authenticated
  USING (
    author_id = (SELECT auth.uid())
    AND status IN ('draft', 'rejected')
  )
  WITH CHECK (
    author_id = (SELECT auth.uid())
    AND status IN ('draft', 'pending')
  );

DROP POLICY IF EXISTS "Authors can update own draft or rejected revisions" ON public.article_revisions;
CREATE POLICY "Authors can update own draft or rejected revisions"
  ON public.article_revisions FOR UPDATE TO authenticated
  USING (
    author_id = (SELECT auth.uid())
    AND status IN ('draft', 'rejected')
  )
  WITH CHECK (
    author_id = (SELECT auth.uid())
    AND status IN ('draft', 'pending')
  );

NOTIFY pgrst, 'reload schema';
