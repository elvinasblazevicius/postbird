"use client";

import { useEffect, useRef, useState } from "react";

const CONTROLS = "hero-hide hero-more-panel";

/**
 * The home search's "More filters" control (src/components/search-forms.tsx HeroSearch). The page arrives with a
 * visually hidden tick box, so the filters open without JavaScript (globals.css shows them while it is ticked).
 * Once the page's script runs, the tick box becomes a real disclosure button (aria-expanded, Enter and Space), which
 * screen readers announce as "More filters, button, collapsed/expanded" instead of a tick box. Either way the visible
 * "More filters" label in the Organization row is its label: clicking it works the control, and it shows the focus ring.
 * The control sits before everything it opens (Hide, Organization, the panel), so the keyboard reaches them next.
 */
export function HeroMoreToggle() {
  const box = useRef<HTMLInputElement | null>(null);
  // null until the script runs: the tick box. Then the button, keeping whatever was ticked meanwhile.
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setOpen(Boolean(box.current?.checked)), 0);
    return () => window.clearTimeout(t);
  }, []);
  if (open === null) {
    // A fixed name: from the label it would read "Fewer filters, checked" once open.
    return <input ref={box} id="hero-more" type="checkbox" className="sr-only" aria-controls={CONTROLS} aria-label="More filters" />;
  }
  return (
    <button id="hero-more" type="button" className="sr-only" aria-label="More filters" aria-expanded={open} aria-controls={CONTROLS} onClick={() => setOpen(!open)}>
      More filters
    </button>
  );
}
