-- Only sharp logos from now on (src/lib/feeds/logo-image.ts): the small icons stored so far go, and every employer is
-- looked up again by the next imports (60 a run). Until then its initials show.
update organizations set logo = null, logo_type = null, logo_checked_at = null where not logo_blocked;
