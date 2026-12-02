# Contributing to IoT Custodian

Thanks for considering a contribution. This project is maintained by
[Teevexa Ltd](https://www.teevexa.com). A few things that'll make the
process smoother for both of us.

## Before you start

For anything beyond a small fix — a new feature, a change to detection
scoring, multi-tenancy, or the edge-function architecture — please open an
issue first to discuss the approach. It's a much better use of your time
than a PR that turns out to need a different design.

For a small, obvious fix (a bug, a typo, a broken link), a PR without a
prior issue is fine.

## The one rule that matters most here: no fabricated capability

This codebase and its documentation only claim something works if it
genuinely does. The README's "Status" section and its own UI (see the
disabled Configure/Restart buttons in Device Management, which explain in
their own tooltip why they're disabled) are the model to follow: a gap is
labeled as a gap, out loud, right next to the thing that's incomplete — not
hidden behind a button that doesn't do what it implies.

## The biggest gap a contribution could close right now: tests

There is currently no automated test suite in this repository at all — no
unit tests, no integration tests, and CI only runs lint, typecheck and
build. If you're looking for the single most valuable contribution you could
make, it's test coverage for the Supabase Edge Functions in
`supabase/functions/` (especially `telemetry-ingestion` and the anomaly-
scoring logic in `_shared/isolationForest.ts`) or for the RLS policies in
`supabase/migrations/`. A PR that adds real test infrastructure (even a
small, honest start) is more valuable than a new feature right now.

## Development setup

See the [Local Development](README.md#local-development) section of the
README. Short version:

```bash
git clone git@github.com:teevexa/iot-custodian.git
cd iot-custodian
npm install
cp .env.example .env   # fill in your Supabase project values
npm run dev
```

Schema and RLS policies are managed via the Supabase CLI — see the
README's [Database](README.md#database) section before changing anything
in `supabase/migrations/`.

## Before you open a PR

```bash
npm run lint
npm run typecheck
npm run build
```

CI runs exactly these three checks on every push — there's no test command
to run yet (see above).

## Pull requests

- Keep PRs focused — one logical change per PR is easier to review and
  easier to revert if something's wrong.
- Explain *why*, not just *what*, in the description.
- Don't add speculative abstractions or config flags for a feature that
  doesn't exist yet.
- Anything touching device authentication, RLS policies, or multi-tenant
  data scoping gets extra scrutiny and may take longer to review — that's
  not personal, it's the nature of the subsystem. This project (like two
  other Teevexa open-source projects) has previously had to find and fix
  real cross-tenant bugs, so we take this category seriously.
- We will not add support for a specific IoT wire protocol (MQTT, CoAP,
  Zigbee, Bluetooth, LoRa, Modbus) or a remote device command channel
  without a prior issue discussing the security implications — these are
  deliberate, not accidental, omissions (see the README's Status section).

## Reporting a security vulnerability

Please don't open a public issue — see [SECURITY.md](SECURITY.md).

## Code of Conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
