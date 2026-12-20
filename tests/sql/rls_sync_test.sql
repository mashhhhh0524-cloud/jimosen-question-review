-- Local-only RLS / sync_reviews test. Never run against a real Supabase project.
\set QUIET on
\set A '''11111111-1111-1111-1111-111111111111'''
\set B '''22222222-2222-2222-2222-222222222222'''
-- Test users: A = admin, B = tutor (local test database only)
insert into auth.users values (:A,'admin@example.com'),(:B,'tutor@example.com') on conflict do nothing;
update public.profiles set role='admin' where id=:A;
begin; set local role authenticated; set local request.jwt.claim.sub=:B;
select 'B insert' t, public.sync_reviews('[{"question_id":"M01","judgement":"適切","reason":"r","updated_at":"2026-12-16T00:00:00Z"}]'::jsonb)->'counts';
commit;
begin; set local role authenticated; set local request.jwt.claim.sub=:A;
select 'A first' t, public.sync_reviews('[{"question_id":"M01","judgement":"修正","note":"n","updated_at":"2026-12-16T01:00:00Z"},{"question_id":"E02","judgement":"不適切","updated_at":"2026-12-16T01:00:00Z"}]'::jsonb, 'json_import')->'counts';
select 'A repeat' t, public.sync_reviews('[{"question_id":"M01","judgement":"修正","note":"n","updated_at":"2026-12-16T01:00:00Z"},{"question_id":"E02","judgement":"不適切","updated_at":"2026-12-16T01:00:00Z"}]'::jsonb, 'json_import')->'counts';
select 'A older' t, public.sync_reviews('[{"question_id":"M01","judgement":"適切","updated_at":"2026-12-15T00:00:00Z"}]'::jsonb)->'counts';
select 'A newer' t, public.sync_reviews('[{"question_id":"M01","judgement":"適切","updated_at":"2026-12-17T00:00:00Z"}]'::jsonb)->'counts';
select 'A delete' t, public.sync_reviews('[{"question_id":"E02","judgement":"不適切","deleted":true,"updated_at":"2026-12-17T00:00:00Z"}]'::jsonb)->'counts';
commit;
begin; set local role authenticated; set local request.jwt.claim.sub=:A;
select 'A sees (admin)' t, count(*) from public.question_reviews; commit;
begin; set local role authenticated; set local request.jwt.claim.sub=:B;
select 'B sees' t, count(*) from public.question_reviews;
update public.question_reviews set note='hack' where user_id=:A;
select 'B profiles visible' t, count(*) from public.profiles; commit;
begin; set local role authenticated; set local request.jwt.claim.sub=:B;
select 'B sync as A? (uses own uid)' t, public.sync_reviews('[{"question_id":"Q9","judgement":"保留","updated_at":"2026-12-17T00:00:00Z"}]'::jsonb)->'counts'; commit;
\echo --- final rows
select case when user_id=:A then 'A' else 'B' end u, question_id, judgement, note, deleted_at is not null del, source from public.question_reviews order by 1,2;
