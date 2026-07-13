import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const VALID_ROLES = ['admin', 'device_owner', 'security_analyst']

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

    // Caller-scoped client: who is making this request, and are they an admin.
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

    if (callerProfile?.role !== 'admin') {
      return new Response(
        JSON.stringify({ error: 'Admin access required' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Admin-privileged client: only reachable past the check above. Needed
    // for auth.admin.* (invite/delete/list auth metadata) which no RLS-scoped
    // client can do — that data lives outside what PostgREST exposes.
    const adminClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const logAudit = (action: string, entityId: string, metadata: Record<string, unknown> = {}) =>
      supabase.from('audit_log').insert({
        actor_user_id: user.id,
        action,
        entity_type: 'user',
        entity_id: entityId,
        metadata,
      })

    const body = await req.json()
    const { path, method = 'GET', data } = body || {}

    if (!path) {
      return new Response(
        JSON.stringify({ error: 'Path is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // List every user, enriched with real auth status (confirmed/last
    // sign-in — not derivable from the profiles table alone) and how many
    // devices they own.
    if (method === 'GET' && path === '/users') {
      const [{ data: profiles, error: profilesError }, { data: authList, error: authError }, { data: devices }] =
        await Promise.all([
          supabase.from('profiles').select('*').order('created_at', { ascending: false }),
          adminClient.auth.admin.listUsers({ perPage: 1000 }),
          supabase.from('devices').select('owner_id'),
        ])

      if (profilesError) throw profilesError
      if (authError) throw authError

      const deviceCounts = new Map<string, number>()
      for (const d of devices ?? []) {
        deviceCounts.set(d.owner_id, (deviceCounts.get(d.owner_id) ?? 0) + 1)
      }
      const authById = new Map((authList?.users ?? []).map((u) => [u.id, u]))

      const users = (profiles ?? []).map((profile) => {
        const authUser = authById.get(profile.user_id)
        return {
          ...profile,
          status: authUser?.email_confirmed_at ? 'active' : 'pending',
          last_sign_in_at: authUser?.last_sign_in_at ?? null,
          devices_managed: deviceCounts.get(profile.user_id) ?? 0,
        }
      })

      return new Response(
        JSON.stringify({ users }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Invite a new user by email. Supabase sends the actual invite email —
    // no email provider integration needed on our side for this path.
    if (method === 'POST' && path === '/users/invite') {
      const { email, full_name, role } = data || {}
      if (!email || !VALID_ROLES.includes(role)) {
        return new Response(
          JSON.stringify({ error: 'email and a valid role are required' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: invited, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(email, {
        data: { full_name },
      })
      if (inviteError) throw inviteError

      // handle_new_user() already created the profile with the default role;
      // set the role the admin actually chose.
      if (role !== 'device_owner') {
        await adminClient.from('profiles').update({ role }).eq('user_id', invited.user.id)
      }

      await logAudit('user.invited', invited.user.id, { email, role })

      return new Response(
        JSON.stringify({ user: { id: invited.user.id, email, role } }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Change a user's role.
    if (method === 'PUT' && path.startsWith('/users/')) {
      const targetUserId = path.split('/')[2]
      const { role } = data || {}
      if (!VALID_ROLES.includes(role)) {
        return new Response(
          JSON.stringify({ error: 'A valid role is required' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: profile, error } = await adminClient
        .from('profiles')
        .update({ role })
        .eq('user_id', targetUserId)
        .select()
        .maybeSingle()

      if (error) throw error
      if (!profile) {
        return new Response(
          JSON.stringify({ error: 'User not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      await logAudit('user.role_changed', targetUserId, { role })

      return new Response(
        JSON.stringify({ user: profile }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Remove a user entirely (auth + profile, via FK cascade).
    if (method === 'DELETE' && path.startsWith('/users/')) {
      const targetUserId = path.split('/')[2]

      if (targetUserId === user.id) {
        return new Response(
          JSON.stringify({ error: 'You cannot delete your own account' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { error } = await adminClient.auth.admin.deleteUser(targetUserId)
      if (error) throw error

      await logAudit('user.deleted', targetUserId)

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
    console.error('Error in user management:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
