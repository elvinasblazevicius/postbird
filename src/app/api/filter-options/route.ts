import { NextResponse } from "next/server";
import { COUNTRIES } from "@/config/countries";
import { sql } from "@/lib/db";

/**
 * Every organization that has had a vacancy here, and every country, for the Organization and Where
 * pickers (src/components/multi-combobox.tsx, `extra`): fetched once, when a picker is first used, so a
 * choice with nothing open today can still be made (a search or an alert can wait for it) without
 * sending these long lists with every page. Public data, the same for everyone: kept on the CDN for a day.
 */
export async function GET() {
  const orgs = await sql<{ slug: string; name: string }[]>`
    select o.slug, o.name from organizations o
    where exists (select 1 from jobs j where j.organization_id = o.id and not j.is_demo)
    order by o.name`.catch(() => []);
  return NextResponse.json(
    { orgs: orgs.map((o) => [o.slug, o.name]), countries: COUNTRIES.map((c) => [c.slug, c.name, c.code]) },
    { headers: { "Cache-Control": "public, max-age=3600", "Netlify-CDN-Cache-Control": "public, durable, s-maxage=86400, stale-while-revalidate=86400" } },
  );
}
