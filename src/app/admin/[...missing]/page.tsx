import { notFound } from "next/navigation";
import { requireAdmin } from "../guard";

export const dynamic = "force-dynamic";

/**
 * Any admin address that isn't a page (a mistyped link): answered with the admin's own "Not found"
 * (../not-found.tsx) inside the admin's layout. Without this, such an address fell through to the site's
 * public 404 page, with the public header and footer.
 */
export default async function AdminMissingPage() {
  await requireAdmin();
  notFound();
}
