/**
 * Saved searches for email alerts. A saved search is the query string of a
 * /jobs URL (e.g. "q=data&region=africa"); "" means every new vacancy.
 * Premium follows up to MAX_SAVED_SEARCHES of them, the free weekly email one (searchLimit): past
 * the limit the oldest are followed and the others are paused.
 */
import { LIVE_STATUSES } from "@/lib/billing/statuses";
import { FREE_SAVED_SEARCHES, MAX_SAVED_SEARCHES, searchLimit } from "@/lib/saved-search-limit";
import { categoryBySlug } from "@/config/categories";
import { ORG_TYPES } from "@/config/regions";
import { sql, type Db } from "@/lib/db";
import { leftOutPlaceNames, orList, placeNames, STATED_DETAIL } from "@/lib/filter-labels";
import { gradeLabel } from "@/lib/grades";
import { derivedFilters, EDUCATION_OPTIONS, EXPERIENCE_BANDS, filtersFromQuery, getOrganizations, jobsUrl } from "@/lib/jobs";

// The name rules have no database code, so the account page's form can use them too.
export { ALERT_NAME_MAX, cleanAlertName } from "@/lib/alert-name";

export { MAX_SAVED_SEARCHES, searchLimit };

/** Same character rule as the sign-up forms (a URL-encoded query string). */
const SEARCH_RE = /^[\w%=&+.,~-]*$/;

/**
 * Turns a query string (or a pasted /jobs link) into the canonical saved
 * form: only valid filters, in a fixed order, without paging, sorting or the
 * "posted within" filter (alerts always look at what is new since the last email).
 * Returns null when the value isn't a usable search.
 */
export function normalizeSearch(raw: string | null | undefined): string | null {
  let s = String(raw ?? "").trim();
  if (!s) return "";
  if (s.length > 600) return null;
  // A pasted link: keep only its query string, and only if it's a /jobs link.
  if (/^https?:\/\//i.test(s) || s.startsWith("/")) {
    try {
      const u = new URL(s, "https://example.invalid");
      if (u.pathname.replace(/\/+$/, "") !== "/jobs") return null;
      s = u.search.replace(/^\?/, "");
    } catch {
      return null;
    }
  } else {
    s = s.replace(/^\?/, "");
  }
  if (s.length > 400 || !SEARCH_RE.test(s)) return null;
  // Repeated filters (grade=P-3&grade=P-4) are kept, in a fixed order (see parseFilters).
  const f = filtersFromQuery(s);
  return jobsUrl({ ...f, page: undefined, sort: undefined, posted: undefined }).replace(/^\/jobs\??/, "");
}

/** Filters of a saved search that the alert sign-up's "What should we watch for?" step carries over unchanged. */
const STEP_KEEP = ["category", "grade", "type", "remote", "lang", "exp", "edu", "orgtype", "xorg", "xwhere", "closing", "hidelocal", "hideintern", "hideconsult", "hidevol", "hidesecond", "intitle", "unstated"] as const;

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
/** Every value of a field that may be repeated (where, grade, org), at most 10. */
const all = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).slice(0, 10);
/** Filters that may hold several values (every value is kept, as hidden fields carry them one by one). */
const MULTI = new Set(["where", "grade", "org", "category", "type", "lang", "exp", "edu", "orgtype", "xorg", "xwhere"]);

/**
 * The saved search for the alert sign-up pages (/alerts, /pricing/trial): from the "What should we
 * watch for?" step (keywords, organization, location, plus the filters it carried over) when it was
 * just submitted, otherwise from ?search= (a search started on the jobs page). null = none.
 */
export function searchFromAlertStep(sp: SP): string | null {
  if (one(sp.step) === "watch") {
    const p = new URLSearchParams();
    for (const k of ["q", "org", "where", ...STEP_KEEP]) {
      for (const raw of MULTI.has(k) ? all(sp[k]) : [one(sp[k])]) {
        const v = raw.trim().slice(0, 120);
        if (v) p.append(k, v);
      }
    }
    return normalizeSearch(p.toString()) || null;
  }
  const raw = one(sp.search);
  return raw && raw.length <= 400 ? normalizeSearch(raw) || null : null;
}

/** The "What should we watch for?" fields inside the alert sign-up form. */
export const WATCH_FIELDS = { q: "watch_q", org: "watch_org", where: "watch_where" } as const;

type FormLike = { get(name: string): FormDataEntryValue | null; getAll(name: string): FormDataEntryValue[]; has(name: string): boolean };

/**
 * The saved search an alert sign-up form sends: its `search` field (a search started on the jobs
 * page, or ""), with the form's own "What should we watch for?" fields (WATCH_FIELDS) in place of
 * that search's keywords, organization and location when the form has those fields. Other filters
 * of the search (category, grade…) are kept. "" means every new vacancy.
 */
export function searchFromSignupForm(form: FormLike): string {
  const raw = String(form.get("search") ?? "");
  const p = new URLSearchParams(raw.length <= 400 && SEARCH_RE.test(raw) ? raw : "");
  if (Object.values(WATCH_FIELDS).some((k) => form.has(k))) {
    for (const k of ["q", "org", "where", "country", "region"]) p.delete(k);
    for (const [key, field] of Object.entries(WATCH_FIELDS)) {
      // The location and the organization may each be several (one field each).
      for (const raw of key === "where" || key === "org" ? form.getAll(field).slice(0, 10) : [form.get(field)]) {
        let v = String(raw ?? "").trim();
        // Too long: whole keywords are dropped from the end, never half of one.
        while (v.length > 120 && v.includes(",")) v = v.slice(0, v.lastIndexOf(",")).trim();
        v = v.slice(0, 120);
        if (v) p.append(key, v);
      }
    }
  }
  return normalizeSearch(p.toString()) ?? "";
}

/** The parts of a saved search the step's fields don't show, as hidden form fields (a repeated grade gives several). */
export function alertStepKeep(search: string | null): [string, string][] {
  if (!search) return [];
  const p = new URLSearchParams(search);
  return STEP_KEEP.flatMap((k) => p.getAll(k).filter(Boolean).map((v): [string, string] => [k, v]));
}

const POSTED: Record<string, string> = { "1": "posted in the last 24 hours", "7": "posted in the last 7 days", "30": "posted in the last 30 days" };
const ORG_TYPE_PHRASE: Record<string, string> = {
  un: "in the UN system",
  eu: "at EU institutions",
  ifi: "at development banks",
  io: "at other international organizations",
  ngo: "at NGOs",
};

/**
 * Plain-language summary of a saved search, naming every filter it carries, e.g.
 * "Data and analytics jobs, in Kenya or Uganda, grade P-3 or P-4, French mentioned".
 */
export async function describeSearch(query: string): Promise<string | null> {
  const f = filtersFromQuery(query);
  const parts: string[] = [];
  if (f.q) parts.push(`“${f.q}”`);
  if (f.category?.length) parts.push(`${orList(f.category.map((c) => categoryBySlug(c)?.name ?? c))} jobs`);
  if (f.org?.length) {
    const orgs = await getOrganizations(f.org).catch(() => []);
    parts.push(`at ${orList(f.org.map((s) => orgs.find((o) => o.slug === s)?.name ?? s))}`);
  }
  if (f.xorg?.length) {
    const orgs = await getOrganizations(f.xorg).catch(() => []);
    parts.push(`not at ${orList(f.xorg.map((s) => orgs.find((o) => o.slug === s)?.name ?? s))}`);
  }
  if (f.orgtype?.length) parts.push(f.orgtype.length === 1 ? ORG_TYPE_PHRASE[f.orgtype[0]] ?? `at ${ORG_TYPES.find((o) => o.value === f.orgtype![0])?.name ?? f.orgtype[0]}` : `at ${orList(f.orgtype.map((v) => ORG_TYPES.find((o) => o.value === v)?.name ?? v))}`);
  const places = placeNames(f);
  if (places.length) parts.push(`in ${orList(places)}`);
  const leftOut = leftOutPlaceNames(f);
  if (leftOut.length) parts.push(`not in ${orList(leftOut)}`);
  if (f.remote) parts.push("remote / home-based");
  if (f.grade?.length) parts.push(`grade ${orList(f.grade.map(gradeLabel))}`);
  if (f.type?.length) parts.push(orList(f.type.map((t) => t.toLowerCase())));
  if (f.exp?.length) parts.push(`experience ${orList(f.exp.map((v) => EXPERIENCE_BANDS.find((b) => b.value === v)?.name.toLowerCase() ?? v))}`);
  if (f.edu?.length) parts.push(`asking for ${orList(f.edu.map((v) => EDUCATION_OPTIONS.find((o) => o.value === v)?.name.replace(/^(?=[BM])/, "a ") ?? v))}`);
  if (f.lang?.length) parts.push(`${orList(f.lang)} mentioned`);
  if (f.posted) parts.push(POSTED[f.posted]);
  if (f.closing) parts.push(`closing within ${f.closing} days`);
  if (f.hidelocal) parts.push("without local-only posts");
  if (f.hideintern) parts.push("without internships and traineeships");
  if (f.hideconsult) parts.push("without consultancies");
  if (f.hidesecond) parts.push("without secondments");
  if (f.hidevol) parts.push("without volunteer posts");
  if (f.intitle && f.q) parts.push("keywords in titles only");
  if (f.unstated) parts.push(`also those that don't state ${orList(derivedFilters(f).map((k) => STATED_DETAIL[k]))}`);
  return parts.length ? parts.join(", ") : null;
}

/**
 * `label`: the search in words (describeSearch), stored when it is saved. `name`: the member's own name
 * for the alert (renameSavedSearch), or null.
 */
export type SavedSearch = {
  id: number; search: string; label: string | null; name: string | null; created_at: Date; last_sent_at: Date | null;
  /** Past the account's limit (its Premium plan ended): kept, not emailed. */
  paused: boolean;
};

export async function listSavedSearches(subscriberId: number): Promise<SavedSearch[]> {
  return sql<SavedSearch[]>`
    select x.id::int as id, x.search, x.label, x.name, x.created_at, x.last_sent_at,
           s.billing_status <> all(${LIVE_STATUSES}) and not s.early_member and row_number() over (order by x.created_at, x.id) > ${FREE_SAVED_SEARCHES} as paused
    from saved_searches x join subscribers s on s.id = x.subscriber_id
    where x.subscriber_id = ${subscriberId} order by x.created_at, x.id`;
}

/** A saved search's description: its stored label, or the general wording when it has none. */
export function alertDescription(s: { search: string; label?: string | null }): string {
  return s.label || (s.search ? "Your search" : "All new vacancies");
}

/** What an alert is called everywhere it is listed and in the emails: the member's name for it, else its description. */
export function alertTitle(s: { search: string; label?: string | null; name?: string | null }): string {
  return s.name?.trim() || alertDescription(s);
}

/** Names (or, with null, unnames) one of this subscriber's alerts. False when there is no such alert of theirs. */
export async function renameSavedSearch(subscriberId: number, id: number, name: string | null): Promise<boolean> {
  const rows = await sql`update saved_searches set name = ${name} where id = ${id} and subscriber_id = ${subscriberId} returning id`;
  return rows.length === 1;
}

/** `follows`: on the free plan, the name of the search it follows now, which this one could take the place of (followSearch). */
export type AddSearchResult = { ok: true; added: boolean } | { ok: false; error: string; follows?: string };

const CAP_REACHED = `You have ${MAX_SAVED_SEARCHES} saved searches, the most an account can keep. Remove one first.`;

type Row = { id: number; search: string; label: string | null; name: string | null; created_at: Date };
const searchRows = (subscriberId: number, db: Db) => db<Row[]>`
  select id::int as id, search, label, name, created_at from saved_searches where subscriber_id = ${subscriberId} order by created_at, id`;

async function limitOf(subscriberId: number, db: Db): Promise<number> {
  const [a] = await db<{ billing_status: string; early_member: boolean }[]>`select billing_status, early_member from subscribers where id = ${subscriberId}`;
  return a ? searchLimit(a) : MAX_SAVED_SEARCHES;
}

/**
 * Adds a saved search (already normalized). Adding one that is followed already is not an error. On the free
 * plan, which follows one, a second (or one that is paused) isn't added: `follows` names the one in its place.
 * db: a transaction to run in (the Stripe webhook), otherwise the pool.
 */
export async function addSavedSearch(subscriberId: number, search: string, db: Db = sql): Promise<AddSearchResult> {
  const have = await searchRows(subscriberId, db);
  const limit = await limitOf(subscriberId, db);
  const at = have.findIndex((x) => x.search === search);
  if (at >= 0 && at < limit) return { ok: true, added: false };
  if (at >= 0) return { ok: false, error: "This search is saved but paused: the free plan follows one search.", follows: alertTitle(have[0]) };
  if (have.length >= MAX_SAVED_SEARCHES) return { ok: false, error: CAP_REACHED };
  if (have.length >= limit) return { ok: false, error: "The free plan follows one search.", follows: alertTitle(have[0]) };
  const label = (await describeSearch(search)) ?? "All new vacancies";
  try {
    const rows = await db`
      insert into saved_searches (subscriber_id, search, label) values (${subscriberId}, ${search}, ${label})
      on conflict (subscriber_id, search) do nothing returning id`;
    return { ok: true, added: rows.length === 1 };
  } catch (e) {
    // The database's cap (trigger saved_searches_limit, migration 041): another one saved at the same moment took the last place.
    if ((e as { code?: string }).code === "P0001") return { ok: false, error: CAP_REACHED };
    throw e;
  }
}

/**
 * On the free plan: this search becomes the one it follows. The one followed until now is overwritten, unless others
 * are paused after a Premium plan: then it joins them, so nothing kept from Premium is lost. Returns the name of the
 * search that was followed, or null when nothing changed.
 */
export async function followSearch(subscriberId: number, search: string, db?: Db): Promise<string | null> {
  if (!db) return sql.begin((tx) => followSearch(subscriberId, search, tx as unknown as Db));
  await db`select 1 from subscribers where id = ${subscriberId} for update`;
  const have = await searchRows(subscriberId, db);
  const first = have[0];
  if (first?.search === search) return null;
  const before = first ? new Date(new Date(first.created_at).getTime() - 1000) : new Date();
  const mine = have.find((x) => x.search === search);
  if (mine) {
    await db`update saved_searches set created_at = ${before} where id = ${mine.id}`;
    return alertTitle(first);
  }
  const label = (await describeSearch(search)) ?? "All new vacancies";
  if (first && (have.length <= FREE_SAVED_SEARCHES || first.search === "" || have.length >= MAX_SAVED_SEARCHES)) {
    await db`update saved_searches set search = ${search}, label = ${label}, name = null where id = ${first.id}`;
  } else {
    await db`insert into saved_searches (subscriber_id, search, label, created_at) values (${subscriberId}, ${search}, ${label}, ${before})`;
  }
  return first ? alertTitle(first) : null;
}

/** What became of a search chosen when signing up again: `replaced` or `kept` name the search the account already followed. */
export type WeeklySearchResult = { replaced?: string; kept?: string };

/**
 * What confirming a sign-up with this search will change on the free plan: the search it takes the place of, or null
 * when nothing is lost (nothing followed yet, "every new vacancy", the same search, or room for more).
 */
export async function wouldReplace(subscriberId: number, search: string, db: Db = sql): Promise<string | null> {
  if ((await limitOf(subscriberId, db)) > FREE_SAVED_SEARCHES) return null;
  const [first] = await searchRows(subscriberId, db);
  return first && first.search !== "" && search !== "" && first.search !== search ? alertTitle(first) : null;
}

/**
 * A search chosen when signing up (or saved from the search page) joins the subscriber's saved
 * searches; one already saved keeps its last_sent_at. A specific search replaces "every new
 * vacancy" (""), which would otherwise repeat it. Used when a sign-up is confirmed. Run it inside
 * a transaction. On the free plan, which follows one search, the new one takes the place of the one
 * there (the confirmation page asks first, wouldReplace); "every new vacancy" never does.
 */
export async function addWeeklySearch(subscriberId: number, search: string, db: Db): Promise<WeeklySearchResult> {
  const have = await searchRows(subscriberId, db);
  if (have.length && (await limitOf(subscriberId, db)) <= FREE_SAVED_SEARCHES) {
    if (search === "") return have[0].search === "" ? {} : { kept: alertTitle(have[0]) };
    const was = await followSearch(subscriberId, search, db);
    return was && have[0].search !== "" ? { replaced: was } : {};
  }
  if (search !== "") await db`delete from saved_searches where subscriber_id = ${subscriberId} and search = ''`;
  await addSavedSearch(subscriberId, search, db);
  return {};
}

/**
 * "Edit" an alert: the saved search `id` takes the new search (already normalized), changed in place so
 * it keeps its id, its place in the list and when it was last sent (no extra email because of the edit).
 * The same search as before changes nothing; a search already saved as another alert merges into that
 * one (this one is removed, and the one kept takes its place in the list, so the free plan follows it if it followed this one).
 */
export async function replaceSavedSearch(subscriberId: number, id: number, search: string): Promise<{ ok: true; unchanged?: true; merged?: true } | { ok: false; error: "gone" }> {
  return sql.begin(async (tx) => {
    const [old] = await tx<{ search: string; name: string | null; created_at: Date }[]>`select search, name, created_at from saved_searches where id = ${id} and subscriber_id = ${subscriberId} for update`;
    if (!old) return { ok: false as const, error: "gone" as const };
    if (old.search === search) return { ok: true as const, unchanged: true as const };
    const [dupe] = await tx`select 1 from saved_searches where subscriber_id = ${subscriberId} and search = ${search} and id <> ${id}`;
    if (dupe) {
      await tx`update saved_searches set created_at = least(created_at, ${old.created_at}) where subscriber_id = ${subscriberId} and search = ${search}`;
      await tx`delete from saved_searches where id = ${id} and subscriber_id = ${subscriberId}`;
      // The alert kept takes this one's name when it has none of its own, so the name chosen isn't lost.
      if (old.name) await tx`update saved_searches set name = ${old.name} where subscriber_id = ${subscriberId} and search = ${search} and name is null`;
      return { ok: true as const, merged: true as const };
    }
    const label = (await describeSearch(search)) ?? "All new vacancies";
    try {
      await tx`savepoint edit_alert`;
      await tx`update saved_searches set search = ${search}, label = ${label} where id = ${id} and subscriber_id = ${subscriberId}`;
    } catch (e) {
      // Saved as another alert a moment ago (two edits at once): the two become one.
      if ((e as { code?: string }).code !== "23505") throw e;
      await tx`rollback to savepoint edit_alert`;
      await tx`delete from saved_searches where id = ${id} and subscriber_id = ${subscriberId}`;
      return { ok: true as const, merged: true as const };
    }
    return { ok: true as const };
  });
}

export async function removeSavedSearch(subscriberId: number, id: number): Promise<{ search: string; name: string | null } | null> {
  const [row] = await sql<{ search: string; name: string | null }[]>`delete from saved_searches where id = ${id} and subscriber_id = ${subscriberId} returning search, name`;
  return row ?? null;
}

/**
 * "Undo" after removing an alert on the account page: the search (already normalized) is added again with its name, at
 * its old place in the list (`at`, when it was first saved), also past the free plan's limit: one that was paused is
 * paused again. Its first email looks back a day or a week, and vacancies an earlier alert listed are still never listed
 * again (alert_jobs_sent).
 */
export async function restoreSavedSearch(subscriberId: number, search: string, name: string | null, at: Date | null = null): Promise<{ ok: true } | { ok: false; error: string }> {
  const label = (await describeSearch(search)) ?? "All new vacancies";
  const when = at && at.getTime() < Date.now() ? at : new Date();
  try {
    await sql`
      insert into saved_searches (subscriber_id, search, label, name, created_at) values (${subscriberId}, ${search}, ${label}, ${name}, ${when})
      on conflict (subscriber_id, search) do update set name = coalesce(saved_searches.name, excluded.name), created_at = least(saved_searches.created_at, excluded.created_at)`;
    return { ok: true };
  } catch (e) {
    if ((e as { code?: string }).code === "P0001") return { ok: false, error: CAP_REACHED };
    throw e;
  }
}
