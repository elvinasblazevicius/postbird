/**
 * Records this production build on Netlify in netlify_deploys (migration 051), for the admin page's
 * credit estimate. Runs before `npm run build`; anywhere else (CI, a laptop, a preview deploy) it does
 * nothing, and it never fails the build.
 */
import postgres from "postgres";

const { NETLIFY, CONTEXT, DEPLOY_ID, DATABASE_URL } = process.env;
if (NETLIFY === "true" && CONTEXT === "production" && DEPLOY_ID && DATABASE_URL) {
  const sql = postgres(DATABASE_URL, { max: 1, connect_timeout: 10, idle_timeout: 2, prepare: false });
  try {
    await sql`insert into netlify_deploys (deploy_id) values (${DEPLOY_ID}) on conflict do nothing`;
    console.log("Recorded this production deploy for the admin page's credit estimate.");
  } catch (e) {
    console.warn("Deploy not recorded (the build goes on):", e.message);
  } finally {
    await sql.end({ timeout: 2 }).catch(() => {});
  }
}
