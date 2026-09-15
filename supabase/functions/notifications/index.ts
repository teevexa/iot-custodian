import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeadersFor } from '../_shared/cors.ts'
import { checkRateLimit, rateLimitResponse } from '../_shared/rateLimit.ts'
import { isSafeWebhookUrl } from '../_shared/urlSafety.ts'

interface EmailNotification {
  to: string;
  subject: string;
  message: string;
  incident_id?: string;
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

    // Same routing convention as every other edge function in this
    // project ({path, method, data} in the body) — this file used to route
    // on req.url.pathname instead, which meant supabase.functions.invoke()
    // callers using the standard convention always fell through to a 405.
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

    // /send-email and /send-webhook both accept an arbitrary target
    // (an email address to look up, or a URL to POST to) — restricted to
    // admins so this can't be used by any signed-up account to enumerate
    // registered emails, spam another user's notification feed, or probe
    // internal network endpoints via the server's own outbound requests.
    if (path === '/send-email' || path === '/send-webhook') {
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
    }

    // Send email notification
    if (method === 'POST' && path === '/send-email') {
      const { to, subject, message, incident_id }: EmailNotification = data

      const withinRateLimit = await checkRateLimit(supabase, `send-email:${user.id}`, 20, 60)
      if (!withinRateLimit) return rateLimitResponse(corsHeaders)

      // In a real implementation, you would integrate with an email service like:
      // - SendGrid
      // - Amazon SES
      // - Mailgun
      // - Resend

      // For demo purposes, we'll just log and create a notification record
      console.log('Email notification:', { to, subject, message, incident_id })

      // Get user_id (auth.users.id) from email — notifications.user_id
      // references profiles.user_id, not profiles' own id.
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('email', to)
        .single()

      if (profileError || !profile) {
        return new Response(
          JSON.stringify({ error: 'User not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      // Service-role insert: the target user isn't the caller, and
      // notifications RLS only allows inserting for yourself directly.
      const adminClient = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
      )
      const { data: notification, error: notificationError } = await adminClient
        .from('notifications')
        .insert({
          user_id: profile.user_id,
          incident_id: incident_id,
          notification_type: 'email',
          title: subject,
          message: message,
          sent_at: new Date().toISOString(),
          metadata: { email_to: to }
        })
        .select()
        .single()

      if (notificationError) {
        throw notificationError
      }

      return new Response(
        JSON.stringify({
          success: true,
          notification_id: notification.id,
          message: 'Notification sent successfully'
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Send webhook notification — makes a real outbound HTTP request.
    if (method === 'POST' && path === '/send-webhook') {
      const { webhook_url, payload } = data

      const withinRateLimit = await checkRateLimit(supabase, `send-webhook:${user.id}`, 20, 60)
      if (!withinRateLimit) return rateLimitResponse(corsHeaders)

      const safety = isSafeWebhookUrl(webhook_url ?? '')
      if (!safety.safe) {
        return new Response(
          JSON.stringify({ success: false, error: safety.reason ?? 'That webhook URL is not allowed' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      try {
        const response = await fetch(webhook_url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'IoT-Custodian-Platform/1.0'
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10000),
          redirect: 'manual', // don't blindly follow redirects into a disallowed host
        })

        if (!response.ok && response.type !== 'opaqueredirect') {
          throw new Error(`Webhook failed with status: ${response.status}`)
        }
        if (response.type === 'opaqueredirect') {
          throw new Error('Webhook responded with a redirect, which is not followed for safety')
        }

        return new Response(
          JSON.stringify({
            success: true,
            webhook_status: response.status,
            message: 'Webhook sent successfully'
          }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )

      } catch (error) {
        console.error('Webhook error:', error)
        return new Response(
          JSON.stringify({
            success: false,
            error: 'Failed to send webhook',
            details: error instanceof Error ? error.message : String(error)
          }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
    }

    // Get the caller's own notifications
    if (method === 'GET' && path === '/notifications') {
      const { data: notifications, error } = await supabase
        .from('notifications')
        .select(`
          *,
          incident:incidents(title, alert_level)
        `)
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50)

      if (error) throw error

      return new Response(
        JSON.stringify({ notifications }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Mark notification as read — scoped to the caller's own notifications.
    if (method === 'PUT' && path.startsWith('/notifications/')) {
      const notificationId = path.split('/')[2]

      const { data: notification, error } = await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('id', notificationId)
        .eq('user_id', user.id)
        .select()
        .maybeSingle()

      if (error) throw error
      if (!notification) {
        return new Response(
          JSON.stringify({ error: 'Notification not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      return new Response(
        JSON.stringify({ notification }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    return new Response(
      JSON.stringify({ error: 'Method not allowed' }),
      { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error) {
    console.error('Error in notifications:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
