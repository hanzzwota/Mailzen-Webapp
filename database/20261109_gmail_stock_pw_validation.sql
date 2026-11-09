-- MailZen: Gmail stock + Generate Gmail + PW wajib + validasi nomor 08
ALTER TABLE public.system_settings ADD COLUMN IF NOT EXISTS required_gmail_password text NOT NULL DEFAULT 'goldacok';
-- Terapkan pada project Supabase Mailzen yang dipakai oleh supabase-config.js.

CREATE TABLE IF NOT EXISTS public.gmail_stock (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','generated','submitted','rejected')),
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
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
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE public.gmail_stock g
  SET status = 'generated', password = coalesce((SELECT required_gmail_password FROM public.system_settings WHERE id = 1), 'goldacok'), assigned_to = v_uid, generated_at = now()
  FROM picked
  WHERE g.id = picked.id
  RETURNING g.*;
END $$;
GRANT EXECUTE ON FUNCTION public.generate_gmails(integer) TO authenticated;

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
GRANT EXECUTE ON FUNCTION public.admin_update_settings(jsonb) TO authenticated;
