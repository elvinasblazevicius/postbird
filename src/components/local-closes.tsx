"use client";

import { useEffect, useState } from "react";
import { closesLead, daysBetween, localTodayISO } from "@/lib/deadline-words";

/**
 * How long is left before a closing date, in the visitor's own time zone (src/lib/deadline-words.ts). The page
 * arrives with the server's words (today in UTC, also what shows without JavaScript), which this replaces once it
 * has loaded if the visitor's date differs.
 */
export function LocalCloses({ deadline, initial, variant }: { deadline: string; initial: string; variant: "card" | "page" }) {
  const [text, setText] = useState(initial);
  useEffect(() => {
    const t = window.setTimeout(() => setText(closesLead(daysBetween(deadline, localTodayISO()), variant)), 0);
    return () => window.clearTimeout(t);
  }, [deadline, variant]);
  return <>{text}</>;
}
