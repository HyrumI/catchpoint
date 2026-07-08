# CatchPoint push Worker (CP-51, phase 2)

Separate Cloudflare Worker that turns Supabase database webhooks into Web Push
notifications. Kept isolated from the static-site Worker so the live app is never
at risk. All secrets live here as Worker secrets — nothing sensitive is committed.

## 1. Deploy

```bash
cd push-worker
npx wrangler deploy
```

This publishes `catchpoint-push`. Note its URL, e.g.
`https://catchpoint-push.<your-subdomain>.workers.dev`.

## 2. Set secrets

```bash
npx wrangler secret put VAPID_PUBLIC_KEY          # same key embedded in auth.js
npx wrangler secret put VAPID_PRIVATE_KEY         # the private key handed to you in chat
npx wrangler secret put VAPID_SUBJECT             # e.g. mailto:you@example.com
npx wrangler secret put SUPABASE_URL              # https://yuupgtjsqezwlgzlqkbp.supabase.co
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY # Supabase -> Project Settings -> API -> service_role
npx wrangler secret put WEBHOOK_SECRET            # any long random string you invent
```

The **VAPID_PUBLIC_KEY** must exactly match the one embedded in `auth.js`
(`BK6gvoRb...`), or every push is rejected.

## 3. Smoke-test one real push (before wiring webhooks)

Enable notifications on your phone (Profile → Notifications), then:

```bash
curl -X POST https://catchpoint-push.<sub>.workers.dev/debug-send \
  -H "x-webhook-secret: <WEBHOOK_SECRET>" \
  -H "content-type: application/json" \
  -d '{"user_id":"<your-auth-user-id>","title":"CatchPoint","body":"It works!"}'
```

A notification should land on your device. (`user_id` is your `auth.users` id —
same value as `profiles.id`.)

## 4. Wire Supabase webhooks

Supabase Dashboard → **Database → Webhooks → Create**. Create one webhook per
table below. For each:
- **Events:** as listed
- **Type:** HTTP Request, **Method:** POST
- **URL:** your Worker URL (root path)
- **HTTP Headers:** add `x-webhook-secret: <WEBHOOK_SECRET>`

| Table               | Events          | Drives                                   |
|---------------------|-----------------|------------------------------------------|
| `catches`           | Insert          | new catch · record set/beaten · lead-loss |
| `challenges`        | Insert, Update  | your catch challenged · vote needed · challenge resolved |
| `species_requests`  | Insert, Update  | owner: valuation request · your valuation decided |
| `species_appeals`   | Insert          | owner: appeal to review                  |
| `species`           | Insert, Update  | owner: species suggested · your species approved/rejected |

The Worker ignores anything it doesn't recognize, so extra events are harmless.

## Notes
- `computeGameScores` here is a copy of the browser engine in `game.js` — **keep
  the two in sync** when scoring changes (record / big-fish / bonus logic).
- Recipients are filtered by each user's `notification_prefs`; a user with no
  push subscription is skipped automatically.
- Stale subscriptions (404/410 from the push service) are deleted on the fly.
