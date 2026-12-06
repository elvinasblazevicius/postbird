/**
 * Ranks open vacancies against Premium subscribers' CVs (src/lib/matching/run.ts). Needs the model
 * package, which only the workflow installs: npm install --no-save @huggingface/transformers@4.3.2
 * Usage: npm run match
 *        npm run -s match -- --count   prints how many CVs there are to match (0 when the table doesn't exist yet), nothing else
 */
import { getSql } from "../src/lib/db";
import { liveCvCount, runMatching } from "../src/lib/matching/run";

if (process.argv.includes("--count")) {
  liveCvCount()
    .catch(() => 0)
    .then(async (n) => { console.log(n); await getSql().end(); });
} else runMatching({ log: (s) => console.log(s) })
  .then(async (r) => {
    console.log(JSON.stringify(r, null, 2));
    await getSql().end();
  })
  .catch(async (e) => {
    console.error("Matching failed:", e);
    await getSql().end().catch(() => {});
    process.exit(1);
  });
