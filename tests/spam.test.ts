import { describe, expect, it } from "vitest";
import { SPAM_FROM, spamScore } from "@/lib/spam";

const held = (message: string, over: Partial<Parameters<typeof spamScore>[0]> = {}) => spamScore({ message, openMs: 40_000, ...over }) >= SPAM_FROM;

describe("suspected spam in the contact forms", () => {
  it("lets ordinary messages through, also with a link, without scripts, or in another language", () => {
    for (const m of [
      "Hello, I was charged twice this month. Can you refund one of the payments?",
      "This vacancy is closed: https://193flags.com/jobs/data-analyst-12",
      "Je n'arrive pas à me connecter à mon compte.",
      "Не приходит письмо со ссылкой для входа",
      "We are UNOPS and would like our vacancies listed. Our page: https://jobs.unops.org",
      "The loans officer vacancy shows the wrong country",
      "These three are closed: https://193flags.com/jobs/a-1 https://193flags.com/jobs/b-2 www.193flags.com/jobs/c-3",
      "Please take me off your email list: https://193flags.com/alerts/unsubscribe",
    ]) {
      expect([m, held(m)]).toEqual([m, false]);
      expect([m, held(m, { openMs: null })]).toEqual([m, false]);
    }
  });

  it("holds back sales pitches with links, link markup, several links, instant sends and repeats", () => {
    expect(held("I can get your site on the first page of Google with quality backlinks")).toBe(true);
    expect(held("Try our SEO service https://example.com")).toBe(true);
    expect(held('Great blog <a href="http://x.example">cheap</a>')).toBe(true);
    expect(held("[url=http://x.example]win[/url]")).toBe(true);
    expect(held("see www.a.example www.b.example www.c.example")).toBe(true);
    expect(held("Hello there, nice website", { openMs: 300 })).toBe(true);
    expect(held("Best SEO for you", { repeated: true })).toBe(true);
  });

  it("never holds back a customer's own business, however often or fast it comes", () => {
    for (const m of ["Please cancel my subscription", "Please delete my account", "I was charged twice, please refund"]) {
      expect([m, held(m, { repeated: true, openMs: 500 })]).toEqual([m, false]);
    }
    expect(held("Why was the price different?", { billing: true, repeated: true, openMs: null })).toBe(false);
    // The words alone don't let a sales pitch through.
    expect(held("SEO packages and backlinks, easy payment, unsubscribe any time https://x.example")).toBe(true);
    expect(held("Best casino bonus https://x.example", { billing: true })).toBe(true);
    expect(held("Payment proof [url=http://x.example]here[/url]", { billing: true })).toBe(true);
  });
});
