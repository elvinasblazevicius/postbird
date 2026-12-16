/**
 * The lowest education a vacancy asks for (for its card: "Master's degree"), read by the AI
 * (DeepSeek) from the parts of the vacancy's text that talk about degrees. As with the other AI
 * fill-ins (ai-extract.ts), nothing is taken on trust: the model quotes the words it read the level
 * from, and the level is kept only when that quote is in the text and itself names that level.
 * Each open listing is read once (education_checked_at); a listing whose text names no degree at
 * all is marked checked without asking the AI.
 */
import { sql } from "@/lib/db";
import { isCreditError, noteOutOfCredit } from "@/lib/ai-credit";
import { htmlToText } from "@/lib/text";

export const EDUCATION_LEVELS = ["Secondary", "Bachelor's", "Master's", "PhD"] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];

/** The words a quote must hold for each level, so a level is never kept on a quote that doesn't say it. */
const LEVEL_WORDS: Record<EducationLevel, RegExp> = {
  Secondary: /secondary|high[- ]school|secundaria|secondaire/i,
  "Bachelor's": /bachelor|first[- ]level|undergraduate|\bb\.?sc\b|\bb\.?a\b|licenciatura|\blicence\b|university degree|college degree|degree in/i,
  "Master's": /master|advanced (university |academic )?degree|post-?graduate|\bm\.?sc\b|\bmba\b|maestr[ií]a|second[- ]level/i,
  PhD: /ph\.? ?d|doctora/i,
};

/** Words that start the passages about education. */
const DEGREE_RE = /degree|diploma|bachelor|master'?s|\bph\.? ?d|doctora|secondary (school|education)|high school|university|licenciatura|maestr[ií]a|licence|education:/gi;

/** The passages around the first mentions of degrees (at most 3,000 characters), or null when the text names none. */
export function educationExcerpt(text: string): string | null {
  const spans: [number, number][] = [];
  for (const m of text.matchAll(DEGREE_RE)) {
    const from = Math.max(0, m.index - 300);
    const to = Math.min(text.length, m.index + 400);
    const last = spans[spans.length - 1];
    if (last && from <= last[1]) last[1] = to;
    else spans.push([from, to]);
    if (spans.reduce((n, [a, b]) => n + b - a, 0) > 3000) break;
  }
  if (!spans.length) return null;
  return spans.map(([a, b]) => text.slice(a, b)).join("\n…\n").slice(0, 3000);
}

const PROMPT = `You read job vacancy texts for a job board. Give the lowest education an applicant must have, as the text states it.
- level: one of "Secondary", "Bachelor's", "Master's", "PhD", or null when the text doesn't state a required education.
- Only what is required, never what is "preferred", "desirable" or "an asset".
- When the post asks for a degree and accepts a lower one only together with extra experience ("Master's degree, or a Bachelor's degree with two additional years of experience"), answer the degree asked for (here "Master's").
- A first-level university degree is "Bachelor's"; an advanced university degree is "Master's"; a doctorate is "PhD"; secondary school or high school is "Secondary".
- quote: the exact words from the text (copied character for character, 3 to 160 characters) that state the level.
Never guess, infer or use outside knowledge. Answer with one JSON object: {"level": ..., "quote": ...}.`;

const norm = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

/** Keeps the AI's level only when it is a known level and its quote is in the text and names it. */
export function checkEducation(answer: { level?: unknown; quote?: unknown }, text: string): EducationLevel | null {
  const level = EDUCATION_LEVELS.find((l) => l === answer.level);
  const quote = typeof answer.quote === "string" ? answer.quote.trim() : "";
  if (!level || quote.length < 3 || !norm(text).includes(norm(quote))) return null;
  return LEVEL_WORDS[level].test(quote) ? level : null;
}

async function askEducation(title: string, excerpt: string): Promise<{ level?: unknown; quote?: unknown } | null> {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return null;
  const res = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: "deepseek-chat",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: PROMPT }, { role: "user", content: `Vacancy title: ${title}\n\nText:\n${excerpt}` }],
    }),
    signal: AbortSignal.timeout(40_000),
  });
  if (!res.ok) {
    // Out of balance: a red warning on the admin page at once (src/lib/ai-credit.ts).
    if (isCreditError("deepseek", res.status, "")) await noteOutOfCredit("deepseek");
    throw new Error(`DeepSeek HTTP ${res.status}`);
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return JSON.parse(data.choices?.[0]?.message?.content ?? "{}");
}

/**
 * Reads the education of up to `limit` open listings not checked yet (newest first), a few at a
 * time. Without DEEPSEEK_API_KEY it does nothing. A listing whose AI call fails stays unchecked
 * for the next run.
 */
/** Stops starting new questions after `deadlineMs` (the rest wait for the next import), so a big
 * backlog can't outlast the import's lock. */
export async function fillEducation(limit: number, parallel = 8, deadlineMs = 4 * 60_000): Promise<{ checked: number; found: number; failed: number }> {
  const out = { checked: 0, found: 0, failed: 0 };
  const stopAt = Date.now() + deadlineMs;
  if (!process.env.DEEPSEEK_API_KEY) return out;
  const due = await sql<{ id: number; title: string; page_text: string | null; description_html: string | null }[]>`
    select id, title, page_text, description_html from jobs
    where status = 'active' and education_checked_at is null
    order by first_seen_at desc limit ${limit}`;
  let next = 0;
  async function worker() {
    while (next < due.length && Date.now() < stopAt) {
      const j = due[next++];
      const text = (j.page_text ?? htmlToText(j.description_html ?? "")).trim();
      const excerpt = educationExcerpt(text);
      let level: EducationLevel | null = null;
      if (excerpt) {
        try {
          const a = await askEducation(j.title, excerpt);
          level = a ? checkEducation(a, excerpt) : null;
        } catch {
          out.failed++;
          continue;
        }
      }
      await sql`update jobs set min_education = ${level}, education_checked_at = now() where id = ${j.id}`;
      out.checked++;
      if (level) out.found++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(parallel, due.length) }, worker));
  return out;
}
