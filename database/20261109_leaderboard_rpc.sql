-- Production leaderboard data for the connected leaderboard.html page.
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
    SELECT p.id, coalesce(nullif(trim(p.full_name), ''), split_part(p.email, '@', 1)) AS display_name, p.email, p.avatar_url, count(s.id)::bigint AS approved_count, coalesce(sum(s.reward), 0)::bigint AS total_balance
    FROM public.profiles p
    LEFT JOIN public.email_submissions s ON s.user_id = p.id AND s.status = 'approved' AND ((SELECT since_at FROM bounds) IS NULL OR s.created_at >= (SELECT since_at FROM bounds))
    GROUP BY p.id, p.full_name, p.email, p.avatar_url
  )
  SELECT t.id, '@' || lower(regexp_replace(coalesce(nullif(split_part(t.email, '@', 1), ''), t.display_name), '[^a-zA-Z0-9._-]+', '', 'g')), t.avatar_url, t.approved_count, t.total_balance
  FROM totals t WHERE t.approved_count >= 10
  ORDER BY t.approved_count DESC, t.total_balance DESC, t.id;
$$;
GRANT EXECUTE ON FUNCTION public.get_leaderboard(text) TO authenticated;
NOTIFY pgrst, 'reload schema';
