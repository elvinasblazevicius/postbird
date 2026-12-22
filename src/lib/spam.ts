/**
 * Whether a message sent through the contact and feedback forms looks like spam. No CAPTCHA: nobody has to prove
 * anything, and a wrong guess loses nothing, because a suspected message is still stored (Admin → Feedback, "Suspected
 * spam"); it is only not emailed. Pure, so it is unit-tested.
 */
const LINK = /(?:https?:\/\/|www\.)\S+/gi;
/** Link markup of comment spam: a person writing to a job board doesn't type it. */
const MARKUP = /<a\s[^>]*href|\[(?:url|link)[=\]]/i;
/** What unwanted sales messages to website owners say. */
const PITCH = [
  /\bback ?links?\b/i, /\bguest post/i, /\bseo\b/i, /\b(?:first|top|page one) (?:page )?(?:of|on|in) google\b/i, /\bdomain authority\b/i,
  /\b(?:casino|betting|viagra|cialis|escorts?|porn)\b/i, /\b(?:crypto|bitcoin|forex)\b.*\b(?:invest|profit|earn|trad)/i, /\b(?:business|personal) loans?\b/i,
  /\b(?:increase|boost|more) (?:your )?(?:website )?(?:traffic|rankings?|sales|followers)\b/i, /\b(?:redesign|rebuild) your (?:web)?site\b/i, /\b(?:buy|sell|targeted|verified|fresh) (?:\w+ )?(?:email lists?|leads)\b/i,
];
/** Faster than this between opening the form and sending it, nobody typed the message. */
const TOO_FAST_MS = 2_500;
/** Points from which a message is held back. */
export const SPAM_FROM = 2;

/** A customer's own business: a refund, a cancellation, their data. Held back only when it plainly isn't one (a sales pitch, link markup, many foreign links). */
const ACCOUNT = /\b(?:refund|cancel(?:l?ed|l?ation)?|charged|payment|invoice|subscription|unsubscribe|delete my|my (?:account|data|cv|alerts?)|privacy|gdpr)\b/i;
/** Links to this site: a visitor pointing at a vacancy, never advertising. */
const OWN_LINK = /^(?:https?:\/\/)?(?:www\.)?(?:193flags\.com|postbird\.nuevanova\.com)(?:[/?#:]|$)/i;

export function spamScore(m: {
  message: string;
  /** Milliseconds the form was open; null when the page's script didn't run. */
  openMs: number | null;
  /** The same words came before, lately, from another address or none. */
  repeated?: boolean;
  /** The contact form's "Billing or my subscription". */
  billing?: boolean;
}): number {
  const links = (m.message.match(LINK) ?? []).filter((l) => !OWN_LINK.test(l)).length;
  const hard = (links >= 3 ? 2 : 0) + (MARKUP.test(m.message) ? 2 : 0);
  const pitches = PITCH.filter((re) => re.test(m.message)).length;
  // Only without a sales pitch: "SEO packages, easy payment" is no customer.
  if (!pitches && (m.billing || ACCOUNT.test(m.message))) return hard;
  return hard + (links === 2 ? 1 : 0)
    + Math.min(2, pitches)
    + (pitches && links ? 1 : 0)
    + (m.openMs === null ? 1 : m.openMs < TOO_FAST_MS ? 2 : 0)
    // The same words twice are only suspicious with something to sell: two people do write "Please add UNICEF jobs".
    + (m.repeated && (links || pitches) ? 2 : 0);
}
