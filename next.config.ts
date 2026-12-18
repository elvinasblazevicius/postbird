import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/**
 * Content Security Policy.
 *
 * Every resource the site loads is its own (pages, /_next assets, fonts
 * bundled by next/font, /flags, /api/org-logo icons, /api/track beacons),
 * except Microsoft Advertising's UET tag: https://bat.bing.com/bat.js plus the
 * tag-specific script and its conversion beacons (image, fetch or
 * sendBeacon), which use bat.bing.com and, in newer tag versions,
 * bat.bing.net; the Meta Pixel (see below); and Paddle (see below).
 *
 * script-src needs 'unsafe-inline': Next.js emits inline bootstrap scripts
 * (the RSC payload) and the pages emit JSON-LD. Nonces would avoid that, but
 * Next.js can only add a nonce to dynamically rendered pages (generated on
 * every request by the proxy), which would rule out static and cached pages.
 * Because the site renders no user-supplied HTML except sanitized job
 * descriptions (no scripts, no event handlers, no inline styles), the
 * remaining protection from the other directives (no plugins, no foreign
 * scripts, no framing, no foreign form targets, no <base> hijacking) is
 * the trade-off chosen here.
 * style-src needs 'unsafe-inline' for React style attributes and Next.js's
 * inline font/style tags.
 * If "Microsoft Clarity" is switched on in the UET tag settings, add
 * https://*.clarity.ms to script-src, img-src and connect-src.
 *
 * Meta Pixel (Facebook and Instagram ads; loaded only with advertising
 * consent and when NEXT_PUBLIC_META_PIXEL_ID is set, see
 * src/lib/meta-pixel.ts): fbevents.js and the pixel's config script come from
 * connect.facebook.net; its events go to www.facebook.com/tr as an image
 * request, or by fetch/sendBeacon. Allowed here statically, so setting the ID
 * needs no config change; without the ID nothing loads from these hosts.
 *
 * Paddle Billing (paid alerts; allowed in sandbox and production so the
 * switch needs no config change). Hosts taken from Paddle's docs and from
 * Paddle.js v2 itself (cdn.paddle.com/paddle/v2/paddle.js):
 *  - script: Paddle.js from cdn.paddle.com; on live accounts Paddle.js also
 *    loads Paddle Retain (public.profitwell.com), which reports to
 *    www2.profitwell.com.
 *  - style/img: checkout button CSS and images from cdn.paddle.com or
 *    sandbox-cdn.paddle.com.
 *  - frame: the overlay checkout iframe (buy.paddle.com /
 *    sandbox-buy.paddle.com) and its error page on the CDN. Card-network and
 *    wallet frames are nested inside Paddle's frame, under Paddle's own policy.
 *  - connect: price and transaction previews from api.paddle.com /
 *    sandbox-api.paddle.com.
 *  - form-action: "Manage billing" redirects to the customer portal; without
 *    JavaScript that is a form submission redirect, which form-action covers.
 */
const UET = "https://bat.bing.com https://bat.bing.net";
const META_SCRIPT = "https://connect.facebook.net";
const META_BEACON = "https://www.facebook.com";
const PADDLE_CDN = "https://cdn.paddle.com https://sandbox-cdn.paddle.com";
const PADDLE_SCRIPT = "https://cdn.paddle.com https://public.profitwell.com";
const PADDLE_FRAME = `https://buy.paddle.com https://sandbox-buy.paddle.com ${PADDLE_CDN}`;
const PADDLE_CONNECT = "https://api.paddle.com https://sandbox-api.paddle.com https://www2.profitwell.com";
const PADDLE_PORTAL = "https://customer-portal.paddle.com https://sandbox-customer-portal.paddle.com";
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${UET} ${META_SCRIPT} ${PADDLE_SCRIPT}${isDev ? " 'unsafe-eval'" : ""}`,
  `style-src 'self' 'unsafe-inline' ${PADDLE_CDN}`,
  `img-src 'self' data: blob: ${UET} ${META_BEACON} ${PADDLE_CDN}`,
  "font-src 'self' data:",
  `connect-src 'self' ${UET} ${META_SCRIPT} ${META_BEACON} ${PADDLE_CONNECT}${isDev ? " ws: wss:" : ""}`,
  `frame-src ${PADDLE_FRAME}`,
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "media-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  `form-action 'self' ${PADDLE_PORTAL}`,
  "frame-ancestors 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  // Two years; covers subdomains of the site's own host. Browsers ignore it over plain http (local dev).
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  // Paddle's checkout iframe asks for the Payment Request API (allow="payment") for Apple Pay / Google Pay.
  { key: "Permissions-Policy", value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://buy.paddle.com" "https://sandbox-buy.paddle.com"), usb=()' },
];

/**
 * CDN caching for public pages (Netlify).
 *
 * The pages stay dynamic (rendered on request, so `next build` never needs the
 * database), but the same answer is good for everyone for a few minutes: none
 * of these pages reads cookies, request headers or anything about the visitor
 * (page views are counted in the browser through /api/track, not here).
 *  - Netlify-CDN-Cache-Control: Netlify's CDN keeps a page for 5 minutes and
 *    may serve it up to an hour more while it fetches a fresh copy in the
 *    background (the visitor gets the kept page at once). "durable" shares the
 *    kept page between all of Netlify's locations, so a page rendered for a
 *    visitor in one country is ready for the next visitor anywhere. Only
 *    Netlify reads this header. Next.js keeps a Cache-Control set here instead
 *    of its "private, no-store" (see send-payload.js), and Netlify's Next.js
 *    runtime keeps both when Netlify-CDN-Cache-Control is present.
 *  - Netlify-Vary: query=<the parameters the pages read>: each search or filter is its own cache
 *    entry (/jobs?q=nurse and /jobs?q=pilot), while parameters no page reads don't split the cache.
 *    Every ad click carries its own fbclid (and utm_ tags, gclid, msclkid): keyed on the whole query
 *    string, each one missed the cache and rendered the page afresh. CACHE_KEY_PARAMS below must list
 *    every query parameter a cached page reads on the server (tests/cache-key.test.ts checks the
 *    filters against it); a parameter missing from it would make two different pages share an entry.
 *  - Cache-Control: a browser keeps a page for a minute, and for five more shows its copy at once
 *    while it fetches a fresh one, so going back to a page just seen doesn't download it again.
 *    Nothing on these pages is personal: what depends on the visitor is added in the browser.
 * GET and HEAD only: Netlify never caches POST (server actions). Each deploy
 * empties the CDN cache.
 * Never listed here: /account, /alerts/*, /admin, /api/* (except the sitemap
 * and robots.txt, which are pages in disguise), /account/login.
 * /pricing/trial is cached: it reads only its own query string (?search=,
 * ?remind=), which is part of the cache key, and shows nothing about the visitor.
 */
const CDN_CACHED_PAGES = [
  "/", "/jobs", "/jobs/:slug", "/organizations", "/organizations/:slug", "/locations", "/locations/:slug",
  "/categories", "/categories/:slug", "/remote-jobs", "/un-jobs", "/eu-jobs", "/development-bank-jobs", "/ngo-jobs",
  "/international-organization-jobs",
  "/internships", "/consultancies", "/volunteer-roles", "/traineeships-and-fellowships", "/sources",
  "/pricing", "/pricing/trial", "/about", "/refunds", "/saved", "/sitemap.xml", "/robots.txt",
  // A vacancy's share image: rendered from the database like the page (force-dynamic), and fetched
  // by every chat app and social network a link is pasted into.
  "/jobs/:slug/opengraph-image",
  // The site's own share image (the logo), fetched by crawlers and chat apps.
  "/opengraph-image",
];
/**
 * The query parameters that change what a CDN-cached page shows: the search filters (parseFilters in
 * src/lib/jobs.ts), paging and sorting, the trial page's (searchFromAlertStep, restart, remind), "alert"
 * (opens the alert panel on /jobs), and _rsc (Next.js's own: the page's data, not its HTML).
 */
export const CACHE_KEY_PARAMS = [
  "q", "intitle", "where", "country", "region", "org", "xorg", "orgtype", "category", "grade", "type", "lang", "exp", "edu",
  "posted", "closing", "remote", "unstated", "hidelocal", "hideintern", "hideconsult", "hidevol", "hidesecond",
  "sort", "page", "alert", "step", "search", "restart", "remind", "_rsc",
];
const cdnCacheHeaders = [
  { key: "Cache-Control", value: "public, max-age=60, stale-while-revalidate=300" },
  { key: "Netlify-CDN-Cache-Control", value: "public, durable, s-maxage=300, stale-while-revalidate=3600" },
  { key: "Netlify-Vary", value: `query=${CACHE_KEY_PARAMS.join("|")}` },
];

const nextConfig: NextConfig = {
  // Pages read live data from the database on each request (see README → "How it works");
  // public pages are cached by the CDN for a few minutes (headers() below).
  cacheComponents: false,
  poweredByHeader: false,
  // sanitize-html (used only by the feed import) is bundled, not left as an
  // external package. With Turbopack, an external package is loaded through a
  // hashed alias such as `.next/node_modules/sanitize-html-<hash>` (a symlink
  // into node_modules), which hosting adapters such as Netlify's do not always
  // carry into the server function; every route that imported the feed sync
  // (/api/cron/*, the admin pages) then failed with a 500 before running.
  // postcss, which sanitize-html requires, is on Next.js's default
  // external list, so it is listed here too to make it bundled as well.
  transpilePackages: ["sanitize-html", "postcss"],
  // A CV upload on the account page (src/app/cv-actions.ts) is up to 2 MB, plus the form's overhead.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // The site moved from postbird.nuevanova.com to 193flags.com (18 Dec 2026): every page on the old address answers with a
  // permanent redirect to the same page (and query) on the new one, so Google moves its listings and links in emails
  // already sent keep working. /api/* still answers on the old address too: services that call it (Paddle and Resend
  // webhooks, one-click unsubscribe in older emails) send POST requests, which a redirect would break.
  async redirects() {
    return [
      {
        source: "/:path((?!api/).*)",
        has: [{ type: "host", value: "postbird.nuevanova.com" }],
        destination: "https://193flags.com/:path",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      ...CDN_CACHED_PAGES.map((source) => ({ source, headers: cdnCacheHeaders })),
      // Country flags never change: browsers keep them a month instead of asking again on every page.
      { source: "/flags/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=2592000, immutable" }] },
      // The footer's flags, all in one image: kept a week (rebuilt only when the list changes).
      { source: "/flag-band.svg", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] },
      { source: "/admin/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/account", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/account/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
};

export default nextConfig;
