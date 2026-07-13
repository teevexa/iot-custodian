-- Phase 4: native alert routing. Replaces "paste a URL into a text field"
-- with real, purpose-built delivery to Slack, PagerDuty, and Opsgenie —
-- each using that provider's actual API and payload shape, not a generic
-- webhook POST.

CREATE TABLE public.alert_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_type TEXT NOT NULL CHECK (channel_type IN ('slack', 'pagerduty', 'opsgenie')),
  name TEXT NOT NULL,
  -- Slack: { webhook_url }. PagerDuty: { routing_key }. Opsgenie: { api_key }.
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  min_severity TEXT NOT NULL DEFAULT 'warning' CHECK (min_severity IN ('info', 'warning', 'critical')),
  enabled BOOLEAN NOT NULL DEFAULT true,
  last_delivery_at TIMESTAMP WITH TIME ZONE,
  last_delivery_ok BOOLEAN,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.alert_channels ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own alert channels" ON public.alert_channels
  FOR ALL USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_entity_type_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_entity_type_check
  CHECK (entity_type IN ('device', 'incident', 'user', 'report', 'telemetry', 'settings', 'alert_channel'));
