/**
 * ─────────────────────────────────────────────────────────────
 *  BRAND & SITE SETTINGS — the one file to edit for branding.
 * ─────────────────────────────────────────────────────────────
 *  Change the name, wording, colours and contact details here.
 *  Everything on the site (pages, emails, metadata, structured
 *  data, admin) reads from this file. After editing, commit the
 *  change and Vercel redeploys automatically.
 */

const siteConfig = {
  /** Brand name shown in the header, page titles and emails. */
  name: "193 Flags",
  /** Short name used where space is tight (browser tab, app icon). */
  shortName: "193 Flags",
  /** What the site is, in a few words (header, page titles). */
  tagline: "UN, EU and international organization jobs in one place",
  /** One line describing the site (meta description default). */
  description:
    "Independent job search for UN, EU and international organization vacancies, each linked to the employer's own website.",

  /**
   * Public address of the site, without a trailing slash.
   * Leave empty until you buy a domain: the site then uses the
   * free Vercel address automatically (or NEXT_PUBLIC_SITE_URL
   * if you set it in Vercel's environment variables).
   */
  url: "https://193flags.com", // NEXT_PUBLIC_SITE_URL overrides this if set. The old address (postbird.nuevanova.com) redirects here: next.config.ts

  /** Address shown as the sender of alert emails (needs a verified domain in Resend). */
  emailFrom: "193 Flags <alerts@nuevanova.com>",
  /** Public contact address shown in the footer and legal pages. Leave empty to hide. */
  contactEmail: "info@nuevanova.com",

  /**
   * Who runs the site. Shown in the footer, privacy policy, terms and email
   * footers (required by Microsoft Advertising, EU privacy law and US anti-spam law).
   */
  operator: {
    name: "Nueva Nova LLC",
    /** Shown on the terms and privacy pages next to the name. */
    legalForm: "a Wyoming limited liability company",
    address: "5830 E 2nd St, Ste 7000 #25426, Casper, Wyoming 82609, United States",
    /** Law that governs the terms of use. */
    governingLaw: "the State of Wyoming, United States",
  },

  /**
   * The total number of open vacancies is shown on the homepage only once it
   * reaches this number; below it the site shows a freshness line instead.
   */
  showVacancyCountFrom: 1000,

  /** Homepage wording. */
  home: {
    headline: "Jobs at the UN, EU and international organizations",
    subheadline:
      "Search open vacancies at UN agencies, EU institutions and other international organizations, and get reminded before the published closing dates of the ones you want.",
    /**
     * Used instead of the lines above (and of `tagline` on the homepage) while no EU institution
     * has an open vacancy on the site, so the site never promises EU jobs it doesn't list.
     */
    withoutEu: {
      headline: "Jobs at the UN and international organizations",
      subheadline:
        "Search open vacancies at UN agencies and other international organizations, and get reminded before the published closing dates of the ones you want.",
      tagline: "UN and international organization jobs in one place",
      /** Also the default meta and share description on every page (see src/lib/eu-claim.ts). */
      description: "Independent job search for UN and international organization vacancies, each linked to the employer's own website.",
    },
  },

  /**
   * Paid email alerts shown on /pricing. Real billing (Stripe) switches on when
   * the Stripe price env vars are set (src/lib/billing/live.ts); until then the
   * sign-up boxes collect early-access emails and say nothing is charged.
   * Prices here must match the Stripe prices; plans[0] is monthly, plans[1] 3 months.
   */
  /**
   * Email alerts. true = a free weekly email (Mondays) with the new matches for
   * all of a subscriber's saved searches (no limit to explain), with Premium (daily
   * alerts, closing-date reminders, CV matching) as the upgrade.
   * false = alerts are only part of the paid plan (every sign-up box offers the
   * free trial).
   */
  freeWeeklyEmail: true,

  /**
   * Concept test (decided 9 Nov 2026, before any ad spend). Measured on visitors
   * who arrive from ads (Microsoft Ads auto-tagging or utm_ parameters):
   * share who click "Start free trial" AND leave their email.
   * Passed at or above successRate, failed below failRate, with at least
   * minVisitors ad visitors. Admin → Overview shows the verdict.
   */
  conceptTest: { successRate: 0.03, failRate: 0.01, minVisitors: 300 },

  premium: {
    /**
     * The paid plan's name: one paid plan, "193 Flags searches for you" (daily alerts, deadline
     * reminders for saved vacancies and AI matching to your CV). Search and every filter stay free.
     */
    name: "Premium",
    trialDays: 14,
    /** Shown on /pricing; the first plan is the headline price. */
    plans: [
      // Monthly is priced higher on purpose: the 3-month plan brings more money in up front, which is what pays for ads.
      { label: "Monthly", price: "$9.99", per: "month", note: "" },
      { label: "3 months", price: "$19.99", per: "3 months", note: "Save 33%", perMonth: "$6.66" },
    ],
    /** Short version used in sign-up boxes. */
    priceSummary: "$9.99/month or $19.99 for 3 months",
    /**
     * What the paid plan adds, and only that: search, every filter, unlimited saved searches and
     * the free weekly email are free. The second line is the deadline reminder for saved vacancies
     * (runSavedReminders in src/lib/digest.ts); the third is AI matching to the CV (src/lib/matching).
     */
    features: [
      "New matches every day, so you can apply up to 6 days sooner than with the weekly email",
      "A reminder 3 days before a vacancy you saved closes, unless you've marked it applied",
      "See which vacancies fit your CV: AI checks their requirements against your CV and shows what you meet and what's missing",
      "No ads while you're signed in: partner offers and book promotions are hidden",
    ],
  },

  /**
   * Colours. `brand` is the main blue (buttons, hero), `accent` the darker
   * blue for links and hover states, `sky` the light end of the hero
   * gradient, `candy` the pink used for "closing soon", `highlight` the
   * one gold (the logo's gold flag, Premium's crown and buttons), `ink` the text colour.
   */
  colors: {
    brand: "#0B63CE",
    accent: "#0A4FA8",
    sky: "#38C6FF",
    /** Deadline red: closing-soon labels only. */
    candy: "#B42318",
    /** The one gold (the logo's gold flag): the Premium crown and ring, and Premium buttons. Keep in step with --highlight in globals.css. */
    highlight: "#E8A825",
    ink: "#0B1F3A",
  },

  /**
   * Legal line shown in the footer. Keep a non-affiliation notice:
   * the site lists vacancies from these organizations but is not run by them.
   */
  disclaimer:
    "193 Flags is an independent job discovery site. It is not affiliated with, endorsed by or acting for the United Nations, the EU or any organization listed. Applications are made only through each employer's own website or application form.",

  /** Optional social links shown in the footer. Leave empty to hide. */
  social: {
    linkedin: "",
    x: "",
  },
} as const;

export default siteConfig;
export type SiteConfig = typeof siteConfig;
