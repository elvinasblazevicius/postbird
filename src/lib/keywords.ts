/**
 * The keywords of a search: comma- or semicolon-separated phrases ("intelligence analyst, data analyst"),
 * at most eight. A vacancy matching any of them is shown (textCondition in src/lib/jobs.ts); each
 * phrase matches as the normal search does (all its words). Shared by the field and the server.
 */
export function splitKeywords(q: string | undefined | null): string[] {
  return [...new Set((q ?? "").split(/[,;]/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean))].slice(0, 8);
}
