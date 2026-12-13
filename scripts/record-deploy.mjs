/**
 * Records this production build on Netlify in netlify_deploys (migration 051), for the admin page's
 * credit estimate. Runs before `npm run build` (migrations run before it, scripts/build-netlify.sh);
 * anywhere else (CI, a laptop, a preview deploy) it does nothing. It never fails or holds up the build:
 * every error is only logged, and after 15 seconds it gives up. A build that fails afterwards is still
 * counted, which errs on the safe side.
 */
import postgres from "postgres";

const { NETLIFY, CONTEXT, DEPLOY_ID } = process.env;
// The same clean-up and connection settings as the site (src/lib/db.ts).
const url = process.env.DATABASE_URL?.trim().replace(/([?&])pgbouncer=[^&]*&?/i, "$1").replace(/[?&]$/, "");
if (NETLIFY === "true" && CONTEXT === "production" && DEPLOY_ID && url) {
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 10, query_timeout: 10, idle_timeout: 2, ssl: local ? false : "require" });
  const giveUp = setTimeout(() => { console.warn("Deploy not recorded: the database didn't answer in time (the build goes on)."); process.exit(0); }, 15_000);
  try {
    await sql`insert into netlify_deploys (deploy_id) values (${DEPLOY_ID}) on conflict do nothing`;
    console.log("Recorded this production deploy for the admin page's credit estimate.");
  } catch (e) {
    console.warn("Deploy not recorded (the build goes on):", e.message);
  } finally {
    clearTimeout(giveUp);
    await sql.end({ timeout: 2 }).catch(() => {});
  }
}
