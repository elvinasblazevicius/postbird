-- CV matching is done by AI only (src/lib/matching/run.ts): our own model's vectors are no longer kept.
drop table if exists job_embeddings;
alter table subscriber_cvs drop column if exists embedding, drop column if exists chunk_count, drop column if exists embedded_at;
-- Matches of CVs without consent to AI matching go (the next matching run would remove them anyway).
delete from cv_matches m where not exists (select 1 from subscriber_cvs c where c.subscriber_id = m.subscriber_id and c.ai_consent_at is not null);
