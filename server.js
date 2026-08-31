// ============================================================
// FlyRank A7 — Your first background job (JS lane / Express + Inngest)
// Covers Stage 0 -> Stage 5 in one file
// ============================================================

const express = require("express");
const fs = require("fs");
const path = require("path");
const { Inngest } = require("inngest");
const { serve } = require("inngest/express");

const app = express();
app.use(express.json());

const PORT = 3000;

// ------------------------------------------------------------
// Stage 2: in-memory "database" for reports
// { id, topic, status: "pending" | "done" | "failed", result? }
// ------------------------------------------------------------
const reports = new Map();

// ------------------------------------------------------------
// Inngest client
// ------------------------------------------------------------
const inngest = new Inngest({ id: "report-api" });

// ------------------------------------------------------------
// Stage 1: say-hello — proves Inngest is wired up
// ------------------------------------------------------------
const sayHello = inngest.createFunction(
  { id: "say-hello" },
  { event: "test/hello" },
  async ({ step }) => {
    await step.sleep("wait-a-bit", "5s");
    return "Hello from the background!";
  }
);

// ------------------------------------------------------------
// Stage 2 + 3: make-report — the slow job, with retries + validation
// ------------------------------------------------------------
const makeReport = inngest.createFunction(
  { id: "make-report", retries: 2 },
  { event: "report/requested" },
  async ({ event, step }) => {
    const { id, topic } = event.data;

    // Idempotency guard (stretch goal): if already done, don't redo work.
    const existing = reports.get(id);
    if (existing && existing.status === "done") {
      return existing.result;
    }

    // Stand-in for slow work (AI call, big export, etc.)
    await step.sleep("do-the-slow-work", "8s");

    // Stage 3: simulate a failing job on purpose so we can watch retries.
    const result = await step.run("build-report", async () => {
      if (topic === "fail") {
        throw new Error("The report oven is broken!");
      }
      return {
        topic,
        summary: `Report about "${topic}" generated successfully.`,
        generatedAt: new Date().toISOString(),
      };
    });

    reports.set(id, { id, topic, status: "done", result });

    // Optional extra: write result to outbox/<id>.txt (stand-in for "email")
    const outboxDir = path.join(__dirname, "outbox");
    if (!fs.existsSync(outboxDir)) fs.mkdirSync(outboxDir);
    fs.writeFileSync(
      path.join(outboxDir, `${id}.txt`),
      JSON.stringify(result, null, 2)
    );

    return result;
  }
);

// When make-report ultimately fails after retries, mark it failed in our map.
// Inngest doesn't call your code automatically on failure unless you listen
// for it, so we do a light-weight version: catch inside build-report isn't
// enough since it re-throws for retry to work. We handle final failure via
// a second function listening to the built-in failure event.
const markReportFailed = inngest.createFunction(
  { id: "mark-report-failed" },
  { event: "inngest/function.failed" },
  async ({ event }) => {
    const failedFnId = event.data.function_id;
    if (!failedFnId || !failedFnId.includes("make-report")) return;
    const originalEvent = event.data.event;
    const id = originalEvent?.data?.id;
    if (!id) return;
    const existing = reports.get(id) || {};
    reports.set(id, { ...existing, id, status: "failed" });
  }
);

// ------------------------------------------------------------
// Stage 4: heartbeat — cron job, no request/event involved
// ------------------------------------------------------------
const heartbeat = inngest.createFunction(
  { id: "heartbeat" },
  { cron: "* * * * *" }, // every minute (testing only)
  async () => {
    let pending = 0,
      done = 0,
      failed = 0;
    for (const r of reports.values()) {
      if (r.status === "pending") pending++;
      else if (r.status === "done") done++;
      else if (r.status === "failed") failed++;
    }
    console.log(
      `[heartbeat] pending=${pending} done=${done} failed=${failed} at ${new Date().toISOString()}`
    );
    return { pending, done, failed };
  }
);

// ------------------------------------------------------------
// Stage 0: health check
// ------------------------------------------------------------
app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

// ------------------------------------------------------------
// Stage 2 + 3: the fast door
// ------------------------------------------------------------
app.post("/reports", async (req, res) => {
  const { topic } = req.body || {};

  // Stage 3: validation — bad input is rejected at the door, no job, no event.
  if (!topic || typeof topic !== "string") {
    return res.status(400).json({ error: "topic is required" });
  }

  const id = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  reports.set(id, { id, topic, status: "pending" });

  await inngest.send({
    name: "report/requested",
    data: { id, topic },
  });

  return res.status(202).json({ id, status: "pending" });
});

app.get("/reports/:id", (req, res) => {
  const r = reports.get(req.params.id);
  if (!r) return res.status(404).json({ error: "not found" });
  return res.status(200).json(r);
});

// Stretch/extra: list endpoint
app.get("/reports", (req, res) => {
  res.status(200).json(Array.from(reports.values()));
});

// ------------------------------------------------------------
// Wire Inngest into Express
// ------------------------------------------------------------
app.use(
  "/api/inngest",
  serve({
    client: inngest,
    functions: [sayHello, makeReport, markReportFailed, heartbeat],
  })
);

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log(`Inngest endpoint: http://localhost:${PORT}/api/inngest`);
});
