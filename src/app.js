import Fastify from "fastify";
import crypto from "crypto";
import { Queue } from "bullmq";
import dotenv from "dotenv";
import { ensureDelivery } from "./state.js";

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

const queue = new Queue('events', { connection: { url: process.env.REDIS_URL } });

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

  if (!ok) return reply.code(401).send({ error: "unauthorized" });

  const accept = await ensureDelivery(String(delivery || Date.now()), String(event));
  if (!accept) return reply.send({ ok: true, dedup: true });

  await queue.add('gh-event', { event, delivery, payload: req.body }, { removeOnComplete: true, attempts: 3 });

  return reply.send({ ok: true });
});

const port = process.env.PORT || 3000;
app.listen({ port, host: "0.0.0.0" })
  .then(() => app.log.info(`Orchestrator listening on :${port}`))
  .catch(err => { app.log.error(err); process.exit(1); });