# background-job — FlyRank A7 (JS lane: Express + Inngest)

A small API where slow work runs in a background job instead of inside the request.

## What this is
- `GET /health` — normal request/response.
- `POST /reports` — accepts instantly (202), sends an event, work happens in the background.
- `GET /reports/:id` — status endpoint: `pending` → `done` (or `failed`).
- `heartbeat` — a cron job (every minute) that logs pending/done/failed counts. No request involved.

## How to run (2 terminals)

**Terminal 1 — install deps & start the API**
```bash
npm install
npm start
```
Runs on `http://localhost:3000`.

**Terminal 2 — start the Inngest Dev Server**
```bash
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest
```
Dashboard: `http://localhost:8288`

## Endpoints & functions

| Type | Name | Trigger | What it does |
|---|---|---|---|
| Endpoint | `GET /health` | HTTP request | Returns `{status:"ok"}` |
| Endpoint | `POST /reports` | HTTP request | Validates `topic`, saves `pending` report, sends `report/requested` event, returns `202` instantly |
| Endpoint | `GET /reports/:id` | HTTP request | Returns saved report (`404` if unknown id) |
| Endpoint | `GET /reports` | HTTP request | Lists all reports (extra) |
| Function | `say-hello` | event `test/hello` | Sleeps 5s, returns a string (Stage 1 wiring check) |
| Function | `make-report` | event `report/requested` | Sleeps 8s (`step.sleep`), then builds the report (`step.run`); `retries: 2`; throws on `topic:"fail"` |
| Function | `mark-report-failed` | built-in `inngest/function.failed` event | Marks a report `failed` in the map once `make-report` exhausts retries |
| Function | `heartbeat` | cron `* * * * *` | Logs pending/done/failed counts every minute |

## Proof (paste your own after running locally)

```
$ time curl -i -X POST http://localhost:3000/reports -H "Content-Type: application/json" -d '{"topic":"cats"}'
HTTP/1.1 202 Accepted
{"id":"rep_...","status":"pending"}
real  0m0.04s

$ curl http://localhost:3000/reports/rep_...
{"id":"rep_...","topic":"cats","status":"pending"}

# ~10s later
$ curl http://localhost:3000/reports/rep_...
{"id":"rep_...","topic":"cats","status":"done","result":{...}}
```

## Stage 3 — retry vs validation (required sentence)
A retry is for a *wrong moment* (a network hiccup, a temporary failure) — the same input might succeed next time, so Inngest reruns it automatically with backoff. A `400` for missing `topic` is for *wrong input* — retrying it would fail the exact same way every time, so it's rejected at the door instead, before any event is even sent.

## Stage 4 — cron sentences (required)
- Every day at 08:00 → `0 8 * * *`
- Every Sunday at 22:00 → `0 22 * * 0`

## Idempotency note (stretch)
`make-report` checks if a report with the same `id` already has `status: "done"` before doing the work again, so sending `report/requested` twice for the same id only builds the report once. Jobs must survive running twice because networks/queues can redeliver the same event (a client retry, an at-least-once delivery guarantee), and without this check a duplicate event would silently double-charge, double-email, or double-write.

## Dashboard screenshot
_Add a screenshot of `localhost:8288` here showing: a completed `make-report` run with its steps, a failed `make-report` run with 3 attempts, and `heartbeat` runs one minute apart._

## Extras included
- `GET /reports` list endpoint
- Result also written to `outbox/<id>.txt` (stand-in for "email the result")
- Idempotency guard on `make-report`
