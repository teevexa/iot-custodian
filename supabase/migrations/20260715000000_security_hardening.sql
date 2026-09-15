-- Security hardening pass. Closes several gaps found in a source audit:
--   1. profiles.role had no column protection — any signed-in user could
--      grant themselves admin via a direct PostgREST PATCH.
--   2. notifications/audit_log INSERT checks only required "signed in",
--      not "acting as yourself" — arbitrary spoofing/spam.
--   3. incidents.device_id/owner_id could be repointed by anyone merely
--      assigned to an incident (not just its device's owner).
--   4. device_ml_models (anomaly thresholds/model internals) was readable
--      by any authenticated user — a detection-evasion oracle.
--   5. The telemetry INSERT policy let a device owner fabricate "clean"
--      readings directly via PostgREST, bypassing the scoring pipeline.
--   6. Device API keys were stored and compared in plaintext.
--   7. No rate limiting anywhere.
--   8. No way to comment on an incident (Add Comment was a dead button).

-- ============================================================
-- 1. Prevent self-service admin escalation.
-- RLS's own USING/WITH CHECK can't compare NEW vs OLD column values, so a
-- WITH CHECK alone can't say "you may update your row, but not its role
-- column" — that needs a trigger. service_role (the edge-function admin
-- path in user-management) and real admins (via is_admin()) still can.
-- ============================================================
CREATE OR REPLACE FUNCTION public.protect_profile_role_change()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF auth.role() = 'service_role' THEN
      RETURN NEW;
    END IF;
    IF NOT public.is_admin(auth.uid()) THEN
      RAISE EXCEPTION 'Only an admin can change a user''s role';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER protect_profile_role_change_trigger
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role_change();

-- ============================================================
-- 2. notifications: only ever insertable for yourself via the client.
-- System-generated notifications (e.g. "you were assigned an incident")
-- now go through a service-role client inside the edge function instead
-- (see incident-management), which bypasses RLS entirely.
-- ============================================================
DROP POLICY IF EXISTS "Authenticated users can insert notifications" ON public.notifications;
CREATE POLICY "Users can insert their own notifications" ON public.notifications
  FOR INSERT WITH CHECK (auth.uid() = user_id);

-- ============================================================
-- 3. audit_log: the actor column must actually be the caller. Every real
-- write path already sets actor_user_id to the verified caller's id, so
-- this changes nothing for legitimate use and closes log forgery.
-- ============================================================
DROP POLICY IF EXISTS "Authenticated users can write audit entries" ON public.audit_log;
CREATE POLICY "Users can write their own audit entries" ON public.audit_log
  FOR INSERT WITH CHECK (actor_user_id = auth.uid());

-- ============================================================
-- 4. incidents: block device_id/owner_id repointing by anyone other than
-- the new device's owner or an admin. Status/assigned_to/metadata updates
-- by an owner or assignee are untouched.
-- ============================================================
CREATE OR REPLACE FUNCTION public.protect_incident_reassignment()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.device_id IS DISTINCT FROM OLD.device_id THEN
    IF NOT public.is_admin(auth.uid()) AND NOT (
      NEW.device_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.devices WHERE id = NEW.device_id AND owner_id = auth.uid()
      )
    ) THEN
      RAISE EXCEPTION 'Cannot reassign this incident to a device you do not own';
    END IF;
  END IF;

  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id AND NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Cannot change incident ownership';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER protect_incident_reassignment_trigger
  BEFORE UPDATE ON public.incidents
  FOR EACH ROW EXECUTE FUNCTION public.protect_incident_reassignment();

-- ============================================================
-- 5. device_ml_models: model internals/thresholds are now admin-only.
-- Nothing in the frontend reads this table today, so this is a pure
-- tightening with no functional impact.
-- ============================================================
DROP POLICY IF EXISTS "Authenticated users can view ML model status" ON public.device_ml_models;
CREATE POLICY "Admins can view ML model status" ON public.device_ml_models
  FOR SELECT USING (public.is_admin(auth.uid()));

-- ============================================================
-- 6. telemetry: no more client-writable path at all. Real device
-- readings come from telemetry-ingestion (service role, device-API-key
-- authenticated); demo data now comes from the demo-data edge function
-- (service role, scoped to the caller's own new devices). Both bypass
-- RLS entirely, so this policy is no longer needed by anyone legitimate,
-- and removing it closes the "fabricate a clean reading for my own
-- device" gap.
-- ============================================================
DROP POLICY IF EXISTS "Users can insert telemetry for own devices" ON public.telemetry;

-- ============================================================
-- 7. Device API keys: hash + last-4 instead of plaintext. Existing keys
-- are preserved (hashed in place) so already-provisioned devices keep
-- working without needing re-registration.
-- ============================================================
-- Supabase installs extensions into the `extensions` schema, not `public`,
-- so digest() must be schema-qualified below — an unqualified call fails
-- to resolve regardless of this CREATE EXTENSION (which is a no-op if
-- pgcrypto is already enabled there, as it is by default on Supabase).
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

ALTER TABLE public.devices ADD COLUMN api_key_hash TEXT;
ALTER TABLE public.devices ADD COLUMN api_key_last_four TEXT;

UPDATE public.devices
SET api_key_hash = encode(extensions.digest(api_key, 'sha256'), 'hex'),
    api_key_last_four = right(api_key, 4);

ALTER TABLE public.devices ALTER COLUMN api_key_hash SET NOT NULL;
ALTER TABLE public.devices ADD CONSTRAINT devices_api_key_hash_key UNIQUE (api_key_hash);

DROP INDEX IF EXISTS idx_devices_api_key;
CREATE INDEX idx_devices_api_key_hash ON public.devices(api_key_hash);

ALTER TABLE public.devices DROP COLUMN api_key;

-- ============================================================
-- 8. profiles.api_key: unused anywhere in the app (dead column) and was
-- another plaintext secret at rest. Removed outright rather than adding
-- unused hashing infrastructure for a feature nothing implements.
-- ============================================================
ALTER TABLE public.profiles DROP COLUMN api_key;

-- ============================================================
-- 9. Real rate limiting. Fixed-window counter per (key, window), bumped
-- atomically by increment_rate_limit(). Self-trims old windows on each
-- call instead of needing a separate cleanup job.
-- ============================================================
CREATE TABLE public.rate_limit_counters (
  key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

ALTER TABLE public.rate_limit_counters ENABLE ROW LEVEL SECURITY;
-- No policies: only service_role (edge functions) and the SECURITY
-- DEFINER function below ever touch this table.

CREATE OR REPLACE FUNCTION public.increment_rate_limit(p_key TEXT, p_window_start TIMESTAMPTZ, p_limit INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_count INTEGER;
BEGIN
  IF random() < 0.01 THEN
    DELETE FROM public.rate_limit_counters WHERE window_start < now() - interval '1 hour';
  END IF;

  INSERT INTO public.rate_limit_counters (key, window_start, count)
  VALUES (p_key, p_window_start, 1)
  ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limit_counters.count + 1
  RETURNING count INTO new_count;

  RETURN new_count <= p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_rate_limit(TEXT, TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_rate_limit(TEXT, TIMESTAMPTZ, INTEGER) TO authenticated, service_role;

-- ============================================================
-- 10. Incident comments — backs the "Add Comment" action. Visibility
-- mirrors the incidents SELECT policy (owner, assignee, or admin).
-- ============================================================
-- author_user_id references profiles(user_id), not auth.users(id) directly,
-- so PostgREST can embed the author's profile (full_name/email) the same
-- way incidents.assigned_to already does.
CREATE TABLE public.incident_comments (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  incident_id UUID NOT NULL REFERENCES public.incidents(id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_incident_comments_incident_id ON public.incident_comments(incident_id);

ALTER TABLE public.incident_comments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view comments on incidents they can see" ON public.incident_comments
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.incidents
      WHERE incidents.id = incident_comments.incident_id
      AND (
        (incidents.device_id IS NULL AND incidents.owner_id = auth.uid()) OR
        EXISTS (SELECT 1 FROM public.devices WHERE devices.id = incidents.device_id AND devices.owner_id = auth.uid()) OR
        incidents.assigned_to = auth.uid()
      )
    ) OR public.is_admin(auth.uid())
  );

CREATE POLICY "Users can comment on incidents they can see" ON public.incident_comments
  FOR INSERT WITH CHECK (
    author_user_id = auth.uid() AND (
      EXISTS (
        SELECT 1 FROM public.incidents
        WHERE incidents.id = incident_comments.incident_id
        AND (
          (incidents.device_id IS NULL AND incidents.owner_id = auth.uid()) OR
          EXISTS (SELECT 1 FROM public.devices WHERE devices.id = incidents.device_id AND devices.owner_id = auth.uid()) OR
          incidents.assigned_to = auth.uid()
        )
      ) OR public.is_admin(auth.uid())
    )
  );
