import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { extractNumericMetrics } from '../_shared/metrics.ts'
import { fitIsolationForest, scoreIsolationForest } from '../_shared/isolationForest.ts'
import { corsHeadersFor } from '../_shared/cors.ts'

// Constant-time string comparison — a plain `!==` on the shared secret would
// leak timing information proportional to how many leading characters
// match, in principle allowing the secret to be guessed byte-by-byte.
function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const bufA = enc.encode(a)
  const bufB = enc.encode(b)
  // Compare against a fixed-length buffer so length differences don't
  // themselves short-circuit the comparison time.
  const len = Math.max(bufA.length, bufB.length, 1)
  const paddedA = new Uint8Array(len)
  const paddedB = new Uint8Array(len)
  paddedA.set(bufA)
  paddedB.set(bufB)
  let diff = bufA.length ^ bufB.length
  for (let i = 0; i < len; i++) {
    diff |= paddedA[i] ^ paddedB[i]
  }
  return diff === 0
}

// Below this many recent readings for a device type, a trained model would
// just be fitting noise — same spirit as telemetry-ingestion's
// WARMUP_SAMPLES, but at the "is there enough history to train at all"
// level.
const MIN_TRAINING_SAMPLES = 50
const MAX_TRAINING_SAMPLES = 5000
// A metric has to show up in at least this fraction of a device type's
// readings to be treated as a stable feature of the model — a one-off
// field from a single odd payload shouldn't shape the model's dimensions.
const MIN_FEATURE_COVERAGE = 0.5

serve(async (req) => {
  const corsHeaders = corsHeadersFor(req, 'x-cron-secret')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Invoked on a schedule by pg_cron (see the migration that creates
    // this table), not by a signed-in person — there's no user JWT for a
    // cron trigger to carry, so this checks a shared secret kept in
    // Supabase Vault instead of the normal auth path.
    const providedSecret = req.headers.get('x-cron-secret')
    const { data: expectedSecret } = await supabase.rpc('get_ml_training_cron_secret')

    if (!expectedSecret || !providedSecret || !timingSafeEqual(providedSecret, expectedSecret)) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const { data: deviceTypeRows } = await supabase.from('devices').select('device_type')
    const deviceTypes = Array.from(new Set((deviceTypeRows ?? []).map((d) => d.device_type as string)))

    const results: Record<string, unknown>[] = []
    for (const deviceType of deviceTypes) {
      results.push({ device_type: deviceType, ...(await trainDeviceType(supabase, deviceType)) })
    }

    return new Response(JSON.stringify({ success: true, results }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('ML training run failed:', error)
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})

async function trainDeviceType(supabase: SupabaseClient, deviceType: string): Promise<Record<string, unknown>> {
  const { data: devices } = await supabase.from('devices').select('id').eq('device_type', deviceType)
  const deviceIds = (devices ?? []).map((d) => d.id as string)
  if (deviceIds.length === 0) return { trained: false, reason: 'no devices of this type' }

  const { data: rows } = await supabase
    .from('telemetry')
    .select('sensor_data')
    .in('device_id', deviceIds)
    .order('created_at', { ascending: false })
    .limit(MAX_TRAINING_SAMPLES)

  const samples = rows ?? []
  if (samples.length < MIN_TRAINING_SAMPLES) {
    return { trained: false, reason: `only ${samples.length} samples, need ${MIN_TRAINING_SAMPLES}` }
  }

  const extracted = samples.map((r) => extractNumericMetrics(r.sensor_data as Record<string, unknown>))

  const coverage = new Map<string, number>()
  for (const metrics of extracted) {
    for (const key of Object.keys(metrics)) {
      coverage.set(key, (coverage.get(key) ?? 0) + 1)
    }
  }
  const featureNames = Array.from(coverage.entries())
    .filter(([, count]) => count / samples.length >= MIN_FEATURE_COVERAGE)
    .map(([key]) => key)
    .sort()

  if (featureNames.length < 2) {
    return {
      trained: false,
      reason: `only ${featureNames.length} stable numeric metric(s) across readings — need at least 2 for a multivariate model`,
    }
  }

  const medians: Record<string, number> = {}
  for (const feature of featureNames) {
    const values = extracted
      .map((m) => m[feature])
      .filter((v): v is number => v !== undefined)
      .sort((a, b) => a - b)
    medians[feature] = values[Math.floor(values.length / 2)]
  }

  const vectors = extracted.map((metrics) => featureNames.map((f) => metrics[f] ?? medians[f]))
  const model = fitIsolationForest(vectors, featureNames)

  // Calibrate the threshold against this device type's OWN training data:
  // the score at the 95th percentile becomes "1.0" once normalized at
  // scoring time, so roughly the most unusual 5% of historical readings
  // would have tripped it — consistent with how the EWMA baseline treats
  // its own device's history as the reference frame, not a fixed constant.
  const trainingScores = vectors.map((v) => scoreIsolationForest(model, v).score).sort((a, b) => a - b)
  const scoreThreshold = trainingScores[Math.floor(trainingScores.length * 0.95)] ?? 0.6

  const { error } = await supabase.from('device_ml_models').upsert(
    {
      device_type: deviceType,
      feature_names: featureNames,
      feature_medians: medians,
      model,
      sample_count: samples.length,
      score_threshold: scoreThreshold,
      trained_at: new Date().toISOString(),
    },
    { onConflict: 'device_type' }
  )

  if (error) {
    console.error(`Failed to store ML model for ${deviceType}:`, error)
    return { trained: false, reason: 'storage error' }
  }

  return { trained: true, sample_count: samples.length, feature_names: featureNames, score_threshold: Number(scoreThreshold.toFixed(3)) }
}
