import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { PDFDocument, StandardFonts, rgb } from 'https://esm.sh/pdf-lib@1.17.1'
import { corsHeadersFor } from '../_shared/cors.ts'

const REPORT_TYPES: Record<string, { name: string; description: string; format: 'pdf' | 'csv'; adminOnly?: boolean }> = {
  security_summary: {
    name: 'Security Summary',
    description: 'Incident counts, severity breakdown, and resolution times for the period.',
    format: 'pdf',
  },
  device_performance: {
    name: 'Device Performance Analysis',
    description: 'Per-device telemetry volume, anomaly counts, and status for the period.',
    format: 'csv',
  },
  anomaly_detection: {
    name: 'Anomaly Detection Report',
    description: 'Anomaly rate and volume, overall and per device, for the period.',
    format: 'pdf',
  },
  compliance_audit: {
    name: 'Compliance Audit Log',
    description: 'Full audit trail of account actions for the period.',
    format: 'csv',
    adminOnly: true,
  },
  compliance_mapping: {
    name: 'Compliance Control Evidence (SOC 2 / ISO 27001 / NIST CSF)',
    description: 'Real platform activity mapped to specific control IDs from each framework, as evidence for your own compliance program.',
    format: 'pdf',
    adminOnly: true,
  },
}

// Real control IDs and names from each framework — not paraphrased, so
// they cross-reference cleanly against the actual standards. Only
// controls this platform can produce genuine evidence for are included;
// this is deliberately a subset, not full framework coverage, and it is
// evidence toward your own compliance program, not a certification.
const CONTROL_MAP: { framework: string; controlId: string; controlName: string; evidenceKey: string }[] = [
  { framework: 'SOC 2', controlId: 'CC6.1', controlName: 'Logical access security — restricts access to authorized users', evidenceKey: 'access_control' },
  { framework: 'SOC 2', controlId: 'CC6.6', controlName: 'Vulnerability management — identifies and evaluates security vulnerabilities', evidenceKey: 'vulnerability_management' },
  { framework: 'SOC 2', controlId: 'CC7.2', controlName: 'Security event detection — monitors for anomalies and security events', evidenceKey: 'monitoring' },
  { framework: 'SOC 2', controlId: 'CC7.3', controlName: 'Incident evaluation and response', evidenceKey: 'incident_response' },
  { framework: 'SOC 2', controlId: 'CC7.4', controlName: 'Incident communication — notifies appropriate parties', evidenceKey: 'alerting' },
  { framework: 'ISO 27001:2022', controlId: 'A.5.15', controlName: 'Access control', evidenceKey: 'access_control' },
  { framework: 'ISO 27001:2022', controlId: 'A.5.24', controlName: 'Information security incident management planning and preparation', evidenceKey: 'incident_response' },
  { framework: 'ISO 27001:2022', controlId: 'A.8.8', controlName: 'Management of technical vulnerabilities', evidenceKey: 'vulnerability_management' },
  { framework: 'ISO 27001:2022', controlId: 'A.8.15', controlName: 'Logging', evidenceKey: 'logging' },
  { framework: 'ISO 27001:2022', controlId: 'A.8.16', controlName: 'Monitoring activities', evidenceKey: 'monitoring' },
  { framework: 'NIST CSF 2.0', controlId: 'ID.AM-01', controlName: 'Inventories of hardware managed by the organization', evidenceKey: 'asset_inventory' },
  { framework: 'NIST CSF 2.0', controlId: 'PR.AA-05', controlName: 'Access permissions and authorizations are managed', evidenceKey: 'access_control' },
  { framework: 'NIST CSF 2.0', controlId: 'ID.RA-01', controlName: 'Vulnerabilities in assets are identified and documented', evidenceKey: 'vulnerability_management' },
  { framework: 'NIST CSF 2.0', controlId: 'DE.CM-09', controlName: 'Computing hardware and software are monitored for anomalous activity', evidenceKey: 'monitoring' },
  { framework: 'NIST CSF 2.0', controlId: 'RS.MA-01', controlName: 'Incidents are triaged, categorized, and responded to', evidenceKey: 'incident_response' },
]

function csvEscape(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value)
  return /[",\n]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str
}

function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n')
}

// Minimal paginated PDF text writer — enough for report layouts without
// pulling in a full layout engine.
class PdfWriter {
  doc: PDFDocument
  font!: Awaited<ReturnType<PDFDocument['embedFont']>>
  bold!: Awaited<ReturnType<PDFDocument['embedFont']>>
  page!: ReturnType<PDFDocument['addPage']>
  y = 0
  readonly marginX = 50
  readonly pageHeight = 792
  readonly pageWidth = 612

  static async create() {
    const w = new PdfWriter()
    w.doc = await PDFDocument.create()
    w.font = await w.doc.embedFont(StandardFonts.Helvetica)
    w.bold = await w.doc.embedFont(StandardFonts.HelveticaBold)
    w.newPage()
    return w
  }

  newPage() {
    this.page = this.doc.addPage([this.pageWidth, this.pageHeight])
    this.y = this.pageHeight - 60
  }

  ensureSpace(need = 20) {
    if (this.y < 60 + need) this.newPage()
  }

  heading(text: string) {
    this.ensureSpace(30)
    this.page.drawText(text, { x: this.marginX, y: this.y, size: 18, font: this.bold })
    this.y -= 26
  }

  subheading(text: string) {
    this.ensureSpace(22)
    this.page.drawText(text, { x: this.marginX, y: this.y, size: 13, font: this.bold })
    this.y -= 18
  }

  text(text: string, opts: { size?: number; color?: [number, number, number] } = {}) {
    this.ensureSpace(16)
    this.page.drawText(text, {
      x: this.marginX,
      y: this.y,
      size: opts.size ?? 10,
      font: this.font,
      color: opts.color ? rgb(...opts.color) : undefined,
    })
    this.y -= (opts.size ?? 10) + 6
  }

  row(cols: string[], widths: number[]) {
    this.ensureSpace(16)
    let x = this.marginX
    cols.forEach((c, i) => {
      this.page.drawText(c.slice(0, 40), { x, y: this.y, size: 9, font: this.font })
      x += widths[i]
    })
    this.y -= 14
  }

  async bytes() {
    return this.doc.save()
  }
}

serve(async (req) => {
  const corsHeaders = corsHeadersFor(req)
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Authorization header required' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      {
        global: { headers: { Authorization: authHeader } },
        auth: { autoRefreshToken: false, persistSession: false },
      }
    )

    const { data: { user }, error: userError } = await supabase.auth.getUser(
      authHeader.replace('Bearer ', '')
    )
    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid or expired session' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { data: callerProfile } = await supabase
      .from('profiles')
      .select('role')
      .eq('user_id', user.id)
      .single()
    const isAdmin = callerProfile?.role === 'admin'

    const body = await req.json()
    const { path, method = 'GET', data } = body || {}

    if (!path) {
      return new Response(
        JSON.stringify({ error: 'Path is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (method === 'GET' && path === '/reports') {
      const { data: reports, error } = await supabase
        .from('reports')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw error
      return new Response(
        JSON.stringify({ reports }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (method === 'GET' && path.match(/^\/reports\/[^/]+\/download$/)) {
      const reportId = path.split('/')[2]
      const { data: report, error } = await supabase
        .from('reports')
        .select('storage_path')
        .eq('id', reportId)
        .maybeSingle()
      if (error) throw error
      if (!report) {
        return new Response(
          JSON.stringify({ error: 'Report not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: signed, error: signError } = await supabase.storage
        .from('reports')
        .createSignedUrl(report.storage_path, 60)
      if (signError) throw signError

      return new Response(
        JSON.stringify({ url: signed.signedUrl }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (method === 'POST' && path === '/reports/generate') {
      const reportType = data?.report_type as string
      const periodDays = Number(data?.period_days) || 30
      const config = REPORT_TYPES[reportType]

      if (!config) {
        return new Response(
          JSON.stringify({ error: 'Unknown report_type' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      if (config.adminOnly && !isAdmin) {
        return new Response(
          JSON.stringify({ error: 'Admin access required for this report type' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const periodEnd = new Date()
      const periodStart = new Date(periodEnd.getTime() - periodDays * 24 * 60 * 60 * 1000)

      let fileBytes: Uint8Array | string
      let contentType: string

      if (reportType === 'security_summary') {
        const { data: incidents, error } = await supabase
          .from('incidents')
          .select('*, device:devices(name)')
          .gte('created_at', periodStart.toISOString())
          .lte('created_at', periodEnd.toISOString())
          .order('created_at', { ascending: false })
        if (error) throw error

        const rows = incidents ?? []
        const byStatus = { new: 0, investigating: 0, resolved: 0 }
        const bySeverity = { critical: 0, warning: 0, info: 0 }
        let resolutionMs = 0
        let resolutionCount = 0
        for (const r of rows) {
          byStatus[r.status as keyof typeof byStatus]++
          bySeverity[r.alert_level as keyof typeof bySeverity]++
          if (r.resolved_at) {
            resolutionMs += new Date(r.resolved_at).getTime() - new Date(r.created_at).getTime()
            resolutionCount++
          }
        }
        const avgResolutionHrs = resolutionCount > 0 ? Math.max(0, resolutionMs / resolutionCount / 3600000).toFixed(1) : 'n/a'

        const w = await PdfWriter.create()
        w.heading('Security Summary')
        w.text(`Period: ${periodStart.toDateString()} — ${periodEnd.toDateString()}`, { color: [0.4, 0.4, 0.4] })
        w.text(`Generated: ${new Date().toLocaleString()}`, { color: [0.4, 0.4, 0.4] })
        w.y -= 10
        w.subheading('Summary')
        w.text(`Total incidents: ${rows.length}`)
        w.text(`New: ${byStatus.new}  |  Investigating: ${byStatus.investigating}  |  Resolved: ${byStatus.resolved}`)
        w.text(`Critical: ${bySeverity.critical}  |  Warning: ${bySeverity.warning}  |  Info: ${bySeverity.info}`)
        w.text(`Average resolution time: ${avgResolutionHrs}${resolutionCount > 0 ? 'h' : ''}`)
        w.y -= 10
        w.subheading('Incidents')
        w.row(['Date', 'Severity', 'Status', 'Device', 'Title'], [80, 60, 80, 100, 180])
        for (const r of rows.slice(0, 80)) {
          w.row(
            [
              new Date(r.created_at).toLocaleDateString(),
              r.alert_level,
              r.status,
              r.device?.name ?? 'n/a',
              r.title,
            ],
            [80, 60, 80, 100, 180]
          )
        }
        if (rows.length === 0) w.text('No incidents in this period.')

        fileBytes = await w.bytes()
        contentType = 'application/pdf'
      } else if (reportType === 'anomaly_detection') {
        const { data: devices, error: devErr } = await supabase.from('devices').select('id, name')
        if (devErr) throw devErr

        const { data: telemetry, error: telErr } = await supabase
          .from('telemetry')
          .select('device_id, anomaly_score, is_anomaly, created_at')
          .gte('created_at', periodStart.toISOString())
          .lte('created_at', periodEnd.toISOString())
        if (telErr) throw telErr

        const rows = telemetry ?? []
        const anomalies = rows.filter((r) => r.is_anomaly)
        const byDevice = new Map<string, { events: number; anomalies: number; scoreSum: number }>()
        for (const r of rows) {
          const entry = byDevice.get(r.device_id) ?? { events: 0, anomalies: 0, scoreSum: 0 }
          entry.events++
          entry.scoreSum += r.anomaly_score ?? 0
          if (r.is_anomaly) entry.anomalies++
          byDevice.set(r.device_id, entry)
        }
        const deviceNames = new Map((devices ?? []).map((d) => [d.id, d.name]))

        const w = await PdfWriter.create()
        w.heading('Anomaly Detection Report')
        w.text(`Period: ${periodStart.toDateString()} — ${periodEnd.toDateString()}`, { color: [0.4, 0.4, 0.4] })
        w.text(`Generated: ${new Date().toLocaleString()}`, { color: [0.4, 0.4, 0.4] })
        w.y -= 10
        w.subheading('Summary')
        w.text(`Total telemetry events: ${rows.length}`)
        w.text(`Total anomalies: ${anomalies.length}`)
        w.text(`Overall anomaly rate: ${rows.length > 0 ? ((anomalies.length / rows.length) * 100).toFixed(1) : '0.0'}%`)
        w.y -= 10
        w.subheading('By Device')
        w.row(['Device', 'Events', 'Anomalies', 'Rate', 'Avg Score'], [180, 80, 80, 80, 80])
        for (const [deviceId, stats] of byDevice.entries()) {
          w.row(
            [
              deviceNames.get(deviceId) ?? deviceId,
              String(stats.events),
              String(stats.anomalies),
              `${((stats.anomalies / stats.events) * 100).toFixed(1)}%`,
              (stats.scoreSum / stats.events).toFixed(2),
            ],
            [180, 80, 80, 80, 80]
          )
        }
        if (byDevice.size === 0) w.text('No telemetry in this period.')

        fileBytes = await w.bytes()
        contentType = 'application/pdf'
      } else if (reportType === 'device_performance') {
        const { data: devices, error } = await supabase.from('devices').select('*')
        if (error) throw error

        // One query for all devices' telemetry in the period instead of two
        // per device — a fleet of a few hundred devices used to mean
        // several hundred sequential round-trips here.
        const deviceIds = (devices ?? []).map((d) => d.id)
        const { data: telemetryRows, error: telErr } = deviceIds.length
          ? await supabase
              .from('telemetry')
              .select('device_id, is_anomaly')
              .in('device_id', deviceIds)
              .gte('created_at', periodStart.toISOString())
          : { data: [], error: null }
        if (telErr) throw telErr

        const statsByDevice = new Map<string, { events: number; anomalies: number }>()
        for (const t of telemetryRows ?? []) {
          const entry = statsByDevice.get(t.device_id) ?? { events: 0, anomalies: 0 }
          entry.events++
          if (t.is_anomaly) entry.anomalies++
          statsByDevice.set(t.device_id, entry)
        }

        const rows = (devices ?? []).map((d) => {
          const stats = statsByDevice.get(d.id) ?? { events: 0, anomalies: 0 }
          return [
            d.name,
            d.device_type,
            d.status,
            d.location ?? '',
            d.last_heartbeat ?? 'never',
            stats.events,
            stats.anomalies,
            stats.events ? ((stats.anomalies / stats.events) * 100).toFixed(1) + '%' : '0.0%',
          ]
        })

        fileBytes = toCsv(
          ['Device Name', 'Type', 'Status', 'Location', 'Last Heartbeat', 'Telemetry Events', 'Anomalies', 'Anomaly Rate'],
          rows
        )
        contentType = 'text/csv'
      } else if (reportType === 'compliance_mapping') {
        const [
          { data: incidents },
          { data: auditEntries },
          { data: cveFindings },
          { count: devicesChecked },
          { count: totalDevices },
          { count: telemetryCount },
          { count: anomalyCount },
          { data: profiles },
          { data: alertChannels },
        ] = await Promise.all([
          supabase.from('incidents').select('status, resolved_at, created_at').gte('created_at', periodStart.toISOString()),
          supabase.from('audit_log').select('action, actor_user_id').gte('created_at', periodStart.toISOString()),
          supabase.from('device_cve_findings').select('severity'),
          supabase.from('device_cve_findings').select('device_id', { count: 'exact', head: true }),
          supabase.from('devices').select('*', { count: 'exact', head: true }),
          supabase.from('telemetry').select('*', { count: 'exact', head: true }).gte('created_at', periodStart.toISOString()),
          supabase.from('telemetry').select('*', { count: 'exact', head: true }).eq('is_anomaly', true).gte('created_at', periodStart.toISOString()),
          supabase.from('profiles').select('role'),
          supabase.from('alert_channels').select('id, enabled'),
        ])

        const resolvedIncidents = (incidents ?? []).filter((i) => i.resolved_at)
        const avgResolutionHrs = resolvedIncidents.length > 0
          ? Math.max(0, resolvedIncidents.reduce((sum, i) => sum + (new Date(i.resolved_at as string).getTime() - new Date(i.created_at).getTime()), 0) / resolvedIncidents.length / 3600000).toFixed(1)
          : null
        const distinctActors = new Set((auditEntries ?? []).map((e) => e.actor_user_id).filter(Boolean)).size
        const distinctActions = new Set((auditEntries ?? []).map((e) => e.action)).size
        const criticalHighFindings = (cveFindings ?? []).filter((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH').length
        const adminCount = (profiles ?? []).filter((p) => p.role === 'admin').length
        const activeChannels = (alertChannels ?? []).filter((c) => c.enabled).length

        const evidence: Record<string, string> = {
          access_control: `Row-level security enforces per-owner data isolation across all tables (devices, incidents, telemetry). ${(profiles ?? []).length} user account(s), ${adminCount} with administrator privileges; role-gated UI and RLS policies restrict administrative functions.`,
          vulnerability_management: `${totalDevices ?? 0} device(s) inventoried; ${devicesChecked ?? 0} checked against the National Vulnerability Database. ${(cveFindings ?? []).length} known CVE(s) on record, ${criticalHighFindings} rated critical/high severity.`,
          monitoring: `${telemetryCount ?? 0} telemetry reading(s) evaluated against per-device statistical baselines this period; ${anomalyCount ?? 0} flagged anomalous (${telemetryCount ? ((anomalyCount ?? 0) / telemetryCount * 100).toFixed(1) : '0.0'}%). Fleet-wide correlation detects coordinated anomalies across multiple devices.`,
          incident_response: `${(incidents ?? []).length} incident(s) logged this period; ${resolvedIncidents.length} resolved${avgResolutionHrs ? ` (average resolution time ${avgResolutionHrs}h)` : ''}. All status changes are timestamped and attributed in the audit log.`,
          alerting: `${activeChannels} active alert channel(s) configured for real-time incident notification (Slack/PagerDuty/Opsgenie), routed by severity.`,
          logging: `${(auditEntries ?? []).length} audit log entrie(s) this period across ${distinctActors} actor(s) and ${distinctActions} distinct action type(s); entries are immutable and timestamped server-side.`,
          asset_inventory: `${totalDevices ?? 0} device(s) tracked with type, location, firmware version, vendor/product, and connectivity status.`,
        }

        const w = await PdfWriter.create()
        w.heading('Compliance Control Evidence Report')
        w.text(`Period: ${periodStart.toDateString()} — ${periodEnd.toDateString()}`, { color: [0.4, 0.4, 0.4] })
        w.text(`Generated: ${new Date().toLocaleString()}`, { color: [0.4, 0.4, 0.4] })
        w.y -= 8
        w.text('This report summarizes real platform activity as evidence toward the referenced controls in', { size: 9, color: [0.5, 0.5, 0.5] })
        w.text('your own compliance program. It is not a certification and does not replace a formal audit.', { size: 9, color: [0.5, 0.5, 0.5] })
        w.y -= 10

        let currentFramework = ''
        for (const control of CONTROL_MAP) {
          if (control.framework !== currentFramework) {
            currentFramework = control.framework
            w.y -= 4
            w.subheading(currentFramework)
          }
          w.ensureSpace(40)
          w.text(`${control.controlId} — ${control.controlName}`, { size: 10 })
          w.text(evidence[control.evidenceKey] ?? 'No evidence available for this control.', { size: 9, color: [0.35, 0.35, 0.35] })
          w.y -= 4
        }

        fileBytes = await w.bytes()
        contentType = 'application/pdf'
      } else {
        // compliance_audit
        const { data: entries, error } = await supabase
          .from('audit_log')
          .select('*')
          .gte('created_at', periodStart.toISOString())
          .lte('created_at', periodEnd.toISOString())
          .order('created_at', { ascending: false })
        if (error) throw error

        const actorIds = [...new Set((entries ?? []).map((e) => e.actor_user_id).filter(Boolean))]
        const { data: actorProfiles } = actorIds.length
          ? await supabase.from('profiles').select('user_id, email').in('user_id', actorIds)
          : { data: [] }
        const emailById = new Map((actorProfiles ?? []).map((p) => [p.user_id, p.email]))

        fileBytes = toCsv(
          ['Timestamp', 'Actor', 'Action', 'Entity Type', 'Entity ID', 'Metadata'],
          (entries ?? []).map((e) => [
            e.created_at,
            e.actor_user_id ? emailById.get(e.actor_user_id) ?? e.actor_user_id : 'system',
            e.action,
            e.entity_type,
            e.entity_id ?? '',
            JSON.stringify(e.metadata ?? {}),
          ])
        )
        contentType = 'text/csv'
      }

      const reportId = crypto.randomUUID()
      const ext = config.format
      const storagePath = `${user.id}/${reportId}.${ext}`
      const uploadBody = typeof fileBytes === 'string' ? new TextEncoder().encode(fileBytes) : fileBytes

      const { error: uploadError } = await supabase.storage
        .from('reports')
        .upload(storagePath, uploadBody, { contentType, upsert: false })
      if (uploadError) throw uploadError

      const { data: report, error: insertError } = await supabase
        .from('reports')
        .insert({
          id: reportId,
          name: `${config.name} — ${periodEnd.toLocaleDateString()}`,
          description: config.description,
          report_type: reportType,
          format: config.format,
          period_start: periodStart.toISOString(),
          period_end: periodEnd.toISOString(),
          storage_path: storagePath,
          size_bytes: uploadBody.byteLength,
          generated_by: user.id,
        })
        .select()
        .single()
      if (insertError) throw insertError

      await supabase.from('audit_log').insert({
        actor_user_id: user.id,
        action: 'report.generated',
        entity_type: 'report',
        entity_id: report.id,
        metadata: { report_type: reportType, period_days: periodDays },
      })

      return new Response(
        JSON.stringify({ report }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (method === 'GET' && path === '/reports/types') {
      return new Response(
        JSON.stringify({
          types: Object.entries(REPORT_TYPES)
            .filter(([, cfg]) => !cfg.adminOnly || isAdmin)
            .map(([id, cfg]) => ({ id, ...cfg })),
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    return new Response(
      JSON.stringify({ error: 'Method not allowed' }),
      { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    console.error('Error in reports:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
