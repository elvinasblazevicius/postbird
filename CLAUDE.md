# Working on 193 Flags

- Deploys cost Netlify credits (about 15 per production deploy; the Personal plan has 1,000 a month).
  Commit with "[skip netlify]" in the message, and deploy at most once a week, in one batch, after
  the owner's yes: an empty commit without "[skip netlify]", then check the live site.
- Images (logos, icons, illustrations, mockups): make them with ChatGPT, not hand-written code,
  unless the shape is very simple. A chosen logo is then redrawn as SVG for the site.
- Audit every change the owner asks for before it is deployed. Independent auditors (separate agents
  that did not write the change, each given the request and the diff) check it from different angles:
  1. Does it do what was asked, and does anything else break (logic, edge cases, regressions, tests)?
  2. Is it clear for visitors (plain wording, consistent with the rest of the site, phones, accessibility)?
  3. Is it safe (privacy and consent, payments, security, secrets, legal wording on the site)?
  4. Does it cost anything (speed, Netlify credits, AI spend, search engines)?
  Scale it to the change: a wording or style tweak gets one auditor covering all four angles; anything
  touching data, payments, emails, privacy or search gets one auditor per angle. Fix what they confirm,
  then, before the weekly deploy, run one more full audit of the whole batch. Tell the owner what was found.
- The scheduled GitHub jobs (alerts, reminders, imports) run the code on main as soon as it is pushed,
  before any Netlify deploy. A change that makes emails link to pages the live site doesn't have yet
  stays on its own branch until the deploy, and is merged into main as part of it.
- The owner's rules for the pages (December 2026): Enter in a keyword box adds a tag and never searches (Search, or Enter
  on the empty box, does); no row of filters above the results on wide screens, "Clear filters" sits on the left; every
  filter is in view there; plan cards hold a few words per line, the same features on the same line in both; vacancy
  pages stay, with the employer's full text; the independence statement is in the footer, not in page headers.

## Changing the sender address
Both Resend keys (one in Netlify, one in GitHub's secrets) are limited to a domain. Before deploying a new sender domain, change the domain on both keys in Resend, and after the deploy send a test email from Admin and check the next scheduled email run. On 22 December 2026 this was missed and the next day's alerts failed.

## Waiting for the next deploy (delete this section after it)
Held by the owner on 27 December 2026 until he says yes: the new free and Premium plans, the contact page, Netlify's address forwarding to 193flags.com.
Before deploying, change "27 December 2026" to the deploy date everywhere (`grep -rn "27 December 2026" src README.md`): the terms and privacy policy say that people who signed up before that date keep the earlier free plan, and migration 073 marks everyone who signed up before the deploy.
