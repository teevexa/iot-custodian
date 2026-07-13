-- Foundation for real (non-mock) User Management, Analytics, and Reports & Logs.

-- ============================================================
-- Admin helper — SECURITY DEFINER so it can be used inside a
-- policy on `profiles` itself without RLS self-recursion.
-- ============================================================
CREATE OR REPLACE FUNCTION public.is_admin(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE user_id = uid AND role = 'admin'
  );
$$;

-- Admins need to see and manage every account, not just their own.
CREATE POLICY "Admins can view all profiles" ON public.profiles
  FOR SELECT USING (public.is_admin(auth.uid()));

CREATE POLICY "Admins can update any profile" ON public.profiles
  FOR UPDATE USING (public.is_admin(auth.uid()));

-- ============================================================
-- Audit log — every real mutation edge functions perform writes
-- one row here, so System Logs / Audit Trail reflect what
-- actually happened instead of being hardcoded.
-- ============================================================
CREATE TABLE public.audit_log (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('device', 'incident', 'user', 'report', 'telemetry')),
  entity_id UUID,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_log_created_at ON public.audit_log(created_at DESC);
CREATE INDEX idx_audit_log_entity ON public.audit_log(entity_type, entity_id);
CREATE INDEX idx_audit_log_actor ON public.audit_log(actor_user_id);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can write audit entries" ON public.audit_log
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "Admins can view audit log" ON public.audit_log
  FOR SELECT USING (public.is_admin(auth.uid()));

-- ============================================================
-- Reports — generated on demand from real data, stored as an
-- actual file (PDF or CSV) in Storage, listed/downloaded from here.
-- ============================================================
CREATE TABLE public.reports (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  report_type TEXT NOT NULL CHECK (report_type IN ('security_summary', 'device_performance', 'anomaly_detection', 'compliance_audit')),
  format TEXT NOT NULL CHECK (format IN ('pdf', 'csv')),
  period_start TIMESTAMP WITH TIME ZONE NOT NULL,
  period_end TIMESTAMP WITH TIME ZONE NOT NULL,
  storage_path TEXT NOT NULL,
  size_bytes BIGINT,
  generated_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_reports_generated_by ON public.reports(generated_by);
CREATE INDEX idx_reports_created_at ON public.reports(created_at DESC);

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own reports" ON public.reports
  FOR SELECT USING (generated_by = auth.uid() OR public.is_admin(auth.uid()));

CREATE POLICY "Users can create own reports" ON public.reports
  FOR INSERT WITH CHECK (generated_by = auth.uid());

-- ============================================================
-- Storage bucket for report files. Private; access goes through
-- the reports edge function (signed URLs), but direct-client RLS
-- is included too as defense in depth. Path convention:
-- reports/<user_id>/<report_id>.<ext>
-- ============================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('reports', 'reports', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Users can read own report files" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'reports' AND
    ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin(auth.uid()))
  );

CREATE POLICY "Users can upload own report files" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'reports' AND
    (storage.foldername(name))[1] = auth.uid()::text
  );
