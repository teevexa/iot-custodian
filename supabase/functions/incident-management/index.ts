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

    // Incident stats — computed directly. (There is no get_incident_stats
    // Postgres function in the migrations, so this used to always fail over
    // to the manual path below anyway; the RPC round-trip was pure overhead.)
    if (method === 'GET' && path === '/incidents/stats') {
      const [
        { count: totalIncidents },
        { count: newIncidents },
        { count: investigatingIncidents },
        { count: resolvedIncidents },
        { count: criticalIncidents }
      ] = await Promise.all([
        supabase.from('incidents').select('*', { count: 'exact', head: true }),
        supabase.from('incidents').select('*', { count: 'exact', head: true }).eq('status', 'new'),
        supabase.from('incidents').select('*', { count: 'exact', head: true }).eq('status', 'investigating'),
        supabase.from('incidents').select('*', { count: 'exact', head: true }).eq('status', 'resolved'),
        supabase.from('incidents').select('*', { count: 'exact', head: true }).eq('alert_level', 'critical')
      ])

      return new Response(
        JSON.stringify({
          stats: {
            total: totalIncidents || 0,
            new: newIncidents || 0,
            investigating: investigatingIncidents || 0,
            resolved: resolvedIncidents || 0,
            critical: criticalIncidents || 0
          }
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Get incidents with device information. RLS scopes results to incidents
    // tied to the caller's devices, incidents assigned to them, or
    // device-less incidents.
    if (method === 'GET' && path === '/incidents') {
      const { data: incidents, error } = await supabase
        .from('incidents')
        .select(`
          *,
          device:devices(name, device_type, location),
          assigned_user:profiles!incidents_assigned_to_fkey(full_name, email)
        `)
        .order('created_at', { ascending: false })

      if (error) throw error

      return new Response(
        JSON.stringify({ incidents }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Update incident status/assignment. RLS restricts writes to incidents
    // the caller owns (via device) or is assigned to.
    if (method === 'PUT' && path.startsWith('/incidents/')) {
      const incidentId = path.split('/')[2]

      const { data: existing } = await supabase
        .from('incidents')
        .select('assigned_to')
        .eq('id', incidentId)
        .maybeSingle()
      const previousAssignedTo = existing?.assigned_to ?? null

      // If resolving incident, set resolved_at timestamp
      if (data.status === 'resolved' && !data.resolved_at) {
        data.resolved_at = new Date().toISOString()
      }

      const { data: incident, error } = await supabase
        .from('incidents')
        .update(data)
        .eq('id', incidentId)
        .select(`
          *,
          device:devices(name, device_type, location),
          assigned_user:profiles!incidents_assigned_to_fkey(full_name, email)
        `)
        .maybeSingle()

      if (error) throw error
      if (!incident) {
        return new Response(
          JSON.stringify({ error: 'Incident not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Notify the newly assigned user, if assignment actually changed.
      if (data.assigned_to && data.assigned_to !== previousAssignedTo) {
        await supabase
          .from('notifications')
          .insert({
            user_id: data.assigned_to,
            incident_id: incident.id,
            notification_type: 'incident_assigned',
            title: 'New Incident Assigned',
            message: `You have been assigned to incident: ${incident.title}`,
            metadata: {
              incident_id: incident.id,
              alert_level: incident.alert_level
            }
          })
      }

      await supabase.from('audit_log').insert({
        actor_user_id: user.id,
        action: data.status ? 'incident.status_changed' : 'incident.updated',
        entity_type: 'incident',
        entity_id: incident.id,
        metadata: { changes: data },
      })

      return new Response(
        JSON.stringify({ incident }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    return new Response(
      JSON.stringify({ error: 'Method not allowed' }),
      { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    console.error('Error in incident management:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
