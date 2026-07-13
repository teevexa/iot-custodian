-- Phase 1: explainable per-device baselines. Replaces the static,
-- one-size-fits-all threshold model with a rolling EWMA mean/variance per
-- (device, metric), so "anomaly" means "unusual for THIS device" rather
-- than "outside a fixed global range".

CREATE TABLE public.device_metric_baselines (
  device_id UUID NOT NULL REFERENCES public.devices(id) ON DELETE CASCADE,
  metric_name TEXT NOT NULL,
  sample_count INTEGER NOT NULL DEFAULT 0,
  ewma_mean DOUBLE PRECISION NOT NULL DEFAULT 0,
  ewma_variance DOUBLE PRECISION NOT NULL DEFAULT 0,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, metric_name)
);

ALTER TABLE public.device_metric_baselines ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view baselines for own devices" ON public.device_metric_baselines
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.devices
      WHERE devices.id = device_metric_baselines.device_id
      AND devices.owner_id = auth.uid()
    )
  );

-- Every telemetry reading now carries a real explanation of its score:
-- which metric(s) drove it, the device's baseline at that moment, and
-- whether the device was still in its warmup window.
ALTER TABLE public.telemetry ADD COLUMN anomaly_explanation JSONB DEFAULT '{}'::jsonb;
