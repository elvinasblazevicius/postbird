/**
 * Meta Pixel (Facebook and Instagram ads), loaded by src/components/ads.tsx only when advertising
 * measurement is allowed for the visitor (the same consent as Microsoft's UET tag) and
 * NEXT_PUBLIC_META_PIXEL_ID is set. Without the ID nothing here does anything.
 *
 * Data minimisation (Employment ads, a scam-sensitive audience):
 *  - autoConfig is off, so the pixel doesn't read buttons, forms or page metadata;
 *  - init is called without customer data (no advanced matching from this code; switch off
 *    "Automatic advanced matching" in Events Manager too); the server's Conversions API copy of
 *    each event (src/lib/meta-capi.ts) carries the same event id, so Meta counts it once;
 *  - events take only a numeric value and a currency code (MetaParams), never an email address,
 *    a name, search terms or anything typed into a form;
 *  - page views are reported by AdsManager, never by the pixel's own History API listener
 *    (disablePushState), so private pages are never sent and the first page isn't counted twice.
 *
 * Speed: Meta's script (fbevents.js, about 227 KB, the largest download on a page) is fetched only once
 * the page has finished loading and the browser is idle (whenIdle). Until then the pixel is "pending":
 * its settings and events wait in Meta's own queue, in order, and are sent when the script arrives, so
 * what is sent is the same as before, only later. Consent withdrawn while it is pending cancels the
 * download and empties the queue: nothing is sent at all.
 *
 * Pure helpers with the window and document passed in, so they are unit-tested without a browser.
 */

export const META_PIXEL_SRC = "https://connect.facebook.net/en_US/fbevents.js";
export const META_PIXEL_SCRIPT_ID = "meta-pixel";

/** The standard events the site sends. */
export type MetaEvent = "PageView" | "Lead" | "StartTrial" | "Purchase";
/** The only parameters ever sent with an event. */
export type MetaParams = { value?: number; currency?: string };

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[][];
  push: Fbq;
  loaded: boolean;
  version: string;
  disablePushState?: boolean;
};

/** `__pbMetaPixelPending`: the token of a load that is waiting for the page to be idle (see loadMetaPixel). */
export type PixelWindow = { fbq?: Fbq; _fbq?: Fbq; __pbMetaPixelPending?: object | null };
/** Puts off `run` until a quiet moment; the default runs it at once (tests, and the behaviour before). */
export type Defer = (run: () => void) => void;

/** The parts of a browser window whenIdle needs. */
export type IdleWindow = {
  document: { readyState: string };
  addEventListener: (type: "load", listener: () => void, options?: { once?: boolean }) => void;
  requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => unknown;
  setTimeout: (cb: () => void, ms: number) => unknown;
};

/** How long an always-busy page can put the download off (requestIdleCallback's timeout). */
export const IDLE_TIMEOUT_MS = 4000;
/** The wait after the page has loaded where requestIdleCallback is missing (Safari). */
export const IDLE_FALLBACK_MS = 1500;

/**
 * Runs `run` once the page has finished loading and the browser is idle: after the window's load
 * event (at once when it has already fired), then requestIdleCallback with a timeout so it always
 * runs, or a short timer in browsers without it.
 */
export function whenIdle(win: IdleWindow, run: () => void): void {
  const idle = () => {
    if (typeof win.requestIdleCallback === "function") win.requestIdleCallback(() => run(), { timeout: IDLE_TIMEOUT_MS });
    else win.setTimeout(run, IDLE_FALLBACK_MS);
  };
  if (win.document.readyState === "complete") idle();
  else win.addEventListener("load", idle, { once: true });
}
type PixelDocument = {
  getElementById: (id: string) => unknown;
  createElement: (tag: "script") => { id: string; async: boolean; src: string };
  head: { appendChild: (el: never) => unknown };
};
export type PixelEnv = { win: PixelWindow; doc: PixelDocument };

/** A Pixel ID is a string of digits; anything else (empty, placeholder text) means "no pixel". */
export function parsePixelId(raw: string | null | undefined): string | null {
  const id = (raw ?? "").trim();
  return /^\d{6,20}$/.test(id) ? id : null;
}

/** The Pixel ID this build was made with, or null (then the pixel is off). */
export const META_PIXEL_ID = parsePixelId(process.env.NEXT_PUBLIC_META_PIXEL_ID);

/** True once the pixel has been set up on this page: its script is there, or is waiting for the page to be idle. */
export function metaPixelLoaded(env: PixelEnv): boolean {
  return Boolean(env.doc.getElementById(META_PIXEL_SCRIPT_ID)) || Boolean(env.win.__pbMetaPixelPending);
}

/** Meta's base-code queue (what the standard inline snippet sets up), without an inline script. */
function fbqStub(win: PixelWindow): Fbq {
  if (win.fbq) return win.fbq;
  const n = function (...args: unknown[]) {
    if (n.callMethod) n.callMethod(...args);
    else n.queue.push(args);
  } as Fbq;
  n.push = n;
  n.loaded = true;
  n.version = "2.0";
  n.queue = [];
  win.fbq = n;
  if (!win._fbq) win._fbq = n;
  return n;
}

/**
 * Loads the pixel and reports the current page view. Call only once advertising measurement is
 * allowed. Returns false (and does nothing) when the ID is invalid or the pixel is already there.
 * `defer` puts off fetching Meta's script (whenIdle in the browser); the settings and the page view
 * are queued at once either way, and sent when the script arrives.
 */
export function loadMetaPixel(env: PixelEnv, pixelId: string | null, pageViewId?: string, defer: Defer = (run) => run()): boolean {
  const id = parsePixelId(pixelId);
  if (!id || metaPixelLoaded(env)) return false;
  const fbq = fbqStub(env.win);
  // Page views come from AdsManager only (private pages skipped, no double count on the first page).
  fbq.disablePushState = true;
  fbq("consent", "grant");
  // Before init: no automatic events from buttons, forms or page metadata.
  fbq("set", "autoConfig", false, id);
  fbq("init", id);
  // With the id the server also sends to the Conversions API for this page view (Meta counts it once).
  if (pageViewId) fbq("track", "PageView", {}, { eventID: pageViewId });
  else fbq("track", "PageView");
  const token = {};
  env.win.__pbMetaPixelPending = token;
  defer(() => {
    // Cancelled meanwhile (consent withdrawn), or replaced by a later load: this one fetches nothing.
    if (env.win.__pbMetaPixelPending !== token) return;
    env.win.__pbMetaPixelPending = null;
    if (env.doc.getElementById(META_PIXEL_SCRIPT_ID)) return;
    const s = env.doc.createElement("script");
    s.id = META_PIXEL_SCRIPT_ID;
    s.async = true;
    s.src = META_PIXEL_SRC;
    env.doc.head.appendChild(s as never);
  });
  return true;
}

/** Keeps only a non-negative number value and a three-letter currency code. */
export function cleanParams(p?: MetaParams): MetaParams | undefined {
  if (!p) return undefined;
  const out: MetaParams = {};
  if (typeof p.value === "number" && Number.isFinite(p.value) && p.value >= 0) out.value = Math.round(p.value * 100) / 100;
  if (typeof p.currency === "string" && /^[A-Z]{3}$/.test(p.currency)) out.currency = p.currency;
  // Meta wants value and currency together.
  if (out.value === undefined || out.currency === undefined) return undefined;
  return out;
}

/**
 * Sends one event. No-op unless the pixel was loaded (consent given and ID set). `eventId` is the
 * id the server also sends to the Conversions API for the same conversion, so Meta counts it once.
 */
export function metaTrack(env: PixelEnv, event: MetaEvent, params?: MetaParams, eventId?: string): boolean {
  if (!metaPixelLoaded(env) || !env.win.fbq) return false;
  const p = cleanParams(params);
  if (eventId) env.win.fbq("track", event, p ?? {}, { eventID: eventId });
  else if (p) env.win.fbq("track", event, p);
  else env.win.fbq("track", event);
  return true;
}

/**
 * Tells a loaded pixel that consent was withdrawn ("revoke": it sends nothing more) or given again.
 * Withdrawn while the script is still waiting for the page to be idle: the download is cancelled and
 * the queue emptied, so nothing was or will be sent (a later "Allow" starts it afresh).
 */
export function metaConsent(env: PixelEnv, granted: boolean): void {
  if (!metaPixelLoaded(env) || !env.win.fbq) return;
  if (!granted && env.win.__pbMetaPixelPending) {
    env.win.__pbMetaPixelPending = null;
    env.win.fbq.queue.length = 0;
    return;
  }
  env.win.fbq("consent", granted ? "grant" : "revoke");
}
