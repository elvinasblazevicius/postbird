/**
 * The tidy pass over listings already in the database (src/lib/feeds/tidy.ts), with the rows the
 * December 2026 accuracy audit found live: what is not a vacancy is taken down (marked, never
 * deleted), wrong places are emptied, known towns get their country, languages and employers are
 * corrected, and duplicates that differ only in how the link is written are merged.
 * Against a THROWAWAY database (TEST_DATABASE_URL; tables are emptied). Skipped without one.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("tidying listed vacancies after the accuracy audit (database)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let sql: any;
  let tidy: typeof import("@/lib/feeds/tidy");
  let dedupe: typeof import("@/lib/feeds/dedupe");
  const ids: Record<string, number> = {};
  const row = async (key: string) => (await sql`select j.*, o.name as org_name from jobs j left join organizations o on o.id = j.organization_id where j.id = ${ids[key]}`)[0];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    sql = (await import("@/lib/db")).getSql();
    const dir = path.join(__dirname, "..", "..", "db", "migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await sql.unsafe(readFileSync(path.join(dir, f), "utf8"));
    await sql.unsafe("truncate jobs, job_sources, organizations restart identity cascade");
    await sql`delete from settings where key like 'tidy_%'`;
    tidy = await import("@/lib/feeds/tidy");
    dedupe = await import("@/lib/feeds/dedupe");

    const org = async (slug: string, name: string, short: string | null) =>
      Number((await sql`insert into organizations (slug, name, short_name) values (${slug}, ${name}, ${short}) returning id`)[0].id);
    const o = {
      eeas: await org("eeas", "European External Action Service", "EEAS"), epso: await org("epso", "EPSO (EU institutions)", "EPSO"),
      aha: await org("aha", "American Heart Association", "AHA"), gf: await org("global-fund", "The Global Fund", "Global Fund"),
      wv: await org("world-vision", "World Vision", null), icao: await org("icao", "International Civil Aviation Organization", "ICAO"),
      who: await org("who", "World Health Organization", "WHO"), nato: await org("nato", "North Atlantic Treaty Organization", "NATO"),
      paho: await org("paho", "Pan American Health Organization", "PAHO"), interpol: await org("interpol", "INTERPOL", "INTERPOL"),
      iaea: await org("iaea", "International Atomic Energy Agency", "IAEA"), un: await org("un", "United Nations Secretariat", "UN"),
      unicef: await org("unicef", "UNICEF", "UNICEF"), cern: await org("cern", "CERN", "CERN"), wfp: await org("wfp", "World Food Programme", "WFP"),
      iom: await org("iom", "International Organization for Migration", "IOM"),
    };
    const soon = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const far = new Date(Date.now() + 380 * 86_400_000).toISOString().slice(0, 10);
    type J = { title: string; org: number; url: string; deadline?: string | null; country?: string | null; city?: string | null; loc?: string | null; desc?: string | null; pageText?: string | null; langs?: string[] | null; pageLangs?: string[] | null; checked?: boolean; pageCountry?: string | null; pageLoc?: string | null };
    const add = async (key: string, j: J) => {
      const [r] = await sql`
        insert into jobs (slug, title, organization_id, country_code, city, location_text, apply_url, apply_host, url_hash, deadline, description_html, page_text,
                          languages, page_languages, page_checked_at, page_result, page_country_code, page_location_text, content_policy)
        values (${key}, ${j.title}, ${j.org}, ${j.country ?? null}, ${j.city ?? null}, ${j.loc ?? null}, ${j.url}, ${new URL(j.url).hostname.replace(/^www\./, "")}, ${`hash-${key}`},
                ${j.deadline === undefined ? soon : j.deadline}, ${j.desc ?? null}, ${j.pageText ?? null}, ${j.langs ?? null}, ${j.pageLangs ?? null},
                ${j.checked === false ? null : new Date()}, ${j.checked === false ? null : "ok"}, ${j.pageCountry ?? null}, ${j.pageLoc ?? null}, 'full')
        returning id`;
      ids[key] = Number(r.id);
    };
    // 4. Not vacancies.
    await add("tender", { title: "Invitation to submit offers for local consultancy services – EU4RIVERS", org: o.eeas, url: "https://www.eeas.europa.eu/delegations/albania/invitation-submit-offers-local-consultancy-services-eu4rivers-1_en", country: "AL", city: "Tirana" });
    await add("notice", { title: "Open competitions for permanent staff | EU Careers", org: o.epso, url: "https://eu-careers.europa.eu/en/open-competition-permanent-staff#20261209-120312", deadline: null,
      desc: "<p>Inoreader has detected a change in the selected text.</p><p>Open competitions for permanent staff</p><p>EPSO competitions are designed to draw up reserve lists.</p>" });
    await add("aha", { title: "Program Manager, Get With The Guidelines®-Stroke", org: o.aha, url: "https://heart.jobs/", deadline: null });
    await add("rosterFar", { title: "Roster-Cabin Safety Expert", org: o.icao, url: "https://estm.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/999", deadline: far });
    await add("rosterNear", { title: "General Service (GS) Roster for G4 and G5 Standard Positions", org: o.who, url: "http://careers.who.int/careersection/ex/jobdetail.ftl?lang=en&job=2604759" });
    await add("rosterUnread", { title: "Storekeeper Roster SC-5", org: o.wfp, url: "https://wfp.wd3.myworkdayjobs.com/en-US/job_openings/job/Kropyvnytskyi-Ukraine/Storekeeper-Roster-SC-5_JR128635", deadline: null, checked: false, country: "UA" });
    // 7. No link to the vacancy; a PDF notice is the vacancy.
    await add("frontPage", { title: "Advisor, Partnerships", org: o.gf, url: "https://theglobalfund.wd1.myworkdayjobs.com/External", deadline: null });
    await add("careers", { title: "Project Associate", org: o.iom, url: "https://www.iom.int/careers", deadline: null });
    await add("pdf", { title: "Nurse", org: o.nato, url: "https://www.nato.int/content/dam/nato/vacancies/pdf/Nurse.pdf", deadline: null });
    // Review, medium 7: jobs about rosters and pools are vacancies; one taken down by the earlier, wider pattern is listed again.
    await add("poolManager", { title: "Talent Pool Manager", org: o.who, url: "https://jobs.example.org/job/7001", deadline: null });
    await add("rosterOfficer", { title: "Roster Capacity Officer", org: o.who, url: "https://jobs.example.org/job/7002", deadline: null });
    await sql`update jobs set status = 'removed', removed_reason = ${tidy.REMOVED.pool} where id = ${ids.rosterOfficer}`;
    // Review, high 2: the placeholder word goes, the country stays.
    await add("variousKenya", { title: "Field Monitor", org: o.un, url: "https://careers.un.org/jobSearchDescription/290400?language=en", country: "KE", loc: "Various locations, Kenya", pageCountry: "KE", pageLoc: "Various locations, Kenya" });
    await add("unavailableIndia", { title: "Programme Clerk", org: o.un, url: "https://careers.un.org/jobSearchDescription/290401?language=en", country: "IN", loc: "Unavailable, India" });
    // 3. Filed under the employer its title starts with (its item has left the feed).
    await add("misfiledInFeed", { title: "Contract and Supply Chain Manager", org: o.gf, url: "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Bangui-Central-African-Republic/Global-Fund-Contract-and-Supply-Chain-Manager_JR54101", deadline: null, country: "CF", city: "Bangui" });
    await add("misfiled", { title: "Grant Finance Manager", org: o.gf, url: "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Bangui-Central-African-Republic/Global-Fund-Grant-Finance-Manager_JR54024-1", deadline: null, country: "CF", city: "Bangui" });
    await sql`update jobs set last_seen_at = now() - interval '3 days' where id = ${ids.misfiled}`;
    // 5. Places.
    await add("offSite", { title: "Climate Change and Health Consultant", org: o.paho, url: "https://paho.wd5.myworkdayjobs.com/pahocareers/job/Off-Site/PAHO-Consultant---Climate-Change-and-Health_Req-06211", country: "US", city: "Off Site", loc: "Off Site", pageCountry: "US", pageLoc: "Off Site" });
    await add("multiple", { title: "SECONDMENT HR Generalist", org: o.interpol, url: "https://209400.jobs2web.com/job/Multiple-Duty-Station-SECONDMENT-HR-Generalist/1458100300/", loc: "Multiple Duty Station, Multiple Duty Station" });
    await add("unit", { title: "Business Analyst", org: o.iaea, url: "https://iaea.taleo.net/careersection/ex/jobdetail.ftl?job=2026/0453%20(010322)&tz=GMT%2B00%3A00&tzname=UTC", loc: "Business Analysis Team, SGIS", pageLoc: "Business Analysis Team, SGIS" });
    await add("unitCopy", { title: "Business Analyst (SG)(P3)", org: o.iaea, url: "http://iaea.taleo.net/careersection/ex/jobdetail.ftl?lang=en&job=2026/0453%20(010322)", loc: "Business Analysis Team, SGIS" });
    await add("naqoura", { title: "Fixed Asset Management Officer", org: o.un, url: "https://careers.un.org/jobSearchDescription/290208?language=en", city: "Naqoura", loc: "Naqoura" });
    await add("unicefRemote", { title: "Africa Strategy Workplan Consultant", org: o.unicef, url: "https://jobs.unicef.org/jobs/consultant-for-2027-africa-strategy-workplan-unicef-global-programme-division-gpd-economic-social-policy-addis-ababa-ethiopia-2-months-remote-597524-united-states-new-york", country: "US", loc: "United States" });
    await add("kinshasa", { title: "Associate Director – Financial Operations", org: o.wv, url: "https://worldvision.wd1.myworkdayjobs.com/en-US/WorldVisionInternational/job/Kinshasa-Congo-The-Democratic-Republic-Of-The/Associate-Director---Financial-Operations_JR48814", deadline: null });
    await add("eeasHq", { title: "Procurement Officer", org: o.eeas, url: "https://www.eeas.europa.eu/eeas/procurement-officer-contract-agent-fgiv-eeas-headquarters-rmtso2-job-no-533240_en" });
    await add("nairobi", { title: "Finance Officer", org: o.un, url: "https://careers.un.org/jobSearchDescription/290300?language=en", country: "KE", city: "Nairobi", loc: "Nairobi, Kenya" });
    // 6. Languages.
    await add("cern", { title: "RF and Microwave Engineer", org: o.cern, url: "https://careers.cern/jobs/sy-rf-mks-2026-190-grap-2/", deadline: null, country: "CH", city: "Geneva", langs: ["French"], pageLangs: ["French"],
      pageText: "Good communication and documentation skills.\nSpoken and written English, with a commitment to learn French.\nView more skills" });
    await add("frenchRequired", { title: "Programme Officer", org: o.un, url: "https://careers.un.org/jobSearchDescription/290301?language=en", country: "SN", city: "Dakar", langs: ["French"], desc: "<p>Fluency in English and French is required.</p>" });
    // 8. NATO's Taleo posting and its PDF notice; 9. a grade in a WFP title, an empty field.
    await add("natoTaleo", { title: "Staff Officer (2030 Digitalisation – Cloud Artificial Intelligence Architect)", org: o.nato, url: "http://nato.taleo.net/careersection/2/jobdetail.ftl?lang=en&job=261891", country: "NO", city: "Stavanger" });
    await add("natoPdf", { title: "Staff Officer (2030 Digitalisation – Cloud AI Architect)", org: o.nato, url: "https://www.nato.int/content/dam/nato/vacancies/pdf/261891%20Staff%20Officer%20(2030%20Digitalisation%20-%20Cloud%20AI%20Architect).pdf", deadline: null });
    await add("wfpGrade", { title: "IT Operations Assistant G5, Dushanbe", org: o.wfp, url: "https://wfp.wd3.myworkdayjobs.com/en-US/job_openings/job/Dushanbe-Tajikistan-Republic-Of/IT-Operations-Assistant-G5---Dushanbe_JR128823-2", country: "TJ", city: "Dushanbe",
      desc: "<p>Duty Station : DUSHANBE</p><p>Staffing Exercise : undefined</p><p>Recruitment Type : Fixed Term</p>" });
  });

  it("reports without writing in a dry run, then changes the listings; nothing is deleted", async () => {
    const before = Number((await sql`select count(*)::int as n from jobs`)[0].n);
    const dry = await tidy.tidyListings({ dryRun: true });
    expect(dry.removed).toBe(6);
    expect(dry.relisted).toBe(1);
    // Nothing written: only the row the fixture itself set up as taken down is not active.
    expect((await sql`select count(*)::int as n from jobs where status <> 'active'`)[0].n).toBe(1);

    const t = await tidy.tidyListings();
    expect(t.removed).toBe(6);
    expect(Number((await sql`select count(*)::int as n from jobs`)[0].n)).toBe(before);
    // A second run finds nothing more to take down.
    expect((await tidy.tidyListings()).removed).toBe(0);
  });

  it("takes down what is not a vacancy, with the reason", async () => {
    expect(await row("tender")).toMatchObject({ status: "removed", removed_reason: tidy.REMOVED.tender });
    expect(await row("notice")).toMatchObject({ status: "removed", removed_reason: tidy.REMOVED.notice });
    expect(await row("aha")).toMatchObject({ status: "removed", removed_reason: tidy.REMOVED.scope });
    expect(await row("rosterFar")).toMatchObject({ status: "removed", removed_reason: tidy.REMOVED.pool });
    expect(await row("frontPage")).toMatchObject({ status: "removed", removed_reason: tidy.REMOVED.link });
    expect(await row("careers")).toMatchObject({ status: "removed", removed_reason: tidy.REMOVED.link });
    // The feed reader's notice is gone from the stored text too.
    expect((await row("notice")).description_html).not.toMatch(/Inoreader/);
  });

  it("keeps a roster call with a near closing date, one whose page hasn't been read yet, and a PDF vacancy notice", async () => {
    expect((await row("rosterNear")).status).toBe("active");
    expect((await row("rosterUnread")).status).toBe("active");
    expect((await row("pdf")).status).toBe("active");
    expect((await row("nairobi"))).toMatchObject({ status: "active", country_code: "KE", city: "Nairobi", location_text: "Nairobi, Kenya" });
  });

  it("lists a listing again once its link opens the vacancy", async () => {
    await sql`update jobs set apply_url = 'https://theglobalfund.wd1.myworkdayjobs.com/External/job/Geneva/Advisor--Partnerships_JR1234' where id = ${ids.frontPage}`;
    const t = await tidy.tidyListings();
    expect(t.relisted).toBe(1);
    expect(await row("frontPage")).toMatchObject({ status: "active", removed_reason: null });
    // The others taken down stay down.
    expect((await row("careers")).status).toBe("removed");
    expect((await row("tender")).status).toBe("removed");
  });

  it("review, medium 7: a job about rosters stays listed, and one the wider pattern took down is listed again", async () => {
    expect((await row("poolManager")).status).toBe("active");
    expect(await row("rosterOfficer")).toMatchObject({ status: "active", removed_reason: null });
    expect((await row("rosterFar")).status).toBe("removed");
  });

  it("review, high 2: a placeholder word goes and the country stays, in the listing and in the page's copy", async () => {
    expect(await row("variousKenya")).toMatchObject({ country_code: "KE", location_text: "Kenya", page_country_code: "KE", page_location_text: "Kenya" });
    expect(await row("unavailableIndia")).toMatchObject({ country_code: "IN", location_text: "India" });
  });

  it("review, low 13: the language pass reads only listings changed since it last ran", async () => {
    // Put back as it was, without the row counting as changed: the pass does not look at it again…
    await sql`update jobs set languages = array['French'], desirable_languages = null where id = ${ids.cern}`;
    expect((await tidy.tidyListings()).languages).toBe(0);
    expect((await row("cern")).languages).toEqual(["French"]);
    // …until the listing changes.
    await sql`update jobs set updated_at = now() + interval '1 second' where id = ${ids.cern}`;
    expect((await tidy.tidyListings()).languages).toBe(1);
    expect(await row("cern")).toMatchObject({ languages: null, desirable_languages: ["French"] });
  });

  it("moves World Vision's post out of The Global Fund and gives the title its first words back", async () => {
    expect(await row("misfiled")).toMatchObject({ org_name: "World Vision", title: "Global Fund Grant Finance Manager", status: "active" });
    // A listing its feed still carries is left to the import, which files it by the same rule (no tug of war).
    expect(await row("misfiledInFeed")).toMatchObject({ org_name: "The Global Fund", title: "Contract and Supply Chain Manager" });
  });

  it("empties places that are not places, with the country that came with a placeholder", async () => {
    expect(await row("offSite")).toMatchObject({ city: null, location_text: null, country_code: null, page_country_code: null, page_location_text: null });
    expect(await row("multiple")).toMatchObject({ city: null, location_text: null, country_code: null });
    expect(await row("unit")).toMatchObject({ city: null, location_text: null, page_location_text: null });
    expect(await row("unicefRemote")).toMatchObject({ city: null, location_text: null, country_code: null, is_remote: true });
  });

  it("gives a known town its country, reads Workday's long country name, and places an EEAS headquarters post", async () => {
    expect(await row("naqoura")).toMatchObject({ city: "Naqoura", country_code: "LB" });
    expect(await row("kinshasa")).toMatchObject({ city: "Kinshasa", country_code: "CD" });
    expect(await row("eeasHq")).toMatchObject({ city: "Brussels", country_code: "BE" });
  });

  it("moves a language to be learnt from required to desirable, also in the page's copy; a required one stays", async () => {
    expect(await row("cern")).toMatchObject({ languages: null, desirable_languages: ["French"], page_languages: null });
    expect(await row("frenchRequired")).toMatchObject({ languages: ["French"] });
  });

  it("reads a grade the title ends a part with, and drops an empty field from the description", async () => {
    const w = await row("wfpGrade");
    expect(w.grade).toBe("G-5");
    expect(w.description_html).not.toMatch(/undefined/);
    expect(w.description_html).toMatch(/Duty Station : DUSHANBE/);
  });

  it("merges copies that differ only in how the link is written (IAEA), and a posting with its PDF notice (NATO)", async () => {
    const taken = await dedupe.removeDuplicateListings();
    expect(taken).toBe(2);
    const [a, b] = [await row("unit"), await row("unitCopy")];
    expect([a.status, b.status].sort()).toEqual(["active", "removed"]);
    expect(await row("natoTaleo")).toMatchObject({ status: "active", country_code: "NO" });
    expect((await row("natoPdf")).removed_reason).toBe(`Same vacancy as #${ids.natoTaleo}`);
  });
});
