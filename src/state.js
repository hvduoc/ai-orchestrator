import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();

export async function ensureDelivery(delivery_id, event) {
  try {
    await prisma.deliveries.create({ data: { delivery_id, event } });
    return true;
  } catch {
    return false; // duplicate
  }
}

export async function upsertRequest({ owner, name, issue_number, title, labels, state }) {
  const data = {
    title,
    labels: labels ? JSON.stringify(labels) : null, // Stringify
    state
  };
  return prisma.requests.upsert({
    where: { repo_owner_repo_name_issue_number: { repo_owner: owner, repo_name: name, issue_number } },
    update: data,
    create: { repo_owner: owner, repo_name: name, issue_number, ...data }
  });
}

export async function addRun(request_id, step, provider, input) {
  return prisma.runs.create({
    data: {
      request_id,
      step,
      provider,
      input: input ? JSON.stringify(input) : null, // Stringify
      status: "queued"
    }
  });
}

export async function finishRun(run_id, success, output, error) {
  return prisma.runs.update({
    where: { id: run_id },
    data: {
      status: success ? "succeeded" : "failed",
      output: output ? JSON.stringify(output) : null, // Stringify
      error
    }
  });
}