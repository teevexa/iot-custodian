import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeadersFor } from '../_shared/cors.ts'
import { generateApiKey, hashApiKey, lastFour } from '../_shared/deviceApiKey.ts'

// Seeds sample devices/incidents/telemetry for a brand-new account so the
// platform isn't empty on first login. Runs as service role specifically
// so it can write synthetic anomaly_score/is_anomaly values directly —
// something no client-authenticated path is allowed to do any more (real
// telemetry only ever gets those values from the scoring pipeline in
// telemetry-ingestion). Still fully scoped to the caller: every row
// created here is owned by the verified caller, same as if they'd created
// it by hand.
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

    // Refuse if this account already has devices — this is a first-run
    // seed, not a "add more demo data" button.
    const { count: existingDevices } = await supabase
      .from('devices')
      .select('*', { count: 'exact', head: true })
    if ((existingDevices ?? 0) > 0) {
      return new Response(
        JSON.stringify({ error: 'This account already has devices' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const deviceSeeds = [
      { name: 'Temperature Sensor 001', device_type: 'sensor', firmware_version: '1.2.3', location: 'Server Room A', status: 'online', metadata: { temperature: 23.5, humidity: 45 } },
      { name: 'Security Camera 002', device_type: 'camera', firmware_version: '2.1.0', location: 'Main Entrance', status: 'online', metadata: { resolution: '1080p', night_vision: true } },
      { name: 'Network Switch 003', device_type: 'network', firmware_version: '3.4.1', location: 'Network Closet', status: 'offline', metadata: { ports: 24, poe_enabled: true } },
    ]

    const devices = []
    for (const seed of deviceSeeds) {
      const rawKey = generateApiKey()
      const { data: device, error } = await adminClient
        .from('devices')
        .insert({
          ...seed,
          owner_id: user.id,
          api_key_hash: await hashApiKey(rawKey),
          api_key_last_four: lastFour(rawKey),
          last_heartbeat: seed.status === 'online' ? new Date().toISOString() : null,
        })
        .select()
        .single()
      if (error) throw error
      devices.push(device)
    }

    const { error: incidentError } = await adminClient.from('incidents').insert([
      {
        title: 'High CPU Usage Detected',
        description: 'Temperature sensor showing elevated CPU usage above normal thresholds',
        device_id: devices[0]?.id,
        status: 'new',
        alert_level: 'warning',
        metadata: { cpu_usage: 85, threshold: 70 },
      },
      {
        title: 'Unauthorized Access Attempt',
        description: 'Multiple failed login attempts detected from suspicious IP address',
        device_id: devices[1]?.id,
        status: 'investigating',
        alert_level: 'critical',
        assigned_to: user.id,
        metadata: { ip_address: '192.168.1.100', attempts: 5 },
      },
      {
        title: 'Network Device Offline',
        description: 'Network switch has been offline for more than 30 minutes',
        device_id: devices[2]?.id,
        status: 'resolved',
        alert_level: 'critical',
        resolved_at: new Date().toISOString(),
        metadata: { offline_duration: 35 },
      },
    ])
    if (incidentError) throw incidentError

    const telemetryData = []
    const now = new Date()
    for (let i = 0; i < 48; i++) {
      const timestamp = new Date(now.getTime() - i * 30 * 60 * 1000)
      for (const device of devices) {
        const sensorData =
          device.device_type === 'sensor'
            ? { temperature: 20 + Math.random() * 10, humidity: 40 + Math.random() * 20, cpu_usage: 20 + Math.random() * 60 }
            : device.device_type === 'camera'
              ? { motion_detected: Math.random() > 0.8, recording_status: 'active', storage_usage: 60 + Math.random() * 30 }
              : { port_status: 'active', throughput: Math.random() * 1000, error_rate: Math.random() * 5 }

        const anomalyScore = Math.random()
        telemetryData.push({
          device_id: device.id,
          timestamp: timestamp.toISOString(),
          sensor_data: sensorData,
          anomaly_score: anomalyScore,
          is_anomaly: anomalyScore > 0.8,
        })
      }
    }
    const { error: telemetryError } = await adminClient.from('telemetry').insert(telemetryData)
    if (telemetryError) throw telemetryError

    await adminClient.from('audit_log').insert({
      actor_user_id: user.id,
      action: 'demo_data.created',
      entity_type: 'device',
      entity_id: devices[0]?.id ?? null,
      metadata: { device_count: devices.length },
    })

    return new Response(
      JSON.stringify({ success: true, device_count: devices.length }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (error) {
    console.error('Error in demo-data:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
