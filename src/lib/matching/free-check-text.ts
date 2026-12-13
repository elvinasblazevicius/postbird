/**
 * What a free CV check's result says, in the same words on the account page, /account/matches and the
 * "ready" email. No imports from the database: the email templates use it too.
 *  - Which vacancies were compared: those for the saved searches first (topped up with the newest when
 *    they are few), or only the newest when there is no search (freeCheckJobIds in ./free-check.ts).
 *  - A weak result reads as weak: the check shows its best few whatever their score (fitLabel in ./score.ts).
 */
import { GOOD } from "./score";

const vacancies = (n: number) => `${n} open ${n === 1 ? "vacancy" : "vacancies"}`;

/** "137 open vacancies, those for your search first" / "the 100 newest open vacancies". */
export function freeCheckScope(count: number, hasSearch: boolean): string {
  return hasSearch ? `${vacancies(count)}, those for your search first` : `the ${count} newest open ${count === 1 ? "vacancy" : "vacancies"}`;
}

/** The verdict after the scope: `scores` are the shown vacancies' scores, best first. */
export function freeCheckVerdict(scores: number[]): string {
  const n = scores.length;
  if (!n) return "None is a close fit right now.";
  if ((scores[0] ?? 0) < GOOD) return `None is a close fit yet. ${n === 1 ? "This one came" : `These ${n} came`} closest: see what's missing.`;
  return `${n === 1 ? "This one fits" : `These ${n} fit`} best, with the requirements you meet and what's missing.`;
}

/** The email's inbox preview. */
export function freeCheckPreview(scores: number[]): string {
  if (!scores.length) return "None is a close fit right now.";
  if ((scores[0] ?? 0) < GOOD) return "None is a close fit yet: see what's missing.";
  return `${scores.length === 1 ? "One vacancy fits" : `${scores.length} vacancies fit`} best: see what you meet and what's missing.`;
}
