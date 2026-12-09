/**
 * Trial of AI matching (src/lib/matching/ai.ts) on a made-up CV, before any subscriber's CV goes to
 * the AI. READS ONLY: it picks open vacancies (some close to the CV, some not), screens them all,
 * reviews the best and prints the scores and reasons with the cost. Nothing is written.
 *   npm run ai-match-trial            (needs ANTHROPIC_API_KEY)
 */
import { getSql } from "../src/lib/db";
import { countryByCode } from "../src/config/countries";
import { anthropicAi, type AiJob } from "../src/lib/matching/ai";
import { redactCv } from "../src/lib/matching/redact";

// A made-up person: no real data.
const CV = `Amina Wanjiru Otieno
Nairobi, Kenya | amina.otieno@example.org | +254 700 000 000
Nationality: Kenyan

PROFILE
Monitoring, evaluation and learning specialist with 7 years in humanitarian and development programmes in East Africa.

EXPERIENCE
MEAL Officer, Norwegian Refugee Council, Juba, South Sudan, 2021 – present
- Designed the monitoring framework for a USD 12 million education and protection programme; led 3 baseline and endline surveys (KoboToolbox, 4,000 households).
- Trained 25 staff in data collection; built Power BI dashboards for donors (ECHO, BHA).
Monitoring and Evaluation Assistant, UNICEF Kenya, Nairobi, 2018 – 2021
- Tracked nutrition and WASH indicators across 6 counties; wrote quarterly donor reports.
Data Clerk, Kenya Red Cross, 2016 – 2018

EDUCATION
MSc Public Health (Epidemiology), University of Nairobi, 2016
BSc Statistics, Kenyatta University, 2014

LANGUAGES
English (fluent), Swahili (native), French (basic)

SKILLS
KoboToolbox, ODK, Stata, R, Power BI, Excel; theory of change and logframes; qualitative interviews.`;

async function main() {
  const ai = anthropicAi(undefined, (s) => console.log(`DEBUG ${s}`));
  if (!ai) { console.error("::error::Add the ANTHROPIC_API_KEY repository secret."); process.exit(1); }
  const sql = getSql();
  const near = ["%monitoring%", "%evaluation%", "%M&E%", "%MEAL%", "%data%", "%information management%"];
  const rows = await sql<{ id: number; title: string; org: string | null; city: string | null; location_text: string | null; country_code: string | null; grade: string | null; local_only: boolean | null; deadline: string | null; text: string }[]>`
    (select j.id::int as id, j.title, o.name as org, j.city, j.location_text, j.country_code, j.grade, j.local_only, j.deadline::text as deadline, j.page_text as text
       from jobs j left join organizations o on o.id = j.organization_id
      where j.status = 'active' and not j.held and length(coalesce(j.page_text, '')) > 800 and j.title ilike any(${near})
      order by j.first_seen_at desc limit 14)
    union all
    (select j.id::int, j.title, o.name, j.city, j.location_text, j.country_code, j.grade, j.local_only, j.deadline::text, j.page_text
       from jobs j left join organizations o on o.id = j.organization_id
      where j.status = 'active' and not j.held and length(coalesce(j.page_text, '')) > 800 and not (j.title ilike any(${near}))
      order by random() limit 6)`;
  const jobs: AiJob[] = rows.map((r) => ({
    id: r.id, title: r.title, org: r.org, grade: r.grade, nationalsOnly: Boolean(r.local_only), deadline: r.deadline, text: r.text,
    place: [r.city, countryByCode(r.country_code)?.name].filter(Boolean).join(", ") || r.location_text,
  }));
  const cv = redactCv(CV);
  console.log("The CV as the AI sees it:\n" + cv + "\n");
  // The screen as used (no thinking), next to the same screen with thinking, to compare.
  const thinking = anthropicAi(undefined, (s) => console.log(`DEBUG ${s}`), { screenThinking: true })!;
  const fits = new Map<number, number>(), fitsT = new Map<number, number>();
  for (let i = 0; i < jobs.length; i += 12) {
    for (const [k, v] of await ai.screen(cv, jobs.slice(i, i + 12))) fits.set(k, v);
    for (const [k, v] of await thinking.screen(cv, jobs.slice(i, i + 12))) fitsT.set(k, v);
  }
  const screenUsd = ai.usage.usd;
  const ranked = [...jobs].sort((a, b) => (fits.get(b.id) ?? -1) - (fits.get(a.id) ?? -1));
  console.log(`Screen (Haiku), without thinking ($${screenUsd.toFixed(4)}) | with thinking ($${thinking.usage.usd.toFixed(4)}):`);
  for (const j of ranked) console.log(`  ${String(fits.get(j.id) ?? "–").padStart(3)} | ${String(fitsT.get(j.id) ?? "–").padStart(3)}  #${j.id} ${j.title} — ${j.org ?? ""}${j.nationalsOnly ? " (nationals only)" : ""}`);
  console.log("\nReviews (Sonnet), best 3 screened:");
  for (const j of ranked.slice(0, 3)) {
    const r = await ai.review(cv, j);
    console.log(`\n#${j.id} ${j.title} — ${j.org ?? ""}, ${j.place ?? ""}\n  score ${r?.score ?? "failed"}`);
    for (const x of r?.reasons ?? []) console.log(`  ${{ met: "✓", partial: "◐", missing: "✗", check: "?" }[x.level ?? "met"]} ${x.text}`);
  }
  console.log(`\n${ai.usage.calls} calls, ${ai.usage.failed} failed, about $${ai.usage.usd.toFixed(4)}`);
  await sql.end();
}

main().catch(async (e) => { console.error(e); await getSql().end().catch(() => {}); process.exit(1); });
