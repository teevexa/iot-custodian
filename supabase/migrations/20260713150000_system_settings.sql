-- Real, persisted platform settings — replaces System Settings' local-only
-- useState (nothing saved, reverted on refresh) with an actual table.

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_entity_type_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_entity_type_check
  CHECK (entity_type IN ('device', 'incident', 'user', 'report', 'telemetry', 'settings'));

CREATE TABLE public.system_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  CONSTRAINT system_settings_singleton CHECK (id = 1)
);

INSERT INTO public.system_settings (id, settings) VALUES (1, '{
  "systemName": "IoT Custodian",
  "description": "Secure IoT monitoring and anomaly detection platform",
  "timezone": "UTC",
  "language": "en",
  "sessionTimeout": 30,
  "passwordPolicy": "strict",
  "twoFactorAuth": false,
  "sslEnforced": true,
  "auditLogging": true,
  "emailNotifications": true,
  "smsNotifications": false,
  "webhookNotifications": true,
  "alertThreshold": "medium",
  "dataRetention": 90,
  "anomalyThreshold": 0.7,
  "autoIncidentCreation": true,
  "deviceHeartbeat": 60,
  "apiRateLimit": 1000,
  "webhookUrl": "",
  "smtpServer": "",
  "smtpPort": 587
}'::jsonb)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view system settings" ON public.system_settings
  FOR SELECT USING (public.is_admin(auth.uid()));

CREATE POLICY "Admins can update system settings" ON public.system_settings
  FOR UPDATE USING (public.is_admin(auth.uid()));

-- Stamp who/when on every change server-side — never trust the client for this.
CREATE OR REPLACE FUNCTION public.set_system_settings_meta()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  NEW.updated_by = auth.uid();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE TRIGGER system_settings_set_meta
  BEFORE UPDATE ON public.system_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_system_settings_meta();

-- Every settings change is a real, auditable admin action.
CREATE OR REPLACE FUNCTION public.log_system_settings_change()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.audit_log (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (auth.uid(), 'settings.updated', 'settings', NULL, jsonb_build_object('settings', NEW.settings));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER system_settings_audit
  AFTER UPDATE ON public.system_settings
  FOR EACH ROW EXECUTE FUNCTION public.log_system_settings_change();
