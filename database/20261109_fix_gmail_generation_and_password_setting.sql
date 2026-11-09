-- MailZen: restore Generate Gmail and persist the required PW password.
-- Apply this migration in the connected Supabase project's SQL Editor.

ALTER TABLE public.system_settings
  ADD COLUMN IF NOT EXISTS required_gmail_password text NOT NULL DEFAULT 'goldacok';

CREATE OR REPLACE FUNCTION public.generate_gmails(p_limit integer DEFAULT 1)
RETURNS SETOF public.gmail_stock
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Silakan login terlebih dahulu';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'Jumlah Generate Gmail harus 1 sampai 50';
  END IF;

  RETURN QUERY
  WITH picked AS (
    SELECT id
    FROM public.gmail_stock
    WHERE status = 'available'
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  )
  UPDATE public.gmail_stock AS g
  SET status = 'generated',
      password = coalesce(
        (SELECT nullif(trim(required_gmail_password), '')
         FROM public.system_settings
         WHERE id = 1),
        'goldacok'
      ),
      assigned_to = v_uid,
      generated_at = now()
  FROM picked
  WHERE g.id = picked.id
  RETURNING g.*;
END;
$$;

GRANT EXECUTE ON FUNCTION public.generate_gmails(integer) TO authenticated;

-- Keep all existing settings behavior, but never overwrite a configured password
-- with an empty string from the admin form.
CREATE OR REPLACE FUNCTION public.admin_update_settings(p jsonb)
RETURNS public.system_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r public.system_settings;
  old public.system_settings;
  v_required_password text := nullif(left(trim(coalesce(p->>'required_gmail_password', '')), 120), '');
BEGIN
  PERFORM public.assert_admin();
  SELECT * INTO old
  FROM public.system_settings
  WHERE id = 1
  FOR UPDATE;

  UPDATE public.system_settings
  SET reward_rate = coalesce((p->>'reward_rate')::int, reward_rate),
      captcha_rate = coalesce((p->>'captcha_rate')::int, captcha_rate),
      captcha_enabled = coalesce((p->>'captcha_enabled')::boolean, captcha_enabled),
      min_withdrawal = coalesce((p->>'min_withdrawal')::int, min_withdrawal),
      withdrawal_fee = coalesce((p->>'withdrawal_fee')::int, withdrawal_fee),
      daily_limit = coalesce((p->>'daily_limit')::int, daily_limit),
      batch_limit = coalesce((p->>'batch_limit')::int, batch_limit),
      deposit_open = coalesce((p->>'deposit_open')::boolean, deposit_open),
      withdraw_open = coalesce((p->>'withdraw_open')::boolean, withdraw_open),
      deposit_closed_reason = coalesce(left(p->>'deposit_closed_reason', 300), deposit_closed_reason),
      rules_text = coalesce(left(p->>'rules_text', 3000), rules_text),
      whatsapp_support = coalesce(left(p->>'whatsapp_support', 60), whatsapp_support),
      telegram_support = coalesce(left(p->>'telegram_support', 60), telegram_support),
      wa_channel_url = coalesce(left(p->>'wa_channel_url', 300), wa_channel_url),
      review_estimate = coalesce(left(p->>'review_estimate', 120), review_estimate),
      required_gmail_password = coalesce(v_required_password, required_gmail_password),
      updated_at = now(),
      updated_by = auth.uid()
  WHERE id = 1
  RETURNING * INTO r;

  PERFORM public.log_admin(
    'update_settings',
    'system_settings',
    '1',
    jsonb_build_object('before', to_jsonb(old), 'changes', p)
  );
  RETURN r;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_update_settings(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
