# IoT Custodian

Real-time IoT device monitoring, anomaly detection, and incident response — built on React and Supabase.

## Status

This project is under active development. An engineering audit of the codebase (architecture, functional gaps, security findings, and roadmap) is tracked internally; the summary is: authentication, device/incident data, and the visual dashboard are real and working, while several screens (analytics, user management, reports, settings) are still UI-only and not yet wired to live data. Anomaly detection today is a simple threshold model, not machine learning — that's on the roadmap, not yet shipped.

## Technology Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, Recharts
- **Backend:** Supabase (Postgres, Auth, Row-Level Security, Edge Functions on Deno)
- **Data flow:** devices authenticate with a per-device API key against a `telemetry-ingestion` edge function, which scores incoming readings and opens an incident when a reading crosses threshold

## Key Features

### User Management
Supabase Auth-backed signup/login with a `profiles` table (role: admin, device owner, or security analyst) auto-created on signup via a database trigger.

### Device Management
Device registration, status tracking (online/offline/maintenance), and per-device metadata.

### Telemetry & Anomaly Detection
Devices post sensor readings to an edge function, which scores them against configurable thresholds and flags anomalies. Flagged readings automatically open an incident.

### Incident Management
Incidents move through `new → investigating → resolved`, with assignment to a security analyst and a resolution timestamp.

### Notifications
Webhook delivery is implemented today. Email/SMS delivery is not yet connected to a provider.

## Local Development

```sh
git clone <this-repo>
cd IoT-Custodian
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

### Database

Schema and Row-Level Security policies live in `supabase/migrations/`, managed via the Supabase CLI. That directory is the single source of truth for the schema.

### Edge Functions

Deno-based Supabase Edge Functions live in `supabase/functions/`:

- `device-management` — device CRUD, scoped to the authenticated user
- `incident-management` — incident listing, assignment, and status updates
- `telemetry-ingestion` — accepts device telemetry via a device API key, scores it, and opens incidents on anomalies
- `notifications` — webhook delivery and in-app notification records

Deploy with the Supabase CLI: `supabase functions deploy <function-name>`.

## License

Proprietary and confidential. Copyright © 2026 Teevexa Ltd. All rights reserved.
This code is not licensed for use, reproduction, or distribution outside Teevexa Ltd
without prior written permission.

## Contact

Teevexa Ltd — Benjamin Mweri Baya (b3njaminbaya@gmail.com)
