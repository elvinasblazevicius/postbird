"use client";

import { useEffect, useState } from "react";
import { closesLead, daysBetween, localTodayISO } from "@/lib/deadline-words";

/**
 * How long is left before a closing date, in the visitor's own time zone (src/lib/deadline-words.ts). The page
 * arrives with the server's words (by the UTC calendar, also what shows without JavaScript), which this replaces once it
 * has loaded if the visitor's date differs.
 */
export function LocalCloses({ deadline, initial, variant }: { deadline: string; initial: string; variant: "card" | "page" }) {
  const [text, setText] = useState(initial);
  useEffect(() => {
    // A vacancy the server still lists (its words aren't "Closed") is never "Closed" here: past the visitor's own
    // midnight it is in its last hours ("Closes today"), as the listing keeps it until the day ends in US Pacific time.
    const t = window.setTimeout(() => {
      const n = daysBetween(deadline, localTodayISO());
      setText(closesLead(n, variant, n < 0 && !/^Closed/.test(initial)));
    }, 0);
    return () => window.clearTimeout(t);
  }, [deadline, variant, initial]);
  return <>{text}</>;
}
