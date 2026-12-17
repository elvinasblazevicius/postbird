import { describe, expect, it } from "vitest";
import { exampleLinks } from "@/lib/example-email";
import { absoluteUrl, jobPath } from "@/lib/site";
import type { JobListItem } from "@/lib/jobs";

describe("the example email", () => {
  const job = { id: 42, slug: "data-analyst", title: "Data Analyst" } as unknown as JobListItem;
  const html = `<html><head><title>x</title></head><body><a href="${absoluteUrl("/api/go/42?from=alert")}">Data Analyst</a>
    <p>New on 193 Flags since yesterday&#39;s email.</p><p>AI checked each one&#39;s requirements against your CV.</p></body></html>`;

  it("links vacancies to their pages (never /api/go, which would count an email click) and opens them in the page around it", () => {
    const out = exampleLinks(html, [job], false);
    expect(out).not.toContain("/api/go/");
    expect(out).toContain(`href="${absoluteUrl(jobPath(job))}"`);
    expect(out).toContain(`<head><base target="_top">`);
  });

  it("puts the logo in as a data: image, since the page's image rule blocks its address inside the frame", () => {
    const html = `<html><head></head><body><img src="${absoluteUrl("/email-logo.png?v=7")}"></body></html>`;
    const out = exampleLinks(html, [], false);
    expect(out).toContain('src="data:image/png;base64,');
    expect(out).not.toContain("email-logo.png");
  });
  it("doesn't claim an AI check ran on the sample CV, and says 'past week' on a quiet day", () => {
    const out = exampleLinks(html, [job], true);
    expect(out).not.toContain("AI checked");
    expect(out).toContain("Sample: how the fit looks for an example CV.");
    expect(out).toContain("in the past week");
    expect(exampleLinks(html, [job], false)).toContain("since yesterday&#39;s email");
  });
});
