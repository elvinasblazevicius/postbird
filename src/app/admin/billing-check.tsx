"use client";

import { useActionState } from "react";
import { billingSelfCheckAction, type SelfCheckState } from "./actions";

const initial: SelfCheckState = { checked: false, items: [] };

/** Admin → Overview: checks the Stripe API key's permissions on request (it calls Stripe). */
export function BillingSelfCheck() {
  const [state, action, pending] = useActionState(billingSelfCheckAction, initial);
  return (
    <form action={action} className="text-sm">
      <button disabled={pending} className="rounded-lg border border-rule px-4 py-2 font-semibold text-ink hover:bg-mist disabled:opacity-60 max-sm:min-h-11">
        {pending ? "Checking…" : "Run billing self-check"}
      </button>
      {state.checked ? (
        <ul className="mt-3 space-y-1">
          {state.items.map((i) => (
            <li key={i.name} className={i.ok ? "text-remote" : "text-[#9b1c1c]"}>
              <span className="font-semibold">{i.ok ? "OK" : "Problem"}: {i.name}.</span> {i.detail}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-xs text-slate">
        Reads the monthly price (Prices: read), one customer (Customers: read) and the customer portal&apos;s settings (Customer portal). The restricted key
        also needs Checkout Sessions: write, Subscriptions: write and Customer portal: write (write includes read), which can&apos;t be tested without changing
        anything: check them in Stripe → Developers → API keys.
      </p>
    </form>
  );
}
