-- Tighten INSERT policies that were previously WITH CHECK (true) — those
-- allowed anyone holding the public anon key (shipped in every browser
-- bundle) to write arbitrary telemetry, incidents, and notifications
-- directly via PostgREST, bypassing the edge functions' own checks.
--
-- telemetry-ingestion and any other server-side ingestion path uses the
-- service role key, which bypasses RLS entirely — none of this affects it.

-- Telemetry: only allow inserts for devices the caller actually owns.
DROP POLICY IF EXISTS "Allow telemetry insertion via API" ON public.telemetry;

CREATE POLICY "Users can insert telemetry for own devices" ON public.telemetry
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.devices
      WHERE devices.id = telemetry.device_id
      AND devices.owner_id = auth.uid()
    )
  );

-- Incidents: the existing policy already scoped device-linked incidents to
-- device ownership, but its "device_id IS NULL" branch was reachable by
-- fully anonymous callers. Require at least an authenticated session for
-- device-less incidents.
DROP POLICY IF EXISTS "Users can insert incidents" ON public.incidents;

CREATE POLICY "Users can insert incidents" ON public.incidents
  FOR INSERT WITH CHECK (
    (device_id IS NULL AND auth.uid() IS NOT NULL) OR
    EXISTS (
      SELECT 1 FROM public.devices
      WHERE devices.id = incidents.device_id
      AND devices.owner_id = auth.uid()
    )
  );

-- Notifications: require an authenticated caller. incident-management now
-- forwards the caller's JWT correctly (see edge function fix), so assignment
-- notifications continue to work; fully anonymous writes no longer do.
DROP POLICY IF EXISTS "Allow notification insertion" ON public.notifications;

CREATE POLICY "Authenticated users can insert notifications" ON public.notifications
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);
