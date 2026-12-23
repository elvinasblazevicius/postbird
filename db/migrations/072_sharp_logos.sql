-- Only sharp logos from now on (logos/ and src/lib/feeds/logo-image.ts): the small icons stored so far go. The next import
-- puts the kept logos in place and looks for the others. Until then the initials show.
update organizations set logo = null, logo_type = null, logo_checked_at = null where not logo_blocked;
