import type { Metadata } from "next";
import Link from "next/link";
import { sharedTitle, shareMetadata } from "@/lib/share-metadata";
import { GuideLayout } from "@/components/guide-layout";

const PATH = "/guides/un-competency-based-interview";
const TITLE = "UN competency-based interview questions and how to answer them";
const DESCRIPTION =
  "How UN competency-based interviews work: the panel, how long they last, the questions asked for each competency, how to answer with the STAR structure, questions about mistakes, pre-recorded video interviews and what happens after.";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: PATH },
  ...shareMetadata(sharedTitle(TITLE), DESCRIPTION),
};

const INSPIRA_GUIDE = "https://careers.un.org/media/how-to-apply/files-1722427783020.pdf";
const OHRM_GUIDE = "https://hr.un.org/sites/hr.un.org/files/Interview%20Guide%20-%20sample%20questions(English)_0.pdf";
const WIPO_CBI = "https://www.wipo.int/web/working-at-wipo/competency-based-interviews";

/**
 * Sample questions from the UN Secretariat's own Competency-based Interviewing Guide (OHRM), quoted as
 * written there, under the competency they test.
 */
const QUESTIONS: { competency: string; questions: string[] }[] = [
  { competency: "Communication", questions: ["How would other people describe your communication skills?", "Tell me about a time when it was important to involve someone in a conversation."] },
  { competency: "Teamwork", questions: ["Tell me about the last time you worked as part of a team.", "Describe an occasion when you had difficulties working with a team."] },
  { competency: "Planning and organizing", questions: ["Tell me how you personally organize yourself when you have a lot of work.", "Give me an example of when you had to work to an important deadline."] },
  { competency: "Accountability", questions: ["Describe a time when you did not meet your usual standards of work.", "Describe a time when you failed to complete a task on time."] },
  { competency: "Client orientation", questions: ["Give me an example of when you have put a client first.", "Describe a time when you were unable to help out a client as much as they wanted."] },
  { competency: "Creativity", questions: ["Tell me about a time when you came up with a new idea at work.", "In what situations are you least creative?"] },
  { competency: "Commitment to continuous learning", questions: ["How do you keep up with advances in your field?", "Describe an occasion when you felt that your level of technical knowledge was insufficient."] },
  { competency: "Technological awareness", questions: ["How do you keep up with advances in technology?", "Give me an example of when technology breakdown had an impact on your delivery."] },
  { competency: "Professionalism", questions: ["Give me an example of when you have experienced a setback.", "Give me an example of when you have set yourself an ambitious target."] },
];

function ShortAnswer() {
  return (
    <div className="rounded-xl border-2 border-brand bg-paper p-5">
      <h2 className="h2-sub">The short answer</h2>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[0.95rem]">
        <li>A competency-based interview asks you for real examples from your past work, one for each competency or behaviour the job opening lists.</li>
        <li>At the UN Secretariat the panel is normally three staff members, including the hiring manager, and the interview typically lasts 30 to 60 minutes.</li>
        <li>Answer each question with one specific example: the situation, what you did, and the result. Say &ldquo;I&rdquo;, not &ldquo;we&rdquo;.</li>
        <li>Expect follow-up questions, and questions about times things went wrong.</li>
        <li>Prepare six to eight strong examples in advance and practise saying them aloud.</li>
      </ul>
    </div>
  );
}

function QuestionList() {
  return (
    <dl className="space-y-4">
      {QUESTIONS.map((q) => (
        <div key={q.competency} className="rounded-xl border border-rule bg-paper p-4">
          <dt className="font-semibold">{q.competency}</dt>
          {q.questions.map((text) => (
            <dd key={text} className="mt-1 text-[0.95rem] text-tint-ink">&ldquo;{text}&rdquo;</dd>
          ))}
        </div>
      ))}
    </dl>
  );
}

export default function UnCompetencyBasedInterviewGuide() {
  return (
    <GuideLayout
      path={PATH}
      title="UN competency-based interview questions and how to answer them"
      crumb="UN competency-based interviews"
      description={DESCRIPTION}
      intro="The UN Secretariat's preferred interview, also used by agencies such as UNICEF and WIPO, is competency-based: the panel asks for examples of what you have actually done, and scores each answer against the competencies in the job opening. This guide explains the format, the questions and how to answer them."
      checked={{ label: "21 December 2026", iso: "2026-12-21" }}
      before={<ShortAnswer />}
      sections={[
        {
          id: "what",
          title: "What a competency-based interview is",
          body: (
            <>
              <p>
                A competency-based interview (often shortened to CBI) is built on a simple idea: how you handled real situations in the past is
                the best evidence of how you will handle them in the job. So instead of &ldquo;What are your strengths?&rdquo;, you are asked
                &ldquo;Tell us about a time when&hellip;&rdquo;, and the panel listens for what you personally did.
              </p>
              <p>
                For the UN Secretariat, the applicant guide to its recruitment system (Inspira) calls the competency-based interview the
                preferred assessment method for job openings, and says its goal is to gather objective evidence of your competencies through
                your past behaviour and performance. Other UN organizations use the same approach: WIPO, for example, calls it standard practice,
                and UNICEF lists it among several interview types it may use, alongside technical, motivational and scenario questions.
              </p>
            </>
          ),
        },
        {
          id: "format",
          title: "How the interview usually runs",
          body: (
            <>
              <p>
                Only a few applicants reach this stage. At the UN Secretariat you are usually invited after the application has been screened
                and sometimes after a written test or another assessment. The careers site lists the possibilities: a written test, a
                pre-recorded video interview, work samples or an assessment centre, with a panel interview as the final step.
              </p>
              <ul>
                <li><strong>The panel.</strong> At the Secretariat it normally consists of three UN staff members, including the hiring manager.</li>
                <li><strong>Length.</strong> The Secretariat&apos;s applicant guide says a competency-based interview typically lasts 30 to 60 minutes. WIPO says its interviews usually have three or four questions and last 45 to 60 minutes.</li>
                <li><strong>Follow-up questions.</strong> After your answer, panel members ask further questions to find out exactly what you did and why. This is normal and doesn&apos;t mean your answer was weak.</li>
                <li><strong>Positive and negative examples.</strong> You may be asked for both: a time something went well, and a time it didn&apos;t.</li>
                <li><strong>Other questions.</strong> Interviews can also include technical questions about the work itself and motivational questions about why you want the job: UNICEF, for example, describes &ldquo;blended&rdquo; interviews that mix them.</li>
              </ul>
              <p>
                Interviews may be held in person, by video or by phone. The UN&apos;s guidance for applicants suggests that, in a video interview,
                you check with the panel whether you have answered their question fully.
              </p>
            </>
          ),
        },
        {
          id: "framework",
          title: "Competencies or values and behaviours: which list to prepare for",
          body: (
            <>
              <p>
                For more than twenty years the UN Secretariat assessed candidates against its &ldquo;Competencies for the Future&rdquo;, launched
                in 1999: competencies such as communication, teamwork, planning and organizing, accountability, client orientation, creativity,
                commitment to continuous learning, technological awareness and professionalism.
              </p>
              <p>
                In October 2024 a new UN Values and Behaviours Framework came into force for the Secretariat (Secretary-General&apos;s bulletin
                ST/SGB/2024/4). It progressively replaces the 1999 competencies and is meant to inform recruitment as well as performance
                management. It has four values and five behaviours:
              </p>
              <ul>
                <li><strong>Values:</strong> inclusion, integrity, humility and humanity.</li>
                <li><strong>Behaviours:</strong> connect and collaborate; analyse and plan; deliver results with positive impact; learn and develop; adapt and innovate.</li>
              </ul>
              <p>
                In practice, prepare for the list in the job opening you applied to: the Secretariat&apos;s applicant guide tells candidates to pay
                attention to the competencies stated there. Other UN organizations may use their own frameworks, and their openings name them. The guide
                also advises you to read the indicators for each competency before the interview, since they describe what the
                panel is looking for. <Link href="/guides/how-to-read-a-un-vacancy">How to read a UN vacancy</Link> explains where this sits in a
                posting.
              </p>
            </>
          ),
        },
        {
          id: "questions",
          title: "Common questions, by competency",
          body: (
            <>
              <p>
                These sample questions come from the UN Secretariat&apos;s own competency-based interviewing guide for panel members. The
                wording in your interview will differ, and the guide advises panels to cover no more than five competencies in one interview, but the pattern holds: a
                request for one real example, followed by questions about it.
              </p>
              <QuestionList />
              <p>
                Notice how many of them ask about difficulty: a team that didn&apos;t work, a deadline you missed, a client you couldn&apos;t
                help. Those are the questions most candidates prepare least for.
              </p>
            </>
          ),
        },
        {
          id: "star",
          title: "How to answer: situation, task, action, result",
          body: (
            <>
              <p>
                The structure UN organizations recommend is usually called STAR. WIPO describes it like this:
              </p>
              <ul>
                <li><strong>Situation:</strong> the context in which you faced the task or challenge.</li>
                <li><strong>Task:</strong> what the task or challenge actually was.</li>
                <li><strong>Action:</strong> the specific actions you took.</li>
                <li><strong>Result:</strong> what came of them.</li>
              </ul>
              <p>
                Spend most of your time on the action. The situation and task are there so the panel understands the problem; the action is
                what they score. End with a concrete result, and if the result wasn&apos;t good, with what you learned.
              </p>
              <p>A few rules that make the difference:</p>
              <ul>
                <li><strong>Say &ldquo;I&rdquo;, not &ldquo;we&rdquo;.</strong> UN work is teamwork, but the panel can only score what you did. Describe your own part in the team&apos;s result.</li>
                <li><strong>One example per answer.</strong> Don&apos;t generalise (&ldquo;I always&hellip;&rdquo;); tell one story in detail.</li>
                <li><strong>Be specific and quantify when you can.</strong> Numbers, dates and names of tools or partners make an example believable.</li>
                <li><strong>Keep to time.</strong> A UNICEF guide for candidates suggests two to three minutes per answer; WIPO suggests about three to five. Either way, a long scene-setting loses the panel.</li>
              </ul>
              <p>
                Here is the shape of a good answer to &ldquo;Give me an example of when you had to work to an important deadline&rdquo;. It is an
                illustration, not a script:
              </p>
              <blockquote className="rounded-xl border-l-4 border-brand bg-mist p-4 text-[0.95rem]">
                <p>
                  <strong>Situation:</strong> &ldquo;Two weeks before a donor report was due, our programme&apos;s monitoring data from three
                  field offices was incomplete.&rdquo;
                </p>
                <p className="mt-2">
                  <strong>Task:</strong> &ldquo;I was responsible for the data section and had to deliver it to the team lead five days before
                  the deadline.&rdquo;
                </p>
                <p className="mt-2">
                  <strong>Action:</strong> &ldquo;I called each field focal point, agreed a date for the missing figures, and set up a shared
                  tracker so everyone could see what was still open. Where one office couldn&apos;t deliver, I agreed with the team lead to report
                  that indicator as partial and explain why, rather than hold up the report.&rdquo;
                </p>
                <p className="mt-2">
                  <strong>Result:</strong> &ldquo;The section went in on time. Afterwards I proposed a monthly data check so we wouldn&apos;t be
                  caught out again, and the team adopted it.&rdquo;
                </p>
              </blockquote>
            </>
          ),
        },
        {
          id: "mistakes",
          title: "Questions about mistakes and setbacks",
          body: (
            <>
              <p>
                &ldquo;Describe a time when you failed to complete a task on time&rdquo; is a real UN question, and the panel expects a real
                answer. Choose an actual mistake that mattered, not a disguised strength. Then use most of the answer on what you did about it:
                how you told the people affected, how you fixed what you could, and what you now do differently. Accountability is the
                competency being tested, so owning the mistake plainly is the point.
              </p>
              <p>
                Avoid examples that raise questions about integrity, and avoid blaming colleagues. If the failure was shared, describe your part
                in it.
              </p>
            </>
          ),
        },
        {
          id: "prepare",
          title: "How to prepare, step by step",
          body: (
            <ol className="list-decimal space-y-1.5 pl-5">
              <li><strong>Read the job opening again.</strong> List the competencies or behaviours it names, and the main duties.</li>
              <li><strong>Research the office.</strong> The UN&apos;s guidance for applicants suggests reading the department&apos;s reports, work programme and website.</li>
              <li><strong>Build your examples.</strong> A UNICEF guide for candidates suggests identifying six to eight strong examples from your career. Write each one in STAR form, and note which competencies it could answer: one good story often fits two or three.</li>
              <li><strong>Include a failure and a conflict.</strong> Have at least one example of something that went wrong and one of a disagreement you handled.</li>
              <li><strong>Practise aloud.</strong> Ideally with someone who has been through a UN interview. Time yourself, but don&apos;t learn answers word for word: rehearsed answers sound scripted.</li>
              <li><strong>Prepare a short introduction.</strong> UNICEF suggests a one-minute &ldquo;elevator pitch&rdquo; about yourself.</li>
              <li><strong>Prepare questions for the panel.</strong> Two or three, about the work or the team.</li>
              <li><strong>Check your set-up</strong> for a video interview: connection, sound and light.</li>
            </ol>
          ),
        },
        {
          id: "video",
          title: "Pre-recorded video interviews",
          body: (
            <>
              <p>
                Some UN organizations use pre-recorded (asynchronous) video interviews as an earlier step. You see each question on screen
                and record your answer with no one on the other side. A 2026 UN careers session run by UNIDO, WHO and the UN Office at Geneva
                described typical features: one to two minutes to prepare each answer, time-limited responses of around three minutes on average
                (some allow up to five), and structured questions. It noted that some platforms check for signs of outside help, including AI.
              </p>
              <p>
                The same STAR structure works here, but there are no follow-up questions, so your answer has to stand on its own. Use the
                preparation time to pick your example and the result you will end on. A stable connection, a microphone or headset, light from
                the front and a plain background were the set-up points the session recommended.
              </p>
            </>
          ),
        },
        {
          id: "after",
          title: "After the interview",
          body: (
            <>
              <p>
                At the UN Secretariat, selected applicants are told by email and must confirm their interest and availability within five
                business days; otherwise another applicant may be selected. Candidates who were recommended but not chosen can be placed on a
                roster, a pool of pre-approved candidates for later openings at the same level with similar functions. Being on a roster
                doesn&apos;t guarantee a job, and rostered candidates are encouraged to apply for suitable openings as early as possible.
              </p>
              <p>
                The UN states that it does not charge a fee at any stage of its recruitment process; a request for money is a common sign of a scam. See{" "}
                <Link href="/guides/how-to-get-a-un-job">how to get a UN job</Link> for the other routes in, and the{" "}
                <Link href="/guides/un-salaries">UN salary calculator</Link> for what a Professional post pays. If you are early in your career,
                the <Link href="/guides/un-young-professionals-programme">Young Professionals Programme</Link> and the{" "}
                <Link href="/guides/jpo-programme">JPO programme</Link> usually include a competency-based interview too.
              </p>
            </>
          ),
        },
      ]}
      vacancies={[
        { label: "UN system vacancies", href: "/un-jobs" },
        { label: "Professional posts (P grades)", href: "/jobs?grade=P" },
        { label: "Entry-level posts (P-1, P-2, NO-A)", href: "/jobs?grade=entry" },
        { label: "National Officer posts", href: "/jobs?grade=NO" },
      ]}
      sources={[
        { label: "inspira Applicant Guide: assessments, competency-based interviews and rosters (UN Careers)", href: INSPIRA_GUIDE },
        { label: "UN Careers: assessment", href: "https://careers.un.org/assessment" },
        { label: "CBI training for applicants (UN HR portal)", href: "https://hr.un.org/en/node/97" },
        { label: "United Nations Competency-based Interviewing Guide, sample questions (OHRM)", href: OHRM_GUIDE },
        { label: "UN Values and Behaviours Framework (UN HR portal)", href: "https://hr.un.org/page/un-values-and-behaviours-framework-0" },
        { label: "Secretary-General's bulletin ST/SGB/2024/4: United Nations Values and Behaviours Framework", href: "https://digitallibrary.un.org/record/4061882/files/ST_SGB_2024_4-EN.pdf" },
        { label: "WIPO: preparing for a competency-based interview", href: WIPO_CBI },
        { label: "UNICEF careers: get prepared, assessment", href: "https://www.unicef.org/careers/get-prepared-assessment" },
        { label: "How to prepare for UN interviews (UNICEF guide for external candidates, published by Norec)", href: "https://www.norec.no/wp-content/uploads/2026/03/UN_Interview_Preparation_NOREC.pdf" },
        { label: "UNDP JPO Service Centre: competency-based interview guide for interviewees", href: "https://www.undp.org/sites/g/files/zskgke326/files/2022-06/CBI%20Interviewee%20Guide%202022.pdf" },
        { label: "Career Tips Thursday 49: pre-recorded interviews in the UN system (UNOG, UNIDO, WHO, June 2026)", href: "https://learning.unog.ch/sites/default/files/CTT_49_PPT_Pre-Recorded_Interviews.pdf" },
      ]}
    />
  );
}
