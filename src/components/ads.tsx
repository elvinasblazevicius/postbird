"use client";

/**
 * Advertising measurement (Microsoft Advertising and Meta):
 *  - remembers which campaign a visitor came from (utm_* and msclkid), first touch, 90 days
 *  - loads the UET conversion tag when NEXT_PUBLIC_MS_UET_TAG_ID is set, and the Meta Pixel when
 *    NEXT_PUBLIC_META_PIXEL_ID is set (src/lib/meta-pixel.ts); both follow the same consent
 *  - where /api/geo says to ask first (everywhere except the United States,
 *    and when the place is unknown) nothing is stored on the device and
 *    neither Microsoft's nor Meta's script is loaded until the visitor clicks "Allow"; in the
 *    United States visitors can opt out any time, and Global Privacy Control
 *    counts as opting out. Opting out later stops the Meta Pixel ("revoke") and deletes both
 *    tags' cookies set on this site
 *  - never runs on /alerts/* (confirm/unsubscribe links carry personal tokens), /account (private link) or /admin
 *  - "Cookie settings" in the footer reopens the choice
 */
import { usePathname } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ATTRIBUTION_KEY, clearAdStorage } from "@/lib/ad-storage";
import { META_PIXEL_ID, loadMetaPixel, metaConsent, metaPixelLoaded, metaTrack, whenIdle, type IdleWindow, type MetaEvent, type MetaParams, type PixelEnv } from "@/lib/meta-pixel";

const ATTR_KEY = ATTRIBUTION_KEY;
const CONSENT_KEY = "gch_ads_consent";
const GEO_KEY = "gch_geo";
const OPEN_EVENT = "postbird:cookie-settings";
const ATTR_FIELDS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "msclkid", "fbclid"] as const;

export type Attribution = Partial<Record<(typeof ATTR_FIELDS)[number], string>> & { landing?: string; at?: string };

declare global {
  interface Window {
    uetq?: unknown[] & { push: (...args: unknown[]) => number };
  }
}

/** Pages where no tracking of any kind runs. */
export function isPrivatePath(path: string) {
  return path.startsWith("/alerts/") || path === "/alerts/confirm" || path.startsWith("/admin") || path === "/account" || path.startsWith("/account/");
}

function local(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

// Attribution kept in memory too, so it survives in-site navigation even when
// nothing may be stored on the device (no consent yet).
let memoryAttribution: Attribution | null = null;
let storageAllowed = false;

/** Campaign parameters in the current URL, if any. */
export function attributionFromUrl(): Attribution | null {
  try {
    const p = new URLSearchParams(window.location.search);
    const a: Attribution = {};
    for (const f of ATTR_FIELDS) {
      const v = p.get(f);
      if (v) a[f] = v.slice(0, 120);
    }
    if (!Object.keys(a).length) return null;
    a.landing = window.location.pathname.slice(0, 200);
    a.at = new Date().toISOString();
    return a;
  } catch {
    return null;
  }
}

/** First-touch attribution (stored for 90 days only where allowed). */
export function getAttribution(): Attribution | null {
  if (memoryAttribution) return memoryAttribution;
  if (!storageAllowed) return null;
  try {
    const raw = local()?.getItem(ATTR_KEY);
    if (!raw) return null;
    const a = JSON.parse(raw) as Attribution;
    if (a.at && Date.now() - new Date(a.at).getTime() > 90 * 86_400_000) {
      local()?.removeItem(ATTR_KEY); // kept for 90 days only (see /privacy)
      return null;
    }
    return a;
  } catch {
    return null;
  }
}

function captureAttribution() {
  const fromUrl = attributionFromUrl();
  if (fromUrl && !memoryAttribution) memoryAttribution = fromUrl;
  persistAttribution();
}

function persistAttribution() {
  if (!storageAllowed || !memoryAttribution) return;
  try {
    const stored = local()?.getItem(ATTR_KEY);
    const at = stored ? (JSON.parse(stored) as Attribution).at : undefined;
    // First touch wins, for 90 days; an older one is replaced.
    if (!stored || (at && Date.now() - new Date(at).getTime() > 90 * 86_400_000)) local()?.setItem(ATTR_KEY, JSON.stringify(memoryAttribution));
  } catch {
    /* storage blocked: attribution simply isn't kept */
  }
}

const CONSENT_EVENT = "postbird:consent-changed";

/**
 * Microsoft's click id (msclkid) is unique to one ad click, so it is only kept
 * when advertising cookies are allowed. Otherwise it is replaced by "present":
 * enough to count a visit as coming from an ad, without an identifier.
 */
export function withoutClickId(a: Attribution | null): Attribution | null {
  if (!a) return a;
  // Meta's click id is only ever kept as "present": it marks a visit from a Meta ad, nothing more.
  const b = a.fbclid ? { ...a, fbclid: "present" } : a;
  if (storageAllowed || !b.msclkid) return b;
  return { ...b, msclkid: "present" };
}

/** True when advertising measurement is allowed for this visitor (consent given, or not required and not refused). */
export function adMeasurementAllowed(): boolean {
  return storageAllowed;
}

/** Report a conversion to Microsoft Ads (no-op when UET isn't loaded, or advertising measurement isn't allowed). */
export function uetEvent(action: string, params: Record<string, string | number> = {}) {
  try {
    if (!storageAllowed || !document.getElementById("uet-tag")) return;
    window.uetq = window.uetq || ([] as unknown as NonNullable<Window["uetq"]>);
    window.uetq.push("event", action, params);
  } catch {
    /* never break the page */
  }
}

const pixelEnv = (): PixelEnv => ({ win: window as unknown as PixelEnv["win"], doc: document });
/** Meta's script is the largest download on a page: it is fetched once the page has loaded and the browser is idle (src/lib/meta-pixel.ts). */
const afterPageIsIdle = (run: () => void) => whenIdle(window as unknown as IdleWindow, run);

/** Report an event to Meta (no-op without the pixel, without advertising consent, or on private pages). */
export function metaEvent(event: MetaEvent, params?: MetaParams, eventId?: string) {
  try {
    if (!storageAllowed || isPrivatePath(window.location.pathname)) return;
    metaTrack(pixelEnv(), event, params, eventId);
  } catch {
    /* never break the page */
  }
}

// ── Conversions API match data ───────────────────────────────

/**
 * One id per conversion, shared by the browser pixel and the server's Conversions API event
 * (src/lib/meta-capi.ts), so Meta counts the conversion once. A new id after each conversion.
 */
let metaEventId: string | null = null;
/** This page view's event id (a new one for each page, `next`), shared by the pixel and the server. */
let pageView: string | null = null;
function pageViewId(next = false): string {
  if (next || !pageView) pageView = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return pageView;
}

/**
 * The same page view sent from our server to Meta's Conversions API (/api/meta-event), so it is
 * counted when a browser or network blocks Meta's script. Only with advertising measurement allowed
 * (the pixel is loaded only then), never for private pages. Meta keeps one of the two (same id).
 */
function serverPageView() {
  try {
    if (!storageAllowed || !META_PIXEL_ID || isPrivatePath(window.location.pathname)) return;
    const body = JSON.stringify({ event: "PageView", meta: JSON.stringify({ ...JSON.parse(metaMatchValue() || "{}"), eventId: pageViewId() }) });
    if (!navigator.sendBeacon?.("/api/meta-event", new Blob([body], { type: "application/json" }))) {
      void fetch("/api/meta-event", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
    }
  } catch {
    /* never break the page */
  }
}

function currentMetaEventId(): string {
  metaEventId ??= typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return metaEventId;
}

function cookie(name: string): string | undefined {
  try {
    return document.cookie.split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * What the server may send to Meta with a conversion, as JSON: the event id, Meta's click id
 * cookie (_fbc, or one made from the ad's fbclid as Meta documents) and browser id (_fbp), and the
 * page. Empty without advertising consent, so the server then sends nothing.
 */
export function metaMatchValue(): string {
  if (!storageAllowed || !META_PIXEL_ID) return "";
  const a = getAttribution() ?? attributionFromUrl();
  const fbclid = a?.fbclid && a.fbclid !== "present" ? a.fbclid : null;
  const at = a?.at ? Date.parse(a.at) : NaN;
  const fbc = cookie("_fbc") ?? (fbclid ? `fb.1.${Number.isFinite(at) ? at : Date.now()}.${fbclid}` : undefined);
  return JSON.stringify({ eventId: currentMetaEventId(), fbc, fbp: cookie("_fbp"), url: window.location.href.split("#")[0].slice(0, 500) });
}

/**
 * Conversions, by their UET action name, that also go to Meta as a standard event. The free
 * weekly email sign-up is Meta's "Lead"; a completed Stripe checkout is "StartTrial" or "Purchase".
 * (Early access, "trial_signup", isn't sent to Meta.)
 */
const META_CONVERSIONS: Record<string, MetaEvent> = { subscribe: "Lead", begin_trial: "StartTrial", purchase: "Purchase" };

/**
 * Report a conversion to every ad platform that is loaded and allowed: Microsoft Ads (action and
 * params as for uetEvent) and, for the actions in META_CONVERSIONS, Meta (only `meta`: value and
 * currency, never personal data).
 */
export function adConversion(action: string, params: Record<string, string | number> = {}, meta?: MetaParams) {
  uetEvent(action, params);
  const m = META_CONVERSIONS[action];
  if (m) {
    metaEvent(m, meta, currentMetaEventId());
    metaEventId = null; // the next conversion gets its own id
  }
}

function loadUet(tagId: string, granted: boolean) {
  if (document.getElementById("uet-tag")) return;
  window.uetq = window.uetq || ([] as unknown as NonNullable<Window["uetq"]>);
  window.uetq.push("consent", "default", { ad_storage: granted ? "granted" : "denied" });
  const s = document.createElement("script");
  s.id = "uet-tag";
  s.async = true;
  s.src = "https://bat.bing.com/bat.js";
  s.onload = () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const UET = (window as any).UET;
      const queue = window.uetq;
      // Page views are reported manually (see AdsManager) so private pages are never sent.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const o: any = { ti: tagId, enableAutoSpaTracking: false, q: queue };
      window.uetq = new UET(o);
      window.uetq!.push("pageLoad");
    } catch {
      /* ignore */
    }
  };
  document.head.appendChild(s);
}

type Geo = { consentRequired: boolean };

/**
 * The /api/geo answer, kept for the browser session: a session cookie (no expiry date, so the
 * browser deletes it when it closes) is shared by every tab, where session storage, used before,
 * belongs to one tab, so each new tab asked again. "1": ask before anything optional; "0": don't.
 */
export function geoFromCookie(cookieString: string): Geo | null {
  const v = cookieString.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${GEO_KEY}=`))?.slice(GEO_KEY.length + 1);
  return v === "1" ? { consentRequired: true } : v === "0" ? { consentRequired: false } : null;
}
export function geoCookie(geo: Geo, secure: boolean): string {
  return `${GEO_KEY}=${geo.consentRequired ? "1" : "0"}; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** One question per page load however many parts of the page ask at once (the cookie notice and the checkout's warm-up). */
let geoAsked: Promise<Geo> | null = null;

function fetchGeo(): Promise<Geo> {
  try {
    const cached = geoFromCookie(document.cookie);
    if (cached) return Promise.resolve(cached);
  } catch {
    /* cookies blocked */
  }
  geoAsked ??= (async () => {
    try {
      const res = await fetch("/api/geo", { cache: "no-store" });
      const geo = (await res.json()) as Geo;
      const value = { consentRequired: geo.consentRequired !== false };
      try {
        document.cookie = geoCookie(value, window.location.protocol === "https:");
      } catch {
        /* cookies blocked: asked again on the next page load */
      }
      return value;
    } catch {
      // Not kept: the next page load asks again.
      geoAsked = null;
      return { consentRequired: true };
    }
  })();
  return geoAsked;
}

/**
 * Whether this visitor is where consent is asked before anything optional loads (see
 * src/app/api/geo/route.ts), or unknown (the same /api/geo answer, kept for the browser session, as the cookie choice).
 * Never rejects; true until known or when the check fails.
 */
export function consentRegion(): Promise<boolean> {
  return fetchGeo().then((g) => g.consentRequired).catch(() => true);
}

/** Footer link that reopens the cookie choice. */
export function CookieSettingsLink({ className = "" }: { className?: string }) {
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}>
      Cookie settings / Your privacy choices
    </button>
  );
}

/** The cookie-choice question, naming the ad platforms that are switched on. */
export function consentQuestion(uet: boolean, meta: boolean): string {
  const vendors = [uet ? "Microsoft Advertising (_uetsid, _uetvid, MUID)" : null, meta ? "Meta (_fbp, _fbc)" : null].filter(Boolean);
  if (!vendors.length) {
    return "May we remember which ad or link brought you here (stored on your device for up to 90 days)? It only tells us whether our ads lead to sign-ups.";
  }
  const who = uet && meta ? "Microsoft and Meta also process this data under their own privacy policies" : uet ? "Microsoft also processes this data under its own privacy statement" : "Meta also processes this data under its own privacy policy";
  return `May we use advertising cookies from ${vendors.join(" and ")} and remember which ad brought you here? This tells us whether our ads lead to sign-ups; ${who}. We never send them your email address.`;
}

/** Mount once in the root layout. */
export function AdsManager({ tagId, metaPixelId = null }: { tagId: string | null; metaPixelId?: string | null }) {
  const pathname = usePathname();
  const [panel, setPanel] = useState<null | { consentRequired: boolean; reopened?: boolean }>(null);
  const geoRef = useRef<Geo | null>(null);
  const firstPath = useRef<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  /** The control that reopened the question (the footer's "Cookie settings"): focus goes back to it after the choice. */
  const openerRef = useRef<HTMLElement | null>(null);

  const apply = useCallback(
    (geo: Geo) => {
      const saved = local()?.getItem(CONSENT_KEY) ?? null;
      // Global Privacy Control counts as an opt-out where consent isn't required up front.
      const gpc = typeof navigator !== "undefined" && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
      const granted = geo.consentRequired || gpc ? saved === "granted" : saved !== "denied";
      storageAllowed = granted;
      window.dispatchEvent(new Event(CONSENT_EVENT));
      captureAttribution();
      if (granted && !isPrivatePath(window.location.pathname)) {
        if (tagId) loadUet(tagId, true);
        if (metaPixelId && loadMetaPixel(pixelEnv(), metaPixelId, pageViewId(), afterPageIsIdle)) serverPageView();
      }
      return { saved, granted };
    },
    [tagId, metaPixelId],
  );

  // First visit: find out whether consent is needed, then act on it.
  useEffect(() => {
    let cancelled = false;
    if (attributionFromUrl() && !memoryAttribution) memoryAttribution = attributionFromUrl();
    fetchGeo().then((geo) => {
      if (cancelled) return;
      geoRef.current = geo;
      const { saved } = apply(geo);
      if ((tagId || metaPixelId) && geo.consentRequired && !saved && !isPrivatePath(window.location.pathname)) setPanel({ consentRequired: true });
    });
    const open = () => {
      openerRef.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      setPanel({ consentRequired: geoRef.current?.consentRequired ?? true, reopened: true });
    };
    window.addEventListener(OPEN_EVENT, open);
    return () => {
      cancelled = true;
      window.removeEventListener(OPEN_EVENT, open);
    };
  }, [apply, tagId, metaPixelId]);

  // In-site navigation: report page views manually, never for private pages.
  useEffect(() => {
    if (firstPath.current === null) {
      firstPath.current = pathname;
      return;
    }
    if (!storageAllowed || isPrivatePath(pathname)) return;
    try {
      if (document.getElementById("uet-tag")) window.uetq?.push("event", "page_view", { page_path: pathname });
    } catch {
      /* ignore */
    }
    // The pixel reported the page it loaded on itself; this is each later in-site page.
    if (metaPixelLoaded(pixelEnv())) {
      metaEvent("PageView", undefined, pageViewId(true));
      serverPageView();
    }
  }, [pathname]);

  if (!panel) return null;
  const choose = (value: "granted" | "denied") => {
    // Reopened from the footer: focus returns to "Cookie settings". On a first visit the question sits first in the
    // page's tab order (the root layout puts it right after "Skip to content"), so the next Tab goes on to the header.
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener?.isConnected) requestAnimationFrame(() => opener.focus());
    try {
      local()?.setItem(CONSENT_KEY, value);
    } catch {
      /* ignore */
    }
    if (value === "denied") {
      storageAllowed = false;
      window.uetq?.push("consent", "update", { ad_storage: "denied" });
      // A Meta Pixel already loaded on this page sends nothing more.
      metaConsent(pixelEnv(), false);
      // Whatever the tags (or we) already stored during this visit goes too: UET's and Meta's
      // cookies and storage entries, and the remembered campaign (gch_attr).
      clearAdStorage({ doc: document, hostname: window.location.hostname, stores: [local(), session()] });
      window.dispatchEvent(new Event(CONSENT_EVENT));
    } else {
      storageAllowed = true;
      persistAttribution();
      window.dispatchEvent(new Event(CONSENT_EVENT));
      if (tagId && !isPrivatePath(window.location.pathname)) {
        if (document.getElementById("uet-tag")) window.uetq?.push("consent", "update", { ad_storage: "granted" });
        else loadUet(tagId, true);
      }
      if (metaPixelId && !isPrivatePath(window.location.pathname)) {
        if (metaPixelLoaded(pixelEnv())) metaConsent(pixelEnv(), true);
        else if (loadMetaPixel(pixelEnv(), metaPixelId, pageViewId(), afterPageIsIdle)) serverPageView();
      }
    }
    setPanel(null);
  };
  return (
    <ConsentPanel panelRef={panelRef} focusOnOpen={Boolean(panel.reopened)}>
      <p id="consent-question" className="text-sm leading-relaxed text-ink">
        {consentQuestion(Boolean(tagId), Boolean(metaPixelId))}{" "}
        <Link href="/privacy#cookies" className="text-accent underline">Details</Link>
      </p>
      {/* Both choices look the same, so neither is pushed. */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button onClick={() => choose("granted")} className="btn btn-quiet sm:min-h-9">Allow</button>
        <button onClick={() => choose("denied")} className="btn btn-quiet sm:min-h-9">No thanks</button>
      </div>
    </ConsentPanel>
  );
}

/**
 * The cookie question's box, fixed to the bottom of the screen. While it is open the page keeps its height
 * free at the bottom (--consent-h, read by scroll-padding-bottom in globals.css), so a link or field reached
 * with Tab is scrolled into view above the box instead of behind it. Reopened from the footer, it takes the
 * focus (the visitor asked for it); on a first visit it doesn't, so a screen reader isn't pulled away from the page.
 */
function ConsentPanel({ panelRef, focusOnOpen, children }: { panelRef: React.RefObject<HTMLDivElement | null>; focusOnOpen: boolean; children: React.ReactNode }) {
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--consent-h", `${Math.ceil(el.getBoundingClientRect().height) + 12}px`);
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    ro?.observe(el);
    if (focusOnOpen) el.querySelector<HTMLElement>("button")?.focus();
    return () => {
      ro?.disconnect();
      root.style.removeProperty("--consent-h");
    };
  }, [panelRef, focusOnOpen]);
  return (
    <div ref={panelRef} role="dialog" aria-label="Cookie settings" aria-describedby="consent-question" className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-xl rounded-xl border border-rule bg-paper p-4 shadow-lg sm:inset-x-auto sm:right-4">
      {children}
    </div>
  );
}

/** Hidden form field carrying the visitor's campaign attribution to the server. */
export function AttributionField() {
  const [value, setValue] = useState("");
  useEffect(() => {
    // Recomputed when the consent choice becomes known or changes, so a click id is only sent when allowed.
    const update = () => {
      const a = withoutClickId(getAttribution() ?? attributionFromUrl());
      setValue(a ? JSON.stringify(a) : "");
    };
    const t = setTimeout(update, 0);
    window.addEventListener(CONSENT_EVENT, update);
    return () => {
      clearTimeout(t);
      window.removeEventListener(CONSENT_EVENT, update);
    };
  }, []);
  const [meta, setMeta] = useState("");
  useEffect(() => {
    const update = () => setMeta(metaMatchValue());
    const t = setTimeout(update, 0);
    window.addEventListener(CONSENT_EVENT, update);
    return () => {
      clearTimeout(t);
      window.removeEventListener(CONSENT_EVENT, update);
    };
  }, []);
  return (
    <>
      <input type="hidden" name="attribution" value={value} />
      {/* Conversions API match data (only with advertising consent): src/lib/meta-capi.ts */}
      <input type="hidden" name="meta" value={meta} />
    </>
  );
}
