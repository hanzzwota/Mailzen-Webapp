-- MailZen: user can release an unused or Unregist-rejected generated Gmail back to stock.
-- The last user is remembered so the same Gmail is not immediately assigned back to them.

ALTER TABLE public.gmail_stock
  ADD COLUMN IF NOT EXISTS last_released_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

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
      AND (last_released_to IS NULL OR last_released_to <> v_uid)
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
      generated_at = now(),
      submitted_at = NULL
  FROM picked
  WHERE g.id = picked.id
  RETURNING g.*;
END;
$$;

GRANT EXECUTE ON FUNCTION public.generate_gmails(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.release_generated_gmail(p_stock_id uuid)
RETURNS public.gmail_stock
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_submission public.email_submissions;
  r public.gmail_stock;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Silakan login terlebih dahulu';
  END IF;

  SELECT s.* INTO v_submission
  FROM public.email_submissions s
  JOIN public.gmail_stock g ON g.id = p_stock_id AND lower(s.email) = lower(g.email)
  WHERE s.user_id = v_uid
  ORDER BY s.created_at DESC
  LIMIT 1;

  UPDATE public.gmail_stock AS g
  SET status = CASE
        WHEN g.status = 'generated' THEN 'available'
        WHEN v_submission.status = 'rejected' AND lower(coalesce(v_submission.reject_reason, '')) LIKE '%unregist%' THEN 'available'
        WHEN v_submission.status = 'rejected' THEN 'rejected'
        ELSE g.status
      END,
      password = CASE
        WHEN g.status = 'generated' OR (v_submission.status = 'rejected' AND lower(coalesce(v_submission.reject_reason, '')) LIKE '%unregist%') THEN ''
        ELSE g.password
      END,
      assigned_to = NULL,
      generated_at = CASE
        WHEN g.status = 'generated' OR (v_submission.status = 'rejected' AND lower(coalesce(v_submission.reject_reason, '')) LIKE '%unregist%') THEN NULL
        ELSE g.generated_at
      END,
      submitted_at = g.submitted_at,
      last_released_to = v_uid
  WHERE g.id = p_stock_id
    AND g.assigned_to = v_uid
  RETURNING g.* INTO r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gmail tidak ditemukan atau bukan milik akun ini';
  END IF;

  RETURN r;
END;
$$;

GRANT EXECUTE ON FUNCTION public.release_generated_gmail(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
