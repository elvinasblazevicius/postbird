/**
 * The Premium mark (src/components/premium-member.tsx): its local-storage key and the inline
 * script for <head> that marks <html> while the stored mark is in date. Here, not in the client
 * component, because the root layout (a server component) puts the script's text in the page:
 * imported from a "use client" module it would be a client reference, not the text.
 */
export const PREMIUM_MARK = "pb_premium";

/**
 * Only while this browser is also signed in (the "pb_in" cookie, SIGNED_IN_MARK in src/lib/account-session.ts):
 * the Premium badge leads to the account and saving needs the account, so a signed-out browser shows "Sign in"
 * instead of a Premium badge it can't use. Signing in again brings the badge back.
 */
export const PREMIUM_MARK_SCRIPT = `try{var v=+localStorage.getItem("${PREMIUM_MARK}");if(v>Date.now()&&/(?:^|; )pb_in=1(?:;|$)/.test(document.cookie))document.documentElement.setAttribute("data-premium","")}catch(e){}`;
