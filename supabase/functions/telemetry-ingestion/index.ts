import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { dispatchAlert } from '../_shared/alertRouting.ts'
import { extractNumericMetrics } from '../_shared/metrics.ts'
import { scoreIsolationForest, IsolationForestModel } from '../_shared/isolationForest.ts'
import { corsHeadersFor } from '../_shared/cors.ts'
import { checkRateLimit, rateLimitResponse } from '../_shared/rateLimit.ts'
import { hashApiKey } from '../_shared/deviceApiKey.ts'

// Generous relative to any legitimate reporting cadence (even a device
// heartbeating every few seconds stays well under this), but low enough to
// blunt a leaked-key flood.
const TELEMETRY_RATE_LIMIT_PER_MINUTE = 120

interface TelemetryData {
  deviceId: string;
  timestamp?: string;
  sensorData: Record<string, unknown>;
}

// A device/metric pair needs this many real readings before its learned
// EWMA baseline is trusted over the domain-knowledge fallback thresholds —
// "learns normal over the device's first days" for a device reporting
// every few minutes lands around this many samples within a day or two.
const WARMUP_SAMPLES = 15
// Weight given to the newest reading in the EWMA update. Lower = slower-
// moving baseline, less sensitive to one-off spikes.
const EWMA_ALPHA = 0.15
// A z-score at this many standard deviations maps to a full 1.0 score.
const Z_SCORE_SCALE = 4
// A reading scoring above this against its current baseline is excluded
// from that baseline's EWMA update, so sustained anomalies can't drag the
// "normal" range toward themselves.
const POISON_GUARD_SCORE = 0.5

interface MetricExplanation {
  metric: string
  value: number
  mode: 'warmup' | 'baseline'
  mean?: number
  stddev?: number
  zScore?: number
  score: number
}

interface MultivariateExplanation {
  score: number
  trainedAt: string
  sampleCount: number
  topFeatures: { feature: string; value: number; contribution: number }[]
}

interface AnomalyExplanation {
  metrics: MetricExplanation[]
  primaryFactor: string | null
  multivariate?: MultivariateExplanation
}

serve(async (req) => {
  const corsHeaders = corsHeadersFor(req, 'x-device-api-key')
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Get device API key from header
    const deviceApiKey = req.headers.get('x-device-api-key')
    if (!deviceApiKey) {
      return new Response(
        JSON.stringify({ error: 'Device API key required' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verify device API key — compared as a hash, never in plaintext.
    const apiKeyHash = await hashApiKey(deviceApiKey)
    const { data: device, error: deviceError } = await supabase
      .from('devices')
      .select('id, name, status, owner_id, device_type')
      .eq('api_key_hash', apiKeyHash)
      .single()

    if (deviceError || !device) {
      return new Response(
        JSON.stringify({ error: 'Invalid device API key' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const withinRateLimit = await checkRateLimit(supabase, `telemetry:${device.id}`, TELEMETRY_RATE_LIMIT_PER_MINUTE, 60)
    if (!withinRateLimit) {
      return rateLimitResponse(corsHeaders)
    }

    // Parse telemetry data
    const telemetryData: TelemetryData = await req.json()

    // Platform-configured threshold (System Settings → Monitoring), with a
    // safe fallback if the settings row is ever missing.
    const { data: settingsRow } = await supabase
      .from('system_settings')
      .select('settings')
      .eq('id', 1)
      .single()
    const anomalyThreshold = Number(settingsRow?.settings?.anomalyThreshold ?? 0.7)
    const autoIncidentCreation = settingsRow?.settings?.autoIncidentCreation ?? true

    // Two independent signals, scored in parallel: EWMA is per-metric
    // ("is THIS reading unusual for THIS device"), the isolation forest is
    // multivariate ("does the COMBINATION of readings match this device
    // type's learned history"). Neither replaces the other.
    const metrics = extractNumericMetrics(telemetryData.sensorData)
    const [{ score: ewmaScore, explanation: ewmaExplanation }, mlResult] = await Promise.all([
      scoreAndUpdateBaselines(supabase, device.id, metrics),
      scoreWithMlModel(supabase, device.device_type, metrics),
    ])

    const anomalyScore = Math.max(ewmaScore, mlResult?.score ?? 0)
    const explanation: AnomalyExplanation = {
      ...ewmaExplanation,
      primaryFactor: mlResult && mlResult.score > ewmaScore ? 'multivariate' : ewmaExplanation.primaryFactor,
      multivariate: mlResult ?? undefined,
    }
    const isAnomaly = anomalyScore > anomalyThreshold

    // Insert telemetry data
    const { data: telemetry, error: telemetryError } = await supabase
      .from('telemetry')
      .insert({
        device_id: device.id,
        timestamp: telemetryData.timestamp || new Date().toISOString(),
        sensor_data: telemetryData.sensorData,
        anomaly_score: anomalyScore,
        is_anomaly: isAnomaly,
        anomaly_explanation: explanation
      })
      .select()
      .single()

    if (telemetryError) {
      throw telemetryError
    }

    // Update device last heartbeat and status
    await supabase
      .from('devices')
      .update({
        last_heartbeat: new Date().toISOString(),
        status: 'online'
      })
      .eq('id', device.id)

    // Create incident if anomaly detected (unless disabled in settings)
    if (isAnomaly && autoIncidentCreation) {
      const { data: incident, error: incidentError } = await supabase
        .from('incidents')
        .insert({
          title: `Anomaly detected on ${device.name}`,
          description: describeAnomaly(explanation),
          device_id: device.id,
          alert_level: anomalyScore > 0.9 ? 'critical' : 'warning',
          metadata: {
            anomaly_score: anomalyScore,
            anomaly_explanation: explanation,
            sensor_data: telemetryData.sensorData,
            telemetry_id: telemetry.id
          }
        })
        .select()
        .single()

      if (incidentError) {
        console.error('Failed to create incident:', incidentError)
      } else {
        // No actor_user_id — this incident was opened by the detection
        // pipeline, not a person.
        await supabase.from('audit_log').insert({
          action: 'incident.auto_created',
          entity_type: 'incident',
          entity_id: incident.id,
          metadata: { device_id: device.id, anomaly_score: anomalyScore, primary_factor: explanation.primaryFactor },
        })

        await dispatchAlert(supabase, device.owner_id, {
          id: incident.id,
          title: incident.title,
          description: incident.description,
          alert_level: incident.alert_level,
          device_name: device.name,
        })
      }

      // A single device tripping its own baseline is one story. Several of
      // the same owner's devices tripping theirs within a short window is a
      // structurally different one — a shared root cause (network event,
      // coordinated attack, bad firmware push) that no per-device threshold
      // can see on its own.
      await checkFleetCorrelation(supabase, device.owner_id, device.id, device.name)
    }

    return new Response(
      JSON.stringify({
        success: true,
        telemetry_id: telemetry.id,
        anomaly_detected: isAnomaly,
        anomaly_score: anomalyScore,
        explanation
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    console.error('Error processing telemetry:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})

// Domain-knowledge fallback, used only while a metric's per-device baseline
// is still warming up (fewer than WARMUP_SAMPLES readings seen). Once a
// device has enough history, its own learned baseline takes over.
function staticThresholdScore(metric: string, value: number): number {
  switch (metric) {
    case 'temperature':
      if (value < 0 || value > 50) return 0.4
      if (value < 10 || value > 40) return 0.2
      return 0
    case 'cpu_usage':
      if (value > 95) return 0.3
      if (value > 85) return 0.1
      return 0
    case 'memory_usage':
      if (value > 95) return 0.3
      if (value > 85) return 0.1
      return 0
    case 'network_traffic':
      return value > 1000000 ? 0.2 : 0
    default:
      return 0
  }
}

// Scores each numeric metric against this device's own rolling baseline
// (EWMA mean/variance), then updates that baseline with the new reading.
// Returns the worst-offending metric's score as the overall anomaly score,
// plus a full explanation of every metric that was evaluated.
async function scoreAndUpdateBaselines(
  supabase: SupabaseClient,
  deviceId: string,
  metrics: Record<string, number>
): Promise<{ score: number; explanation: AnomalyExplanation }> {
  const metricNames = Object.keys(metrics)
  if (metricNames.length === 0) {
    return { score: 0, explanation: { metrics: [], primaryFactor: null } }
  }

  const { data: existingBaselines } = await supabase
    .from('device_metric_baselines')
    .select('metric_name, sample_count, ewma_mean, ewma_variance')
    .eq('device_id', deviceId)
    .in('metric_name', metricNames)

  const baselineByMetric = new Map((existingBaselines ?? []).map((b) => [b.metric_name, b]))

  const explanations: MetricExplanation[] = []
  const upserts: Record<string, unknown>[] = []

  for (const metric of metricNames) {
    const value = metrics[metric]
    const existing = baselineByMetric.get(metric)
    const sampleCount = existing?.sample_count ?? 0
    const oldMean = existing?.ewma_mean ?? value
    const oldVar = existing?.ewma_variance ?? 0

    let score: number
    let mode: 'warmup' | 'baseline'
    let zScore: number | undefined
    let stddev: number | undefined

    if (sampleCount >= WARMUP_SAMPLES) {
      mode = 'baseline'
      // Floor stddev so a metric that's been rock-steady doesn't produce
      // wild z-scores from a single-unit wobble.
      stddev = Math.max(Math.sqrt(oldVar), Math.abs(oldMean) * 0.02, 0.01)
      zScore = (value - oldMean) / stddev
      score = Math.min(1, Math.abs(zScore) / Z_SCORE_SCALE)
    } else {
      mode = 'warmup'
      score = staticThresholdScore(metric, value)
    }

    explanations.push({
      metric,
      value,
      mode,
      mean: sampleCount > 0 ? Number(oldMean.toFixed(3)) : undefined,
      stddev: stddev !== undefined ? Number(stddev.toFixed(3)) : undefined,
      zScore: zScore !== undefined ? Number(zScore.toFixed(2)) : undefined,
      score: Number(score.toFixed(3)),
    })

    // EWMA update runs for every "normal-looking" reading, including
    // during warmup, so the baseline keeps building toward "learned". A
    // reading that already looks clearly anomalous against the current
    // baseline is deliberately excluded — otherwise a sustained fault or
    // attack would gradually retrain the baseline to treat "abnormal" as
    // normal (classic anomaly-detection poisoning), weakening detection
    // exactly when it matters most.
    if (mode === 'warmup' || score <= POISON_GUARD_SCORE) {
      const delta = value - oldMean
      const newMean = oldMean + EWMA_ALPHA * delta
      const newVar = (1 - EWMA_ALPHA) * (oldVar + EWMA_ALPHA * delta * delta)

      upserts.push({
        device_id: deviceId,
        metric_name: metric,
        sample_count: sampleCount + 1,
        ewma_mean: newMean,
        ewma_variance: newVar,
        updated_at: new Date().toISOString(),
      })
    }
  }

  if (upserts.length > 0) {
    const { error } = await supabase
      .from('device_metric_baselines')
      .upsert(upserts, { onConflict: 'device_id,metric_name' })
    if (error) console.error('Failed to update device baselines:', error)
  }

  const primary = explanations.reduce((max, e) => (e.score > max.score ? e : max), explanations[0])
  const overallScore = Math.min(1, Math.max(...explanations.map((e) => e.score)))

  return {
    score: overallScore,
    explanation: { metrics: explanations, primaryFactor: primary.score > 0 ? primary.metric : null },
  }
}

// Scores this reading against the device type's trained isolation forest,
// if one exists yet (see ml-training). Missing model — not enough history
// for this device type to have been trained, or ml-training just hasn't
// run yet — is a normal, silent no-op: telemetry ingestion always falls
// back to EWMA-only rather than ever blocking or failing on this.
async function scoreWithMlModel(
  supabase: SupabaseClient,
  deviceType: string,
  metrics: Record<string, number>
): Promise<MultivariateExplanation | null> {
  const { data: modelRow } = await supabase
    .from('device_ml_models')
    .select('feature_names, feature_medians, model, trained_at, sample_count, score_threshold')
    .eq('device_type', deviceType)
    .maybeSingle()

  if (!modelRow) return null

  const featureNames: string[] = modelRow.feature_names
  const medians: Record<string, number> = modelRow.feature_medians
  const vector = featureNames.map((f) => metrics[f] ?? medians[f] ?? 0)

  const { score: rawScore, topFeatures } = scoreIsolationForest(modelRow.model as IsolationForestModel, vector)

  // Rescale against this model's own training-data-calibrated threshold so
  // the ML score lands on the same 0..1 "how anomalous, relative to this
  // device type's own history" scale as the EWMA score, and the platform's
  // single anomalyThreshold setting means the same thing for both signals.
  const threshold = Number(modelRow.score_threshold ?? 0.6)
  const normalized = threshold <= 0.5 ? (rawScore > 0.5 ? 1 : 0) : Math.max(0, Math.min(1, (rawScore - 0.5) / (threshold - 0.5)))

  return {
    score: Number(normalized.toFixed(3)),
    trainedAt: modelRow.trained_at,
    sampleCount: modelRow.sample_count,
    topFeatures: topFeatures.map((f) => ({
      feature: f.feature,
      value: Number((metrics[f.feature] ?? medians[f.feature] ?? 0).toFixed(3)),
      contribution: Number(f.contribution.toFixed(3)),
    })),
  }
}

// Fleet correlation: a shared-cause event is worth flagging distinctly from
// N independent single-device incidents. Window and device-count are
// deliberately conservative — this should only fire for genuinely
// coordinated activity, not "it's a hot day and three thermostats agree".
const FLEET_CORRELATION_WINDOW_MINUTES = 10
const FLEET_CORRELATION_MIN_DEVICES = 3

async function checkFleetCorrelation(
  supabase: SupabaseClient,
  ownerId: string,
  triggeringDeviceId: string,
  triggeringDeviceName: string
): Promise<void> {
  const { data: ownerDevices } = await supabase
    .from('devices')
    .select('id, name')
    .eq('owner_id', ownerId)

  const deviceIds = (ownerDevices ?? []).map((d) => d.id)
  if (deviceIds.length < FLEET_CORRELATION_MIN_DEVICES) return

  const windowStart = new Date(Date.now() - FLEET_CORRELATION_WINDOW_MINUTES * 60 * 1000).toISOString()

  const { data: recentAnomalies } = await supabase
    .from('telemetry')
    .select('device_id')
    .in('device_id', deviceIds)
    .eq('is_anomaly', true)
    .gte('created_at', windowStart)

  const affectedDeviceIds = new Set((recentAnomalies ?? []).map((r) => r.device_id))
  affectedDeviceIds.add(triggeringDeviceId)

  if (affectedDeviceIds.size < FLEET_CORRELATION_MIN_DEVICES) return

  const deviceNameById = new Map((ownerDevices ?? []).map((d) => [d.id, d.name]))
  deviceNameById.set(triggeringDeviceId, triggeringDeviceName)
  const affected = Array.from(affectedDeviceIds).map((id) => ({ device_id: id, name: deviceNameById.get(id) ?? id }))

  // Reuse an already-open fleet incident from within the same window
  // instead of spawning a new one for every device that joins the pattern.
  // Scoped to this owner — otherwise two different owners' devices tripping
  // fleet correlation in the same window could merge into one incident.
  const { data: existing } = await supabase
    .from('incidents')
    .select('id, metadata')
    .eq('metadata->>type', 'fleet_correlation')
    .eq('owner_id', ownerId)
    .neq('status', 'resolved')
    .gte('created_at', windowStart)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const description = `${affected.length} devices reporting anomalies within ${FLEET_CORRELATION_WINDOW_MINUTES} minutes of each other: ${affected.map((d) => d.name).join(', ')}. This pattern is more consistent with a shared cause — a network event, a coordinated attack, or a bad firmware push — than ${affected.length} unrelated device failures.`

  if (existing) {
    const priorAffected = (existing.metadata as { affected_devices?: { device_id: string; name: string }[] })?.affected_devices ?? []
    const merged = new Map(priorAffected.map((d) => [d.device_id, d]))
    const newlyAffected = affected.filter((d) => !merged.has(d.device_id))
    for (const d of affected) merged.set(d.device_id, d)

    await supabase
      .from('incidents')
      .update({
        description,
        metadata: { type: 'fleet_correlation', affected_devices: Array.from(merged.values()), window_minutes: FLEET_CORRELATION_WINDOW_MINUTES },
      })
      .eq('id', existing.id)

    // Only re-notify/re-audit when a new device actually joined the
    // pattern — not on every reading from devices already counted.
    if (newlyAffected.length > 0) {
      await dispatchAlert(supabase, ownerId, {
        id: existing.id,
        title: `Coordinated anomaly across ${merged.size} devices`,
        description,
        alert_level: 'critical',
        device_name: `${merged.size} devices`,
      })

      await supabase.from('audit_log').insert({
        action: 'incident.fleet_correlation_updated',
        entity_type: 'incident',
        entity_id: existing.id,
        metadata: { newly_affected: newlyAffected.map((d) => d.device_id), total_affected: merged.size },
      })
    }
    return
  }

  const { data: incident, error } = await supabase
    .from('incidents')
    .insert({
      title: `Coordinated anomaly across ${affected.length} devices`,
      description,
      device_id: null,
      owner_id: ownerId,
      alert_level: 'critical',
      metadata: { type: 'fleet_correlation', affected_devices: affected, window_minutes: FLEET_CORRELATION_WINDOW_MINUTES },
    })
    .select()
    .single()

  if (error) {
    console.error('Failed to create fleet correlation incident:', error)
    return
  }

  await dispatchAlert(supabase, ownerId, {
    id: incident.id,
    title: incident.title,
    description: incident.description,
    alert_level: incident.alert_level,
    device_name: `${affected.length} devices`,
  })

  await supabase.from('audit_log').insert({
    action: 'incident.fleet_correlation_detected',
    entity_type: 'incident',
    entity_id: incident.id,
    metadata: { affected_device_count: affected.length, device_ids: affected.map((d) => d.device_id) },
  })
}

function describeAnomaly(explanation: AnomalyExplanation): string {
  if (explanation.primaryFactor === 'multivariate' && explanation.multivariate) {
    const features = explanation.multivariate.topFeatures.map((f) => f.feature).join(', ')
    return `Unusual combination of ${features || 'several metrics'} for this device type — no single metric is out of range on its own, but the pattern across them doesn't match this device type's learned history (multivariate score ${explanation.multivariate.score.toFixed(2)}).`
  }
  const primary = explanation.metrics.find((m) => m.metric === explanation.primaryFactor)
  if (!primary) return 'Sensor readings outside normal parameters.'
  if (primary.mode === 'baseline' && primary.mean !== undefined && primary.stddev !== undefined && primary.zScore !== undefined) {
    return `${primary.metric} is unusual for this device: ${primary.value} vs a typical ${primary.mean.toFixed(1)} ± ${primary.stddev.toFixed(1)} (${primary.zScore.toFixed(1)}σ).`
  }
  return `${primary.metric} reading of ${primary.value} is outside the expected range (this device's baseline is still warming up).`
}
