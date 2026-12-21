import { KeywordField } from "./keyword-field";
import Link from "next/link";
import { DUTY_STATIONS } from "@/config/cities";
import { countryBySlug } from "@/config/countries";
import { KNOWN_ORGS } from "@/config/organizations";
import { andList, STATED_DETAIL } from "@/lib/filter-labels";
import { FILTER_GRADE_GROUPS, gradeGroupOf, gradeText } from "@/lib/grades";
import { derivedFilters, JOB_TYPES, jobsUrl, type JobFilters } from "@/lib/jobs";
import { BILLING_LIVE } from "@/lib/billing/live";
import { AutoSubmit } from "./auto-submit";
import { MultiCombobox, type ComboGroup, type ComboVia } from "./multi-combobox";
import { cityPageFor } from "@/lib/city-pages";
import { regionParts } from "@/lib/search-intent";

export type FacetData = {
  orgs: { slug: string; name: string; count: number }[];
  countries: { slug: string; name: string; count: number }[];
  regions: { slug: string; name: string; count: number }[];
  categories: { slug: string; name: string; count: number }[];
  grades: { grade: string; count: number }[];
  types?: { job_type: string; count: number }[];
  langs?: { lang: string; count: number }[];
  exps?: { value: string; name: string; count: number }[];
  edus?: { value: string; name: string; count: number }[];
  orgTypes?: { value: string; name: string; count: number }[];
};

/** Every text field and select: 44px tall, 8px corners, and (on a select) the one chevron. See .field in globals.css. */
const fieldCls = "field";

type Option = { value: string; label: string };
type Group = { label: string; options: Option[] };

function Select({ name, label, value, options, groups, all, idPrefix = "f" }: { name: string; label: string; value?: string; options?: Option[]; groups?: Group[]; all: string; idPrefix?: string }) {
  const id = `${idPrefix}-${name}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">{label}</label>
      <select id={id} name={name} defaultValue={value ?? ""} className={fieldCls}>
        <option value="">{all}</option>
        {options?.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
        {groups?.filter((g) => g.options.length).map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.options.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

const withCount = (name: string, count: number) => `${name} (${count})`;

/** The chosen places as "where" values: "region-africa", "kenya". */
const chosenPlaces = (f: JobFilters) => [...(f.region ?? []).map((r) => `region-${r}`), ...(f.country ?? [])];

/**
 * Duty-station cities by country code, so typing "Nairobi" or "Geneva" offers Kenya or Switzerland (saying
 * so, with the city's own page when it has one: the filter is by country).
 */
const CITIES_BY_COUNTRY = Object.entries(DUTY_STATIONS).reduce<Record<string, ComboVia[]>>((m, [city, code]) => {
  const page = cityPageFor(city, code);
  (m[code] ??= []).push(page ? { name: city, href: `/locations/${page.slug}`, linkText: `Jobs in ${page.name} only` } : { name: city });
  return m;
}, {});

/** Regions first, then countries, with their counts (the type-ahead picker). Places with no vacancies for this search stay offered (count 0). */
function placeChoices(facets: FacetData): ComboGroup[] {
  return [
    { label: "Regions", options: facets.regions.map((r) => ({ value: `region-${r.slug}`, name: r.name, count: r.count, via: regionParts(r.slug).map((name) => ({ name })) })) },
    {
      label: "Countries",
      options: facets.countries.map((c) => {
        const country = countryBySlug(c.slug);
        return { value: c.slug, name: c.name, count: c.count, flag: country?.code, keys: country?.aliases ?? [], via: country ? CITIES_BY_COUNTRY[country.code] : undefined };
      }),
    },
  ];
}

/** The same as native select groups: "Kenya (12)". */
function placeGroups(facets: FacetData): Group[] {
  return placeChoices(facets).map((g) => ({ label: g.label, options: g.options.map((o) => ({ value: o.value, label: withCount(o.name, o.count ?? 0) })) }));
}

/** One "Where" field (the homepage search): world regions first, then countries. */
export function WhereSelect({ facets, filters, idPrefix, label = "Where", name = "where" }: { facets: FacetData; filters: JobFilters; idPrefix: string; label?: string; name?: string }) {
  return <Select idPrefix={idPrefix} name={name} label={label} all="Anywhere" value={chosenPlaces(filters)[0]} groups={placeGroups(facets)} />;
}

/** The other names an organization is found by in the picker: its short name and aliases ("IOM", "MSF", "Doctors Without Borders"). */
const ORG_KEYS = new Map<string, string[]>(KNOWN_ORGS.flatMap((o) => {
  const all = [o.name, o.short, ...(o.aliases ?? [])].filter((n): n is string => Boolean(n));
  return all.map((n) => [n.toLowerCase(), all] as [string, string[]]);
}));
const orgKeys = (name: string): string[] | undefined => ORG_KEYS.get(name.toLowerCase())?.filter((k) => k.toLowerCase() !== name.toLowerCase());

/** Most places one search can hold. */
const MAX_PLACES = 5;
/** Most organizations one search can hold. */
const MAX_ORGS = 5;

/**
 * A field that may hold several values (a listing matching any of them matches): one select per
 * chosen value (or one empty select), and under the chosen ones an "Add another …" link-style button
 * that opens one more select. Works without JavaScript: the button is a native disclosure (details/summary),
 * each select is a repeated field of the same name, and an empty one is ignored.
 */
function RepeatSelect({ name, label, idPrefix, chosen, groups, anyLabel, chooseLabel, addLabel, addHint, removeLabel, itemNoun, max }: {
  name: string; label: string; idPrefix: string; chosen: string[]; groups: Group[];
  anyLabel: string; chooseLabel: string; addLabel: string; addHint: string; removeLabel: string; itemNoun: string; max: number;
}) {
  const options = (empty: string) => (
    <>
      <option value="">{empty}</option>
      {groups.length === 1 && !groups[0].label
        ? groups[0].options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)
        : groups.filter((g) => g.options.length).map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </optgroup>
        ))}
    </>
  );
  const values = chosen.length ? chosen : [""];
  return (
    <fieldset>
      <legend className="mb-1.5 block text-sm font-medium text-ink">{label}</legend>
      <div className="space-y-2">
        {values.map((v, i) => (
          <select
            key={v || "none"}
            id={`${idPrefix}-${name}-${i}`}
            name={name}
            defaultValue={v}
            aria-label={values.length > 1 ? `${label}, ${itemNoun} ${i + 1} of ${values.length}` : label}
            className={fieldCls}
          >
            {options(values.length > 1 ? removeLabel : anyLabel)}
          </select>
        ))}
      </div>
      {/* Only once something is chosen: with nothing chosen the empty select above already takes the first choice, and a
          second full copy of the list there doubled the page's options (this fallback is in every page's HTML, also for
          visitors with JavaScript, until the picker replaces it). Without JavaScript, more are added after each search. */}
      {chosen.length > 0 && chosen.length < max ? (
        <details className="group/add mt-1.5">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 py-1 text-sm font-medium text-accent hover:underline [&::-webkit-details-marker]:hidden">
            <svg viewBox="0 0 12 12" className="h-3 w-3 transition-transform group-open/add:rotate-45" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
            {addLabel}
          </summary>
          <div className="mt-1.5">
            <label htmlFor={`${idPrefix}-${name}-add`} className="mb-1 block text-xs text-slate">{addHint}</label>
            <select id={`${idPrefix}-${name}-add`} name={name} defaultValue="" className={fieldCls}>
              {options(chooseLabel)}
            </select>
          </div>
        </details>
      ) : null}
    </fieldset>
  );
}

/**
 * "Where" for result pages and alerts, with room for several places (a listing in any of them
 * matches): a type-ahead picker with chips (regions listed above countries); without JavaScript,
 * one select per chosen place and "Add another place" under them.
 */
export function WhereFields({ facets, filters, idPrefix, label = "Where", name = "where", placeholder = "Anywhere: type a place", counts = true, exclude = false, chipsBelow = false }: { facets: FacetData; filters: JobFilters; idPrefix: string; label?: string; name?: string; placeholder?: string; counts?: boolean; /** "Leave out places": the xwhere filter. */ exclude?: boolean; chipsBelow?: boolean }) {
  if (exclude) {
    // Every place, also those with nothing in this search right now (leaving one out keeps it out of
    // later results and alerts). No counts: they would mislead here, as choosing one removes its vacancies.
    const chosenOut = filters.xwhere ?? [];
    const plain = placeChoices(facets).map((g) => ({ ...g, options: g.options.map((o) => ({ ...o, count: undefined })) }));
    return (
      <div>
      <MultiCombobox name="xwhere" label="Leave out places" idPrefix={`${idPrefix}-x`} groups={plain} chosen={chosenOut} max={MAX_PLACES} chipsBelow={chipsBelow}
        placeholder="Type a place to leave out" itemNoun="place" itemsNoun="places" anyHint="Vacancies there are not shown, except remote ones">
        <RepeatSelect name="xwhere" label="Leave out places" idPrefix={`${idPrefix}-x`} chosen={chosenOut} max={MAX_PLACES}
          groups={plain.map((g) => ({ label: g.label, options: g.options.map((o) => ({ value: o.value, label: o.name })) }))}
          anyLabel="None left out" chooseLabel="Choose a place" addLabel="Leave out another" addHint="Vacancies there are not shown, except remote ones" removeLabel="Show this place again" itemNoun="place" />
      </MultiCombobox>
      {/* Said where it shows, so a remote job based in a left-out country doesn't look like a mistake. */}
      <p className="mt-1 text-sm text-slate">Remote jobs, and jobs also open in other places, still show.</p>
      </div>
    );
  }
  const chosen = chosenPlaces(filters);
  // Without counts (the alert sign-up, where every country is offered): "Kenya", not "Kenya (0)".
  const groups = counts ? placeChoices(facets) : placeChoices(facets).map((g) => ({ ...g, options: g.options.map((o) => ({ ...o, count: undefined })) }));
  return (
    <MultiCombobox name={name} label={label} idPrefix={idPrefix} groups={groups} chosen={chosen} max={MAX_PLACES} chipsBelow={chipsBelow} extra={counts ? { list: "countries", label: "No open vacancies now" } : undefined}
      placeholder={placeholder} itemNoun="place" itemsNoun="places" anyHint="Jobs in any of the places you choose"
      noMatchHint="Looking for remote work? Tick “Remote only”.">
      <RepeatSelect name={name} label={label} idPrefix={idPrefix} chosen={chosen} groups={placeGroups(facets)} max={MAX_PLACES}
        anyLabel="Anywhere" chooseLabel="Choose a place" addLabel="Add another place" addHint="Jobs in any of the places you choose" removeLabel="Remove this place" itemNoun="place" />
    </MultiCombobox>
  );
}

/**
 * Organization for result pages and alerts, with room for several (a listing at any of them
 * matches), like WhereFields. Organizations without open jobs are left out, except the ones chosen.
 */
export function OrgFields({ facets, filters, idPrefix, name = "org", counts = true, exclude = false, chipsBelow = false, placeholder = "Any organization: type a name" }: { facets: FacetData; filters: JobFilters; idPrefix: string; name?: string; counts?: boolean; /** "Leave out organizations": the xorg filter. */ exclude?: boolean; chipsBelow?: boolean; placeholder?: string }) {
  const chosen = (exclude ? filters.xorg : filters.org) ?? [];
  if (exclude) {
    // Every organization we know, also those with nothing in this search right now (typing "red cross"
    // finds them all, and leaving one out keeps it out of later results and alerts). No counts: they
    // would mislead here, as choosing one removes its vacancies.
    const all = facets.orgs;
    return (
      <MultiCombobox name="xorg" label="Leave out organizations" idPrefix={`${idPrefix}-x`} groups={[{ label: "", options: all.map((o) => ({ value: o.slug, name: o.name, keys: orgKeys(o.name) })) }]}
        chosen={chosen} max={MAX_ORGS} placeholder="Type a name to leave out" itemNoun="organization" itemsNoun="organizations" anyHint="Their vacancies are not shown">
        <RepeatSelect name="xorg" label="Leave out organizations" idPrefix={`${idPrefix}-x`} chosen={chosen} groups={[{ label: "", options: all.map((o) => ({ value: o.slug, label: o.name })) }]} max={MAX_ORGS}
          anyLabel="None left out" chooseLabel="Choose an organization" addLabel="Leave out another" addHint="Their vacancies are not shown" removeLabel="Show this organization again" itemNoun="organization" />
      </MultiCombobox>
    );
  }
  // Organizations without vacancies for this search stay offered, after the others (count 0).
  const orgs = [...facets.orgs.filter((o) => o.count > 0 || chosen.includes(o.slug)), ...facets.orgs.filter((o) => o.count === 0 && !chosen.includes(o.slug))];
  const options = orgs.map((o) => ({ value: o.slug, label: counts ? withCount(o.name, o.count) : o.name }));
  return (
    <MultiCombobox name={name} label="Organization" idPrefix={idPrefix} chipsBelow={chipsBelow} extra={counts ? { list: "orgs", label: "No open vacancies now" } : undefined} noMatchHint={counts ? undefined : "We don’t receive its vacancies yet. Try its name as a keyword."} groups={[{ label: "", options: orgs.map((o) => ({ value: o.slug, name: o.name, count: counts ? o.count : undefined, keys: orgKeys(o.name) })) }]}
      chosen={chosen} max={MAX_ORGS} placeholder={placeholder} itemNoun="organization" itemsNoun="organizations" anyHint="Jobs at any of the organizations you choose">
      <RepeatSelect name={name} label="Organization" idPrefix={idPrefix} chosen={chosen} groups={[{ label: "", options }]} max={MAX_ORGS}
        anyLabel="Any organization" chooseLabel="Choose an organization" addLabel="Add another organization" addHint="Jobs at any of the organizations you choose" removeLabel="Remove this organization" itemNoun="organization" />
    </MultiCombobox>
  );
}

/** "National Officer, any level" for the group "National Officer (NO-A to NO-E)". */
export function anyLevelLabel(groupName: string): string {
  return `${groupName.replace(/ \(.*\)$/, "")}, any level`;
}

/**
 * The count for a whole grade group: its single grades plus listings counted under the group itself
 * (no grade parsed, the title gives the group: "NO", "P", "G"); and the single grades to list.
 */
export function gradeGroupCounts(facets: { grades: { grade: string; count: number }[] }, group: string, isSelected: (grade: string) => boolean) {
  const grades = facets.grades.filter((x) => gradeGroupOf(x.grade) === group);
  const count = grades.reduce((n, x) => n + x.count, 0);
  const exact = grades.filter((x) => x.grade !== group && (x.count > 0 || isSelected(x.grade)));
  return { count, exact };
}

/**
 * Grade as checkboxes (result pages), compact: one "{Group}, any level" box per grade group with
 * open jobs, and the group's single grades ("P-3") folded under it (open while one is ticked).
 * Several can be ticked; a listing with any of them matches. Grades outside the groups come last.
 */
function GradeChecks({ facets, filters }: { facets: FacetData; filters: JobFilters }) {
  const chosen = new Set(filters.grade ?? []);
  // The address holds grades in capitals (parseFilters); a stored grade may not be.
  const selected = { has: (grade: string) => chosen.has(grade) || chosen.has(grade.toUpperCase()) };
  const groups = FILTER_GRADE_GROUPS.map((g) => {
    const { count, exact } = gradeGroupCounts(facets, g.value, (grade) => selected.has(grade));
    return { key: g.value, name: g.name.replace(/ \(.*\)$/, ""), any: anyLevelLabel(g.name), count, exact, show: count > 0 || selected.has(g.value) || exact.length > 0 };
  }).filter((g) => g.show);
  const other = facets.grades.filter((x) => !gradeGroupOf(x.grade) && x.grade !== "entry" && (x.count > 0 || selected.has(x.grade)));
  // An old link may use the "entry" group, which is not offered any more: keep it while chosen.
  const legacy = selected.has("entry");
  if (!groups.length && !other.length && !legacy) return null;
  const box = (value: string, label: React.ReactNode, count: number | null) => (
    <label className="flex cursor-pointer items-center gap-2 py-1 text-[0.95rem] text-ink max-sm:min-h-11">
      <input type="checkbox" name="grade" value={value} defaultChecked={selected.has(value)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
      <span>{label}{count !== null ? <> <span className="text-slate">({count})</span></> : null}</span>
    </label>
  );
  return (
    <fieldset>
      <legend className="mb-1 block text-sm font-medium text-ink">Grade</legend>
      <ul>
        {legacy ? <li>{box("entry", "Entry level (P-1, P-2, NO-A)", null)}</li> : null}
        {groups.map((g) => (
          <li key={g.key}>
            {box(g.key, g.any, g.count)}
            {g.exact.length ? (
              <details data-fold={`levels-${g.key}`} className="group/levels ml-6" open={g.exact.some((x) => selected.has(x.grade))}>
                <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-accent max-sm:min-h-11 [&::-webkit-details-marker]:hidden">
                  {g.name} levels
                  <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 transition-transform group-open/levels:rotate-180" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                </summary>
                <ul className="grid grid-cols-2 gap-x-3">
                  {g.exact.map((x) => <li key={x.grade}>{box(x.grade, gradeText(x.grade), x.count)}</li>)}
                </ul>
              </details>
            ) : null}
          </li>
        ))}
        {other.length ? (
          // Grades of other organizations' own scales: folded, so the UN and EU groups stay readable.
          <li>
            <details data-fold="levels-other" className="group/levels" open={other.some((x) => selected.has(x.grade))}>
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 py-1 text-[0.95rem] text-ink max-sm:min-h-11 [&::-webkit-details-marker]:hidden">
                Other organizations&apos; grades <span className="text-slate">({other.reduce((n, x) => n + x.count, 0)})</span>
                <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 text-accent transition-transform group-open/levels:rotate-180" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
              </summary>
              <ul className="ml-6 grid grid-cols-2 gap-x-3">
                {other.map((x) => <li key={x.grade}>{box(x.grade, gradeText(x.grade), x.count)}</li>)}
              </ul>
            </details>
          </li>
        ) : null}
      </ul>
      <p className="mt-1 text-xs"><Link href="/grades" className="text-accent underline underline-offset-2">What grades mean</Link></p>
    </fieldset>
  );
}

/**
 * A multiple choice as tick boxes (any ticked value matches). Long lists show the first few and fold
 * the rest away; the list opens by itself when a folded choice is ticked.
 */
function CheckList({ name, label, options, selected, visible = 6, hint }: { name: string; label: string; options: { value: string; label: string; count?: number }[]; selected?: string[]; visible?: number; /** A line under the label. */ hint?: string }) {
  const chosen = new Set(selected ?? []);
  // Every choice stays in the list; ones with no vacancies for this search come last, in grey.
  const shown = [...options.filter((o) => (o.count ?? 1) > 0 || chosen.has(o.value)), ...options.filter((o) => o.count === 0 && !chosen.has(o.value))];
  if (!shown.length) return null;
  const box = (o: (typeof shown)[number]) => (
    <li key={o.value}>
      <label className="flex cursor-pointer items-center gap-2 py-1 text-[0.95rem] text-ink max-sm:min-h-11">
        <input type="checkbox" name={name} value={o.value} defaultChecked={chosen.has(o.value)} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
        <span className={o.count === 0 && !chosen.has(o.value) ? "text-slate" : undefined}>{o.label}{o.count !== undefined ? <> <span className="text-slate">({o.count})</span></> : null}</span>
      </label>
    </li>
  );
  const head = shown.slice(0, visible);
  const rest = shown.slice(visible);
  return (
    <fieldset>
      <legend className="mb-1 block text-sm font-medium text-ink">{label}</legend>
      {hint ? <p className="-mt-0.5 mb-1 text-xs text-slate">{hint}</p> : null}
      <ul>{head.map(box)}</ul>
      {rest.length ? (
        <details data-fold={`list-${name}`} className="group/list" open={rest.some((o) => chosen.has(o.value))}>
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-accent max-sm:min-h-11 max-sm:text-sm [&::-webkit-details-marker]:hidden">
            {rest.length} more
            <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 transition-transform group-open/list:rotate-180" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
          </summary>
          <ul>{rest.map(box)}</ul>
        </details>
      ) : null}
    </fieldset>
  );
}

/** Secondary filters, folded away to keep the form simple. */
function MoreFilterFields({ idPrefix, filters, facets, hideOrgType = false, part = "all" }: { idPrefix: string; filters: JobFilters; facets: FacetData; hideOrgType?: boolean; part?: "all" | "selects" | "checks" }) {
  const checks = part !== "selects";
  const selects = part !== "checks";
  return (
    <>
      {/* By importance: experience and contract first; type of organization last. */}
      {checks && facets.exps ? (
        <CheckList name="exp" label="Experience required" selected={filters.exp}
          // Most vacancies don't state a number of years: say before the tick that those are left out (the
          // "Also show vacancies that don't state…" box and the results' "+ N more" bring them back).
          hint="Leaves out vacancies that don't state the years."
          options={facets.exps.map((e) => ({ value: e.value, label: e.name, count: e.count }))} />
      ) : null}
      {checks && facets.types ? (
        <CheckList name="type" label="Contract type" selected={filters.type}
          options={JOB_TYPES.map((t) => ({ value: t, label: t, count: facets.types!.find((x) => x.job_type === t)?.count ?? 0 }))} />
      ) : null}
      {checks && facets.langs && (facets.langs.some((l) => l.count) || filters.lang?.length) ? (
        <CheckList name="lang" label="Language required besides English" selected={filters.lang} visible={6}
          options={[...facets.langs, ...(filters.lang ?? []).filter((x) => !facets.langs!.some((l) => l.lang === x)).map((x) => ({ lang: x, count: 0 }))]
            .map((l) => ({ value: l.lang, label: l.lang, count: l.count }))} />
      ) : null}
      {checks && facets.edus && (facets.edus.some((e) => e.count) || filters.edu?.length) ? (
        <CheckList name="edu" label="Degree required" selected={filters.edu}
          options={facets.edus.map((e) => ({ value: e.value, label: e.name, count: e.count }))} />
      ) : null}
      {selects ? (
        <>
          <Select idPrefix={idPrefix} name="posted" label="Posted" value={filters.posted} all="Any time"
            options={[{ value: "1", label: "Last 24 hours" }, { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }]} />
          <Select idPrefix={idPrefix} name="closing" label="Deadline" value={filters.closing} all="Any deadline"
            options={[{ value: "7", label: "Closing within 7 days" }, { value: "30", label: "Closing within 30 days" }]} />
        </>
      ) : null}
      {checks && !hideOrgType && facets.orgTypes ? (
        <CheckList name="orgtype" label="Type of organization" selected={filters.orgtype}
          options={facets.orgTypes.map((o) => ({ value: o.value, label: o.name, count: o.count }))} />
      ) : null}
    </>
  );
}

function MoreToggle() {
  // A button, not a small link: the fields' height, radius and thin border, in a pale blue tint with a filters icon, so
  // the folded filters are easy to find while staying second to the solid blue Search button (gold is for the paid plan).
  return (
    <summary className="more-toggle inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg border border-[#a9c6ec] bg-[#eef5fe] px-3.5 py-2 text-[0.95rem] font-semibold text-accent hover:border-brand hover:bg-[#e1edfc] [&::-webkit-details-marker]:hidden">
      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
        <path d="M3 5.5h8M15 5.5h2M3 10h2M9 10h8M3 14.5h10M17 14.5h0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="13" cy="5.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <circle cx="7" cy="10" r="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <circle cx="15" cy="14.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
      </svg>
      <span className="group-open/more:hidden">More filters</span>
      <span className="hidden group-open/more:inline">Fewer filters</span>
      <svg viewBox="0 0 12 12" className="h-3 w-3 transition-transform group-open/more:rotate-180" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
    </summary>
  );
}

const moreIsOpen = (f: JobFilters) => Boolean(f.type?.length || f.posted || f.closing || f.lang?.length || f.exp?.length || f.edu?.length || f.orgtype?.length || f.xorg?.length || f.xwhere?.length);

/**
 * "Also show vacancies that don't state a grade": with a filter read from the posting's text in
 * use, listings that don't state that detail are left out unless this is ticked (`unstated`).
 */
function UnstatedToggle({ filters, idPrefix }: { filters: JobFilters; idPrefix: string }) {
  const derived = derivedFilters(filters);
  if (!derived.length) return null;
  return (
    <label htmlFor={`${idPrefix}-unstated`} className="flex cursor-pointer items-start gap-2.5 text-[0.95rem] text-ink">
      <input id={`${idPrefix}-unstated`} type="checkbox" name="unstated" value="1" defaultChecked={!!filters.unstated} className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]" />
      <span>Also show vacancies that don&apos;t state {andList(derived.map((k) => STATED_DETAIL[k]))}</span>
    </label>
  );
}

/** The home search's "Hide" options, all on one line under the fields (the jobs page's Hide group, in short). */
const HERO_HIDE: { name: string; label: string; hint?: string }[] = [
  { name: "hidelocal", label: "Local-only posts", hint: "usually open only to nationals or residents" },
  { name: "hideintern", label: "Internships and traineeships" },
  { name: "hideconsult", label: "Consultancies" },
  { name: "hidevol", label: "Volunteer posts" },
  { name: "hidesecond", label: "Secondments", hint: "nominated by a government or employer" },
];

/** Homepage search: What / Where / Search; every other filter under "More filters" so jobs stay close to the top. */
export function HeroSearch({ facets }: { facets: FacetData }) {
  return (
    <form id="hero-search" action="/jobs" method="get" role="search">
      {/* On phones the labels are visually hidden (still read by screen readers), the fields take the full width, and the
          Search button comes after the filters below them, where a phone's thumb ends up. */}
      <div className="hero-main grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-start sm:gap-3">
        <div>
          <KeywordField id="hero-q" label="What" labelClassName="mb-1.5 block text-sm font-medium text-ink" inputClassName={fieldCls} chipsBelow submitOnEnter titleOnly={false} />
        </div>
        {/* Where, with "Remote only" under it, level with the hint and "In job titles only" under What. */}
        <div>
          <WhereFields facets={facets} filters={{}} idPrefix="hero" placeholder="Anywhere" chipsBelow />
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            <label htmlFor="hero-remote" className="flex cursor-pointer items-center gap-2 text-sm text-ink">
              <input id="hero-remote" type="checkbox" name="remote" value="1" className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
              Remote only
            </label>
          </div>
        </div>
        {/* Level with the fields: below the height of their labels (which phones hide). */}
        <button type="submit" className="btn btn-primary self-start max-sm:hidden sm:mt-[1.625rem]">Search jobs</button>
      </div>
      {/* Every "Hide" option together across the form (in the jobs page's order): "Hide" heads its own block, so no
          option reads as "show only"; the two that need it say what they are in a few words. */}
      {/* The "More filters" tick box sits before everything it opens (Hide, Organization, the panel), so keyboard and
          screen-reader users reach them next. A fixed name: from the label it would read "Fewer filters, checked" once open. */}
      <input id="hero-more" type="checkbox" className="sr-only" aria-controls="hero-hide hero-more-panel" aria-label="More filters" />
      {/* The tinted box hangs out by its own padding (-mx-3 px-3), so "Hide" and its tick boxes line up with
          "In job titles only" and the rest of the form's left edge. "Hide" is a line above the options. */}
      <fieldset id="hero-hide" data-hero-hide="" className="-mx-3 mt-3 rounded-lg bg-mist px-3 pb-1 pt-2.5">
        <legend className="sr-only">Leave these out of the results</legend>
        <div>
          {/* "Hide" alone read as a list of what to include: the heading says what a tick does. */}
          <span aria-hidden="true" className="block text-sm font-semibold text-ink">Leave these out of the results</span>
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:gap-x-5">
            {HERO_HIDE.map((h) => (
              <label key={h.name} htmlFor={`hero-${h.name}`} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink">
                <input id={`hero-${h.name}`} type="checkbox" name={h.name} value="1" className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
                <span>{h.label}{h.hint ? <span className="text-slate"> ({h.hint})</span> : null}</span>
              </label>
            ))}
          </div>
        </div>
      </fieldset>
      {/* Organization, with "More filters" beside it. The toggle is a tick box (no name, so nothing is sent) and its
          label, so the button can sit in this row while the filters it opens span the whole box below; the CSS in
          globals.css shows them while it is ticked. Works without JavaScript. */}
      <div data-hero-org="" className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-3">
        <OrgFields facets={facets} filters={{}} idPrefix="hero" chipsBelow placeholder="Any organization (choose several)" />
        <div>
          <span aria-hidden="true" className="invisible mb-1.5 block text-sm font-medium max-sm:hidden">Filters</span>
          <label htmlFor="hero-more" className="more-toggle inline-flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-lg border border-[#a9c6ec] bg-[#eef5fe] px-3.5 py-2 text-[0.95rem] font-semibold text-accent hover:border-brand hover:bg-[#e1edfc]">
            <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
              <path d="M3 5.5h8M15 5.5h2M3 10h2M9 10h8M3 14.5h10M17 14.5h0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              <circle cx="13" cy="5.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
              <circle cx="7" cy="10" r="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
              <circle cx="15" cy="14.5" r="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
            </svg>
            <span data-more-closed="">More filters<span data-more-on="" className="hidden"> (on)</span></span>
            <span data-more-open="">Fewer filters</span>
            <svg data-more-chevron="" viewBox="0 0 12 12" className="h-3 w-3 transition-transform" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
          </label>
        </div>
      </div>
      {/* Phones: the Search button after the filters in view (wider screens have it beside the fields). */}
      <button type="submit" className="btn btn-primary mt-3 w-full sm:hidden">Search jobs</button>
      <div id="hero-more-panel" className="mt-3">
        {/* The dropdowns in an even grid, then the lists of tick boxes side by side below them. */}
        {/* Category, grade, contract type and type of organization take several choices (a vacancy
            matching any of them is shown), as on the jobs page. Experience, language, deadline and
            posted stay as on the jobs page. */}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <MoreFilterFields idPrefix="hero" filters={{}} facets={facets} part="selects" />
        </div>
        <div className="mt-4 grid gap-4 border-t border-rule pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <CheckList name="category" label="Category" visible={5} options={facets.categories.filter((c) => c.count > 0).map((c) => ({ value: c.slug, label: c.name, count: c.count }))} />
          <GradeChecks facets={facets} filters={{}} />
          <MoreFilterFields idPrefix="hero" filters={{}} facets={facets} part="checks" />
        </div>
        {/* The rest of the jobs page's filters, so "More filters" holds them all. */}
        <div className="mt-4 grid gap-3 border-t border-rule pt-4 sm:grid-cols-2 sm:items-start">
          <OrgFields facets={facets} filters={{}} idPrefix="hero-x" exclude chipsBelow />
          <WhereFields facets={facets} filters={{}} idPrefix="hero-x" exclude chipsBelow />
        </div>
        {/* Phones and tablets: the list is long, so a search button at its end too. */}
        <button type="submit" className="btn btn-primary mt-5 w-full lg:hidden">Search jobs</button>
      </div>
      <AutoSubmit formId="hero-search" onChange={false} keepScroll={false} />
    </form>
  );
}

/** The "Hide …" options of the filter form, in the order shown. */
export const HIDE_OPTIONS = [
  { name: "hidelocal", label: "Hide local-only posts", hint: "National Officer, General Service and other posts usually open only to nationals or residents" },
  { name: "hideintern", label: "Hide internships and traineeships" },
  { name: "hideconsult", label: "Hide consultancies" },
  { name: "hidevol", label: "Hide volunteer posts" },
  { name: "hidesecond", label: "Hide secondments", hint: "Posts for people nominated by their government or employer, such as Seconded National Experts" },
] as const;
export type HideOption = (typeof HIDE_OPTIONS)[number]["name"];

/**
 * Filter panel for result pages. Works without JavaScript. `submitOnChange`: true, a changed select
 * or checkbox applies at once; false, people set several filters and then tap "Show jobs" (the
 * button bar stays in view at the bottom); "wide" (the jobs pages, where one form serves every
 * screen), the first from the `lg` breakpoint up and the second below it, decided when it happens.
 * Without `keyword` the panel has no keyword field: the keyword box beside it belongs to this form
 * instead (its `form` attribute), so there is one keyword field and every submit carries it.
 * `omit`: "Hide …" options not offered (a page of internships has no "Hide internships").
 */
export function FilterForm({ filters, facets, action = "/jobs", hidden = {}, formId = "job-filters", submitOnChange = true, keyword = true, omit = [] }: { filters: JobFilters; facets: FacetData; action?: string; hidden?: Record<string, string>; formId?: string; submitOnChange?: boolean | "wide"; keyword?: boolean; omit?: readonly HideOption[] }) {
  const P = formId;
  const hideOptions = HIDE_OPTIONS.filter((o) => !omit.includes(o.name));
  // The phones' sticky bar: always without live filters, below the `lg` breakpoint with "wide" (classes written out for the stylesheet).
  const barCls = submitOnChange === true ? ""
    : submitOnChange === false ? "sticky bottom-0 z-10 border-t border-rule bg-paper pb-3 pt-3"
      : "max-lg:sticky max-lg:bottom-0 max-lg:z-10 max-lg:border-t max-lg:border-rule max-lg:bg-paper max-lg:pb-3 max-lg:pt-3";
  const clearCls = "rounded-lg px-3 py-2.5 text-sm font-medium text-accent hover:bg-mist";
  return (
    <form id={formId} action={action} method="get" className="space-y-4" role="search" aria-label="Filter jobs">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {filters.sort ? <input type="hidden" name="sort" value={filters.sort} /> : null}
      {keyword ? (
        <div>
          <KeywordField id={`${P}-q`} label="What" labelClassName="mb-1.5 block text-sm font-medium text-ink" defaultValue={filters.q ?? ""} inputClassName={fieldCls} titleOnly={!!filters.intitle} />
        </div>
      ) : null}
      {!("country" in hidden) && !("region" in hidden) ? <WhereFields facets={facets} filters={filters} idPrefix={P} /> : null}
      {/* Used most after What and Where, so right below them (above the long Category and Grade lists). */}
      {!("remote" in hidden) ? (
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-rule px-3 py-2.5 text-[0.95rem] text-ink">
          <input type="checkbox" name="remote" value="1" defaultChecked={!!filters.remote} className="h-4 w-4 accent-[var(--accent)]" />
          Remote only
        </label>
      ) : (
        // On Remote jobs the filter is the page itself: shown ticked, in the same place, and "Show all jobs"
        // goes to all jobs with the other filters kept (a link, so it works without JavaScript too).
        <a
          href={jobsUrl({ ...filters, remote: undefined, page: undefined })}
          className="flex items-start gap-2.5 rounded-lg border border-rule px-3 py-2.5 text-[0.95rem] text-ink hover:bg-mist"
          aria-label="Remote only is on for this page. Show all jobs"
        >
          <span aria-hidden="true" className="mt-1 grid h-4 w-4 shrink-0 place-items-center rounded-[3px] bg-accent text-white">
            <svg viewBox="0 0 12 12" className="h-3 w-3"><path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          {/* The way back on its own line under the label, so neither wraps in the narrow filter column. */}
          <span>
            <span className="block">Remote only</span>
            <span className="block text-sm font-medium text-accent underline-offset-2 hover:underline">Show all jobs</span>
          </span>
        </a>
      )}
      {hideOptions.length ? (
        <fieldset className="rounded-lg border border-rule px-3 py-2">
          {/* Each option starts with "Hide", so the box needs no visible title; screen readers still get one. */}
          <legend className="sr-only">Hide types of vacancy</legend>
          {hideOptions.map((o) => (
            <label key={o.name} className="flex cursor-pointer items-start gap-2.5 py-1.5 text-[0.95rem] text-ink max-sm:min-h-11 max-sm:py-2.5">
              <input type="checkbox" name={o.name} value="1" defaultChecked={!!filters[o.name]} className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]" />
              {"hint" in o ? (
                <span>
                  {o.label}
                  <span className="block text-xs text-slate">{o.hint}</span>
                </span>
              ) : o.label}
            </label>
          ))}
        </fieldset>
      ) : null}
      {/* By importance: field of work and grade, then the employer; rarer filters sit under "More filters". */}
      {!("category" in hidden) ? (
        <CheckList name="category" label="Category" selected={filters.category} visible={5}
          options={facets.categories.map((c) => ({ value: c.slug, label: c.name, count: c.count }))} />
      ) : null}
      <GradeChecks facets={facets} filters={filters} />
      {!("org" in hidden) ? <OrgFields facets={facets} filters={filters} idPrefix={P} /> : null}
      <details data-fold="more" className="group/more" open={moreIsOpen(filters)}>
        <MoreToggle />
        <div className="mt-3 space-y-4">
          <MoreFilterFields idPrefix={P} filters={filters} facets={facets} hideOrgType={"orgtype" in hidden} />
          {!("org" in hidden) ? <OrgFields facets={facets} filters={filters} idPrefix={P} exclude /> : null}
          {!("country" in hidden) ? <WhereFields facets={facets} filters={filters} idPrefix={P} exclude /> : null}
        </div>
      </details>
      {/* Outside "More filters": it also applies to the grade boxes above. */}
      <UnstatedToggle filters={filters} idPrefix={P} />
      {/* Phones (the panel waits for this button): it stays in view at the bottom while the filters scroll. */}
      <div className={`flex items-center gap-3 pt-1 ${barCls}`}>
        {/* Hidden once filters apply by themselves (AutoSubmit marks the form data-live); kept without JavaScript and on phones. */}
        <button type="submit" data-show-jobs="" className="btn btn-primary flex-1">Show jobs</button>
        {keyword ? (
          <Link prefetch={false} href={jobsUrl({}, action)} className={clearCls}>Clear</Link>
        ) : submitOnChange === "wide" ? (
          <>
            {/* Phones: the keywords sit in their own box above the panel, so clearing the filters keeps them. Wider screens: the keyword box heads the filter column, and Clear empties it too. */}
            <Link prefetch={false} href={jobsUrl({ q: filters.q, intitle: filters.intitle }, action)} className={`${clearCls} lg:hidden`}>Clear</Link>
            <Link prefetch={false} href={jobsUrl({}, action)} className={`${clearCls} max-lg:hidden`}>Clear</Link>
          </>
        ) : (
          // The keywords sit in their own box: clearing the filters keeps them.
          <Link prefetch={false} href={jobsUrl({ q: filters.q, intitle: filters.intitle }, action)} className={clearCls}>Clear</Link>
        )}
      </div>
      <AutoSubmit formId={formId} onChange={submitOnChange} keepScroll={submitOnChange} />
    </form>
  );
}

/**
 * "What should we watch for?": optional keyword, organization and location fields INSIDE the alert
 * sign-up form (no form of their own, so nothing typed is lost). The server turns them into the
 * saved search (searchFromSignupForm in src/lib/saved-searches.ts). `hideLegend`: the legend is
 * for screen readers only, where a visible heading already names the fields (the folded fields of
 * the free weekly form).
 */
/**
 * `part`: "keywords" is only the keywords field (shown openly in the free weekly card); "places"
 * only the organization and location fields (folded under "Change" there); "all" both.
 */
export function WatchFieldset({ facets, filters, hint, hideLegend = false, part = "all", keywordsLabel = "Keywords", keywordsPlaceholder = "e.g. data analyst, WASH, monitoring" }: { facets: FacetData; filters: JobFilters; hint?: React.ReactNode; hideLegend?: boolean; part?: "all" | "keywords" | "places"; keywordsLabel?: string; keywordsPlaceholder?: string }) {
  const keywords = (
    <div>
      <label htmlFor="watch-q" className="mb-1.5 block text-sm font-medium text-ink">{keywordsLabel}{part === "keywords" ? <span className="font-normal text-slate"> (optional)</span> : null}</label>
      {/* type="search" and autoComplete off: browsers otherwise offer (or fill in) the email address here. */}
      <input id="watch-q" name="watch_q" type="search" aria-describedby={part === "keywords" ? "watch-q-hint" : undefined} defaultValue={filters.q ?? ""} maxLength={120} placeholder={keywordsPlaceholder} className={fieldCls} autoComplete="off" data-1p-ignore data-lpignore="true" data-form-type="other" />
    </div>
  );
  if (part === "keywords") return keywords;
  const places = (
    <div className={part === "places" ? "grid gap-4" : "grid gap-4 sm:grid-cols-2"}>
      <OrgFields idPrefix="watch" name="watch_org" facets={facets} filters={filters} counts={false} />
      <WhereFields idPrefix="watch" name="watch_where" facets={facets} filters={filters} label="Location" counts={false} />
    </div>
  );
  if (part === "places") return <div className="space-y-3">{hint ? <p className="text-sm text-slate">{hint}</p> : null}{places}</div>;
  return (
    <fieldset className="space-y-4">
      <legend className={hideLegend ? "sr-only" : "text-lg font-semibold text-ink"}>
        What should we watch for? <span className="text-sm font-normal text-slate">(optional)</span>
      </legend>
      <p className={`${hideLegend ? "" : "-mt-2 "}text-sm text-slate`}>{hint ??`Leave these empty to get every new vacancy.${BILLING_LIVE ? " You can add up to 20 searches later." : ""}`}</p>
      {keywords}
      {places}
    </fieldset>
  );
}
