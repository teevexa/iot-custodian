import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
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

    // Forward the caller's JWT so PostgREST/RLS resolves auth.uid() to the
    // real signed-in user instead of running every query as anon.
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

    const body = await req.json()
    const { path, method = 'GET', data } = body || {}

    if (!path) {
      return new Response(
        JSON.stringify({ error: 'Path is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const logAudit = (action: string, entityId: string, metadata: Record<string, unknown> = {}) =>
      supabase.from('audit_log').insert({
        actor_user_id: user.id,
        action,
        entity_type: 'device',
        entity_id: entityId,
        metadata,
      })

    // List devices owned by the caller (RLS scopes this to owner_id = auth.uid()),
    // enriched with 24h telemetry/anomaly counts.
    if (method === 'GET' && path === '/devices') {
      const { data: devices, error } = await supabase
        .from('devices')
        .select('*')
        .order('created_at', { ascending: false })

      if (error) throw error

      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

      const devicesWithStats = await Promise.all(
        (devices ?? []).map(async (device) => {
          const { count: telemetryCount } = await supabase
            .from('telemetry')
            .select('*', { count: 'exact', head: true })
            .eq('device_id', device.id)
            .gte('created_at', since)

          const { count: anomalyCount } = await supabase
            .from('telemetry')
            .select('*', { count: 'exact', head: true })
            .eq('device_id', device.id)
            .eq('is_anomaly', true)
            .gte('created_at', since)

          return {
            ...device,
            stats: {
              telemetry_count_24h: telemetryCount || 0,
              anomaly_count_24h: anomalyCount || 0,
              uptime: device.last_heartbeat
                ? Math.max(0, 100 - Math.floor((Date.now() - new Date(device.last_heartbeat).getTime()) / (1000 * 60)))
                : 0
            }
          }
        })
      )

      return new Response(
        JSON.stringify({ devices: devicesWithStats }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Create a new device, owned by the caller. owner_id always comes from the
    // verified session — never from the request body.
    if (method === 'POST' && path === '/devices') {
      if (!data?.name || !data?.device_type) {
        return new Response(
          JSON.stringify({ error: 'name and device_type are required' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: device, error } = await supabase
        .from('devices')
        .insert({
          name: data.name,
          device_type: data.device_type,
          firmware_version: data.firmware_version,
          location: data.location,
          metadata: data.metadata || {},
          owner_id: user.id,
        })
        .select()
        .single()

      if (error) throw error

      await logAudit('device.created', device.id, { name: device.name, device_type: device.device_type })

      return new Response(
        JSON.stringify({ device }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Update a device. RLS restricts this to devices owned by the caller;
    // the explicit owner_id filter below gives a clean 404 instead of a
    // silent no-op when someone tries to touch a device they don't own.
    if (method === 'PUT' && path.startsWith('/devices/')) {
      const deviceId = path.split('/')[2]

      const { data: device, error } = await supabase
        .from('devices')
        .update(data)
        .eq('id', deviceId)
        .eq('owner_id', user.id)
        .select()
        .maybeSingle()

      if (error) throw error
      if (!device) {
        return new Response(
          JSON.stringify({ error: 'Device not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      await logAudit('device.updated', device.id, { changes: data })

      return new Response(
        JSON.stringify({ device }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Delete a device, scoped to the caller's ownership.
    if (method === 'DELETE' && path.startsWith('/devices/')) {
      const deviceId = path.split('/')[2]

      const { error, count } = await supabase
        .from('devices')
        .delete({ count: 'exact' })
        .eq('id', deviceId)
        .eq('owner_id', user.id)

      if (error) throw error
      if (!count) {
        return new Response(
          JSON.stringify({ error: 'Device not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      await logAudit('device.deleted', deviceId)

      return new Response(
        JSON.stringify({ success: true }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    return new Response(
      JSON.stringify({ error: 'Method not allowed' }),
      { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    console.error('Error in device management:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
