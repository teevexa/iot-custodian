-- Genuine multivariate ML anomaly detection: an Isolation Forest trained
-- per device_type, implemented natively in the ml-training edge function
-- (no external ML service). This runs ALONGSIDE the existing per-metric
-- EWMA baseline, not instead of it — EWMA catches "this one metric is
-- unusual for this device"; the isolation forest catches "no single
-- metric is out of range, but the combination across metrics doesn't
-- match this device type's learned history", a joint/correlated anomaly
-- the per-metric approach structurally cannot see.

CREATE TABLE public.device_ml_models (
  device_type TEXT PRIMARY KEY,
  feature_names TEXT[] NOT NULL,
  feature_medians JSONB NOT NULL,
  model JSONB NOT NULL,
  sample_count INTEGER NOT NULL,
  score_threshold NUMERIC NOT NULL DEFAULT 0.6,
  trained_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.device_ml_models ENABLE ROW LEVEL SECURITY;

-- Any signed-in user can see which device types have a trained model and
-- when (useful for a "model status" view); only the service role — used
-- exclusively by the ml-training and telemetry-ingestion edge functions —
-- ever writes to this table.
CREATE POLICY "Authenticated users can view ML model status" ON public.device_ml_models
  FOR SELECT USING (auth.uid() IS NOT NULL);

-- Scheduling: ml-training runs on a timer via pg_cron rather than being
-- called by a person, so there's no user JWT for it to check. The shared
-- secret it verifies instead lives in Supabase Vault, generated right
-- here at migration time — no manual "supabase secrets set" step needed
-- to wire this up.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DO $$
DECLARE
  cron_secret TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'ml_training_cron_secret') THEN
    -- gen_random_uuid() is already used as this project's default id
    -- generator (no extension/schema ambiguity); two concatenated UUIDs
    -- give 64 hex chars of randomness for the shared secret.
    cron_secret := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    PERFORM vault.create_secret(cron_secret, 'ml_training_cron_secret', 'Shared secret checked by the ml-training edge function when invoked by pg_cron');
  END IF;
END $$;

-- Daily at 03:00 UTC — training is a batch job, not a real-time path, and
-- once-a-day is more than enough cadence given how slowly a device type's
-- overall behavior profile actually drifts.
SELECT cron.schedule(
  'ml-training-daily',
  '0 3 * * *',
  $$
  SELECT net.http_post(
    url := 'https://qzhtseyxakizjvmmurid.supabase.co/functions/v1/ml-training',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'ml_training_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
