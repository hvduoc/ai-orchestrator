import { fetch } from "undici";

const MOCK = String(process.env.MOCK_MODE || "").toLowerCase() === "true";

/**
 * PLANNER — Gemini (Generative Language API)
 * - Model: gemini-1.5-flash-latest
 * - Auth: header x-goog-api-key (KHÔNG dùng Bearer, KHÔNG truyền ?key= trên URL)
 */
export async function callGeminiPlanner(prompt, issue) {
  if (MOCK || !process.env.GEMINI_API_KEY) {
    // Mock cho môi trường dev/không có key
    return [
      "• User stories: US-1, US-2",
      "• Tasks: T1 (Auth routes), T2 (UI), T3 (Tests)",
      "• Acceptance: Login succeeds, coverage ≥ 70%"
    ].join("\n");
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent";

  const body = {
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `${prompt}\n\nIssue #${issue.number}: ${issue.title}\n\n${issue.body || ""}`
          }
        ]
      }
    ]
  };

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify(body)
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Gemini API error: ${resp.status} ${errText}`);
  }

  const data = await resp.json().catch(() => ({}));
  const text =
    data?.candidates?.[0]?.content?.parts?.[0]?.text ||
    "⚠️ Gemini không trả kết quả hợp lệ.";
  return text;
}

/**
 * OPENAI — dùng cho Architect & QA
 * (giữ nguyên, có MOCK_MODE fallback)
 */
async function callOpenAI(prompt, contextText) {
  if (MOCK || !process.env.OPENAI_API_KEY) {
    // Mock tối thiểu để pipeline vẫn chạy được
    if (/architecture/i.test(prompt)) {
      return `# ARCHITECTURE (Mock)
- Modules: api/, services/, tests/
- Risks: auth, rate-limit
- Next PR changes: create api/auth.js, tests/auth.test.js`;
    }
    return `Approve: structure looks ready. Add test for auth flow.`;
  }

  const apiKey = process.env.OPENAI_API_KEY;
  const resp = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: prompt },
        { role: "user", content: contextText }
      ],
      temperature: 0.7
    })
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`OpenAI API error: ${resp.status} ${errText}`);
  }

  const data = await resp.json().catch(() => ({}));
  return data?.choices?.[0]?.message?.content || "⚠️ OpenAI không trả kết quả.";
}

export async function callOpenAIArchitect(prompt, planText) {
  return callOpenAI(prompt, planText);
}

export async function callOpenAIQA(prompt, prInfo) {
  const context = `PR #${prInfo.number}: ${prInfo.title}\n${prInfo.diff || ""}`;
  return callOpenAI(prompt, context);
}
