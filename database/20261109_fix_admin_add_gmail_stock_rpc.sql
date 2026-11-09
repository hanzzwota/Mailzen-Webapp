-- MailZen: restore the admin Gmail stock RPC expected by the frontend.
-- Apply this migration in the connected Supabase project's SQL Editor.

CREATE TABLE IF NOT EXISTS public.gmail_stock (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'generated', 'submitted', 'rejected')),
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  generated_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gmail_stock_email_format
    CHECK (email ~* '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS gmail_stock_email_uniq
  ON public.gmail_stock (lower(email));
CREATE INDEX IF NOT EXISTS gmail_stock_status_idx
  ON public.gmail_stock (status, created_at);

GRANT SELECT ON public.gmail_stock TO authenticated;
GRANT ALL ON public.gmail_stock TO service_role;
ALTER TABLE public.gmail_stock ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin gmail stock read" ON public.gmail_stock;
CREATE POLICY "admin gmail stock read" ON public.gmail_stock
  FOR SELECT TO authenticated
  USING (public.is_admin() OR assigned_to = auth.uid());

CREATE OR REPLACE FUNCTION public.admin_add_gmail_stock(p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  PERFORM public.assert_admin();

  IF jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'Format stok Gmail tidak valid';
  END IF;

  INSERT INTO public.gmail_stock (email)
  SELECT lower(trim(x->>'email'))
  FROM jsonb_array_elements(p_rows) AS x
  WHERE trim(x->>'email') <> ''
  ON CONFLICT (lower(email)) DO NOTHING;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_add_gmail_stock(jsonb) TO authenticated;

-- Make the newly-created RPC visible immediately to PostgREST.
NOTIFY pgrst, 'reload schema';
