import dotenv from "dotenv";
dotenv.config();
import { Worker, Queue } from "bullmq";
import { getOctokit, parseRepoFromPayload } from "./github.js";
import { upsertRequest, addRun, finishRun } from "./state.js";
import { callGeminiPlanner, callOpenAIArchitect, callOpenAIQA } from "./ai/clients.js";
import fs from "fs/promises";
// Không dùng ioredis client riêng lẻ, dùng connection object như app.js
import path from "path";
import url from "url";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

const connection = {
  url: process.env.REDIS_URL,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  connectTimeout: 15000
};

const worker = new Worker(
  "events",
  async (job) => {
    const { event, payload } = job.data;
    if (!event) return;

    if (event === "issues") {
      const action = payload.action;
      if (action === "opened") await handleIssueOpened(payload);
      else if (action === "labeled") await handleIssueLabeled(payload);
    } else if (event === "pull_request") {
      const action = payload.action;
      if (action === "opened") await handlePROpened(payload);
      else if (action === "closed") await handlePRClosed(payload);
    } else if (event === "check_suite") {
      if (payload.action === "completed") await handleCheckSuiteCompleted(payload);
    }
  },
  { connection }
);

worker.on("completed", (job) => console.log("✔ job done", job.id));
worker.on("failed", (job, err) =>
  console.error("✖ job failed", job?.id, err?.stack || err?.message)
);

async function handleIssueOpened(payload) {
  const gh = getOctokit();
  const { owner, name } = parseRepoFromPayload(payload);
  const issue = payload.issue;

  const req = await upsertRequest({
    owner,
    name,
    issue_number: issue.number,
    title: issue.title,
    labels: issue.labels,
    state: "planning",
  });
  const run = await addRun(req.id, "planning", "gemini", {
    issue_number: issue.number,
  });

  try {
    const prompt = await fs.readFile(
      path.join(__dirname, "..", "prompts", "plan_generator.txt"),
      "utf-8"
    );
    const planText = await callGeminiPlanner(prompt, {
      number: issue.number,
      title: issue.title,
      body: issue.body || "",
    });

    await gh.rest.issues.createComment({
      owner,
      repo: name,
      issue_number: issue.number,
      body: `🧭 **Kế hoạch đề xuất (Planner – Gemini/Mock):**\n\n${planText}`,
    });

    await gh.rest.issues.addLabels({
      owner,
      repo: name,
      issue_number: issue.number,
      labels: ["status:planning-review"],
    });

    await finishRun(run.id, true, { plan_preview: planText.slice(0, 500) });
  } catch (err) {
    await gh.rest.issues.createComment({
      owner,
      repo: name,
      issue_number: issue.number,
      body: `⚠️ Planning error: \`${err?.message}\``,
    });
    await finishRun(run.id, false, null, err?.message || String(err));
  }
}

async function handleIssueLabeled(payload) {
  const gh = getOctokit();
  const { owner, name } = parseRepoFromPayload(payload);
  const issue = payload.issue;
  const labelName = payload.label?.name || "";

  if (labelName === "plan:approved") {
    const req = await upsertRequest({
      owner,
      name,
      issue_number: issue.number,
      title: issue.title,
      labels: issue.labels,
      state: "architecture",
    });
    const run = await addRun(req.id, "architecture", "openai", {
      issue_number: issue.number,
    });

    try {
      const prompt = await fs.readFile(
        path.join(__dirname, "..", "prompts", "architecture_designer.txt"),
        "utf-8"
      );

      // Ưu tiên comment kế hoạch của Planner
      const comments = await gh.rest.issues.listComments({
        owner,
        repo: name,
        issue_number: issue.number,
        per_page: 50,
      });
      const planComment = comments.data
        .slice()
        .reverse()
        .find((c) => /Planner\s+–/i.test(c.body || ""));
      const planText = planComment ? planComment.body : issue.body || "";

      // Gọi Architect
      const archText = await callOpenAIArchitect(prompt, planText);

      // Tạo branch từ main
      const baseBranch = "main";
      const mainRef = await gh.rest.git.getRef({
        owner,
        repo: name,
        ref: `heads/${baseBranch}`,
      });
      const shaBase = mainRef.data.object.sha;

      let branchName = `feature/arch-${issue.number}`;
      try {
        await gh.rest.git.getRef({
          owner,
          repo: name,
          ref: `heads/${branchName}`,
        });
        branchName = `${branchName}-${Date.now()}`; // nếu tồn tại
      } catch {}

      await gh.rest.git.createRef({
        owner,
        repo: name,
        ref: `refs/heads/${branchName}`,
        sha: shaBase,
      });

      // Commit ARCHITECTURE.md
      const blob = await gh.rest.git.createBlob({
        owner,
        repo: name,
        content: archText,
        encoding: "utf-8",
      });
      const tree = await gh.rest.git.createTree({
        owner,
        repo: name,
        base_tree: shaBase,
        tree: [
          {
            path: "ARCHITECTURE.md",
            mode: "100644",
            type: "blob",
            sha: blob.data.sha,
          },
        ],
      });
      const commit = await gh.rest.git.createCommit({
        owner,
        repo: name,
        message: `docs(arch): kiến trúc cho Issue #${issue.number}`,
        tree: tree.data.sha,
        parents: [shaBase],
      });
      await gh.rest.git.updateRef({
        owner,
        repo: name,
        ref: `heads/${branchName}`,
        sha: commit.data.sha,
        force: true,
      });

      // PR kiến trúc
      const pr = await gh.rest.pulls.create({
        owner,
        repo: name,
        title: `Thiết kế kiến trúc cho Issue #${issue.number}`,
        head: branchName,
        base: baseBranch,
        body: `AI Architect đã tạo PR kiến trúc cho Issue #${issue.number}.\n\n${archText.slice(
          0,
          700
        )}...`,
      });

      await gh.rest.issues.createComment({
        owner,
        repo: name,
        issue_number: issue.number,
        body: `🏗️ Đã mở PR kiến trúc: #${pr.data.number}`,
      });

      await gh.rest.issues.addLabels({
        owner,
        repo: name,
        issue_number: issue.number,
        labels: ["status:architecture-review"],
      });

      await finishRun(run.id, true, {
        pr_number: pr.data.number,
        branch: branchName,
      });
    } catch (err) {
      await gh.rest.issues.createComment({
        owner,
        repo: name,
        issue_number: issue.number,
        body: `⚠️ Architecture error: \`${err?.message}\``,
      });
      await finishRun(run.id, false, null, err?.message || String(err));
    }
  }
}

async function handlePROpened(payload) {
  const gh = getOctokit();
  const { owner, name } = parseRepoFromPayload(payload);
  const pr = payload.pull_request;

  const isImplStub =
    pr.title?.toLowerCase().includes("khung sườn implement") ||
    pr.head?.ref?.startsWith("feature/impl-");

  if (isImplStub) {
    try {
      const qaPrompt = await fs.readFile(
        path.join(__dirname, "..", "prompts", "qa_code_reviewer.txt"),
        "utf-8"
      );
      const qaReport = await callOpenAIQA(qaPrompt, {
        number: pr.number,
        title: pr.title,
      });

      await gh.rest.issues.createComment({
        owner,
        repo: name,
        issue_number: pr.number,
        body: `🔎 **QA Auto Review:**\n\n${qaReport}`,
      });

      // Đặt commit status cho QA (context: ai-qa-review) — dùng trạng thái cuối cùng, không .some()
      const ok = /approve|ready/i.test(qaReport || "");
      await gh.rest.repos.createCommitStatus({
        owner,
        repo: name,
        sha: pr.head.sha,
        context: "ai-qa-review",
        state: ok ? "success" : "failure",
        description: ok
          ? "AI QA review: Approved"
          : "AI QA review: Changes requested",
        target_url: pr.html_url,
      });

      await evaluateAndAutoMerge(gh, owner, name, pr);
    } catch (e) {
      await gh.rest.issues.createComment({
        owner,
        repo: name,
        issue_number: pr.number,
        body: `⚠️ Lỗi QA auto review: \`${e?.message}\``,
      });
    }
  } else {
    await gh.rest.issues.createComment({
      owner,
      repo: name,
      issue_number: pr.number,
      body: "🧪 PR đã mở. CI/QA sẽ được kích hoạt.",
    });
  }
}

async function handlePRClosed(payload) {
  const gh = getOctokit();
  const { owner, name } = parseRepoFromPayload(payload);
  const pr = payload.pull_request;

  if (pr.merged) {
    const isArchPR =
      pr.title?.toLowerCase().includes("kiến trúc") ||
      pr.head?.ref?.startsWith("feature/arch-");

    if (isArchPR) {
      try {
        // Lấy số issue từ title hoặc branch
        let issueNo = null;
        const m1 = /#(\d+)/.exec(pr.title || "");
        if (m1) issueNo = parseInt(m1[1], 10);
        if (!issueNo && pr.head?.ref) {
          const m2 = /arch-(\d+)/.exec(pr.head.ref);
          if (m2) issueNo = parseInt(m2[1], 10);
        }

        // Branch base
        const baseBranch = pr.base?.ref || "main";
        const baseRef = await gh.rest.git.getRef({
          owner,
          repo: name,
          ref: `heads/${baseBranch}`,
        });
        const shaBase = baseRef.data.object.sha;

        // Tạo nhánh implement + commit stub
        const implBranch = `feature/impl-${issueNo || Date.now()}`;
        await gh.rest.git.createRef({
          owner,
          repo: name,
          ref: `refs/heads/${implBranch}`,
          sha: shaBase,
        });

        const files = [
          { path: "src/index.js", content: textStubIndexJS(issueNo) },
          { path: "tests/index.test.js", content: textStubTestJS() },
          { path: "README-STUB.md", content: textStubReadme(issueNo, pr.number) },
        ];

        const blobs = [];
        for (const f of files) {
          const b = await gh.rest.git.createBlob({
            owner,
            repo: name,
            content: f.content,
            encoding: "utf-8",
          });
          blobs.push({
            path: f.path,
            mode: "100644",
            type: "blob",
            sha: b.data.sha,
          });
        }

        const tree = await gh.rest.git.createTree({
          owner,
          repo: name,
          base_tree: shaBase,
          tree: blobs,
        });

        const commit = await gh.rest.git.createCommit({
          owner,
          repo: name,
          message: `chore(stub): khung sườn implement cho Issue #${issueNo || "?"}`,
          tree: tree.data.sha,
          parents: [shaBase],
        });

        await gh.rest.git.updateRef({
          owner,
          repo: name,
          ref: `heads/${implBranch}`,
          sha: commit.data.sha,
          force: true,
        });

        // PR code stub
        const prCode = await gh.rest.pulls.create({
          owner,
          repo: name,
          title: `Khung sườn implement cho Issue #${issueNo || "?"}`,
          head: implBranch,
          base: baseBranch,
          body: [
            "PR này được Orchestrator tạo tự động dựa trên ARCHITECTURE.md.",
            "- Tạo khung sườn `src/index.js` với TODO",
            "- Tạo test stub `tests/index.test.js` (node:test)",
            "- Thêm hướng dẫn `README-STUB.md`",
          ].join("\n"),
        });

        await gh.rest.issues.createComment({
          owner,
          repo: name,
          issue_number: pr.number,
          body: `🧱 Đã mở PR code stub: #${prCode.data.number} (nhánh \`${implBranch}\`)`,
        });
      } catch (err) {
        await gh.rest.issues.createComment({
          owner,
          repo: name,
          issue_number: pr.number,
          body: `⚠️ Lỗi Build stub: \`${err?.message}\``,
        });
      }
    } else {
      await gh.rest.issues.createComment({
        owner,
        repo: name,
        issue_number: pr.number,
        body: "🚀 PR đã merge. (demo)",
      });
    }
  }
}

async function handleCheckSuiteCompleted(payload) {
  const gh = getOctokit();
  const { owner, name } = parseRepoFromPayload(payload);
  const sha = payload.check_suite?.head_sha;
  if (!sha) return;

  const prs = await gh.rest.repos.listPullRequestsAssociatedWithCommit({
    owner,
    repo: name,
    commit_sha: sha,
  });

  for (const pr of prs.data) {
    if (pr.state === "open") {
      await evaluateAndAutoMerge(gh, owner, name, pr);
    }
  }
}

/**
 * Đánh giá điều kiện Auto-Merge an toàn:
 * - QA: lấy trạng thái CUỐI CÙNG của context `ai-qa-review` = success
 * - CI: nếu có commit status context `ci-tests` → lấy trạng thái CUỐI CÙNG = success
 *       nếu KHÔNG có `ci-tests` → đánh giá qua check_runs:
 *          + có ÍT NHẤT 1 run success
 *          + KHÔNG có run kết luận xấu: failure/cancelled/timed_out/action_required
 */
async function evaluateAndAutoMerge(gh, owner, repo, pr) {
  // 1) Commit statuses
  const statusesResp = await gh.rest.repos.listCommitStatusesForRef({
    owner,
    repo,
    ref: pr.head.sha,
  });

  const latestByContext = new Map();
  for (const s of statusesResp.data || []) {
    const prev = latestByContext.get(s.context);
    // chọn bản CẬP NHẬT MỚI NHẤT theo updated_at hoặc id
    const newer =
      !prev ||
      new Date(s.updated_at || 0) > new Date(prev.updated_at || 0) ||
      (s.id && prev.id && s.id > prev.id);
    if (newer) latestByContext.set(s.context, s);
  }

  const qaStatus = latestByContext.get("ai-qa-review");
  const qaOk = qaStatus?.state === "success";

  // 2) CI qua commit status 'ci-tests' (nếu có)
  const ciStatus = latestByContext.get("ci-tests");
  const ciStatusOk = ciStatus ? ciStatus.state === "success" : null;

  // 3) CI qua check runs (nếu không có 'ci-tests')
  let checksOk = false;
  if (ciStatusOk === null) {
    try {
      const checks = await gh.rest.checks.listForRef({
        owner,
        repo,
        ref: pr.head.sha,
      });
      const runs = checks?.data?.check_runs || [];
      const bad = runs.some((cr) =>
        ["failure", "cancelled", "timed_out", "action_required"].includes(
          cr.conclusion || ""
        )
      );
      const anySuccess = runs.some((cr) => (cr.conclusion || "") === "success");
      checksOk = anySuccess && !bad;
    } catch (e) {
      // nếu gọi checks lỗi, coi như không đủ điều kiện
      checksOk = false;
    }
  }

  const ciOk = ciStatusOk !== null ? ciStatusOk : checksOk;

  if (qaOk && ciOk && !pr.merged && pr.state === "open") {
    await gh.rest.pulls.merge({
      owner,
      repo,
      pull_number: pr.number,
      merge_method: "squash",
    });

    await gh.rest.issues.createComment({
      owner,
      repo,
      issue_number: pr.number,
      body: "✅ Auto-merged bởi Orchestrator: CI & AI QA đều xanh (đã xét trạng thái cuối cùng).",
    });
  }
}

/* ===========================================================
 * Helpers — nội dung file stub (ESM-friendly, node:test)
 * ===========================================================
 */
function textStubIndexJS(issueNo) {
  return `/**
 * Khung sườn implement cho Issue #${issueNo || "?"}
 * Auto-generated by Orchestrator after architecture PR merged.
 */

export function main() {
  // TODO: Implement core logic theo ARCHITECTURE.md
  return "OK";
}

// Nếu muốn chạy thủ công file này:
// import { main } from './index.js'; console.log(main());
`;
}

function textStubTestJS() {
  // Test dùng node:test + assert (Node >=18)
  return `import test from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/index.js';

test('basic stub should return OK', () => {
  assert.equal(main(), 'OK');
});
`;
}

function textStubReadme(issueNo, prArch) {
  return `# Khung sườn Implement (stub)

- Sinh tự động sau khi PR kiến trúc #${prArch} được merge.
- Issue liên quan: #${issueNo || "?"}

## Tiếp theo
- Điền logic thật vào \`src/index.js\`
- Bổ sung test trong \`tests/index.test.js\`
- Chạy CI để xác minh OK trước khi merge
`;
}
