import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { SeenMarkChoice } from "@/components/seen-mark-choice";
import { BILLING_LIVE } from "@/lib/billing/live";
import { META_PIXEL_ID } from "@/lib/meta-pixel";
import { siteConfig } from "@/lib/site";

/**
 * Built at deploy without the database, so the header and footer list only the employer types that
 * always have vacancies; rendered again at most hourly after that, with the real counts (employerNav
 * in src/components/site-header.tsx).
 */
export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Privacy",
  description: `What ${siteConfig.name} collects, why, who processes it and your rights.`,
  alternates: { canonical: "/privacy" },
};

const H2 = ({ id, children }: { id?: string; children: React.ReactNode }) => (
  <h2 id={id} className="h2-sub scroll-mt-24 pt-2">{children}</h2>
);

// Keep this page in step with the code: analytics (src/lib/analytics.ts), sign-ups
// (src/lib/subscribers.ts), consent and ads (src/components/ads.tsx, src/lib/meta-pixel.ts).

/** Meta's pixel is described only while it is switched on (NEXT_PUBLIC_META_PIXEL_ID). */
const META = Boolean(META_PIXEL_ID);

/** Where we ask before anything optional is stored (consentRequiredFor in src/app/api/geo/route.ts). */
const ASK_FIRST = "Everywhere except the United States";
/** When the location isn't known, we ask too. */
const ASK_FIRST_UNKNOWN = "and when we can\u2019t tell where you are";

export default function PrivacyPage() {
  const op = siteConfig.operator;
  const mail = siteConfig.contactEmail;
  const mailLink = mail ? <a className="text-accent underline" href={`mailto:${mail}`}>{mail}</a> : <>us</>;
  return (
    <>
      <PageHeader title="Privacy" crumbs={[{ href: "/", label: "Home" }, { href: "/privacy", label: "Privacy" }]} />
      <div className="wrap-text space-y-5 py-12 text-[1.02rem] leading-relaxed text-ink">
        <p className="text-sm text-slate">Last updated 22 December 2026</p>
        <p>
          This page explains what {siteConfig.name} collects, why, who helps us process it and what you can ask us to do with it.
        </p>

        <H2>Who we are</H2>
        <p>
          {siteConfig.name} is run by {op.name}, {op.legalForm}, {op.address}. {op.name} is the data controller. Contact: {mailLink}.
        </p>

        <H2>Browsing the site</H2>
        <p>
          To learn which listings and pages are useful, we count page views, vacancy views, searches, clicks on Apply links, clicks on the email-alert {BILLING_LIVE ? "(free trial)" : "(free trial or early access)"}{" "}
          buttons, clicks on the book link and partner links described below, as well as sign-ups{BILLING_LIVE ? "" : <> and the answer to the optional &quot;which plan would you choose?&quot; question</>}. We don&apos;t set cookies for this. Our own visit counts never store your IP address (our host, Netlify, processes it to serve the site and keeps it briefly in its logs). Each visit is counted with a pseudonymous code made from your IP address and
          browser type, and a second one from your IP address alone, each combined with the date and a secret key, so visits on different days can&apos;t be linked together. The second lets us leave out visits from an internet connection we used ourselves that day, and is deleted after 2 days. Search terms and filters, the page address (without
          personal links), the campaign tags of the link you arrived from and the name of the website that linked to us (only its domain, never the full address)
          are recorded with the count. If you sign up, that day&apos;s pseudonymous code is kept with the sign-up count for up to 13
          months, and linked to your subscription for up to 30 days, only to measure which pages lead to sign-ups. For abuse protection (for example limiting repeated sign-ups) we keep a one-way
          hash of IP addresses for up to 24 hours.
        </p>
        <p>
          <strong>New or returning visitor.</strong> To count how many visitors come back, on your first visit your browser keeps the date of that visit in its
          local storage (<code>pb_seen</code>). Later page views then tell us only &quot;visited before&quot; or &quot;first day&quot;, with the count above.
          The date is not an identifier and is never sent to us, it is used only for these visit counts, and it is kept for 13 months at most from your first
          visit, without being extended. You can turn it off for this browser here:
        </p>
        <SeenMarkChoice />
        <p>
          <strong>Where you are.</strong> We use the country your connection appears to come from (from our host, Netlify) to decide whether
          to ask for cookie consent first, and record that country (only the country, never the town or your IP address) with the visit counts above, to see
          where visitors come from.
        </p>
        <p>
          <strong>What is stored on your device.</strong> {ASK_FIRST} ({ASK_FIRST_UNKNOWN}), before you make a choice we store only <code>pb_seen</code> (the date of your first visit, described above), <code>gch_geo</code> (a session cookie that notes whether we need to ask for consent,
          deleted when you close the browser) and your cookie choice (<code>gch_ads_consent</code>, in local storage) once you make it. In the United States, unless you opt out or
          your browser sends Global Privacy Control, we also store <code>gch_attr</code> in local storage: the campaign tags and Microsoft click id of the ad you came
          from, used for up to 90 days and then deleted. {META ? "Microsoft's and Meta's tags then also set" : "Microsoft's tag then also sets"} the cookies listed below. If you save a vacancy while
          signed in, we keep it with your account (its number, title, employer and link, and the progress you set), so your{" "}
          <a className="text-accent underline" href="/saved">Saved jobs</a> are the same on every device; you can remove any of them there at any time. With {siteConfig.premium.name}, we use them to email you 3 days before one closes, unless you&apos;ve marked it applied.
          Vacancies saved in your browser before saving needed an account move into your account the next time you sign in, and are then removed from the browser.
          Sign-in links we email work for 24 hours (7 days in emails about your plan, such as the welcome email and the trial reminder), and only sign a browser in after you press Continue; we keep only a scrambled copy of each, deleted within two days of expiring (like any address visited, the link also appears in our host&apos;s request logs for their usual retention).
          When you sign in, we set <code>pb_acct</code> (a private key to your account, so this browser stays signed in) and <code>pb_in</code> (a mark that you are signed in), for up to 180 days or until you sign out.
          When you ask for a sign-in link from another page, <code>pb_return</code> remembers that page for up to an hour so you go back to it; if you tapped Save while signed out,
          the vacancy waits in local storage (<code>pb_save_after_signin</code>) and is saved to your account if you sign in within the hour; it is removed at your next sign-in.
        </p>

        <H2 id="cookies">Advertising measurement and cookies</H2>
        <p>
          {META
            ? "We advertise on Microsoft Advertising and on Meta (Facebook and Instagram), and may advertise on other platforms; only Microsoft's and Meta's tags are used on this site."
            : "We advertise on Microsoft Advertising and may advertise on other platforms; only Microsoft's tag is used on this site."}{" "}
          To learn whether ads lead to sign-ups we may:
        </p>
        <ul className="list-disc space-y-1 pl-6">
          <li>record the campaign tags of the ad link you clicked (&quot;utm&quot; tags) with page counts and with any sign-up;</li>
          <li>record Microsoft&apos;s click id (&quot;msclkid&quot;), which identifies one ad click, and remember it on your device for up to 90 days. With your consent the Microsoft click id is kept with our visit counts for up to 90 days, then reduced to &quot;present&quot;. Without your consent we only note that a click id was present, not its value;</li>
          <li>
            load Microsoft&apos;s Universal Event Tracking (UET) tag, which sets the cookies <code>_uetsid</code>, <code>_uetvid</code>, <code>_uetmsclkid</code> and <code>MUID</code>, with matching entries in
            local storage, and sends
            Microsoft these events: the pages you view here (<code>page_view</code>), clicks on Apply (<code>apply_click</code>), clicks on an email-alert button
            (<code>trial_cta_click</code>), {BILLING_LIVE ? "joining the email list" : "joining early access or the email list"} (<code>trial_signup</code>, <code>subscribe</code>) and a completed checkout
            (<code>begin_trial</code> for a free trial, <code>purchase</code> for a plan that starts straight away). Microsoft processes this under its own{" "}
            <a className="text-accent underline" href="https://privacy.microsoft.com/privacystatement" rel="noopener">privacy statement</a>.
          </li>
          {META ? (
            <li>
              load the Meta Pixel from Meta Platforms, which measures visits from our Facebook and Instagram ads and the sign-ups they lead to. It sets the
              cookies <code>_fbp</code> and, when you arrive from a Meta ad link, <code>_fbc</code>, and sends Meta these events: the pages you view here
              (<code>PageView</code>, with the page address as shown in your address bar, which on search results includes the search filters), signing up
              for the free weekly email (<code>Lead</code>) and a completed checkout (<code>StartTrial</code> for a free trial, <code>Purchase</code> with the
              plan&apos;s price for a plan that starts straight away). So that these sign-ups are counted even when a browser blocks Meta&apos;s script, our
              server also reports the same page views and three sign-up events to Meta (its Conversions API), only after you clicked &quot;Allow&quot; (where we ask) and never for private pages such as your account: the event, the page
              address, your IP address and browser type (which Meta uses to match the visit), Meta&apos;s cookie values above, and your email address only as a
              one-way scrambled code (a SHA-256 hash), never in readable form. We never send Meta your name or what you enter in our sign-up forms
              (including the search you choose for alerts); search filters reach Meta only as part of a results page&apos;s address. We have switched off the
              pixel&apos;s automatic detection of buttons and forms. Meta processes this under its own{" "}
              <a className="text-accent underline" href="https://www.facebook.com/privacy/policy/" rel="noopener">privacy policy</a>.
            </li>
          ) : null}
        </ul>
        <p>
          {ASK_FIRST} ({ASK_FIRST_UNKNOWN}), nothing except <code>pb_seen</code>, the <code>gch_geo</code> session cookie and your choice, once you make it, is stored on your device for measurement or advertising, and
          {META ? " neither Microsoft's nor Meta's tag is loaded," : " Microsoft's tag isn't loaded,"} unless you click &quot;Allow&quot;. If you click &quot;No thanks&quot; later, we delete the {META ? "Microsoft and Meta" : "Microsoft"} cookies and storage entries
          listed above that were set on this site, and the remembered campaign tags{META ? ", and tell Meta's pixel to stop sending anything" : ""}. In the United States it runs unless you opt out; we treat a Global Privacy Control signal from your browser as an opt-out. You can change your choice at any time with &quot;Cookie settings / Your privacy choices&quot; at
          the bottom of every page. You can also opt out of personalized Microsoft ads at{" "}
          <a className="text-accent underline" href="https://account.microsoft.com/privacy/ad-settings" rel="noopener">account.microsoft.com/privacy/ad-settings</a> and of
          interest-based ads generally at <a className="text-accent underline" href="https://optout.aboutads.info" rel="noopener">optout.aboutads.info</a>
          {META ? (
            <>
              , and choose how Meta uses your activity for ads in your{" "}
              <a className="text-accent underline" href="https://accountscenter.facebook.com/ad_preferences" rel="noopener">Meta ad preferences</a>
            </>
          ) : null}
          .
        </p>

        <H2 id="us-privacy-choices">Your US privacy choices</H2>
        <p>
          We don&apos;t sell your data. {META ? "Microsoft's and Meta's advertising tags" : "Microsoft's advertising tag"} may count as &quot;sharing&quot; for targeted advertising under some US state
          laws; opt out with &quot;Your privacy choices&quot; at the bottom of every page or with Global Privacy Control.
        </p>

        <H2>{siteConfig.freeWeeklyEmail ? `Weekly email${BILLING_LIVE ? " and daily alerts" : ", daily alerts and early access"}` : BILLING_LIVE ? "Email alerts" : "Email alerts and early access"}</H2>
        <p>
          If you sign up, we store your email address, what you signed up for, the search or vacancy you were looking at,{BILLING_LIVE ? "" : <> any note you type in the optional &quot;Anything else&quot; box,</>} the campaign tags of the ad or link that brought you here (the click id only if allowed, see above), and when you confirmed. We use this only to send the emails you asked
          for and to measure interest in daily alerts. Every alert and weekly email has a one-click unsubscribe link; emails about a running plan have none, because they go while the plan runs. We never sell your address, and share it only with the providers listed below to run the service.
          {mail ? <> If you reply to one of our emails, your reply goes to {mailLink}.</> : null}
        </p>
        {siteConfig.freeWeeklyEmail ? (
          <p>
            <strong>Free weekly email.</strong> For the free weekly email we also store the searches you saved (keywords, organization, location and any other
            filters, or none, and any names you give them), a private link to change it, when you confirmed and when we last emailed you. Nothing is sent until you confirm your address with
            the link we email you. We email you once when you confirm (the past week&apos;s open vacancies for your search, if there are any), then only on Mondays
            (or, if a Monday send fails, later that week), and only when there are new vacancies for your search. If an email to you can&apos;t be
            delivered for good, or is reported as spam, our email provider tells us; we then stop sending alerts and weekly emails to that address and note
            the reason and the date. Emails about a plan that is still running, such as the trial reminder, and links you ask for are still sent.
          </p>
        ) : null}

        {BILLING_LIVE ? (
          <>
            <H2 id="cv">Your CV ({siteConfig.premium.name}, and the free CV check)</H2>
            <p>
              If you add your CV on your account page, we read its text on our own server and keep only the text, never the file. From it we note your highest
              degree, years of experience and languages, shown on your account page. It is never shown to employers or anyone else, and our hosting providers
              below store and process it only for us.
            </p>
            <p>
              <strong>AI matching.</strong> Your CV is matched by AI, only if you agree (a tick box when you add your CV, or a button on your account page): our
              scheduled job sends your CV&apos;s text to Anthropic (United States), whose Claude models compare it with each vacancy&apos;s requirements and write
              the reasons shown with your matches. Before sending, we remove your name, email addresses, phone numbers and web links, and lines labelled
              address, date of birth, ID or passport number, marital status, gender, health or personal details; your nationality stays, because some
              vacancies are open only to nationals. Other details written in your CV, such as a referee&apos;s name, can stay. Anthropic processes it only to
              answer us, under its commercial terms, and doesn&apos;t use it to train its models. We keep what the AI said about each vacancy with your matches.
              You can delete your CV at any time on your account page; {siteConfig.premium.name} members can also turn AI matching off there. Either way your CV
              is no longer matched, and what the AI said is deleted. Please
              leave out of your CV anything matching doesn&apos;t need, such as health details, religion, political views, union membership and photos.
            </p>
            <p>
              You can replace or delete your CV on your account page at any time; deleting it removes the text and every match at once. If your{" "}
              {siteConfig.premium.name} plan ends, we delete it 30 days later.
            </p>
            <p>
              <strong>The free CV check.</strong> Without a plan you can have your CV checked once, on your account page, in the same way and only if you
              agree in the same way: it is compared with open vacancies (those for your saved searches first, then the newest), and you see the three that
              fit best. We email you when the result is ready, and delete your CV and the result 30 days after you added it, unless you start{" "}
              {siteConfig.premium.name} or delete it sooner. We keep the note that you used your check (its date) with your address, so it is offered once;
              it goes when your address is deleted.
            </p>
            <p>
              When you open your account page while your {siteConfig.premium.name} plan is on, your browser stores <code>pb_premium</code> in local storage: a date
              about 5 weeks ahead, nothing else, renewed on each visit and removed when the plan has ended. It only stops the site offering you {siteConfig.premium.name}{" "}
              again on that device, and is never sent to us.
            </p>
          </>
        ) : null}

        <H2>Vacancy texts</H2>
        <p>
          We show the text of open vacancies as their employers publish it, which can include a recruiter&apos;s name or work contact details. We remove the
          stored text of the employer&apos;s page once the vacancy closes; to have something in it removed sooner, write to us.
        </p>

        <H2>Messages, suggestions and shared experiences</H2>
        <p>
          When you send a message from the Contact, &ldquo;Suggest a feature&rdquo; or &ldquo;Share your experience&rdquo; page or the &ldquo;Contact us&rdquo; button, we keep the message, the email
          address you give (required on the Contact page, optional elsewhere) and the page you came from, and forward them to our own inbox, so we can read
          it and, if you asked, reply. The site checks each message for signs of spam (links, sales phrases, words sent before, how long the form was open); one that
          looks like spam is kept apart for us to look at and isn&apos;t forwarded. We delete messages when you ask us to.
        </p>
        <p>
          If you choose a reason when you cancel a plan, we keep that reason and whether it was a free trial or a paid plan, without your email address.
        </p>
        <p>
          An experience you share is shown on the site only if you ticked that we may quote it, and only with the name you chose to show, never your email
          address. We don&apos;t edit the words. To have it taken down, write to us and we remove it.
        </p>

        <H2>Our book link</H2>
        <p>
          Pages about EU institution vacancies show a test-preparation book published by {op.name}, which runs {siteConfig.name}. Its link goes to the book&apos;s
          page on Amazon. To open the Amazon store for your country, we look at the country your connection comes from at the moment you click; we don&apos;t store it.
          Amazon has its own privacy policy. We only count the click, as described above.
        </p>

        <H2>Partner links</H2>
        <p>
          Some vacancy pages and search results show an offer from a partner whose service fits the vacancy, such as travel medical insurance (SafetyWing) or an account for being paid in another currency (Wise). These are
          affiliate links: if you sign up or buy through one, the partner may pay us a commission, at no extra cost to you. The link takes you to the partner&apos;s site,
          which may set its own cookies to record that you came from us and has its own privacy policy. We only count the click, as described above. Premium
          members see no partner offers while signed in.
        </p>
        {BILLING_LIVE ? <H2 id="payments">Payments</H2> : null}
        {BILLING_LIVE ? (
          <p>
            Subscriptions are sold through Stripe&apos;s merchant of record service (&ldquo;Sold through Link&rdquo;). You pay on Stripe&apos;s own checkout page
            (checkout.stripe.com), where Stripe and Link collect your payment details, name, billing address and tax information under their own privacy notices
            (<a className="text-accent underline" href="https://stripe.com/privacy" rel="noopener">Stripe</a>, <a className="text-accent underline" href="https://link.com/privacy" rel="noopener">Link</a>).
            We never see or store your card details. Stripe tells us your email address, plan, subscription status and dates, and its customer and subscription
            IDs, which we use to send your alerts and let you manage your subscription. Link emails you the receipts, invoices and its own reminders
            (a trial start confirmation and a reminder before the trial ends) directly. Your name and billing address stay in our Stripe account and are not copied to
            this site. No Stripe code runs on our pages: the checkout opens on Stripe&apos;s site. While you go there and back, a cookie on this site (<code>pb_checkout</code>,
            two hours, sent only to our checkout pages) remembers which checkout is yours, so the page you come back to can show its result.
          </p>
        ) : null}

        <H2>Who processes data for us</H2>
        <ul className="list-disc space-y-1 pl-6">
          <li>Netlify (United States): hosts the website.</li>
          <li>Supabase (servers in the United States): stores the database.</li>
          <li>Resend (United States): sends our emails.</li>
          {mail ? <li>Our email hosting provider: receives and stores the messages you send to {mailLink}.</li> : null}
          <li>GitHub (United States): runs our scheduled jobs, including sending alert emails and matching CVs to vacancies.</li>
          {BILLING_LIVE ? <li>Anthropic (United States): AI matching of CVs to vacancies, only for subscribers who agree to it, with contact details removed.</li> : null}
          <li>Microsoft (United States): advertising measurement, only as described above.</li>
          {META ? <li>Meta Platforms (Ireland and United States): advertising measurement for our Facebook and Instagram ads, only as described above.</li> : null}
          {BILLING_LIVE ? <li>Stripe, Inc. and its affiliates, including Link: sell subscriptions as merchant of record (&ldquo;Sold through Link&rdquo;) and process payments.</li> : null}
        </ul>
        <p>
          Some of these providers are outside your country. Where the law requires it, transfers rely on the providers&apos; standard contractual clauses or equivalent safeguards.
        </p>

        <H2>Legal bases</H2>
        <p>
          Email sign-ups and advertising cookies: your consent, which you can withdraw at any time. Pseudonymous visit counting (including the visited-before mark) and abuse protection: our legitimate interest in
          running a useful and secure site. Paid alerts and CV matching: performing our contract with you, and keeping records the law requires. AI matching: your explicit consent, which you can withdraw at any time on your account page. One-trial records and
          unfinished-checkout data: our legitimate interest in preventing abuse of the free trial.
        </p>

        <H2 id="retention">How long we keep it</H2>
        <ul className="list-disc space-y-1 pl-6">
          <li>Your account: until you delete it on your account page (see <a className="text-accent underline" href="#delete">Your rights</a>), or as below.</li>
          <li>Pseudonymous visit counts: 13 months.</li>
          <li>Sign-ups that are never confirmed: deleted 30 days after the last confirmation email, with the search you chose.</li>
          <li>Unsubscribed addresses: deleted 30 days after you unsubscribe, with your searches, unless you still have a paid plan.</li>
          {siteConfig.freeWeeklyEmail ? <li>Free weekly email: kept while you are subscribed; unsubscribing starts the 30 days above.</li> : null}
          {BILLING_LIVE ? (
            <li>
              Canceled subscriptions: your address, searches and settings are deleted 30 days after the plan ends
              {siteConfig.freeWeeklyEmail ? ", unless you have also signed up for the free weekly email and are still subscribed to it (then we keep your address and searches for that email)" : ""}.
            </li>
          ) : null}
          {BILLING_LIVE ? <li>Your CV and its matches: until you delete them, and at most 30 days after your {siteConfig.premium.name} plan ends, or, after a free CV check, 30 days after you added it.</li> : null}
          {BILLING_LIVE ? (
            <li>Which vacancies your alerts listed (so none is sent to you twice): 120 days, or longer while the vacancy is still open, or until your address is deleted.</li>
          ) : null}
          <li>
            {BILLING_LIVE
              ? "Early-access list (only people who joined before daily alerts opened): we email you once to say alerts are open, and delete your address 30 days later unless you start a trial."
              : "Early-access list: until paid alerts launch; if we decide not to launch, we tell you and delete the list within 30 days."}
          </li>
          {BILLING_LIVE ? (
            <li>
              Subscription records: we keep none beyond the 30 days above, except counts of plans that start, are first paid for or end: the plan, whether it
              was paid and a one-way code made from Stripe&apos;s subscription number with a secret key (never your address), kept 13 months with the visit
              counts. Stripe keeps payment and tax records as merchant of record. (We keep the ids of Stripe&apos;s notifications, with no personal data, for a
              year, only to ignore repeats.)
            </li>
          ) : null}
          {BILLING_LIVE ? (
            <li>Record that you agreed to automatic renewal: kept with your subscription records for as long as we keep them.</li>
          ) : null}
          {BILLING_LIVE ? (
            <li>
              If you start a checkout and don&apos;t finish it, we keep the address and search you entered for 30 days, then delete them. We don&apos;t email you about it.
            </li>
          ) : null}
          {BILLING_LIVE ? <li>Addresses that had a plan (a free trial, a paid plan or one we gave): a one-way code (not the address), kept 24 months, only to apply the one-trial rule.</li> : null}
        </ul>

        <H2>Applications</H2>
        <p>We don&apos;t receive job applications. When you apply, you do so on the employer&apos;s website under its own privacy policy.</p>

        <H2>Your rights</H2>
        <p>
          You can ask to see, correct, export or delete your data, object to its use, or withdraw consent, by emailing {mailLink}. We reply within 30 days. If you are in the
          EEA, the UK or Switzerland you can also complain to your data protection authority.
        </p>
        <p id="delete">
          You can also delete your account yourself, at the bottom of your account page. It deletes at once your address, your alerts and their names, your saved jobs and
          the progress you noted on them, your CV and its matches, and your settings.{BILLING_LIVE ? <> While a paid plan is still running, the account can&apos;t be deleted at once: you can choose to have the plan canceled so it doesn&apos;t renew and the account deleted when the plan ends (within a day of its end). A free plan we gave you ends with the account.</> : null}{" "}
          Messages you sent us are kept without your address or the name on a published quote (to have them deleted too, write to us){BILLING_LIVE ? <>, Stripe and Link keep their payment records, and if you had a plan we keep the one-way code described above for 24 months</> : null}.
          Visit counts aren&apos;t linked to your account, so they stay. Copies of your address in our email provider&apos;s sending records and in our own
          notification emails aren&apos;t reached by this button: write to us and we delete them too.
        </p>

        <H2>Age</H2>
        <p>
          {siteConfig.name} is meant for adults looking for work. You must be at least 16 to sign up for our emails, and at least 18 to buy a subscription
          (see the <a className="text-accent underline" href="/terms#age">terms</a>). We don&apos;t knowingly collect data from anyone younger.
        </p>
      </div>
    </>
  );
}
