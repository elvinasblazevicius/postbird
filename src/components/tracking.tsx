"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { adMeasurementAllowed, attributionFromUrl, isPrivatePath, uetEvent, withoutClickId } from "./ads";
import { isOwnerCookie } from "@/lib/owner";

type EventPayload = { type: string; path?: string; jobId?: number; props?: Record<string, unknown> };

/**
 * Events also sent to Microsoft Ads (UET). A click on an email-alert button is only interest, so it
 * goes as "trial_cta_click", which is not set up as a conversion; "begin_trial" (or "purchase", for a
 * plan without a trial) is sent only when a Stripe checkout completes (src/components/checkout-form.tsx).
 */
const UET_EVENTS: Record<string, string> = { apply_click: "apply_click", premium_cta_click: "trial_cta_click" };

/** Current path with only campaign parameters kept (never tokens, emails or search text). */
function safePath(): string {
  try {
    const keep = new URLSearchParams();
    new URLSearchParams(location.search).forEach((v, k) => {
      if (k.startsWith("utm_")) keep.set(k, v);
      // The unique click id only with advertising consent; otherwise just mark that it was there.
      else if (k === "msclkid") keep.set(k, adMeasurementAllowed() ? v : "present");
    });
    const q = keep.toString();
    return location.pathname + (q ? `?${q}` : "");
  } catch {
    return "/";
  }
}

/**
 * Page views, job views and searches count only once the page is actually shown. Facebook's and
 * Instagram's apps load an ad's landing page in the background when the ad appears (so it opens
 * instantly if tapped), and browsers prerender pages: those loads run this code too, and counted
 * every ad impression as a visitor. A page loaded out of sight sends its view when it becomes
 * visible, or never. Clicks always come from a visible page, so they are sent at once.
 */
const PASSIVE: EventPayload["type"][] = ["pageview", "job_view", "search"];
function whenShown(send: () => void) {
  const hidden = () => document.visibilityState !== "visible" || (document as Document & { prerendering?: boolean }).prerendering === true;
  if (!hidden()) return send();
  const check = () => {
    if (hidden()) return;
    document.removeEventListener("visibilitychange", check);
    document.removeEventListener("prerenderingchange", check);
    send();
  };
  document.addEventListener("visibilitychange", check);
  document.addEventListener("prerenderingchange", check);
}

/**
 * Page views, job views and searches also wait until a person uses the page: moves the mouse, touches
 * the screen, turns the mouse wheel, presses a key or clicks. Automated browsers that only load pages (crawlers
 * and scrapers that run the page's code under an ordinary browser name) do none of these, and once
 * counted as hundreds of "visitors" in a day. Scripted scrolling doesn't count, and neither do events a
 * page's own code makes up (isTrusted). Once a person was seen, later pages opened in the site count at
 * once; nothing is stored on the device (a reload waits for the next touch or mouse move).
 */
// "click" too: a screen reader handles keys and gestures itself, and the page often gets only the click.
const PERSON_SIGNALS = ["pointermove", "pointerdown", "touchstart", "wheel", "keydown", "click"] as const;
let personSeen = false;
const waitingForPerson: (() => void)[] = [];
function onPersonSignal(ev: Event) {
  if (!ev.isTrusted) return;
  personSeen = true;
  for (const s of PERSON_SIGNALS) window.removeEventListener(s, onPersonSignal, true);
  for (const f of waitingForPerson.splice(0)) f();
}
function whenPerson(send: () => void) {
  if (personSeen) return send();
  if (waitingForPerson.length === 0) for (const s of PERSON_SIGNALS) window.addEventListener(s, onPersonSignal, { capture: true, passive: true });
  waitingForPerson.push(send);
}

/** Send an analytics event. Cookieless; never blocks navigation; never runs on private pages. */
export function track(e: EventPayload) {
  if (PASSIVE.includes(e.type)) {
    // The page's address now: by the time a person is seen, the site may have moved to another page.
    const now = { ...e, path: e.path ?? safePath() };
    return whenShown(() => whenPerson(() => send(now)));
  }
  send(e);
}

function send(e: EventPayload) {
  // The page the event belongs to (a view waiting for a person keeps its own page's address).
  const path = e.path ?? safePath();
  if (isPrivatePath(path.split("?")[0]) || isPrivatePath(location.pathname)) return;
  // The site owner's browsers (src/lib/owner.ts) send nothing but one note per page load, which marks
  // today's connection as the owner's so the owner's other devices on it aren't counted either.
  if (isOwnerCookie(document.cookie)) return noteOwner();
  if (UET_EVENTS[e.type]) uetEvent(UET_EVENTS[e.type], { event_category: "engagement" });
  try {
    const body = JSON.stringify({ ...e, path, ref: document.referrer ? document.referrer.split("?")[0] : undefined });
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/api/track", new Blob([body], { type: "application/json" }));
    } else {
      void fetch("/api/track", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true });
    }
  } catch {
    /* analytics must never break the page */
  }
}

const OWNER_NOTED_KEY = "pb_owner_noted";
const OWNER_NOTE_EVERY = 30 * 60_000;
/** When this tab last sent the note (a tab can stay open while its network changes). */
let ownerNotedAt = 0;
function noteOwner() {
  if (Date.now() - ownerNotedAt < OWNER_NOTE_EVERY) return;
  ownerNotedAt = Date.now();
  try {
    // An older, unsigned marker ("1") is ignored by the server, so nothing is sent until the admin page renews it.
    if (!/(?:^|;\s*)pb_owner=1\./.test(document.cookie)) return;
    // At most every 30 minutes per browser: often enough to pick up a new Wi-Fi or mobile network the same day
    // (the browser can't tell when its network changes), rarely enough to cost next to nothing.
    try {
      const last = Number(localStorage.getItem(OWNER_NOTED_KEY));
      // A time in the future (a clock that was ahead) counts as stale.
      if (Number.isFinite(last) && last <= Date.now() && Date.now() - last < OWNER_NOTE_EVERY) return;
      localStorage.setItem(OWNER_NOTED_KEY, String(Date.now()));
    } catch {
      /* no storage: send it once per page load */
    }
    navigator.sendBeacon?.("/api/track", new Blob([JSON.stringify({ type: "owner" })], { type: "application/json" }));
  } catch {
    /* analytics must never break the page */
  }
}

/**
 * Whether this browser visited before today: on the first visit the browser keeps the date (no
 * identifier) in local storage for 13 months at most, never extended, and page views then say
 * "returning". Undefined when storage is unavailable or the visitor turned it off on the privacy
 * page ("off"; SeenMarkChoice). Described in the privacy policy.
 */
export const SEEN_KEY = "pb_seen";
const SEEN_MAX_DAYS = 395;
function visitedBefore(): boolean | undefined {
  try {
    const store = window.localStorage;
    const first = store.getItem(SEEN_KEY);
    if (first === "off") return undefined;
    const today = new Date().toISOString().slice(0, 10);
    if (first && /^\d{4}-\d{2}-\d{2}$/.test(first) && (Date.parse(today) - Date.parse(first)) / 86_400_000 < SEEN_MAX_DAYS) return first < today;
    store.setItem(SEEN_KEY, today);
    return false;
  } catch {
    return undefined;
  }
}

export function PageviewTracker() {
  const pathname = usePathname();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!pathname || isPrivatePath(pathname) || last.current === pathname) return;
    last.current = pathname;
    const campaign = withoutClickId(attributionFromUrl());
    const returning = isOwnerCookie(document.cookie) ? undefined : visitedBefore();
    const props = { ...(campaign ? { campaign } : {}), ...(returning !== undefined ? { returning } : {}) };
    track({ type: "pageview", props: Object.keys(props).length ? props : undefined });
  }, [pathname]);
  return null;
}

/** Fires one event when the component mounts (job views, searches). */
export function TrackOnMount({ event }: { event: EventPayload }) {
  const sent = useRef(false);
  const key = JSON.stringify(event);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    track(JSON.parse(key));
  }, [key]);
  return null;
}

/** The official application link; records the click, then opens the employer's page. */
/** `source`: where the click came from ("card" in a list), so Apply clicks that skip the job page can be counted. */
export function ApplyLink({ href, jobId, className, source, children }: { href: string; jobId: number; className?: string; source?: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="nofollow noopener noreferrer"
      className={className}
      onClick={() => track({ type: "apply_click", jobId, props: source ? { source } : undefined })}
    >
      {children}
    </a>
  );
}

/** A link that records a named click (used for the Premium trial button). */
export function TrackedLink({ href, event, source, className, target, rel, children }: { href: string; event: string; source?: string; className?: string; target?: string; rel?: string; children: React.ReactNode }) {
  return (
    <a href={href} className={className} target={target} rel={rel} onClick={() => track({ type: event, props: source ? { source } : undefined })}>
      {children}
    </a>
  );
}
