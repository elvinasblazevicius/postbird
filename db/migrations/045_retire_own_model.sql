-- CV matching is done by AI only (src/lib/matching/run.ts): our own model's vectors are no longer kept.
-- (subscriber_cvs.embedding, chunk_count and embedded_at stay, unused, until the website that reads
-- embedded_at is replaced; a later migration can drop them.)
drop table if exists job_embeddings;
update subscriber_cvs set embedding = null, chunk_count = null;
