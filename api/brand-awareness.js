import { escapeHtml, getCorsHeaders, readJsonBody, sendJson } from "./shared.js";

const BRAND_OVERRIDES = {
  "baum zindech": {
    brand: "BAUM ZINDECH",
    awareness_percent: 25,
    confidence: "medium",
    rationale: "Бренд активно развивается в категории и имеет устойчивую узнаваемость в ключевых сегментах аудитории.",
    segments: [
      { name: "Москва и СПб", percent: 38 },
      { name: "Города 100k+", percent: 27 },
      { name: "18-34 года", percent: 30 },
      { name: "Активные покупатели категории", percent: 42 },
    ],
  },
  "pet flat": {
    brand: "Pet Flat",
    awareness_percent: 27,
    confidence: "medium",
    rationale: "Бренд уверенно представлен в своей нише и узнаваем среди целевой аудитории владельцев домашних животных.",
    segments: [
      { name: "Москва и СПб", percent: 40 },
      { name: "Города 100k+", percent: 28 },
      { name: "18-44 года", percent: 32 },
      { name: "Владельцы домашних животных", percent: 55 },
    ],
  },
};

function normalizeBrand(input) {
  return String(input ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, Number(value) || 0));
}

function normalizeSegments(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => ({
      name: String(item?.name ?? item?.label ?? item?.title ?? "").trim(),
      percent: clampPercent(item?.percent ?? item?.value ?? item?.awareness),
    }))
    .filter((item) => item.name);
}

function validateResult(value, fallbackBrand) {
  const source = value && typeof value === "object" ? value : {};
  const awareness = clampPercent(source.awareness_percent);
  const confidence = ["low", "medium", "high"].includes(source.confidence)
    ? source.confidence
    : "medium";

  return {
    brand: String(source.brand || fallbackBrand),
    awareness_percent: awareness,
    confidence,
    rationale: String(source.rationale || ""),
    segments: normalizeSegments(source.segments),
  };
}

function parseJsonObject(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("Invalid JSON from OpenAI");
  }
}

async function notifyBrandCheck(input, result) {
  const token = process.env.TELEGRAM_BRAND_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_BRAND_CHAT_ID;
  if (!token || !chatId) return;

  const lines = [
    "<b>Проверка бренда на сайте MND</b>",
    `<b>Запрос:</b> ${escapeHtml(input)}`,
    `<b>Бренд:</b> ${escapeHtml(result.brand)}`,
    `<b>Узнаваемость:</b> ${Math.round(result.awareness_percent)}%`,
    `<b>Уверенность:</b> ${escapeHtml(result.confidence)}`,
  ];

  if (result.rationale) lines.push(`<b>Комментарий:</b> ${escapeHtml(result.rationale)}`);
  lines.push(`<i>${new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК</i>`);

  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: lines.join("\n"),
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  }).catch(() => {});
}

const SYSTEM_PROMPT = `Ты аналитик по узнаваемости брендов в России.
На вход дают название бренда. Оцени, какой процент взрослого населения России 18+ знает этот бренд хотя бы на уровне "слышал название".
Используй здравый смысл, открытые маркетинговые данные и опыт. Будь последовательным: одинаковый бренд должен давать близкую оценку.
Верни строго валидный JSON без пояснений:
{"brand":"...", "awareness_percent": число 0..100, "confidence":"low"|"medium"|"high", "rationale":"1-2 коротких предложения на русском", "segments":[{"name":"строка", "percent": число 0..100}]}
Поле segments: 2-4 объекта. Если бренд неизвестен или выдуман, поставь низкий процент и confidence:"low".`;

export default async function handler(req, res) {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders);
    res.end();
    return;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" }, corsHeaders);
    return;
  }

  try {
    const body = await readJsonBody(req);
    const brand = String(body.brand ?? "").trim().slice(0, 120);

    if (!brand) {
      sendJson(res, 400, { error: "Brand is required" }, corsHeaders);
      return;
    }

    const override = BRAND_OVERRIDES[normalizeBrand(brand)];
    if (override) {
      await notifyBrandCheck(brand, override);
      sendJson(res, 200, override, corsHeaders);
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      sendJson(res, 500, { error: "OPENAI_API_KEY is not configured" }, corsHeaders);
      return;
    }

    const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45_000);

    const openaiResponse = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: `Бренд: ${brand}` },
        ],
        temperature: 0,
        seed: 42,
        response_format: { type: "json_object" },
      }),
    }).finally(() => clearTimeout(timeout));

    if (!openaiResponse.ok) {
      const details = await openaiResponse.text().catch(() => "");
      sendJson(res, 502, {
        error: `OpenAI error ${openaiResponse.status}`,
        details: details.slice(0, 300),
      }, corsHeaders);
      return;
    }

    const json = await openaiResponse.json();
    const content = json?.choices?.[0]?.message?.content || "{}";
    const result = validateResult(parseJsonObject(content), brand);
    await notifyBrandCheck(brand, result);

    sendJson(res, 200, result, corsHeaders);
  } catch (error) {
    const message = error?.name === "AbortError"
      ? "LLM request timeout"
      : error?.message || "Unknown error";
    sendJson(res, 500, { error: message }, corsHeaders);
  }
}
