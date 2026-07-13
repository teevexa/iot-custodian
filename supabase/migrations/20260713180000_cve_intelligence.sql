-- Phase 3: firmware/CVE intelligence. firmware_version was already
-- captured and displayed but never used for anything — this cross-
-- references it (plus a real vendor/product, added here) against the
-- National Vulnerability Database's public API.

ALTER TABLE public.devices ADD COLUMN vendor TEXT;
ALTER TABLE public.devices ADD COLUMN product TEXT;

CREATE TABLE public.device_cve_findings (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  device_id UUID NOT NULL REFERENCES public.devices(id) ON DELETE CASCADE,
  cve_id TEXT NOT NULL,
  description TEXT,
  severity TEXT,
  cvss_score NUMERIC,
  published_date TIMESTAMP WITH TIME ZONE,
  checked_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  UNIQUE(device_id, cve_id)
);

CREATE INDEX idx_device_cve_findings_device_id ON public.device_cve_findings(device_id);

ALTER TABLE public.device_cve_findings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage CVE findings for own devices" ON public.device_cve_findings
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.devices
      WHERE devices.id = device_cve_findings.device_id
      AND devices.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.devices
      WHERE devices.id = device_cve_findings.device_id
      AND devices.owner_id = auth.uid()
    )
  );
