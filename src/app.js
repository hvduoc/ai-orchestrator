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
import Fastify from "fastify";
import crypto from "crypto";
import { Queue } from "bullmq";
import { getRedis } from "./lib/redis.js"; // Sử dụng Redis singleton helper
import dotenv from "dotenv";
import { prisma, ensureDelivery } from "./state.js";

dotenv.config();

const app = Fastify({ logger: { transport: { target: "pino-pretty" } } });

// Thêm parser để lấy rawBody trước khi parse JSON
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

// Khởi tạo Queue dùng Redis singleton (chuẩn hóa kết nối)
const queue = new Queue('events', { connection: getRedis() });

function verifyHmac(signature, rawBody) {
  const secret = process.env.GH_WEBHOOK_SECRET || "";
  if (!secret || !signature || !rawBody) return false;
  const mac = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(signature));
  } catch {
    return false;
  }
}

app.get("/", async () => ({ ok: true, service: "ai-orchestrator" }));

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

// --- API Endpoints cho Control Panel (Giai đoạn 2) ---

app.get("/api/v1/requests", async (req, reply) => {
  try {
    const requests = await prisma.requests.findMany({
      orderBy: { updated_at: 'desc' },
    });
    // Chuyển đổi các trường JSON string thành object trước khi gửi đi
    const parsedRequests = requests.map(r => ({...r, labels: r.labels ? JSON.parse(r.labels) : null}));
    reply.send(parsedRequests);
  } catch (err) {
    app.log.error(err);
    reply.code(500).send({ error: "Failed to fetch requests" });
  }
});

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

app.get("/api/v1/queue/status", async (req, reply) => {
    try {
        const counts = await queue.getCounts();
        reply.send(counts);
    } catch(err) {
        app.log.error(err);
        reply.code(500).send({ error: "Failed to fetch queue status"});
    }
});


// Khởi động server
const port = process.env.PORT || 3000;
app.listen({ port, host: "0.0.0.0" })
  .then(() => app.log.info(`Orchestrator listening on :${port}`))
  .catch(err => { app.log.error(err); process.exit(1); });