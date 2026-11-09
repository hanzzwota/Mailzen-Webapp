-- =====================================================================
-- MailZen — Supabase schema (tables, RLS, functions/RPC, realtime)
-- =====================================================================

-- ---------- Enums ----------
CREATE TYPE public.app_role AS ENUM ('admin', 'user');
CREATE TYPE public.review_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE public.tx_type AS ENUM ('reward', 'withdraw_hold', 'withdraw_refund', 'adjustment');

-- ---------- profiles ----------
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  full_name text NOT NULL DEFAULT '',
  avatar_url text,
  wallet_provider text NOT NULL DEFAULT '' CHECK (char_length(wallet_provider) <= 30),
  wallet_number text NOT NULL DEFAULT '' CHECK (char_length(wallet_number) <= 30),
  wallet_owner text NOT NULL DEFAULT '' CHECK (char_length(wallet_owner) <= 80),
  balance bigint NOT NULL DEFAULT 0 CHECK (balance >= 0),
  is_blocked boolean NOT NULL DEFAULT false,
  password_changed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX profiles_email_idx ON public.profiles (lower(email));
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (full_name, avatar_url, wallet_provider, wallet_number, wallet_owner, password_changed_at) ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- ---------- user_roles ----------
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(auth.uid(), 'admin')
$$;

-- ---------- system_settings (single row, shared by admin & user) ----------
CREATE TABLE public.system_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  reward_rate integer NOT NULL DEFAULT 2000 CHECK (reward_rate >= 0),
  captcha_rate integer NOT NULL DEFAULT 0 CHECK (captcha_rate >= 0),
  captcha_enabled boolean NOT NULL DEFAULT false,
  min_withdrawal integer NOT NULL DEFAULT 25000 CHECK (min_withdrawal >= 0),
  withdrawal_fee integer NOT NULL DEFAULT 1000 CHECK (withdrawal_fee >= 0),
  daily_limit integer NOT NULL DEFAULT 10 CHECK (daily_limit >= 0),
  batch_limit integer NOT NULL DEFAULT 50 CHECK (batch_limit >= 1),
  deposit_open boolean NOT NULL DEFAULT true,
  withdraw_open boolean NOT NULL DEFAULT true,
  deposit_closed_reason text NOT NULL DEFAULT '',
  rules_text text NOT NULL DEFAULT '',
  whatsapp_support text NOT NULL DEFAULT '',
  telegram_support text NOT NULL DEFAULT '',
  wa_channel_url text NOT NULL DEFAULT '',
  review_estimate text NOT NULL DEFAULT 'Estimasi pengecekan 24–30 jam.',
  required_gmail_password text NOT NULL DEFAULT 'goldacok',
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.system_settings (id, rules_text) VALUES (1,
'1. Hanya ajukan email milik kamu sendiri atau yang kamu berwenang ajukan.
2. Satu email per baris, tanpa spasi tambahan.
3. Jangan mengirim kata sandi email apa pun.
4. Keputusan pemeriksaan admin bersifat final.');
GRANT SELECT ON public.system_settings TO authenticated;
GRANT ALL ON public.system_settings TO service_role;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

-- ---------- announcements ----------
CREATE TABLE public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.announcements (title, body, sort_order) VALUES
 ('Selamat datang di MailZen','Ajukan verifikasi email kamu melalui menu Stor. Setiap pengajuan diperiksa admin sebelum reward diberikan.',0),
 ('Periksa status pengajuan','Pantau setiap pengajuan melalui menu Riwayat. Status akan diperbarui setelah proses pemeriksaan selesai.',1);
GRANT SELECT ON public.announcements TO authenticated;
GRANT ALL ON public.announcements TO service_role;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;

-- ---------- email_submissions (one row per email, grouped by trx_code) ----------
CREATE TABLE public.email_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trx_code text NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  email text NOT NULL CHECK (email ~* '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$'),
  route text NOT NULL DEFAULT 'PW' CHECK (route IN ('PW','CAPTCHA')),
  rate integer NOT NULL CHECK (rate >= 0),
  status public.review_status NOT NULL DEFAULT 'pending',
  reject_reason text,
  reward integer NOT NULL DEFAULT 0,
  processed_by uuid,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_submissions_user_idx ON public.email_submissions (user_id, created_at DESC);
CREATE INDEX email_submissions_status_idx ON public.email_submissions (status, created_at DESC);
CREATE INDEX email_submissions_trx_idx ON public.email_submissions (trx_code);
-- an email cannot be active (pending/approved) twice
CREATE UNIQUE INDEX email_submissions_active_email_uniq ON public.email_submissions (lower(email)) WHERE status <> 'rejected';
GRANT SELECT ON public.email_submissions TO authenticated;
GRANT ALL ON public.email_submissions TO service_role;
ALTER TABLE public.email_submissions ENABLE ROW LEVEL SECURITY;

-- ---------- withdrawals ----------
CREATE TABLE public.withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trx_code text NOT NULL UNIQUE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  wallet_provider text NOT NULL,
  wallet_number text NOT NULL,
  wallet_owner text NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  fee integer NOT NULL CHECK (fee >= 0),
  net_amount integer NOT NULL CHECK (net_amount > 0),
  status public.review_status NOT NULL DEFAULT 'pending',
  balance_reserved boolean NOT NULL DEFAULT true,
  refunded boolean NOT NULL DEFAULT false,
  reject_reason text,
  processed_by uuid,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX withdrawals_user_idx ON public.withdrawals (user_id, created_at DESC);
CREATE INDEX withdrawals_status_idx ON public.withdrawals (status, created_at DESC);
GRANT SELECT ON public.withdrawals TO authenticated;
GRANT ALL ON public.withdrawals TO service_role;
ALTER TABLE public.withdrawals ENABLE ROW LEVEL SECURITY;

-- ---------- transactions (ledger: every balance change) ----------
CREATE TABLE public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  type public.tx_type NOT NULL,
  amount bigint NOT NULL,
  balance_after bigint NOT NULL,
  ref_id uuid,
  note text NOT NULL DEFAULT '',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX transactions_user_idx ON public.transactions (user_id, created_at DESC);
-- prevent double refund / double reward at DB level
CREATE UNIQUE INDEX transactions_once_per_ref ON public.transactions (type, ref_id) WHERE type IN ('reward','withdraw_hold','withdraw_refund');
GRANT SELECT ON public.transactions TO authenticated;
GRANT ALL ON public.transactions TO service_role;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

-- ---------- admin_audit_logs ----------
CREATE TABLE public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid,
  action text NOT NULL,
  target_type text NOT NULL DEFAULT '',
  target_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_audit_logs_created_idx ON public.admin_audit_logs (created_at DESC);
GRANT SELECT ON public.admin_audit_logs TO authenticated;
GRANT ALL ON public.admin_audit_logs TO service_role;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

-- ---------- RLS policies ----------
CREATE POLICY "own profile read" ON public.profiles FOR SELECT TO authenticated USING (id = auth.uid() OR public.is_admin());
CREATE POLICY "own profile update" ON public.profiles FOR UPDATE TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());
CREATE POLICY "own roles read" ON public.user_roles FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "settings read" ON public.system_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY "announcements read" ON public.announcements FOR SELECT TO authenticated USING (is_active OR public.is_admin());
CREATE POLICY "own submissions read" ON public.email_submissions FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "own withdrawals read" ON public.withdrawals FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "own transactions read" ON public.transactions FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "audit admin read" ON public.admin_audit_logs FOR SELECT TO authenticated USING (public.is_admin());

-- ---------- helpers ----------
CREATE OR REPLACE FUNCTION public.wib_today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date
$$;

CREATE OR REPLACE FUNCTION public.new_trx_code(prefix text) RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT prefix || '-' || to_char(now() AT TIME ZONE 'Asia/Jakarta','YYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text),1,6))
$$;

CREATE OR REPLACE FUNCTION public.assert_admin() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(),'admin') THEN
    RAISE EXCEPTION 'Akses ditolak: khusus admin' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.log_admin(p_action text, p_type text, p_target text, p_details jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, details)
  VALUES (auth.uid(), p_action, p_type, p_target, coalesce(p_details,'{}'::jsonb))
$$;

-- applies a ledger entry atomically (caller must already hold row lock or rely on this lock)
CREATE OR REPLACE FUNCTION public.apply_balance(p_user uuid, p_amount bigint, p_type public.tx_type, p_ref uuid, p_note text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_new bigint;
BEGIN
  UPDATE public.profiles SET balance = balance + p_amount, updated_at = now()
   WHERE id = p_user RETURNING balance INTO v_new;
  IF v_new IS NULL THEN RAISE EXCEPTION 'User tidak ditemukan'; END IF;
  IF v_new < 0 THEN RAISE EXCEPTION 'Saldo tidak mencukupi'; END IF;
  INSERT INTO public.transactions (user_id, type, amount, balance_after, ref_id, note, created_by)
  VALUES (p_user, p_type, p_amount, v_new, p_ref, coalesce(p_note,''), auth.uid());
  RETURN v_new;
END $$;
REVOKE ALL ON FUNCTION public.apply_balance(uuid,bigint,public.tx_type,uuid,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.log_admin(text,text,text,jsonb) FROM PUBLIC, anon, authenticated;

-- ---------- signup trigger ----------
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (NEW.id, coalesce(NEW.email,''), left(coalesce(NEW.raw_user_meta_data->>'full_name',''),80))
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'user') ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ---------- LEADERBOARD RPC ----------
CREATE OR REPLACE FUNCTION public.get_leaderboard(p_period text DEFAULT 'weekly')
RETURNS TABLE(id uuid, username text, avatar_url text, approved bigint, balance bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH bounds AS (
    SELECT CASE lower(coalesce(p_period, 'weekly'))
      WHEN 'monthly' THEN (date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')
      WHEN 'all' THEN NULL::timestamptz
      ELSE (date_trunc('week', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')
    END AS since_at
  ), totals AS (
    SELECT p.id,
           coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)) AS display_name,
           p.email,
           p.avatar_url,
           count(s.id)::bigint AS approved_count,
           coalesce(sum(s.reward), 0)::bigint AS total_balance
    FROM public.profiles p
    LEFT JOIN public.email_submissions s
      ON s.user_id = p.id
     AND s.status = 'approved'
     AND ((SELECT since_at FROM bounds) IS NULL OR s.created_at >= (SELECT since_at FROM bounds))
    GROUP BY p.id, p.full_name, p.email, p.avatar_url
  )
  SELECT t.id, '@' || lower(regexp_replace(coalesce(nullif(split_part(t.email, '@', 1), ''), t.display_name), '[^a-zA-Z0-9._-]+', '', 'g')), t.avatar_url, t.approved_count, t.total_balance
  FROM totals t
  WHERE t.approved_count >= 10
  ORDER BY t.approved_count DESC, t.total_balance DESC, t.id;
$$;
GRANT EXECUTE ON FUNCTION public.get_leaderboard(text) TO authenticated;

-- ---------- USER RPC ----------
CREATE OR REPLACE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.has_role(auth.uid(),'admin') THEN 'admin' WHEN auth.uid() IS NULL THEN 'anon' ELSE 'user' END
$$;

CREATE OR REPLACE FUNCTION public.submit_emails(p_emails text[], p_route text DEFAULT 'PW')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.system_settings;
  p public.profiles;
  v_clean text[];
  v_used int;
  v_rate int;
  v_trx text;
  v_dupes text[];
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Silakan login terlebih dahulu'; END IF;
  SELECT * INTO p FROM public.profiles WHERE id = v_uid FOR UPDATE; -- serialize per user
  IF p.is_blocked THEN RAISE EXCEPTION 'Akun kamu diblokir admin'; END IF;
  SELECT * INTO s FROM public.system_settings WHERE id = 1;
  IF NOT s.deposit_open THEN RAISE EXCEPTION 'Layanan setor sedang ditutup'; END IF;
  p_route := upper(coalesce(p_route,'PW'));
  IF p_route NOT IN ('PW','CAPTCHA') THEN RAISE EXCEPTION 'Jalur tidak valid'; END IF;
  IF p_route = 'CAPTCHA' AND NOT s.captcha_enabled THEN RAISE EXCEPTION 'Jalur CAPTCHA sedang dinonaktifkan'; END IF;
  v_rate := CASE WHEN p_route = 'CAPTCHA' THEN s.captcha_rate ELSE s.reward_rate END;

  SELECT array_agg(DISTINCT e) INTO v_clean
    FROM (SELECT lower(trim(x)) e FROM unnest(p_emails) x) t WHERE e <> '';
  IF v_clean IS NULL OR array_length(v_clean,1) = 0 THEN RAISE EXCEPTION 'Daftar email kosong'; END IF;
  IF array_length(v_clean,1) > s.batch_limit THEN
    RAISE EXCEPTION 'Maksimal % email per pengajuan', s.batch_limit; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_clean) e WHERE e !~* '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$') THEN
    RAISE EXCEPTION 'Ada format email yang tidak valid'; END IF;

  SELECT count(*) INTO v_used FROM public.email_submissions
   WHERE user_id = v_uid AND (created_at AT TIME ZONE 'Asia/Jakarta')::date = public.wib_today();
  IF s.daily_limit > 0 AND v_used + array_length(v_clean,1) > s.daily_limit THEN
    RAISE EXCEPTION 'Limit harian terlampaui. Sisa hari ini: %', greatest(s.daily_limit - v_used, 0); END IF;

  SELECT array_agg(lower(email)) INTO v_dupes FROM public.email_submissions
   WHERE status <> 'rejected' AND lower(email) = ANY(v_clean);
  IF v_dupes IS NOT NULL THEN
    RAISE EXCEPTION 'Email sudah pernah diajukan: %', array_to_string(v_dupes, ', '); END IF;

  v_trx := public.new_trx_code('TRX');
  INSERT INTO public.email_submissions (trx_code, user_id, email, route, rate)
  SELECT v_trx, v_uid, e, p_route, v_rate FROM unnest(v_clean) e;
  RETURN jsonb_build_object('trx_code', v_trx, 'count', array_length(v_clean,1), 'rate', v_rate);
END $$;

CREATE OR REPLACE FUNCTION public.request_withdrawal(p_amount integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.system_settings;
  p public.profiles;
  w public.withdrawals;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Silakan login terlebih dahulu'; END IF;
  SELECT * INTO p FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF p.is_blocked THEN RAISE EXCEPTION 'Akun kamu diblokir admin'; END IF;
  SELECT * INTO s FROM public.system_settings WHERE id = 1;
  IF NOT s.withdraw_open THEN RAISE EXCEPTION 'Layanan penarikan sedang ditutup'; END IF;
  IF p_amount IS NULL OR p_amount < s.min_withdrawal THEN RAISE EXCEPTION 'Minimal penarikan Rp %', s.min_withdrawal; END IF;
  IF p_amount <= s.withdrawal_fee THEN RAISE EXCEPTION 'Nominal harus lebih besar dari biaya admin'; END IF;
  IF p.wallet_provider = '' OR p.wallet_number = '' OR p.wallet_owner = '' THEN
    RAISE EXCEPTION 'Lengkapi data e-wallet di profil terlebih dahulu'; END IF;
  IF p.balance < p_amount THEN RAISE EXCEPTION 'Saldo tidak mencukupi'; END IF;
  IF EXISTS (SELECT 1 FROM public.withdrawals WHERE user_id = v_uid AND status = 'pending') THEN
    RAISE EXCEPTION 'Masih ada penarikan yang menunggu diproses'; END IF;

  INSERT INTO public.withdrawals (trx_code, user_id, wallet_provider, wallet_number, wallet_owner, amount, fee, net_amount)
  VALUES (public.new_trx_code('WD'), v_uid, p.wallet_provider, p.wallet_number, p.wallet_owner, p_amount, s.withdrawal_fee, p_amount - s.withdrawal_fee)
  RETURNING * INTO w;
  PERFORM public.apply_balance(v_uid, -p_amount, 'withdraw_hold', w.id, 'Reservasi saldo ' || w.trx_code);
  RETURN to_jsonb(w);
END $$;

-- ---------- ADMIN RPC ----------
CREATE OR REPLACE FUNCTION public.admin_approve_submission(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.email_submissions;
BEGIN
  PERFORM public.assert_admin();
  SELECT * INTO r FROM public.email_submissions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Setoran tidak ditemukan'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'Setoran sudah diproses (%)', r.status; END IF;
  UPDATE public.email_submissions SET status='approved', reward=r.rate, processed_by=auth.uid(), processed_at=now(), reject_reason=NULL
   WHERE id = p_id;
  IF r.user_id IS NOT NULL AND r.rate > 0 THEN
    PERFORM public.apply_balance(r.user_id, r.rate, 'reward', r.id, 'Reward ' || r.email);
  END IF;
  PERFORM public.log_admin('approve_submission','email_submission',p_id::text, jsonb_build_object('email',r.email,'reward',r.rate));
  RETURN jsonb_build_object('id',p_id,'status','approved','reward',r.rate);
END $$;

CREATE OR REPLACE FUNCTION public.admin_reject_submission(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.email_submissions;
BEGIN
  PERFORM public.assert_admin();
  IF coalesce(trim(p_reason),'') = '' THEN RAISE EXCEPTION 'Alasan penolakan wajib diisi'; END IF;
  SELECT * INTO r FROM public.email_submissions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Setoran tidak ditemukan'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'Setoran sudah diproses (%)', r.status; END IF;
  UPDATE public.email_submissions SET status='rejected', reward=0, reject_reason=left(trim(p_reason),300), processed_by=auth.uid(), processed_at=now()
   WHERE id = p_id;
  PERFORM public.log_admin('reject_submission','email_submission',p_id::text, jsonb_build_object('email',r.email,'reason',p_reason));
  RETURN jsonb_build_object('id',p_id,'status','rejected');
END $$;

CREATE OR REPLACE FUNCTION public.admin_approve_withdrawal(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w public.withdrawals;
BEGIN
  PERFORM public.assert_admin();
  SELECT * INTO w FROM public.withdrawals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Penarikan tidak ditemukan'; END IF;
  IF w.status <> 'pending' THEN RAISE EXCEPTION 'Penarikan sudah diproses (%)', w.status; END IF;
  IF NOT w.balance_reserved OR NOT EXISTS (SELECT 1 FROM public.transactions WHERE type='withdraw_hold' AND ref_id = w.id) THEN
    RAISE EXCEPTION 'Saldo penarikan belum direservasi'; END IF;
  UPDATE public.withdrawals SET status='approved', processed_by=auth.uid(), processed_at=now() WHERE id = p_id;
  PERFORM public.log_admin('approve_withdrawal','withdrawal',p_id::text, jsonb_build_object('amount',w.amount,'net',w.net_amount));
  RETURN jsonb_build_object('id',p_id,'status','approved');
END $$;

CREATE OR REPLACE FUNCTION public.admin_reject_withdrawal(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w public.withdrawals;
BEGIN
  PERFORM public.assert_admin();
  IF coalesce(trim(p_reason),'') = '' THEN RAISE EXCEPTION 'Alasan penolakan wajib diisi'; END IF;
  SELECT * INTO w FROM public.withdrawals WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Penarikan tidak ditemukan'; END IF;
  IF w.status <> 'pending' THEN RAISE EXCEPTION 'Penarikan sudah diproses (%)', w.status; END IF;
  UPDATE public.withdrawals SET status='rejected', reject_reason=left(trim(p_reason),300), processed_by=auth.uid(), processed_at=now(),
         refunded = (balance_reserved AND user_id IS NOT NULL)
   WHERE id = p_id;
  IF w.balance_reserved AND NOT w.refunded AND w.user_id IS NOT NULL THEN
    PERFORM public.apply_balance(w.user_id, w.amount, 'withdraw_refund', w.id, 'Refund ' || w.trx_code);
  END IF;
  PERFORM public.log_admin('reject_withdrawal','withdrawal',p_id::text, jsonb_build_object('amount',w.amount,'reason',p_reason,'refunded',w.balance_reserved));
  RETURN jsonb_build_object('id',p_id,'status','rejected','refunded',w.balance_reserved);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_blocked(p_user uuid, p_blocked boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_admin();
  IF p_user = auth.uid() THEN RAISE EXCEPTION 'Tidak bisa memblokir akun sendiri'; END IF;
  UPDATE public.profiles SET is_blocked = p_blocked, updated_at = now() WHERE id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'User tidak ditemukan'; END IF;
  PERFORM public.log_admin(CASE WHEN p_blocked THEN 'block_user' ELSE 'unblock_user' END,'profile',p_user::text,'{}');
END $$;

CREATE OR REPLACE FUNCTION public.admin_adjust_balance(p_user uuid, p_amount bigint, p_note text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_new bigint;
BEGIN
  PERFORM public.assert_admin();
  IF p_amount IS NULL OR p_amount = 0 THEN RAISE EXCEPTION 'Nominal koreksi tidak boleh 0'; END IF;
  IF coalesce(trim(p_note),'') = '' THEN RAISE EXCEPTION 'Catatan koreksi wajib diisi'; END IF;
  PERFORM 1 FROM public.profiles WHERE id = p_user FOR UPDATE;
  v_new := public.apply_balance(p_user, p_amount, 'adjustment', NULL, 'Koreksi admin: ' || trim(p_note));
  PERFORM public.log_admin('adjust_balance','profile',p_user::text, jsonb_build_object('amount',p_amount,'note',p_note,'balance_after',v_new));
  RETURN v_new;
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_user(p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE v_email text;
BEGIN
  PERFORM public.assert_admin();
  IF p_user = auth.uid() THEN RAISE EXCEPTION 'Tidak bisa menghapus akun sendiri'; END IF;
  IF public.has_role(p_user,'admin') THEN RAISE EXCEPTION 'Akun admin tidak bisa dihapus dari panel'; END IF;
  IF EXISTS (SELECT 1 FROM public.withdrawals WHERE user_id = p_user AND status = 'pending') THEN
    RAISE EXCEPTION 'Selesaikan penarikan pending user ini terlebih dahulu'; END IF;
  SELECT email INTO v_email FROM public.profiles WHERE id = p_user;
  IF v_email IS NULL THEN RAISE EXCEPTION 'User tidak ditemukan'; END IF;
  PERFORM public.log_admin('delete_user','profile',p_user::text, jsonb_build_object('email',v_email));
  -- history rows keep user_id = NULL (ON DELETE SET NULL) for financial audit
  DELETE FROM auth.users WHERE id = p_user;
END $$;

CREATE OR REPLACE FUNCTION public.admin_log_password_reset(p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_admin();
  PERFORM public.log_admin('send_password_reset','profile',p_user::text,'{}');
END $$;

CREATE OR REPLACE FUNCTION public.admin_update_settings(p jsonb)
RETURNS public.system_settings LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.system_settings; old public.system_settings;
BEGIN
  PERFORM public.assert_admin();
  SELECT * INTO old FROM public.system_settings WHERE id = 1 FOR UPDATE;
  UPDATE public.system_settings SET
    reward_rate = coalesce((p->>'reward_rate')::int, reward_rate),
    captcha_rate = coalesce((p->>'captcha_rate')::int, captcha_rate),
    captcha_enabled = coalesce((p->>'captcha_enabled')::boolean, captcha_enabled),
    min_withdrawal = coalesce((p->>'min_withdrawal')::int, min_withdrawal),
    withdrawal_fee = coalesce((p->>'withdrawal_fee')::int, withdrawal_fee),
    daily_limit = coalesce((p->>'daily_limit')::int, daily_limit),
    batch_limit = coalesce((p->>'batch_limit')::int, batch_limit),
    deposit_open = coalesce((p->>'deposit_open')::boolean, deposit_open),
    withdraw_open = coalesce((p->>'withdraw_open')::boolean, withdraw_open),
    deposit_closed_reason = coalesce(left(p->>'deposit_closed_reason',300), deposit_closed_reason),
    rules_text = coalesce(left(p->>'rules_text',3000), rules_text),
    whatsapp_support = coalesce(left(p->>'whatsapp_support',60), whatsapp_support),
    telegram_support = coalesce(left(p->>'telegram_support',60), telegram_support),
    wa_channel_url = coalesce(left(p->>'wa_channel_url',300), wa_channel_url),
    review_estimate = coalesce(left(p->>'review_estimate',120), review_estimate),
    required_gmail_password = coalesce(nullif(left(p->>'required_gmail_password',120), ''), required_gmail_password),
    updated_at = now(), updated_by = auth.uid()
  WHERE id = 1 RETURNING * INTO r;
  PERFORM public.log_admin('update_settings','system_settings','1', jsonb_build_object('before',to_jsonb(old),'changes',p));
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_announcements(p_items jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_admin();
  IF jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'Format pengumuman tidak valid'; END IF;
  DELETE FROM public.announcements WHERE true;
  INSERT INTO public.announcements (title, body, is_active, sort_order)
  SELECT left(trim(x->>'title'),120), left(trim(x->>'body'),1000), coalesce((x->>'is_active')::boolean,true), (ord - 1)::int
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(x, ord)
   WHERE coalesce(trim(x->>'title'),'') <> '' AND coalesce(trim(x->>'body'),'') <> '';
  PERFORM public.log_admin('save_announcements','announcements',NULL, jsonb_build_object('count', jsonb_array_length(p_items)));
END $$;

CREATE OR REPLACE FUNCTION public.admin_dashboard_stats()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.assert_admin();
  RETURN jsonb_build_object(
    'total_users', (SELECT count(*) FROM public.profiles),
    'blocked_users', (SELECT count(*) FROM public.profiles WHERE is_blocked),
    'total_submissions', (SELECT count(*) FROM public.email_submissions),
    'pending_submissions', (SELECT count(*) FROM public.email_submissions WHERE status='pending'),
    'approved_submissions', (SELECT count(*) FROM public.email_submissions WHERE status='approved'),
    'rejected_submissions', (SELECT count(*) FROM public.email_submissions WHERE status='rejected'),
    'total_balance', (SELECT coalesce(sum(balance),0) FROM public.profiles),
    'total_rewards', (SELECT coalesce(sum(reward),0) FROM public.email_submissions WHERE status='approved'),
    'withdrawn_total', (SELECT coalesce(sum(amount),0) FROM public.withdrawals WHERE status='approved'),
    'pending_withdrawals', (SELECT count(*) FROM public.withdrawals WHERE status='pending'),
    'pending_withdrawal_amount', (SELECT coalesce(sum(amount),0) FROM public.withdrawals WHERE status='pending'),
    'today_submissions', (SELECT count(*) FROM public.email_submissions WHERE (created_at AT TIME ZONE 'Asia/Jakarta')::date = public.wib_today())
  );
END $$;

-- function grants: only authenticated may call RPCs (each validates role itself)
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role), public.is_admin(), public.get_my_role(),
  public.submit_emails(text[], text), public.request_withdrawal(integer),
  public.admin_approve_submission(uuid), public.admin_reject_submission(uuid, text),
  public.admin_approve_withdrawal(uuid), public.admin_reject_withdrawal(uuid, text),
  public.admin_set_blocked(uuid, boolean), public.admin_adjust_balance(uuid, bigint, text),
  public.admin_delete_user(uuid), public.admin_log_password_reset(uuid),
  public.admin_update_settings(jsonb), public.admin_save_announcements(jsonb),
  public.admin_dashboard_stats(), public.wib_today()
TO authenticated;

-- ---------- Realtime ----------
ALTER PUBLICATION supabase_realtime ADD TABLE public.system_settings, public.announcements,
  public.email_submissions, public.withdrawals, public.profiles;

-- ---------- Storage: avatars (bucket PRIVAT "avatars", maks 2MB; buat bucket lewat dashboard/CLI) ----------
CREATE POLICY "avatar upload own folder" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "avatar update own folder" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "avatar delete own folder" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "avatar read own folder" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'avatars' AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin()));


-- ---------- Gmail stock + Generate Gmail + PW wajib ----------
-- MailZen: Gmail stock + Generate Gmail + PW wajib + validasi nomor 08
-- Terapkan pada project Supabase Mailzen yang dipakai oleh supabase-config.js.

CREATE TABLE IF NOT EXISTS public.gmail_stock (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','generated','submitted','rejected')),
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_released_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  generated_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gmail_stock_email_format CHECK (email ~* '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS gmail_stock_email_uniq ON public.gmail_stock (lower(email));
CREATE INDEX IF NOT EXISTS gmail_stock_status_idx ON public.gmail_stock (status, created_at);
GRANT SELECT ON public.gmail_stock TO authenticated;
GRANT ALL ON public.gmail_stock TO service_role;
ALTER TABLE public.gmail_stock ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin gmail stock read" ON public.gmail_stock;
CREATE POLICY "admin gmail stock read" ON public.gmail_stock FOR SELECT TO authenticated
  USING (public.is_admin() OR assigned_to = auth.uid());

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_wallet_number_format;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_wallet_number_format CHECK (wallet_number = '' OR wallet_number ~ '^08[0-9]+$');

CREATE OR REPLACE FUNCTION public.generate_gmails(p_limit integer DEFAULT 1)
RETURNS SETOF public.gmail_stock LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Silakan login terlebih dahulu'; END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN RAISE EXCEPTION 'Jumlah Generate Gmail harus 1 sampai 50'; END IF;
  RETURN QUERY
  WITH picked AS (
    SELECT id FROM public.gmail_stock
    WHERE status = 'available'
      AND (last_released_to IS NULL OR last_released_to <> v_uid)
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE public.gmail_stock g
  SET status = 'generated', password = coalesce((SELECT required_gmail_password FROM public.system_settings WHERE id = 1), 'goldacok'), assigned_to = v_uid, generated_at = now(), submitted_at = NULL
  FROM picked
  WHERE g.id = picked.id
  RETURNING g.*;
END $$;
GRANT EXECUTE ON FUNCTION public.generate_gmails(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.release_generated_gmail(p_stock_id uuid)
RETURNS public.gmail_stock LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid(); v_submission public.email_submissions; r public.gmail_stock;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Silakan login terlebih dahulu'; END IF;
  SELECT s.* INTO v_submission FROM public.email_submissions s JOIN public.gmail_stock g ON g.id = p_stock_id AND lower(s.email) = lower(g.email) WHERE s.user_id = v_uid ORDER BY s.created_at DESC LIMIT 1;
  UPDATE public.gmail_stock AS g
  SET status = CASE WHEN g.status = 'generated' THEN 'available' WHEN v_submission.status = 'rejected' AND lower(coalesce(v_submission.reject_reason, '')) LIKE '%unregist%' THEN 'available' WHEN v_submission.status = 'rejected' THEN 'rejected' ELSE g.status END,
      password = CASE WHEN g.status = 'generated' OR (v_submission.status = 'rejected' AND lower(coalesce(v_submission.reject_reason, '')) LIKE '%unregist%') THEN '' ELSE g.password END,
      assigned_to = NULL,
      generated_at = CASE WHEN g.status = 'generated' OR (v_submission.status = 'rejected' AND lower(coalesce(v_submission.reject_reason, '')) LIKE '%unregist%') THEN NULL ELSE g.generated_at END,
      submitted_at = g.submitted_at, last_released_to = v_uid
  WHERE g.id = p_stock_id AND g.assigned_to = v_uid
  RETURNING g.* INTO r;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gmail tidak ditemukan atau bukan milik akun ini'; END IF;
  RETURN r;
END $$;
GRANT EXECUTE ON FUNCTION public.release_generated_gmail(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_add_gmail_stock(p_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_count integer;
BEGIN
  PERFORM public.assert_admin();
  IF jsonb_typeof(p_rows) <> 'array' THEN RAISE EXCEPTION 'Format stok Gmail tidak valid'; END IF;
  INSERT INTO public.gmail_stock (email)
  SELECT lower(trim(x->>'email'))
  FROM jsonb_array_elements(p_rows) x
  WHERE trim(x->>'email') <> ''
  ON CONFLICT (lower(email)) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;
GRANT EXECUTE ON FUNCTION public.admin_add_gmail_stock(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_emails(p_emails text[], p_route text DEFAULT 'PW')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid(); s public.system_settings; p public.profiles;
  v_clean text[]; v_used int; v_rate int; v_trx text; v_dupes text[];
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Silakan login terlebih dahulu'; END IF;
  SELECT * INTO p FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF p.is_blocked THEN RAISE EXCEPTION 'Akun kamu diblokir admin'; END IF;
  SELECT * INTO s FROM public.system_settings WHERE id = 1;
  IF NOT s.deposit_open THEN RAISE EXCEPTION 'Layanan setor sedang ditutup'; END IF;
  p_route := upper(coalesce(p_route,'PW'));
  IF p_route <> 'PW' THEN RAISE EXCEPTION 'Saat ini setoran hanya menerima JALUR PW'; END IF;
  v_rate := s.reward_rate;
  SELECT array_agg(DISTINCT lower(trim(x))) INTO v_clean FROM unnest(p_emails) x WHERE trim(x) <> '';
  IF v_clean IS NULL OR array_length(v_clean,1) = 0 THEN RAISE EXCEPTION 'Daftar email kosong'; END IF;
  IF array_length(v_clean,1) > s.batch_limit THEN RAISE EXCEPTION 'Maksimal % email per pengajuan', s.batch_limit; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_clean) e WHERE e !~* '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$') THEN RAISE EXCEPTION 'Ada format email yang tidak valid'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_clean) e WHERE NOT EXISTS (
    SELECT 1 FROM public.gmail_stock g WHERE g.email = e AND g.assigned_to = v_uid AND g.status = 'generated'
  )) THEN RAISE EXCEPTION 'Gmail setoran wajib sama persis dengan Gmail hasil Generate Gmail'; END IF;
  SELECT count(*) INTO v_used FROM public.email_submissions WHERE user_id = v_uid AND (created_at AT TIME ZONE 'Asia/Jakarta')::date = public.wib_today();
  IF s.daily_limit > 0 AND v_used + array_length(v_clean,1) > s.daily_limit THEN RAISE EXCEPTION 'Limit harian terlampaui. Sisa hari ini: %', greatest(s.daily_limit - v_used, 0); END IF;
  SELECT array_agg(lower(email)) INTO v_dupes FROM public.email_submissions WHERE status <> 'rejected' AND lower(email) = ANY(v_clean);
  IF v_dupes IS NOT NULL THEN RAISE EXCEPTION 'Email sudah pernah diajukan: %', array_to_string(v_dupes, ', '); END IF;
  v_trx := public.new_trx_code('TRX');
  INSERT INTO public.email_submissions (trx_code, user_id, email, route, rate) SELECT v_trx, v_uid, e, 'PW', v_rate FROM unnest(v_clean) e;
  UPDATE public.gmail_stock SET status = 'submitted', submitted_at = now() WHERE assigned_to = v_uid AND email = ANY(v_clean) AND status = 'generated';
  RETURN jsonb_build_object('trx_code', v_trx, 'count', array_length(v_clean,1), 'rate', v_rate);
END $$;
