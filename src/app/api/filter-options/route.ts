import { NextResponse } from "next/server";
import { DUTY_STATIONS } from "@/config/cities";
import { COUNTRIES } from "@/config/countries";
import { KNOWN_ORGS } from "@/config/organizations";
import { sql } from "@/lib/db";

/**
 * Every organization that has had a vacancy here, and every country, for the Organization and Where
 * pickers (src/components/multi-combobox.tsx, `extra`): fetched once, when a picker is first used, so a
 * choice with nothing open today can still be made (a search or an alert can wait for it) without
 * sending these long lists with every page. Public data, the same for everyone: kept on the CDN for a
 * day. Each comes with the other names it is found by (acronyms and aliases; a country's cities), as
 * in the pickers' own lists (search-forms.tsx).
 */
const ORG_KEYS = new Map(KNOWN_ORGS.flatMap((o) => {
  const all = [o.name, o.short, ...(o.aliases ?? [])].filter((n): n is string => Boolean(n));
  return all.map((n) => [n.toLowerCase(), all] as [string, string[]]);
}));
const CITIES = Object.entries(DUTY_STATIONS).reduce<Record<string, string[]>>((m, [city, code]) => ((m[code] ??= []).push(city), m), {});

export async function GET() {
  let orgs: { slug: string; name: string }[];
  try {
    orgs = await sql<{ slug: string; name: string }[]>`
      select o.slug, o.name from organizations o
      where exists (select 1 from jobs j where j.organization_id = o.id and not j.is_demo)
      order by o.name`;
  } catch {
    // Never kept: the picker asks again next time.
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const keysOf = (name: string) => ORG_KEYS.get(name.toLowerCase())?.filter((k) => k.toLowerCase() !== name.toLowerCase()) ?? [];
  return NextResponse.json(
    {
      orgs: orgs.map((o) => [o.slug, o.name, keysOf(o.name)]),
      countries: [...COUNTRIES].sort((a, b) => a.name.localeCompare(b.name)).map((c) => [c.slug, c.name, c.code, [...c.aliases, ...(CITIES[c.code] ?? [])]]),
    },
    { headers: { "Cache-Control": "public, max-age=3600", "Netlify-CDN-Cache-Control": "public, durable, s-maxage=86400, stale-while-revalidate=86400" } },
  );
}
