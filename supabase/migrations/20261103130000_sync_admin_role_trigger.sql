-- ============================================================================
-- MIGRASI: 20261103130000_sync_admin_role_trigger.sql
-- TUJUAN: Menjaga sinkronisasi kolom public.profiles.role saat data di public.admins
--         ditambahkan atau dihapus, sehingga profiles.role tidak pernah basi.
-- SKEMA NYATA:
--   - public.admins: email TEXT PRIMARY KEY, CONSTRAINT check_admin_email_lowercase (email = lower(email))
--   - public.profiles: id UUID, email TEXT, full_name TEXT, avatar_url TEXT, role TEXT, created_at TIMESTAMPTZ
--     (CATATAN: profiles TIDAK memiliki kolom updated_at; role dibatasi CHECK (role IN ('mahasiswa', 'admin')))
-- CATATAN: File migrasi ini HANYA ditulis sesuai permintaan dan TIDAK dijalankan ke database.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.sync_admin_profile_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    BEGIN
        IF TG_OP = 'INSERT' THEN
            -- Sinkronkan role menjadi 'admin' saat email dimasukkan ke public.admins
            -- Menggunakan pg_catalog.lower() dan fully-qualified table karena search_path = ''
            UPDATE public.profiles
            SET role = 'admin'
            WHERE pg_catalog.lower(email) = pg_catalog.lower(NEW.email);

            RETURN NEW;
        ELSIF TG_OP = 'DELETE' THEN
            -- Kembalikan role menjadi 'mahasiswa' saat email dicabut dari public.admins
            -- Sesuai CHECK constraint check_profiles_role ('mahasiswa', 'admin')
            UPDATE public.profiles
            SET role = 'mahasiswa'
            WHERE pg_catalog.lower(email) = pg_catalog.lower(OLD.email);

            RETURN OLD;
        END IF;
    EXCEPTION WHEN OTHERS THEN
        -- Gagal-aman: error sinkronisasi profil tidak boleh menggagalkan transaksi INSERT/DELETE pada admins
        RAISE WARNING '[sync_admin_profile_role] Gagal menyinkronkan profiles.role: % (SQLSTATE: %)', SQLERRM, SQLSTATE;
        IF TG_OP = 'INSERT' THEN
            RETURN NEW;
        ELSE
            RETURN OLD;
        END IF;
    END;

    RETURN NULL;
END;
$$;

-- Cabut akses eksekusi langsung dari publik dan anon (hanya dapat dipicu oleh trigger sistem)
REVOKE ALL ON FUNCTION public.sync_admin_profile_role() FROM PUBLIC, anon;

-- Pasang trigger pada tabel public.admins
DROP TRIGGER IF EXISTS trg_sync_admin_profile_role ON public.admins;
CREATE TRIGGER trg_sync_admin_profile_role
AFTER INSERT OR DELETE ON public.admins
FOR EACH ROW
EXECUTE FUNCTION public.sync_admin_profile_role();
