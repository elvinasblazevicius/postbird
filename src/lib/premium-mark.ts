/**
 * The Premium mark (src/components/premium-member.tsx): its local-storage key and the inline
 * script for <head> that marks <html> while the stored mark is in date. Here, not in the client
 * component, because the root layout (a server component) puts the script's text in the page:
 * imported from a "use client" module it would be a client reference, not the text.
 */
export const PREMIUM_MARK = "pb_premium";

export const PREMIUM_MARK_SCRIPT = `try{var v=+localStorage.getItem("${PREMIUM_MARK}");if(v>Date.now())document.documentElement.setAttribute("data-premium","")}catch(e){}`;
