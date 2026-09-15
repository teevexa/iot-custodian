import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { sendToChannel, AlertChannel } from '../_shared/alertRouting.ts'
import { corsHeadersFor } from '../_shared/cors.ts'
import { checkRateLimit, rateLimitResponse } from '../_shared/rateLimit.ts'

const VALID_TYPES = ['slack', 'pagerduty', 'opsgenie']
const VALID_SEVERITIES = ['info', 'warning', 'critical']
const CONFIG_KEY: Record<string, string> = { slack: 'webhook_url', pagerduty: 'routing_key', opsgenie: 'api_key' }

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
        entity_type: 'alert_channel',
        entity_id: entityId,
        metadata,
      })

    if (method === 'GET' && path === '/channels') {
      const { data: channels, error } = await supabase
        .from('alert_channels')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw error
      return new Response(
        JSON.stringify({ channels }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (method === 'POST' && path === '/channels') {
      const { channel_type, name, min_severity = 'warning', ...config } = data || {}
      if (!VALID_TYPES.includes(channel_type)) {
        return new Response(
          JSON.stringify({ error: `channel_type must be one of ${VALID_TYPES.join(', ')}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      const configKey = CONFIG_KEY[channel_type]
      if (!name || !config[configKey]) {
        return new Response(
          JSON.stringify({ error: `name and ${configKey} are required` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      // Slack webhooks always live at this exact domain — this closes off
      // using the "Slack channel" config as a generic SSRF-capable webhook
      // (the server would otherwise POST an attacker-influenced payload to
      // whatever URL was stored here on every future incident).
      if (channel_type === 'slack' && !/^https:\/\/hooks\.slack\.com\//.test(config[configKey])) {
        return new Response(
          JSON.stringify({ error: 'Slack webhook URL must start with https://hooks.slack.com/' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
      if (!VALID_SEVERITIES.includes(min_severity)) {
        return new Response(
          JSON.stringify({ error: `min_severity must be one of ${VALID_SEVERITIES.join(', ')}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const { data: channel, error } = await supabase
        .from('alert_channels')
        .insert({
          owner_id: user.id,
          channel_type,
          name,
          min_severity,
          config: { [configKey]: config[configKey] },
        })
        .select()
        .single()
      if (error) throw error

      await logAudit('alert_channel.created', channel.id, { channel_type, name })

      return new Response(
        JSON.stringify({ channel }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (method === 'PUT' && path.startsWith('/channels/')) {
      const channelId = path.split('/')[2]
      const updates: Record<string, unknown> = {}
      if (typeof data?.enabled === 'boolean') updates.enabled = data.enabled
      if (typeof data?.min_severity === 'string' && VALID_SEVERITIES.includes(data.min_severity)) updates.min_severity = data.min_severity
      if (typeof data?.name === 'string') updates.name = data.name

      const { data: channel, error } = await supabase
        .from('alert_channels')
        .update(updates)
        .eq('id', channelId)
        .select()
        .maybeSingle()
      if (error) throw error
      if (!channel) {
        return new Response(
          JSON.stringify({ error: 'Channel not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      await logAudit('alert_channel.updated', channelId, { updates })

      return new Response(
        JSON.stringify({ channel }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    if (method === 'DELETE' && path.startsWith('/channels/')) {
      const channelId = path.split('/')[2]
      const { error, count } = await supabase
        .from('alert_channels')
        .delete({ count: 'exact' })
        .eq('id', channelId)
      if (error) throw error
      if (!count) {
        return new Response(
          JSON.stringify({ error: 'Channel not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      await logAudit('alert_channel.deleted', channelId)

      return new Response(
        JSON.stringify({ success: true }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Sends a real, synthetic test incident through the channel right now.
    if (method === 'POST' && path === '/test') {
      const withinRateLimit = await checkRateLimit(supabase, `alert-test:${user.id}`, 10, 60)
      if (!withinRateLimit) return rateLimitResponse(corsHeaders)

      const channelId = data?.channel_id
      const { data: channel, error } = await supabase
        .from('alert_channels')
        .select('*')
        .eq('id', channelId)
        .maybeSingle()
      if (error) throw error
      if (!channel) {
        return new Response(
          JSON.stringify({ error: 'Channel not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      const result = await sendToChannel(channel as AlertChannel, {
        id: `test-${Date.now()}`,
        title: 'Test alert from IoT Custodian',
        description: `This is a test delivery to confirm your ${channel.channel_type} integration is configured correctly.`,
        alert_level: 'warning',
        device_name: 'Test Device',
      })

      await supabase
        .from('alert_channels')
        .update({ last_delivery_at: new Date().toISOString(), last_delivery_ok: result.ok })
        .eq('id', channelId)

      await logAudit('alert_channel.tested', channelId, { ok: result.ok })

      if (!result.ok) {
        return new Response(
          JSON.stringify({ success: false, error: result.error || `Delivery failed (HTTP ${result.status ?? 'unknown'})` }),
          { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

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
    console.error('Error in alert-routing:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
