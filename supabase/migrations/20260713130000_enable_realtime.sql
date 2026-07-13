-- Enable Supabase Realtime (postgres_changes) for the tables the UI needs
-- live updates on. REPLICA IDENTITY FULL so RLS can be evaluated against
-- the full old row on UPDATE/DELETE, and so DELETE events carry enough
-- data for clients to know what was removed.

ALTER TABLE public.devices REPLICA IDENTITY FULL;
ALTER TABLE public.incidents REPLICA IDENTITY FULL;
ALTER TABLE public.telemetry REPLICA IDENTITY FULL;

ALTER PUBLICATION supabase_realtime ADD TABLE public.devices;
ALTER PUBLICATION supabase_realtime ADD TABLE public.incidents;
ALTER PUBLICATION supabase_realtime ADD TABLE public.telemetry;
