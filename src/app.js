// Route: GET /healthz (liveness probe, không gọi Redis)
app.get("/healthz", async (req, reply) => {
  reply.send({ ok: true });
});
// Health check endpoint
app.get("/health", async (req, reply) => {
  const redis = getRedis();
  let redisStatus = "down";
  try {
    // Ping Redis with 2s timeout
    const pingPromise = redis.ping();
    await Promise.race([
      pingPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000))
    ]);
    redisStatus = "up";
  } catch {
    redisStatus = "down";
  }
  reply.send({ ok: true, redis: redisStatus });
});
// src/app.js (Đã sửa lỗi và nâng cấp Giai đoạn 2)
import dotenv from "dotenv";
dotenv.config();
import Fastify from "fastify";
import crypto from "crypto";
import { Queue } from "bullmq";
import { getRedis } from "./lib/redis.js";
import { prisma, ensureDelivery } from "./state.js";

const app = Fastify({ logger: { transport: { target: "pino-pretty" } } });

// Parser rawBody để verify HMAC GitHub
app.addContentTypeParser('application/json', { parseAs: 'buffer' }, function (req, body, done) {
  try {
    req.rawBody = body;
    const json = JSON.parse(body);
    done(null, json);
  } catch (err) {
    err.statusCode = 400;
    done(err, undefined);
  }
});

// Chuẩn hoá BullMQ Queue
const connection = {
  url: process.env.REDIS_URL,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  connectTimeout: 15000
};
const queue = new Queue('events', { connection });


// Hàm xác thực HMAC SHA256 GitHub
function verifyHmac(signature, rawBody) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET || process.env.GH_WEBHOOK_SECRET || "";
  if (!secret || !signature || !rawBody) return false;
  const mac = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(signature));
  } catch {
    return false;
  }
}


// Route: GET /
app.get("/", async (req, reply) => {
  reply.send({ ok: true, service: "ai-orchestrator" });
});

// Route: GET /health
app.get("/health", async (req, reply) => {
  const redis = getRedis();
  let redisStatus = "down";
  try {
    // Ping Redis với timeout 2000ms
    const pingPromise = redis.ping();
    await Promise.race([
      pingPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000))
    ]);
    redisStatus = "up";
  } catch {
    redisStatus = "down";
  }
  reply.send({ ok: true, redis: redisStatus });
});

// Route: POST /api/v1/github/events (webhook)
app.post("/api/v1/github/events", async (req, reply) => {
  const event = req.headers["x-github-event"];
  const delivery = req.headers["x-github-delivery"];
  const sig = req.headers["x-hub-signature-256"];
  const relayToken = req.headers["x-orchestrator-token"];

  let ok = false;
  if (relayToken && process.env.ORCH_TOKEN && relayToken === process.env.ORCH_TOKEN) {
    ok = true;
  } else if (verifyHmac(sig, req.rawBody)) {
    ok = true;
  }

  if (!ok) {
    return reply.code(401).send({ error: "unauthorized" });
  }

  await queue.add('gh-event', { event, delivery, payload: req.body }, { removeOnComplete: true, attempts: 3 });
  return reply.send({ ok: true });
});

// Webhook endpoint
app.post("/api/v1/github/events", async (req, reply) => {
  const event = req.headers["x-github-event"];
  const delivery = req.headers["x-github-delivery"];
  const sig = req.headers["x-hub-signature-256"];
  const relayToken = req.headers["x-orchestrator-token"];

  let ok = false;
  if (relayToken && process.env.ORCH_TOKEN && relayToken === process.env.ORCH_TOKEN) {
    ok = true;
  } else if (verifyHmac(sig, req.rawBody)) {
    ok = true;
  }

  if (!ok) {
    return reply.code(401).send({ error: "unauthorized" });
  }

  const accept = await ensureDelivery(String(delivery || Date.now()), String(event));
  if (!accept) {
    return reply.send({ ok: true, dedup: true });
  }

  await queue.add('gh-event', { event, delivery, payload: req.body }, { removeOnComplete: true, attempts: 3 });

  return reply.send({ ok: true });
});

// Route: GET /api/v1/requests
app.get("/api/v1/requests", async (req, reply) => {
  try {
    const requests = await prisma.requests.findMany({ orderBy: { updated_at: 'desc' } });
    // Chuyển đổi các trường JSON string thành object trước khi gửi đi
    const parsedRequests = requests.map(r => ({ ...r, labels: r.labels ? JSON.parse(r.labels) : null }));
    reply.send(parsedRequests);
  } catch (err) {
    app.log.error(err);
    reply.code(500).send({ error: "Failed to fetch requests" });
  }
});

// Route: GET /api/v1/requests/:issue_number
app.get("/api/v1/requests/:issue_number", async (req, reply) => {
  try {
    const issueNumber = parseInt(req.params.issue_number, 10);
    if (isNaN(issueNumber)) {
      return reply.code(400).send({ error: "Invalid issue number" });
    }
    const request = await prisma.requests.findFirst({
      where: { issue_number: issueNumber },
      include: { runs: true, links: true },
    });

    if (!request) {
      return reply.code(404).send({ error: "Request not found" });
    }
    // Parse các trường JSON string
    request.labels = request.labels ? JSON.parse(request.labels) : null;
    request.runs = request.runs.map(run => ({
      ...run,
      input: run.input ? JSON.parse(run.input) : null,
      output: run.output ? JSON.parse(run.output) : null,
    }));
    request.links = request.links.map(link => ({
      ...link,
      metadata: link.metadata ? JSON.parse(link.metadata) : null,
    }));

    reply.send(request);
  } catch (err) {
    app.log.error(err);
    reply.code(500).send({ error: "Failed to fetch request details" });
  }
});

// Route: GET /api/v1/queue/status
app.get("/api/v1/queue/status", async (req, reply) => {
  try {
    const counts = await queue.getCounts();
    reply.send(counts);
  } catch (err) {
    app.log.error(err);
    reply.code(500).send({ error: "Failed to fetch queue status" });
  }
});


// Khởi động server
const port = Number(process.env.PORT || 3000);
app.listen({ port, host: "0.0.0.0" })
  .then(() => app.log.info(`Orchestrator listening on :${port}`))
  .catch(err => { app.log.error(err); process.exit(1); });