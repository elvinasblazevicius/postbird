import type { Metadata } from "next";
import Link from "next/link";
import { sharedTitle, shareMetadata } from "@/lib/share-metadata";
import { GuideLayout } from "@/components/guide-layout";

const PATH = "/guides/un-cover-letter";
const TITLE = "How to write a UN cover letter and motivation statement";
const DESCRIPTION =
  "UN cover letter and Inspira motivation statement: how long it should be, what to include and how to structure it around the job opening, plus language, AI tools and a checklist before you submit.";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: PATH },
  ...shareMetadata(sharedTitle(TITLE), DESCRIPTION),
};

const INSPIRA_GUIDE = "https://careers.un.org/media/how-to-apply/files-1722427783020.pdf";
const UNICEF_APPLY = "https://www.unicef.org/careers/get-prepared-apply";

/** What some UN organizations call the letter, and what their own pages say about it. */
const NAMES: { org: string; name: string; note: string }[] = [
  { org: "UN Secretariat (Inspira)", name: "Motivation statement", note: "A step of the online application: explain what motivates you to apply and add relevant details that aren't already in the application." },
  { org: "UNICEF", name: "Cover letter", note: "Normally no longer than one page, with a two- to three-paragraph overview of why you suit the position." },
  { org: "UNHCR", name: "Letter of interest", note: "Tailored to the job description; applications must be submitted in English." },
  { org: "UNDP JPO Service Centre", name: "Cover letter", note: "A separate letter for each position, in the language shown beside the vacancy." },
  { org: "WHO", name: "Cover letter", note: "Optional: you may include one describing your motivation for applying." },
];

function ShortAnswer() {
  return (
    <div className="rounded-xl border-2 border-brand bg-paper p-5">
      <h2 className="h2-sub">The short answer</h2>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[0.95rem]">
        <li>Keep it to one page or less. UNICEF asks for a letter that normally doesn&apos;t exceed one page.</li>
        <li>Write a new letter for each job opening, built around the requirements and competencies that opening lists.</li>
        <li>Say why this organization and this job, then prove you fit with two or three specific examples and their results.</li>
        <li>Add what the application form doesn&apos;t show; don&apos;t repeat your work history line by line.</li>
        <li>Write in the language the vacancy asks for, check every name and job title, and proofread before you submit.</li>
      </ul>
    </div>
  );
}

function NameTable() {
  return (
    <dl className="space-y-3">
      {NAMES.map((n) => (
        <div key={n.org} className="rounded-xl border border-rule bg-paper p-4">
          <dt className="font-semibold">
            {n.org}: <span className="font-normal">{n.name}</span>
          </dt>
          <dd className="mt-1 text-[0.95rem] text-tint-ink">{n.note}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function UnCoverLetterGuide() {
  return (
    <GuideLayout
      path={PATH}
      title="How to write a UN cover letter and motivation statement"
      crumb="UN cover letters"
      description={DESCRIPTION}
      intro="Most UN applications ask for a short letter or statement on top of your work history. It goes by different names, but its job is the same everywhere: to show, quickly, why you fit this particular post. This guide explains what UN organizations ask for and how to write one that a hiring manager reads to the end."
      checked={{ label: "28 December 2026", iso: "2026-12-28" }}
      before={<ShortAnswer />}
      sections={[
        {
          id: "names",
          title: "Cover letter, motivation statement or letter of interest",
          body: (
            <>
              <p>
                UN organizations don&apos;t use one name for it. The UN Secretariat&apos;s application system, Inspira, has a motivation
                statement step; UNHCR asks for a letter of interest; UNICEF, UNDP and WHO talk about a cover letter. Some systems give you a box to
                type or paste into, others let you upload a document. The advice below applies to all of them.
              </p>
              <NameTable />
              <p>
                Whatever the name, read the instructions on the application form itself. If it asks a specific question (&ldquo;Explain what
                motivates you to apply for the position&rdquo;, in Inspira&apos;s words), answer that question.
              </p>
            </>
          ),
        },
        {
          id: "who-reads",
          title: "Who reads it, and when",
          body: (
            <>
              <p>
                It helps to know where the letter sits in the process. At the UN Secretariat, Inspira first screens applications automatically
                against rules such as academic qualifications and length of work experience, and some applications are also reviewed manually.
                The hiring manager then shortlists applicants against the criteria in the job opening. Other organizations work in a similar
                way: UNDP, for example, uses job-related pre-screening questions to check minimum requirements.
              </p>
              <p>Two things follow from this:</p>
              <ul>
                <li>
                  <strong>A letter can&apos;t make up for a missing requirement.</strong> If the opening asks for a degree, a number of years of
                  experience or a language you don&apos;t have, a good letter won&apos;t get you past the screening.
                </li>
                <li>
                  <strong>It is read by someone comparing you with the job opening.</strong> Inspira&apos;s guide notes that desirable criteria are
                  not mandatory, but some or all of them may be needed to be shortlisted. The letter is where you show you have them.
                </li>
              </ul>
              <p>
                Before you write anything, go through the opening line by line. <Link href="/guides/how-to-read-a-un-vacancy">How to read a UN
                vacancy</Link> explains each part, including the difference between required and desirable criteria.
              </p>
            </>
          ),
        },
        {
          id: "length",
          title: "How long it should be",
          body: (
            <>
              <p>
                One page is the ceiling. UNICEF&apos;s advice to applicants is that a cover letter should be succinct and normally not exceed one
                page, with a two- to three-paragraph overview of why you are suitable for the position. A motivation statement typed into a form
                should be shorter still: Inspira&apos;s guide asks you to explain briefly what motivated you to apply.
              </p>
              <p>
                In practice that means three or four short paragraphs, with the case for your fit in two or three of them. If yours runs longer, the usual cause is repeating your work history.
                Cut that first: the panel already has it in your profile or CV.
              </p>
            </>
          ),
        },
        {
          id: "structure",
          title: "A structure that works",
          body: (
            <>
              <p>
                A UNIDO presentation for applicants at an Inter-Agency Career Week splits the letter into three parts: an
                introduction, an argument and a closing. Filled in, that looks like this:
              </p>
              <ol className="list-decimal space-y-1.5 pl-5">
                <li>
                  <strong>Opening (two or three sentences).</strong> The job title and job opening number, and in one sentence why this role at
                  this organization. Make it specific to the mandate: a sentence that would fit any agency tells the reader nothing.
                </li>
                <li>
                  <strong>Your fit (one or two paragraphs).</strong> Take the two or three requirements that matter most in the opening and give
                  a short, concrete example for each: what you did, and what came of it. UNICEF suggests including your academic qualifications,
                  how long you have worked in the field, and your knowledge of relevant UN languages (and a local language, if it&apos;s relevant).
                </li>
                <li>
                  <strong>What you would bring (a few sentences).</strong> Connect your experience to the duties in the opening: what you could
                  start doing in the first months.
                </li>
                <li>
                  <strong>Closing (one or two sentences).</strong> UNICEF advises finishing with a strong expression of your enthusiasm and
                  motivation for applying. UNIDO&apos;s slides add that the closing should reiterate your interest and fit, adding something new
                  about your application rather than repeating the opening.
                </li>
              </ol>
              <p>
                Here is the shape of a fit paragraph for an invented monitoring and evaluation post that asks for experience with household
                surveys. It is an illustration, not a template to copy:
              </p>
              <blockquote className="rounded-xl border-l-4 border-brand bg-mist p-4 text-[0.95rem]">
                <p>
                  &ldquo;The job opening asks for experience designing household surveys in humanitarian settings. In my current role I led the
                  design of a food security survey covering four districts, trained the enumerators, and set up the data checks we ran each
                  evening. The results were used to adjust the targeting of the next distribution round. I would bring the same approach to the
                  country office&apos;s baseline survey planned for next year.&rdquo;
                </p>
              </blockquote>
              <p>
                Notice what it does: it quotes a requirement, says what the writer personally did, and ends with a result and a link to the job.
                It is the written version of the situation, action and result structure that UN panels look for in{" "}
                <Link href="/guides/un-competency-based-interview">competency-based interviews</Link>, and if you are shortlisted, the examples you
                choose here may well come up again.
              </p>
            </>
          ),
        },
        {
          id: "motivation",
          title: "Writing about motivation without clichés",
          body: (
            <>
              <p>
                UN organizations do want to know why you are applying. WFP&apos;s own tips for applicants ask: &ldquo;Does your cover letter show
                that you share our values?&rdquo; UNIDO&apos;s slides talk about showing your commitment to the organization&apos;s mandate.
              </p>
              <p>
                The trouble is that most motivation sentences are interchangeable: &ldquo;I have always been passionate about making a
                difference&rdquo; could open a letter to any organization on earth. Motivation is more convincing when it rests on something you
                have done:
              </p>
              <ul>
                <li>Name the part of the organization&apos;s work that the job serves, and why it matters to you.</li>
                <li>Point to a moment in your work that brought you to it: a project, a field posting, a problem you want to keep working on.</li>
                <li>Show you know the context: the country, the programme, or a recent report from the office you are applying to.</li>
              </ul>
              <p>
                Keep it to a few sentences. The rest of the letter, showing that you can do the job, carries more weight.
              </p>
            </>
          ),
        },
        {
          id: "tailor",
          title: "One letter for each job opening",
          body: (
            <>
              <p>
                The official advice is consistent on this. The UNDP JPO Service Centre asks applicants to write a
                separate, relevant cover letter for each position. UNHCR asks you to tailor your letter of interest to the job description. WHO
                notes that each application can be customized separately. Inspira lets you copy an earlier application as a starting point, but
                you then update what carries over to fit the new job opening.
              </p>
              <p>
                Reusing a good paragraph is fine. Reusing a whole letter is risky: an easy giveaway is the wrong organization, job title or
                duty station left in from the last application. Check every name before you submit.
              </p>
            </>
          ),
        },
        {
          id: "language",
          title: "Which language to write in",
          body: (
            <>
              <p>
                Follow the vacancy. UNHCR states that applications must be submitted in English. The UNDP JPO Service Centre says to write in the
                language shown beside the vacancy, the language of the duty station. Every opening also says which languages are required and which
                are desirable.
              </p>
              <p>
                If the post asks for a second language you speak well, the letter is a natural place to show it. State your level honestly:
                UNDP, for example, says its written tests may assess language skills.
              </p>
            </>
          ),
        },
        {
          id: "ai",
          title: "Using AI tools",
          body: (
            <>
              <p>
                Some UN organizations now say what applicants may and may not do with AI. UNDP&apos;s guidance for candidates says you can use AI
                to proofread, structure or improve the clarity of your application, and to analyse a job description. It also says not to use AI
                to fabricate or exaggerate experience or qualifications, and not to paste generic AI answers that don&apos;t reflect your own
                voice and experience. The WTO&apos;s guidelines for candidates, from June 2026, allow AI for preparing a CV and cover letter, but
                state that fabricated references or false credentials lead to disqualification or the withdrawal of a job offer.
              </p>
              <p>
                The practical risk is sameness. A letter that reads like a hundred others gives the panel no reason to shortlist you, and if you
                are shortlisted, you will be asked about the examples in it. Write the examples yourself; use tools, if at all, to tighten them.
              </p>
            </>
          ),
        },
        {
          id: "checklist",
          title: "Before you submit: a checklist",
          body: (
            <ul>
              <li>The organization, job title and job opening number are right.</li>
              <li>Each of the main requirements in the opening is answered by a specific example.</li>
              <li>Nothing in the letter contradicts your profile or CV: dates, titles and years of experience match.</li>
              <li>It is one page or less, and every paragraph earns its place.</li>
              <li>It is in the language the vacancy asks for. UNICEF reminds applicants to check for typos and grammar, and WFP to make sure there are no spelling mistakes.</li>
              <li>You have saved a copy. UNDP&apos;s JPO Service Centre suggests preparing answers in a separate document and pasting them in, which also protects you if the form times out.</li>
              <li>You are submitting before the closing date, in the organization&apos;s time zone. Late applications may not be considered: UNHCR and UNDP both say so.</li>
            </ul>
          ),
        },
        {
          id: "next",
          title: "After the letter",
          body: (
            <>
              <p>
                If you are shortlisted, the next step is usually a written test, an interview or both. Our guide to{" "}
                <Link href="/guides/un-competency-based-interview">UN competency-based interview questions</Link> explains how to prepare, and the
                examples from your letter are a good place to start. For the different ways into the UN system, see{" "}
                <Link href="/guides/how-to-get-a-un-job">how to get a UN job</Link>; if you are early in your career, the{" "}
                <Link href="/guides/un-internships">UN internships guide</Link> and the <Link href="/guides/jpo-programme">JPO programme</Link> are
                worth a look. The <Link href="/guides/un-salaries">UN salary calculator</Link> shows what a Professional post pays.
              </p>
              <p>
                The UN states that it does not charge a fee at any stage of its recruitment process; a request for money is a common sign of a scam.
              </p>
            </>
          ),
        },
      ]}
      vacancies={[
        { label: "UN system vacancies", href: "/un-jobs" },
        { label: "Professional posts (P grades)", href: "/jobs?grade=P" },
        { label: "Entry-level posts (P-1, P-2, NO-A)", href: "/jobs?grade=entry" },
        { label: "Internships", href: "/jobs?type=Internship" },
      ]}
      sources={[
        { label: "inspira Applicant Guide: filling out the application, motivation statement and screening (UN Careers)", href: INSPIRA_GUIDE },
        { label: "UNICEF careers: get prepared, apply", href: UNICEF_APPLY },
        { label: "UNHCR: how to apply", href: "https://www.unhcr.org/get-involved/work-us/careers-unhcr/how-apply" },
        { label: "UNDP JPO Service Centre: application tips", href: "https://www.undp.org/jposc/applications-tips" },
        { label: "UNDP: our recruitment process", href: "https://www.undp.org/careers/our-recruitment-process" },
        { label: "UNDP: using AI responsibly in recruitment and selection", href: "https://www.undp.org/careers/using-ai-responsibly-undp-recruitment-and-selection" },
        { label: "WHO careers: apply for a position", href: "https://www.who.int/careers/apply-for-a-position" },
        { label: "WFP: tips to join the Future International Talent Pool", href: "https://medium.com/world-food-programme-insight/tips-to-increase-your-chances-to-join-the-future-international-talent-pool-fit-pool-at-the-world-9d4b3a34a581" },
        { label: "WTO: recruitment, assessment integrity and AI guidelines (June 2026)", href: "https://www.wto.org/english/thewto_e/vacan_e/recruitment_assessment_integrity__ai_guidelines_wto.pdf" },
        { label: "Apply for jobs at the United Nations: step-by-step guide, with the fraud alert (UN)", href: "https://www.un.org/sites/un2.un.org/files/apply_for_a_job-fact_sheet.pdf" },
        { label: "UNIDO, Inter-Agency Career Week: successfully crafting your Personal History Profile", href: "https://learning.unog.ch/sites/default/files/Day1_Session4_clinic.pdf" },
      ]}
    />
  );
}
