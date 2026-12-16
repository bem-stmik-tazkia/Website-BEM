-- =========================================================================
-- MIGRATION: Pengerasan Anti-Kecurangan & Transparansi Data Views & Likes
-- Menjamin views dan likes 100% IMMUTABLE (TIDAK BISA DIUBAH ADMIN)
-- =========================================================================

-- 1. Hardening RPC record_berita_view (SET LOCAL CONFIG SEBAGAI PENANDA SISTEM)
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

  -- KUNCI ANTI-CHEAT: Cooldown dipaksa minimal 12 jam (caller tidak bisa bypass dengan 0)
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

-- 2. Hardening RPC toggle_berita_like (SET LOCAL CONFIG SEBAGAI PENANDA SISTEM)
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

-- 3. TRIGGER ANTI-MANIPULASI / TRANSPARANSI DATA ADMIN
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
