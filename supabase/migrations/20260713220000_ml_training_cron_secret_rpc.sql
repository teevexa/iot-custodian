-- The `vault` schema is deliberately not exposed to PostgREST, so the
-- ml-training edge function (using supabase-js, which talks to the
-- database exclusively through PostgREST) can't reach
-- vault.decrypted_secrets directly via `.schema('vault')` — that request
-- 404s before it ever reaches Postgres. A SECURITY DEFINER function in the
-- exposed `public` schema bridges the gap, while EXECUTE is restricted to
-- service_role only (the role the edge function always connects as), so
-- no other client can retrieve the secret via this RPC either.
CREATE FUNCTION public.get_ml_training_cron_secret()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'ml_training_cron_secret';
$$;

REVOKE ALL ON FUNCTION public.get_ml_training_cron_secret() FROM PUBLIC, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.get_ml_training_cron_secret() TO service_role;
