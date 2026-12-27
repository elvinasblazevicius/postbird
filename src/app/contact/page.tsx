import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { siteConfig } from "@/lib/site";
import { ContactForm } from "./contact-form";

export const metadata: Metadata = {
  title: "Contact",
  description: `Quick answers and a form to write to the ${siteConfig.name} team: alerts, signing in, billing, problems or partnerships.`,
};

type Props = { searchParams: Promise<{ from?: string; topic?: string }> };
/** `topic`: what "Write to us" under an answer sets the form to; none where only the employer can help. */
type Answer = { q: string; a: React.ReactNode; topic?: string; write?: string };

const link = "font-medium text-accent underline underline-offset-2";

/**
 * Answers first, the form second: most messages are about something a page here already does (cancel, unsubscribe) or
 * only the employer can help with (applications). "Write to us" under an answer opens the form with its topic, and the
 * form's own button stands below the answers. ?topic= (links elsewhere on the site) shows the form at once.
 * Works without JavaScript.
 */
export default async function ContactPage({ searchParams }: Props) {
  const sp = await searchParams;
  const from = typeof sp.from === "string" && /^\/[^/]/.test(sp.from) ? sp.from.slice(0, 300).toWellFormed() : null;
  const topic = typeof sp.topic === "string" ? sp.topic : undefined;
  const p = siteConfig.premium;
  const write = (t: string) => `/contact?topic=${t}${from ? `&from=${encodeURIComponent(from)}` : ""}#write`;

  const answers: Answer[] = [
    {
      q: "My application, or a question about a vacancy",
      a: (
        <>
          Only the employer can help. {siteConfig.name} is independent: we don&apos;t receive applications and can&apos;t see or change them. Open the vacancy, choose Apply, and use the contact details on the
          employer&apos;s own website.
        </>
      ),
    },
    {
      q: "A vacancy is wrong or already closed",
      a: <>Tell us which one and what&apos;s wrong, and we&apos;ll correct it or take it down.</>,
      topic: "listing",
      write: "Report it",
    },
    {
      q: "My alert email hasn't come",
      a: (
        <>
          Check your spam and promotions folders first. The free email comes on Mondays, and only when something new matches your search; {p.name} alerts come daily or weekly, as you chose. If you never
          clicked the link in our first email, <Link href="/jobs?alert=1#search-alert" className={link}>sign up again</Link> to get a new one.
        </>
      ),
      topic: "alerts",
    },
    {
      q: "I can't sign in",
      a: (
        <>
          There&apos;s no password. On the <Link href="/account/login" className={link}>Sign in page</Link>, enter the address our emails go to, and we send you a new link, which works for 24 hours. Links in alert emails
          don&apos;t sign you in.
        </>
      ),
      topic: "alerts",
    },
    {
      q: "Change or stop my emails",
      a: (
        <>
          Every alert email has two links at the bottom: &ldquo;Unsubscribe&rdquo; stops them at once, and &ldquo;Manage your alerts&rdquo; or &ldquo;Your account&rdquo; changes them. You can also do both on{" "}
          <Link href="/account#alerts" className={link}>your account page</Link>. Unsubscribing doesn&apos;t cancel {p.name}: for that, see the next answer.
        </>
      ),
      topic: "alerts",
    },
    {
      q: `Cancel ${p.name}`,
      a: (
        <>
          On your account page, under <Link href="/account#plan" className={link}>Plan and billing</Link>, open &ldquo;Cancel your plan&rdquo;, choose &ldquo;Cancel plan&rdquo;, then confirm on
          Stripe&apos;s page. You aren&apos;t charged again, and you keep {p.name} until your trial or the time you&apos;ve paid for ends. Extra saved searches are then paused, not deleted.
        </>
      ),
      topic: "billing",
    },
    {
      q: "A payment or a refund",
      a: (
        <>
          We refund any charge in full if you ask within 14 days: <Link href={write("billing")} className={link}>write to us</Link> from the address you paid with. Invoices are under{" "}
          <Link href="/account#plan" className={link}>Plan and billing</Link>. See the <Link href="/refunds" className={link}>refund policy</Link>.
        </>
      ),
    },
    {
      q: "Delete my account",
      a: (
        <>
          At the bottom of <Link href="/account" className={link}>your account page</Link>, under &ldquo;Delete your account&rdquo;. Your address, alerts, saved jobs and CV are deleted at once or, while {p.name} is running, when it ends.
        </>
      ),
      topic: "alerts",
    },
  ];

  return (
    <>
      <PageHeader
        title="Contact us"
        crumbs={[{ href: "/", label: "Home" }, { href: "/contact", label: "Contact" }]}
        intro="Choose what it's about. Most things are sorted in a minute."
      />
      <div className="wrap-text py-10">
        <section aria-labelledby="about-h">
          <h2 id="about-h" className="sr-only">What is it about?</h2>
          <div className="divide-y divide-rule rounded-xl border border-rule bg-paper">
            {answers.map((it) => (
              <details key={it.q} className="group">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 font-medium text-ink hover:bg-mist [&::-webkit-details-marker]:hidden">
                  {it.q}
                  <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-slate transition-transform group-open:rotate-180" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
                </summary>
                <div className="px-5 pb-4 text-ink">
                  <p>{it.a}</p>
                  {it.topic ? (
                    <p className="mt-2 text-[0.95rem]">
                      {it.write ? null : "Still need help? "}
                      <Link href={write(it.topic)} className={link}>{it.write ?? "Write to us"}</Link>
                    </p>
                  ) : null}
                </div>
              </details>
            ))}
          </div>
          <p className="mt-3 text-[0.95rem] text-slate">More answers are on the <Link href="/help" className={link}>Help page</Link>.</p>
        </section>

        <section id="write" className="mt-10 scroll-mt-24" aria-labelledby="write-h">
          <h2 id="write-h" tabIndex={-1} className="h2-sub text-ink outline-none">{topic ? "Write to us" : "Something else?"}</h2>
          <p className="mt-1 mb-5 text-[0.95rem] text-slate">We reply by email, usually within three working days. {p.name} members come first.</p>
          {topic ? <ContactForm topic={topic} page={from} /> : <Link href={write("question")} className="btn btn-primary">Write to us</Link>}
          <p className="mt-6 text-sm text-slate">
            {siteConfig.contactEmail ? (
              <>
                You can also email <a href={`mailto:${siteConfig.contactEmail}`} className="underline underline-offset-2 hover:text-accent">{siteConfig.contactEmail}</a>
                {/* The address is on another domain than the site's: say why, so it doesn't look like a scam. */}
                {siteConfig.contactEmail.endsWith("@nuevanova.com") ? <> (the address is on nuevanova.com because {siteConfig.operator.name} runs {siteConfig.name})</> : null}.{" "}
              </>
            ) : null}
            We use your address only to reply. <Link href="/privacy" className="underline underline-offset-2 hover:text-accent">Privacy policy</Link>
          </p>
        </section>
      </div>
    </>
  );
}
