import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeadersFor } from '../_shared/cors.ts'

const VALID_STATUSES = ['new', 'investigating', 'resolved']
const VALID_ALERT_LEVELS = ['critical', 'warning', 'info']
// Fields a caller may change via PUT /incidents/:id. device_id and owner_id
// are deliberately excluded — reassigning an incident to a different
// device is also blocked at the DB layer (protect_incident_reassignment
// trigger), but stripping it here means a bad attempt gets a clear 400
// instead of a raw trigger exception surfacing as a 500.
const UPDATABLE_FIELDS = ['status', 'alert_level', 'title', 'description', 'assigned_to', 'metadata'] as const

const INCIDENT_SELECT = `
  *,
  device:devices(name, device_type, location),
  assigned_user:profiles!incidents_assigned_to_fkey(full_name, email)
`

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

    // Service-role client, used only for the one write RLS can't allow a
    // regular user to make directly: inserting a notification for someone
    // else (the newly-assigned analyst). Every query below this point that
    // touches data the caller shouldn't unconditionally see still goes
    // through the caller-scoped `supabase` client above.
    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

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
    // device-less incidents they own.
    if (method === 'GET' && path === '/incidents') {
      const { data: incidents, error } = await supabase
        .from('incidents')
        .select(INCIDENT_SELECT)
        .order('created_at', { ascending: false })

      if (error) throw error

      return new Response(
        JSON.stringify({ incidents }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Manually open an incident (not tied to an automatic anomaly
    // detection). Device is optional; if given, RLS requires the caller to
    // own it. Without one, it's owned directly by the caller.
    if (method === 'POST' && path === '/incidents') {
      const title = typeof data?.title === 'string' ? data.title.trim() : ''
      if (!title) {
        return new Response(
          JSON.stringify({ error: 'title is required' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      const alertLevel = data?.alert_level ?? 'info'
      if (!VALID_ALERT_LEVELS.includes(alertLevel)) {
        return new Response(
          JSON.stringify({ error: `alert_level must be one of ${VALID_ALERT_LEVELS.join(', ')}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: incident, error } = await supabase
        .from('incidents')
        .insert({
          title,
          description: typeof data?.description === 'string' ? data.description : null,
          device_id: data?.device_id ?? null,
          owner_id: data?.device_id ? null : user.id,
          alert_level: alertLevel,
          status: 'new',
          metadata: { type: 'manual', opened_by: user.id },
        })
        .select(INCIDENT_SELECT)
        .single()

      if (error) throw error

      await supabase.from('audit_log').insert({
        actor_user_id: user.id,
        action: 'incident.created',
        entity_type: 'incident',
        entity_id: incident.id,
        metadata: { title, device_id: data?.device_id ?? null },
      })

      return new Response(
        JSON.stringify({ incident }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Update incident status/assignment/etc. RLS restricts writes to
    // incidents the caller owns (via device) or is assigned to; the DB-level
    // protect_incident_reassignment trigger additionally blocks changing
    // device_id/owner_id unless the caller owns the target device or is an
    // admin. Only an explicit allowlist of fields can be changed via this
    // path in the first place.
    if (method === 'PUT' && path.startsWith('/incidents/')) {
      const incidentId = path.split('/')[2]

      if (data?.status !== undefined && !VALID_STATUSES.includes(data.status)) {
        return new Response(
          JSON.stringify({ error: `status must be one of ${VALID_STATUSES.join(', ')}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      if (data?.alert_level !== undefined && !VALID_ALERT_LEVELS.includes(data.alert_level)) {
        return new Response(
          JSON.stringify({ error: `alert_level must be one of ${VALID_ALERT_LEVELS.join(', ')}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const updates: Record<string, unknown> = {}
      for (const field of UPDATABLE_FIELDS) {
        if (data?.[field] !== undefined) updates[field] = data[field]
      }
      if (Object.keys(updates).length === 0) {
        return new Response(
          JSON.stringify({ error: 'No updatable fields provided' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: existing } = await supabase
        .from('incidents')
        .select('assigned_to')
        .eq('id', incidentId)
        .maybeSingle()
      const previousAssignedTo = existing?.assigned_to ?? null

      // If resolving incident, set resolved_at timestamp
      if (updates.status === 'resolved' && !updates.resolved_at) {
        updates.resolved_at = new Date().toISOString()
      }

      const { data: incident, error } = await supabase
        .from('incidents')
        .update(updates)
        .eq('id', incidentId)
        .select(INCIDENT_SELECT)
        .maybeSingle()

      if (error) throw error
      if (!incident) {
        return new Response(
          JSON.stringify({ error: 'Incident not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Notify the newly assigned user, if assignment actually changed.
      // Uses the service-role client since the target isn't the caller —
      // notifications RLS only allows inserting for yourself.
      if (updates.assigned_to && updates.assigned_to !== previousAssignedTo) {
        await adminClient
          .from('notifications')
          .insert({
            user_id: updates.assigned_to,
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
        action: updates.status ? 'incident.status_changed' : 'incident.updated',
        entity_type: 'incident',
        entity_id: incident.id,
        metadata: { changes: updates },
      })

      return new Response(
        JSON.stringify({ incident }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Comments on an incident — RLS scopes both to anyone who can already
    // see the incident (owner, assignee, or admin).
    if (method === 'GET' && path.match(/^\/incidents\/[^/]+\/comments$/)) {
      const incidentId = path.split('/')[2]
      const { data: comments, error } = await supabase
        .from('incident_comments')
        .select('id, incident_id, author_user_id, body, created_at, author:profiles!incident_comments_author_user_id_fkey(full_name, email)')
        .eq('incident_id', incidentId)
        .order('created_at', { ascending: true })

      if (error) throw error

      return new Response(
        JSON.stringify({ comments }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (method === 'POST' && path.match(/^\/incidents\/[^/]+\/comments$/)) {
      const incidentId = path.split('/')[2]
      const commentBody = typeof data?.body === 'string' ? data.body.trim() : ''
      if (!commentBody) {
        return new Response(
          JSON.stringify({ error: 'body is required' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: comment, error } = await supabase
        .from('incident_comments')
        .insert({ incident_id: incidentId, author_user_id: user.id, body: commentBody })
        .select('id, incident_id, author_user_id, body, created_at, author:profiles!incident_comments_author_user_id_fkey(full_name, email)')
        .single()

      if (error) throw error

      await supabase.from('audit_log').insert({
        actor_user_id: user.id,
        action: 'incident.commented',
        entity_type: 'incident',
        entity_id: incidentId,
        metadata: {},
      })

      return new Response(
        JSON.stringify({ comment }),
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
