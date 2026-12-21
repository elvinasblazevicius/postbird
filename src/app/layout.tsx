import { FeedbackButton } from "@/components/feedback-button";
import { PREMIUM_MARK_SCRIPT } from "@/lib/premium-mark";
import { SIGNED_IN_SCRIPT } from "@/lib/account-session";
import { Suspense } from "react";
import { HtmlMarks } from "@/components/html-marks";
import { NavProgress } from "@/components/nav-progress";
import { ListMemory } from "@/components/list-return";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { AdsManager } from "@/components/ads";
import "./globals.css";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { PageviewTracker } from "@/components/tracking";
import { defaultSiteCopy } from "@/lib/eu-claim";
import { META_PIXEL_ID } from "@/lib/meta-pixel";
import { siteConfig, siteUrl } from "@/lib/site";

/*
 * Fonts: the latin files, plus latin-ext for names such as "Łódź", "Côte d'Ivoire" or "Türkiye"
 * (Polish, Czech, Turkish and other letters with Latin bases). The latin-ext files are a family of
 * their own with a unicode-range, listed FIRST in the font stacks in globals.css: for ordinary
 * letters the browser skips them (outside their range) and uses the latin files; for a letter
 * such as "ł" it uses them instead of the metric-matched local fallback. They are only
 * downloaded by pages that use one of their characters. Ranges from @fontsource-variable/<font>/unicode.json (next/font needs
 * them written out as literals).
 */
// No italic files: italics appear only inside some employers' vacancy texts, where the browser slants the
// upright font itself. Every page used to download a 28 KB italic file for them.
const publicSans = localFont({
  src: [
    { path: "../../node_modules/@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2", style: "normal", weight: "100 900" },
  ],
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" },
  ],
  variable: "--font-public-sans",
  display: "swap",
});

const publicSansExt = localFont({
  src: [
    { path: "../../node_modules/@fontsource-variable/public-sans/files/public-sans-latin-ext-wght-normal.woff2", style: "normal", weight: "100 900" },
  ],
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF" },
  ],
  variable: "--font-public-sans-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

// Headings: Bricolage Grotesque (a friendly, modern grotesque), in the same latin + latin-ext pair.
const heading = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2", style: "normal", weight: "200 800" }],
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" },
  ],
  variable: "--font-heading",
  display: "swap",
});

const headingExt = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-ext-wght-normal.woff2", style: "normal", weight: "200 800" }],
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF" },
  ],
  variable: "--font-heading-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

// Vietnamese letters of the heading font (job titles in Vietnamese would otherwise mix two typefaces inside a word).
const headingVi = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-vietnamese-wght-normal.woff2", style: "normal", weight: "200 800" }],
  declarations: [
    { prop: "unicode-range", value: "U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB" },
  ],
  variable: "--font-heading-vi",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

// Defaults for pages that don't set their own: never naming the EU (see defaultSiteCopy in
// src/lib/eu-claim.ts). The homepage names it while EU institutions have open vacancies here.
const defaults = defaultSiteCopy();

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: {
    default: `${siteConfig.name} — ${defaults.tagline}`,
    template: `%s | ${siteConfig.name}`,
  },
  description: defaults.description,
  applicationName: siteConfig.name,
  openGraph: {
    type: "website",
    siteName: siteConfig.name,
    title: `${siteConfig.name} — ${defaults.tagline}`,
    description: defaults.description,
  },
  // Title and description come from openGraph (Next.js fills them in), also on pages that set their own.
  twitter: { card: "summary_large_image" },
  formatDetection: { telephone: false },
  // The name under the icon when added to an iPhone's home screen (src/app/manifest.ts for the rest).
  appleWebApp: { title: siteConfig.shortName, statusBarStyle: "default" },
};

/**
 * The loading bar before the page's scripts have loaded (a phone on a slow connection, tapping Search at
 * once): a search form sent the ordinary way still shows the bar. Once NavProgress (src/components/nav-progress.tsx)
 * is running (window.__navReady) it does this itself, and knows when to stop. Cleared when a page comes back from the browser's back/forward cache.
 */
const EARLY_PROGRESS_SCRIPT = `(function(){var d=document.documentElement;document.addEventListener("submit",function(e){if(window.__navReady)return;var f=e.target;if(f&&f.method&&f.method.toLowerCase()==="get"&&f.target!=="_blank")d.setAttribute("data-navigating","")},true);addEventListener("pageshow",function(e){if(e.persisted)d.removeAttribute("data-navigating")})})();`;

export const viewport: Viewport = {
  themeColor: siteConfig.colors.brand,
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const uetTagId = process.env.NEXT_PUBLIC_MS_UET_TAG_ID?.trim() || null;
  const brandVars = {
    "--brand": siteConfig.colors.brand,
    "--accent": siteConfig.colors.accent,
    "--ink": siteConfig.colors.ink,
    "--sky": siteConfig.colors.sky,
    "--candy": siteConfig.colors.candy,
    "--highlight": siteConfig.colors.highlight,
  } as React.CSSProperties;

  return (
    <html lang="en" className={`${publicSans.variable} ${publicSansExt.variable} ${heading.variable} ${headingExt.variable} ${headingVi.variable} antialiased`} style={brandVars}>
      <head>
        {/* Before paint: a Premium member's browser hides the Premium promotions (src/components/premium-member.tsx). */}
        <script dangerouslySetInnerHTML={{ __html: PREMIUM_MARK_SCRIPT + SIGNED_IN_SCRIPT + EARLY_PROGRESS_SCRIPT }} />
      </head>
      <body className="flex min-h-dvh flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-paper focus:px-3 focus:py-2">
          Skip to content
        </a>
        {/* The cookie question (fixed to the bottom of the screen) comes first in the tab order, right after
            "Skip to content", so a keyboard user reaches it at once instead of after the whole page. */}
        <AdsManager tagId={uetTagId} metaPixelId={META_PIXEL_ID} />
        <div className="nav-progress" aria-hidden="true" />
        <HtmlMarks />
        <Suspense fallback={null}><NavProgress /></Suspense>
        <ListMemory />
        <SiteHeader />
        <main id="main" className="flex-1">
          {children}
        </main>
        <SiteFooter />
        <FeedbackButton />
        <PageviewTracker />
      </body>
    </html>
  );
}
