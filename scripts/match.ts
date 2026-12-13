/**
 * Matches open vacancies to Premium subscribers' CVs by AI (src/lib/matching/run.ts; needs ANTHROPIC_API_KEY),
 * and runs the free CV checks waiting (src/lib/matching/free-check.ts), emailing each person when theirs is ready
 * (needs RESEND_API_KEY and NEXT_PUBLIC_SITE_URL for that email).
 * Usage: npm run match
 *        npm run -s match -- --count   prints how many CVs there are to match (0 when the table doesn't exist yet), nothing else
 */
import { getSql } from "../src/lib/db";
import { sendFreeCheckEmail } from "../src/lib/matching/free-check-email";
import { liveCvCount, runMatching } from "../src/lib/matching/run";

if (process.argv.includes("--count")) {
  liveCvCount()
    .catch(() => 0)
    .then(async (n) => { console.log(n); await getSql().end(); });
} else runMatching({ log: (s) => console.log(s), onFreeCheckDone: async (id) => { if (!(await sendFreeCheckEmail(id))) console.log(`Free check ${id}: the "ready" email was not sent (email not set up, or sending failed); the result is on the account page.`); } })
  .then(async (r) => {
    console.log(JSON.stringify(r, null, 2));
    await getSql().end();
  })
  .catch(async (e) => {
    console.error("Matching failed:", e);
    await getSql().end().catch(() => {});
    process.exit(1);
  });
