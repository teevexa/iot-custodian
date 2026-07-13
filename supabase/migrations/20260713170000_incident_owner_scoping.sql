-- Fleet-correlation incidents (Phase 2) have no single device_id — they're
-- about a pattern across several of one owner's devices. The existing RLS
-- policy treats `device_id IS NULL` as "visible to every authenticated
-- user platform-wide", which was a latent gap before (nothing populated
-- device-less incidents in practice) and becomes a real cross-tenant leak
-- now that telemetry-ingestion actually creates them. Add an explicit
-- owner_id so device-less incidents can be scoped correctly instead.

ALTER TABLE public.incidents ADD COLUMN owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

DROP POLICY IF EXISTS "Users can view incidents for own devices" ON public.incidents;
CREATE POLICY "Users can view incidents for own devices" ON public.incidents
  FOR SELECT USING (
    (device_id IS NULL AND owner_id = auth.uid()) OR
    EXISTS (
      SELECT 1 FROM public.devices
      WHERE devices.id = incidents.device_id
      AND devices.owner_id = auth.uid()
    ) OR
    assigned_to = auth.uid()
  );

DROP POLICY IF EXISTS "Users can insert incidents" ON public.incidents;
CREATE POLICY "Users can insert incidents" ON public.incidents
  FOR INSERT WITH CHECK (
    (device_id IS NULL AND owner_id = auth.uid()) OR
    EXISTS (
      SELECT 1 FROM public.devices
      WHERE devices.id = incidents.device_id
      AND devices.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users can update incidents they own or are assigned to" ON public.incidents;
CREATE POLICY "Users can update incidents they own or are assigned to" ON public.incidents
  FOR UPDATE USING (
    (device_id IS NULL AND owner_id = auth.uid()) OR
    EXISTS (
      SELECT 1 FROM public.devices
      WHERE devices.id = incidents.device_id
      AND devices.owner_id = auth.uid()
    ) OR
    assigned_to = auth.uid()
  );
