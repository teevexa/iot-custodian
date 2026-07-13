ALTER TABLE public.reports DROP CONSTRAINT reports_report_type_check;
ALTER TABLE public.reports ADD CONSTRAINT reports_report_type_check
  CHECK (report_type IN ('security_summary', 'device_performance', 'anomaly_detection', 'compliance_audit', 'compliance_mapping'));
