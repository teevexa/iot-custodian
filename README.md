# IoT Custodian

Real-time IoT device monitoring, anomaly detection, and incident response — built on React and Supabase.

## Status

Open source as of December 2026, actively developed by Teevexa. Authentication,
device/incident management, telemetry ingestion and scoring, analytics,
reports, CVE intelligence, alert routing, and system settings are all real and
wired to live data — no mock/placeholder data remains. Anomaly detection
combines a per-device EWMA/z-score baseline with a native isolation-forest ML
model trained per device type. A source audit and hardening pass (RLS/access
control, rate limiting, hashed device credentials, and a full incomplete-
feature sweep) has been completed; remaining known gaps are: SMS
notifications (no provider connected), remote device commands (Configure/
Restart — there's no device command channel, only inbound telemetry), and no
automated test suite yet (see [CONTRIBUTING.md](CONTRIBUTING.md) — this is the
single most impactful thing a contribution could add right now).

This project does not support any specific IoT wire protocol (MQTT, CoAP,
Zigbee, Bluetooth, LoRa, Modbus). Devices report telemetry as authenticated
JSON over HTTPS — if you need a specific protocol, a translating gateway in
front of this ingestion endpoint is the integration point, not a planned
built-in feature.

## Technology Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, Recharts
- **Backend:** Supabase (Postgres, Auth, Row-Level Security, Edge Functions on Deno)
- **Data flow:** devices authenticate with a per-device API key (stored server-side as a hash) against a `telemetry-ingestion` edge function, which scores incoming readings — per-device statistical baseline plus a per-device-type ML model — and opens an incident when a reading crosses threshold

## Key Features

### User Management
Supabase Auth-backed signup/login with a `profiles` table (role: admin, device owner, or security analyst) auto-created on signup via a database trigger. Admins invite users, change roles, and reset passwords from the User Management screen.

### Device Management
Device registration, status tracking (online/offline/maintenance), per-device metadata, and a hashed API key with a one-time reveal on creation/rotation.

### Telemetry & Anomaly Detection
Devices post sensor readings to an edge function, which scores each reading against that device's own learned baseline (EWMA mean/variance per metric) and, once enough history exists for its device type, a trained isolation-forest model. Flagged readings automatically open an incident; correlated anomalies across several of one owner's devices open a distinct fleet-correlation incident.

### Incident Management
Incidents move through `new → investigating → resolved`, with assignment, escalation, comments, and a resolution timestamp. Incidents can also be opened manually, not just by the detection pipeline.

### CVE Intelligence
Cross-references a device's vendor/product/firmware against the live National Vulnerability Database.

### Alert Routing
Native delivery to Slack, PagerDuty, and Opsgenie, filtered by severity, per alert channel.

### Analytics & Reports
Trend charts, device/severity breakdowns, and on-demand PDF/CSV report generation (security summary, device performance, anomaly detection, audit log, and compliance-control evidence mapped to SOC 2 / ISO 27001 / NIST CSF).

### Notifications
Native Slack/PagerDuty/Opsgenie alert routing and webhook delivery are real. Email is logged but not yet connected to a provider; SMS is not implemented. Both `/send-email` and `/send-webhook` are admin-only.

## Local Development

```sh
git clone git@github.com:teevexa/iot-custodian.git
cd iot-custodian
npm install
cp .env.example .env   # fill in your Supabase project values
npm run dev
```

### Environment variables

Copy `.env.example` to `.env` and set:

| Variable | Description |
|---|---|
| `VITE_SUPABASE_URL` | Your Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Your Supabase anon/publishable key |
| `VITE_SUPABASE_PROJECT_ID` | Your Supabase project ID |

`.env` is gitignored — never commit real credentials.

Edge functions need their own secrets, set via the Supabase CLI (`supabase secrets set KEY=value`) rather than the frontend `.env`:

| Secret | Description |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Used by `telemetry-ingestion`, `ml-training`, `user-management`, and `demo-data` for writes RLS can't allow directly (device-authenticated ingestion, cron jobs, admin user management, cross-user notifications). Set automatically by Supabase for hosted projects. |
| `NVD_API_KEY` | Optional. Raises the National Vulnerability Database rate limit for `cve-intelligence`; works without it, just slower. |
| `ALLOWED_ORIGIN` | Optional, comma-separated. Locks CORS to specific origin(s) instead of the `*` default — set this for production. |

### Database

Schema and Row-Level Security policies live in `supabase/migrations/`, managed via the Supabase CLI. That directory is the single source of truth for the schema.

### Edge Functions

Deno-based Supabase Edge Functions live in `supabase/functions/`:

- `device-management` — device CRUD and API key rotation, scoped to the authenticated user
- `incident-management` — incident listing, manual creation, assignment/status updates, and comments
- `telemetry-ingestion` — accepts device telemetry via a device API key, scores it (EWMA baseline + ML), and opens incidents on anomalies or fleet-wide correlation
- `ml-training` — trains the per-device-type isolation-forest model daily via `pg_cron`
- `notifications` — webhook/email delivery (admin-only) and in-app notification records
- `alert-routing` — Slack/PagerDuty/Opsgenie channel management and delivery
- `cve-intelligence` — live NVD vulnerability lookups per device
- `reports` — on-demand PDF/CSV report generation
- `user-management` — admin-only user invite/role-change/delete
- `demo-data` — seeds sample devices/incidents/telemetry for a brand-new account

Deploy with the Supabase CLI: `supabase functions deploy <function-name>` (or omit the name to deploy all).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow, and
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community standards. Found a
security issue? See [SECURITY.md](SECURITY.md) rather than opening a public
issue.

## Commercial deployment and support

Teevexa offers production deployment, hardening, and ongoing support for
organisations that want IoT Custodian running against a real device fleet
without doing the operational work themselves — see
[teevexa.com/iot-custodian](https://www.teevexa.com/iot-custodian) or email
hello@teevexa.com.

## License

MIT — see [LICENSE](LICENSE). Free to use, modify, and self-host, commercially
or otherwise, with attribution.

## Contact

Benjamin Baya — teevexa@gmail.com
