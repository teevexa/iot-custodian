// Shared by telemetry-ingestion (real incident → real delivery) and
// alert-routing (channel management + "send test" from the UI). Each
// provider gets its actual payload shape, not one generic webhook body.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

export interface AlertChannel {
  id: string
  channel_type: 'slack' | 'pagerduty' | 'opsgenie'
  name: string
  config: Record<string, string>
  min_severity: 'info' | 'warning' | 'critical'
  enabled: boolean
}

export interface AlertIncident {
  id: string
  title: string
  description: string | null
  alert_level: 'info' | 'warning' | 'critical'
  device_name?: string | null
}

const SEVERITY_RANK: Record<string, number> = { info: 0, warning: 1, critical: 2 }

export function channelAppliesTo(channel: AlertChannel, alertLevel: string): boolean {
  return channel.enabled && SEVERITY_RANK[alertLevel] >= SEVERITY_RANK[channel.min_severity]
}

async function sendToSlack(webhookUrl: string, incident: AlertIncident): Promise<Response> {
  const color = incident.alert_level === 'critical' ? '#dc2626' : incident.alert_level === 'warning' ? '#f59e0b' : '#3b82f6'
  const payload = {
    attachments: [
      {
        color,
        title: incident.title,
        text: incident.description ?? undefined,
        fields: [
          { title: 'Severity', value: incident.alert_level.toUpperCase(), short: true },
          { title: 'Device', value: incident.device_name ?? 'Multiple / N/A', short: true },
        ],
        footer: 'IoT Custodian',
        ts: Math.floor(Date.now() / 1000),
      },
    ],
  }
  return fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

async function sendToPagerDuty(routingKey: string, incident: AlertIncident): Promise<Response> {
  const payload = {
    routing_key: routingKey,
    event_action: 'trigger',
    dedup_key: incident.id,
    payload: {
      summary: incident.title,
      source: incident.device_name ?? 'IoT Custodian',
      severity: incident.alert_level === 'info' ? 'info' : incident.alert_level,
      custom_details: { description: incident.description },
    },
  }
  return fetch('https://events.pagerduty.com/v2/enqueue', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

async function sendToOpsgenie(apiKey: string, incident: AlertIncident): Promise<Response> {
  const priority = incident.alert_level === 'critical' ? 'P1' : incident.alert_level === 'warning' ? 'P3' : 'P5'
  const payload = {
    message: incident.title,
    description: incident.description ?? undefined,
    priority,
    source: incident.device_name ?? 'IoT Custodian',
    alias: incident.id,
  }
  return fetch('https://api.opsgenie.com/v2/alerts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `GenieKey ${apiKey}` },
    body: JSON.stringify(payload),
  })
}

export async function sendToChannel(channel: AlertChannel, incident: AlertIncident): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    let response: Response
    switch (channel.channel_type) {
      case 'slack':
        if (!channel.config.webhook_url) return { ok: false, error: 'Missing webhook_url' }
        response = await sendToSlack(channel.config.webhook_url, incident)
        break
      case 'pagerduty':
        if (!channel.config.routing_key) return { ok: false, error: 'Missing routing_key' }
        response = await sendToPagerDuty(channel.config.routing_key, incident)
        break
      case 'opsgenie':
        if (!channel.config.api_key) return { ok: false, error: 'Missing api_key' }
        response = await sendToOpsgenie(channel.config.api_key, incident)
        break
      default:
        return { ok: false, error: `Unknown channel type: ${channel.channel_type}` }
    }
    // Slack returns 200 "ok"; PagerDuty/Opsgenie return 2xx on success.
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      return { ok: false, status: response.status, error: body.slice(0, 300) }
    }
    return { ok: true, status: response.status }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

// Looks up the owner's enabled channels whose min_severity is met by this
// incident, delivers to each, and records the outcome on the channel row.
export async function dispatchAlert(supabase: SupabaseClient, ownerId: string, incident: AlertIncident): Promise<void> {
  const { data: channels } = await supabase
    .from('alert_channels')
    .select('*')
    .eq('owner_id', ownerId)
    .eq('enabled', true)

  const applicable: AlertChannel[] = (channels ?? []).filter((c: AlertChannel) => channelAppliesTo(c, incident.alert_level))
  if (applicable.length === 0) return

  await Promise.all(
    applicable.map(async (channel) => {
      const result = await sendToChannel(channel, incident)
      await supabase
        .from('alert_channels')
        .update({ last_delivery_at: new Date().toISOString(), last_delivery_ok: result.ok })
        .eq('id', channel.id)
      if (!result.ok) {
        console.error(`Alert delivery failed for channel ${channel.id} (${channel.channel_type}):`, result.error)
      }
    })
  )
}
