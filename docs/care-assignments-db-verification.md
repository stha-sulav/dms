# Owner database verification for Task 1.14

All commands on this page are for the owner. They are prepared and unexecuted. Use only the explicitly separate disposable targets below. The existing development database contains additional accounts and is outside the seed and integrity procedure. Run PostgreSQL commands from the repository root where paths are relative.

## Clean synthetic fixture and rollback verification

The seed requires a loopback connection to a database named `diabetes_management`, with no URL query string and a non-production Node environment. Use a separate PostgreSQL 17.12 container and port so the name matches the seed without targeting the active instance. Set the image tag to the locally available PostgreSQL 17.12 image if it differs. The container name and port must be unused. A Docker error means stop and resolve the target, before running any database command.

```powershell
$cleanName = 'dms-t114-clean-review'
$cleanImage = 'postgres:17.12'
$cleanPassword = [Guid]::NewGuid().ToString('N')
docker run -d --pull=never --name $cleanName -p '127.0.0.1:55417:5432' -e "POSTGRES_PASSWORD=$cleanPassword" -e 'POSTGRES_DB=diabetes_management' $cleanImage -c "cluster_name=$cleanName"
if ($LASTEXITCODE -ne 0) { throw 'Could not start a separate clean PostgreSQL instance' }
$mapping = docker port $cleanName 5432/tcp
if ($LASTEXITCODE -ne 0 -or $mapping -ne '127.0.0.1:55417') { throw 'Unexpected clean port mapping' }
$env:DATABASE_URL = "postgresql://postgres:${cleanPassword}@127.0.0.1:55417/diabetes_management"
if ($env:NODE_ENV -eq 'production') { throw 'Use a non-production shell for the synthetic seed' }
```

Wait until the new container accepts connections. The following check provides a database-name, version, and empty-public-schema gate before any migration. Run the remainder only if it passes.

```powershell
$cleanIdentity = psql -X "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "SELECT current_database() || '|' || current_setting('cluster_name') || '|' || current_setting('server_version_num') || '|' || (SELECT count(*) FROM pg_tables WHERE schemaname = 'public');"
if ($LASTEXITCODE -ne 0 -or $cleanIdentity -ne 'diabetes_management|dms-t114-clean-review|170012|0') { throw 'Unexpected database, cluster, PostgreSQL version, or nonempty clean target' }
npm run db:migrate
if ($LASTEXITCODE -ne 0) { throw 'Journal migration failed' }
psql -X "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/database/0003-public-patient-provisioning.sql
if ($LASTEXITCODE -ne 0) { throw 'Standalone 0003 failed' }
npm run db:seed
if ($LASTEXITCODE -ne 0) { throw 'Synthetic seed failed' }
psql -X "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT (SELECT count(*) FROM public.users) AS users, (SELECT count(*) FROM public.patient_profiles) AS patient_profiles, (SELECT count(*) FROM public.care_assignments) AS assignments; SELECT status, care_scope, count(*) FROM public.care_assignments GROUP BY status, care_scope ORDER BY status, care_scope;"
if ($LASTEXITCODE -ne 0) { throw 'Fixture inventory failed' }
```

The journal applies 0000, 0001, 0002, 0004, 0005 and 0006. Record standalone 0003 once per database. The seed defines 40 users, 30 patient profiles and 66 assignments. Expect 30 active MEDICAL, 30 active NUTRITION, three pending MEDICAL, and three revoked MEDICAL rows. These are clean-fixture classifications. The owner migration preserved historical rows with null scope.

```powershell
$assignmentDigest = "SET TIME ZONE 'UTC'; SELECT md5(string_agg(row_to_json(a)::text, E'\n' ORDER BY a.id)) FROM public.care_assignments a;"
$before = psql -X "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -qAtc $assignmentDigest
if ($LASTEXITCODE -ne 0 -or $before -notmatch '^[a-f0-9]{32}$') { throw 'Could not fingerprint clean assignments' }
psql -X "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/database/integrity.sql
if ($LASTEXITCODE -ne 0) { throw 'Integrity script failed; retain the real output for review' }
$after = psql -X "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -qAtc $assignmentDigest
if ($LASTEXITCODE -ne 0 -or $before -ne $after) { throw 'Integrity rollback fingerprint differs' }
psql -X "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM public.professional_provisioning_operations; SELECT count(*) FROM public.professional_verification_contexts;"
```

Retain the real integrity output, matching digest, and empty provisioning table counts. The full SQL suite asserts fixture counts, checks, uniqueness and foreign keys, classified scopes, rejection of null and invalid scope, and revocation of a simulated legacy row. All its test writes run in one transaction ending in `ROLLBACK`. The clean-fixture digest above includes scope and serves only this rollback check.

## Full restoration of the pre-0006 backup

Keep the archive and restoration logs outside Git in owner-controlled storage. Match the backup to the original pre-0006 evidence using its recorded checksum if available. Use PostgreSQL 17 client binaries compatible with the archive.

```powershell
$backup = Read-Host 'Absolute path to the owner-held pre-0006 PostgreSQL archive'
if (-not (Test-Path -LiteralPath $backup -PathType Leaf)) { throw 'Backup archive missing' }
Get-FileHash -Algorithm SHA256 -LiteralPath $backup
pg_restore --list "$backup"
if ($LASTEXITCODE -ne 0) { throw 'Archive inventory is unreadable' }
$restoreName = 'dms-t114-restore-review'
$restorePassword = [Guid]::NewGuid().ToString('N')
docker run -d --pull=never --name $restoreName -p '127.0.0.1:55418:5432' -e "POSTGRES_PASSWORD=$restorePassword" -e 'POSTGRES_DB=dms_restore_review' postgres:17.12
if ($LASTEXITCODE -ne 0) { throw 'Could not start a separate restoration instance' }
$restoreMapping = docker port $restoreName 5432/tcp
if ($LASTEXITCODE -ne 0 -or $restoreMapping -ne '127.0.0.1:55418') { throw 'Unexpected restoration port mapping' }
$restoreUrl = "postgresql://postgres:${restorePassword}@127.0.0.1:55418/dms_restore_review"
```

Wait for the separate container. Review the archive TOC, including owners and grant recipients. If needed, prepare matching local roles in the disposable instance before restoring so object ownership and privileges can be reproduced. Do not import production login secrets. A database archive does not contain cluster-wide roles or their credentials. Compare cluster-level privileges separately if required by the backup plan.

```powershell
$restoreIdentity = psql -X "$restoreUrl" -v ON_ERROR_STOP=1 -Atc "SELECT current_database() || '|' || current_setting('server_version_num') || '|' || (SELECT count(*) FROM pg_tables WHERE schemaname = 'public');"
if ($LASTEXITCODE -ne 0 -or $restoreIdentity -ne 'dms_restore_review|170012|0') { throw 'Unexpected or nonempty restore target' }
pg_restore --exit-on-error --single-transaction --verbose --dbname="$restoreUrl" "$backup"
if ($LASTEXITCODE -ne 0) { throw 'Restoration failed; keep the log and investigate before retrying on a fresh disposable target' }
psql -X "$restoreUrl" -v ON_ERROR_STOP=1 -c "SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('public','drizzle') ORDER BY 1,2; SELECT to_regclass('public.public_patient_provisioning'); SELECT status,count(*) FROM public.care_assignments GROUP BY status ORDER BY status; SELECT count(*) FROM public.care_assignments;"
psql -X "$restoreUrl" -v ON_ERROR_STOP=1 -c "SELECT column_name,udt_name,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='care_assignments' ORDER BY ordinal_position; SELECT to_regtype('public.care_scope'); SELECT tgname FROM pg_trigger WHERE tgrelid='public.care_assignments'::regclass AND NOT tgisinternal; SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.care_assignments'::regclass ORDER BY conname; SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='care_assignments' ORDER BY indexname;"
```

Compare the restored inventory with the archive TOC and the pre-0006 record. Expect the original six assignment columns: `id`, `patient_id`, `provider_id`, `status`, `assigned_at`, and `revoked_at`. The enum, scope column, and scope insert trigger introduced by 0006 should be absent. The owner recorded 3 pending, 60 active, and 3 revoked assignments, for 66 total, and fingerprint `212f73f10d64d59558756829a4aac6df`.

Run the **original owner fingerprint query** against the restored database, with the original column order, serialization, timezone, and ordering. The repository records the fingerprint value but does not contain the original query. If it was saved as SQL, execute it as follows after reviewing it for read-only commands and confirming its target.

```powershell
$fingerprintSql = Read-Host 'Absolute path to the original read-only owner fingerprint SQL'
$restoredFingerprint = psql -X "$restoreUrl" -v ON_ERROR_STOP=1 -qAt -f "$fingerprintSql"
if ($LASTEXITCODE -ne 0 -or $restoredFingerprint -ne '212f73f10d64d59558756829a4aac6df') { throw 'Original assignment fingerprint not reproduced' }
```

If the original fingerprint procedure cannot be recovered, compare an original pre-migration row export against a freshly exported, equivalently ordered projection of the restored rows. Record fingerprint reproduction as outstanding. A new digest alone cannot establish equality to the earlier recorded digest. Retain the TOC, successful restore output, object checks and comparison evidence. Keep the restored instance on its pre-0006 schema for this verification.

## Two-session PostgreSQL rehearsal

Run this section only against the clean disposable database on port 55417, after saving the successful integrity evidence. Use two interactive `psql -X "$env:DATABASE_URL"` sessions from the clean shell and verify that each sees `diabetes_management` on the clean port. These steps commit isolated test-fixture changes. They exercise PostgreSQL constraints and statements that mirror the app's guarded updates and final reads. They do not test Cognito or the application's database driver.

Paste these variables in both Session A and Session B:

```sql
\conninfo
SELECT current_database() = 'diabetes_management'
  AND current_setting('cluster_name') = 'dms-t114-clean-review' AS clean_target \gset
\if :clean_target
\else
  \echo Unexpected PostgreSQL target. Closing this session.
  \quit
\endif
\set VERBOSITY verbose
\set pat 'ae140000-0000-4000-8000-000000000001'
\set pat_sub 'ae140000-0000-4000-8000-000000000011'
\set pro 'ae140000-0000-4000-8000-000000000002'
\set pro_sub 'ae140000-0000-4000-8000-000000000012'
\set profile 'ae140000-0000-4000-8000-000000000003'
\set first 'ae140000-0000-4000-8000-000000000021'
\set second 'ae140000-0000-4000-8000-000000000022'
\set third 'ae140000-0000-4000-8000-000000000023'
\set legacy 'ae140000-0000-4000-8000-000000000024'
SET statement_timeout = '2min';
```

In A, insert only the new synthetic local users and profile:

```sql
BEGIN;
INSERT INTO public.users(id, cognito_sub, full_name) VALUES
  (:'pat', :'pat_sub', 'Concurrency fixture patient'),
  (:'pro', :'pro_sub', 'Concurrency fixture doctor');
INSERT INTO public.patient_profiles(id, user_id) VALUES (:'profile', :'pat');
COMMIT;
```

### 1. Concurrent creation and current uniqueness

**A**, hold the first insert open:

```sql
BEGIN;
INSERT INTO public.care_assignments(id,patient_id,provider_id,care_scope)
VALUES (:'first', :'profile', :'pro', 'MEDICAL') RETURNING id,status;
```

**B**, start the competing insert. It should wait:

```sql
BEGIN;
INSERT INTO public.care_assignments(patient_id,provider_id,status,care_scope)
VALUES (:'profile', :'pro', 'ACTIVE', 'MEDICAL') RETURNING id;
```

**A**, run `COMMIT;`. In **B**, expect `23505` naming `uq_care_current_assignment`. Inspect the error before issuing `ROLLBACK;`. `SELECT id,status FROM public.care_assignments WHERE patient_id=:'profile' AND provider_id=:'pro';` should show exactly the first PENDING row. This also checks uniqueness across PENDING and ACTIVE. The full integrity suite separately checks same-status duplicates.

### 2. Activation wins, stale cancellation loses

**A**:

```sql
BEGIN;
UPDATE public.care_assignments SET status='ACTIVE'
WHERE id=:'first' AND status='PENDING' AND care_scope='MEDICAL' AND revoked_at IS NULL
RETURNING id,status,care_scope,assigned_at;
```

**B**, while A holds the row lock:

```sql
BEGIN;
UPDATE public.care_assignments
SET status='REVOKED', revoked_at=greatest(clock_timestamp(),assigned_at)
WHERE id=:'first' AND status='PENDING' AND revoked_at IS NULL RETURNING id,status;
```

**A** commits. **B** wakes, returns `UPDATE 0`, and commits. Confirm the row is ACTIVE. A stale pending cancellation must not silently revoke the active relationship.

### 3. Explicit active revocation, repeat, and replacement

**A**:

```sql
BEGIN;
UPDATE public.care_assignments
SET status='REVOKED', revoked_at=greatest(clock_timestamp(),assigned_at)
WHERE id=:'first' AND status='ACTIVE' AND revoked_at IS NULL RETURNING id,status;
SELECT revoked_at AS original_revoked_at, assigned_at AS original_assigned_at
FROM public.care_assignments WHERE id=:'first' \gset
COMMIT;
```

**B**, repeat the same update from A using expected ACTIVE. It should return `UPDATE 0`. Read the row and confirm REVOKED with the original dates:

```sql
SELECT id,status,care_scope,assigned_at,revoked_at FROM public.care_assignments WHERE id=:'first';
```

**A**, confirm preservation and create a replacement. The equality query should show true for both dates.

```sql
SELECT assigned_at = :'original_assigned_at'::timestamptz AS creation_preserved,
       revoked_at = :'original_revoked_at'::timestamptz AS revocation_preserved
FROM public.care_assignments WHERE id=:'first';
INSERT INTO public.care_assignments(id,patient_id,provider_id,care_scope)
VALUES (:'second', :'profile', :'pro', 'MEDICAL') RETURNING id,status;
```

### 4. Cancellation wins, late activation loses

**A**:

```sql
BEGIN;
UPDATE public.care_assignments
SET status='REVOKED', revoked_at=greatest(clock_timestamp(),assigned_at)
WHERE id=:'second' AND status='PENDING' AND revoked_at IS NULL RETURNING id,status;
```

**B**, while A holds the lock:

```sql
BEGIN;
UPDATE public.care_assignments SET status='ACTIVE'
WHERE id=:'second' AND status='PENDING' AND care_scope='MEDICAL' AND revoked_at IS NULL
RETURNING id,status;
```

**A** commits. **B** wakes, returns `UPDATE 0`, and commits. Read both historical episodes and confirm both are REVOKED.

### 5. Null-scope insert and simulated legacy revocation

**A**, within one transaction and on a newly created fixture only:

```sql
BEGIN;
SAVEPOINT before_null_insert;
INSERT INTO public.care_assignments(patient_id,provider_id,care_scope)
VALUES (:'profile', :'pro', NULL);
\echo expected SQLSTATE 23514 and chk_care_assignments_new_scope above: :SQLSTATE
ROLLBACK TO SAVEPOINT before_null_insert;
INSERT INTO public.care_assignments(id,patient_id,provider_id,care_scope)
VALUES (:'legacy', :'profile', :'pro', 'MEDICAL');
-- Simulate a pre-0006 row only on this new fixture, within the rolled-back transaction.
UPDATE public.care_assignments SET care_scope=NULL WHERE id=:'legacy';
UPDATE public.care_assignments SET status='ACTIVE'
WHERE id=:'legacy' AND status='PENDING' AND care_scope='MEDICAL' AND revoked_at IS NULL;
UPDATE public.care_assignments
SET status='REVOKED', revoked_at=greatest(clock_timestamp(),assigned_at)
WHERE id=:'legacy' AND status='PENDING' AND revoked_at IS NULL RETURNING id,status,care_scope;
ROLLBACK;
```

Activation should affect zero rows, and cancellation should affect one row with null scope. The test must leave no row with the legacy fixture ID. No original assignment is updated by this block.

### 6. Final protected read after revocation commits

**A**, create an active test episode, then start a READ COMMITTED transaction and see its candidate. Treat the known synthetic subjects below as the verified bindings at the point where the app would have completed eligibility.

```sql
INSERT INTO public.care_assignments(id,patient_id,provider_id,care_scope)
VALUES (:'third', :'profile', :'pro', 'MEDICAL');
UPDATE public.care_assignments SET status='ACTIVE'
WHERE id=:'third' AND status='PENDING' AND care_scope='MEDICAL' AND revoked_at IS NULL;
BEGIN ISOLATION LEVEL READ COMMITTED;
SELECT id,patient_id,provider_id FROM public.care_assignments
WHERE id=:'third' AND status='ACTIVE' AND revoked_at IS NULL AND care_scope='MEDICAL';
```

**B**, revoke and commit:

```sql
BEGIN;
UPDATE public.care_assignments
SET status='REVOKED', revoked_at=greatest(clock_timestamp(),assigned_at)
WHERE id=:'third' AND status='ACTIVE' AND revoked_at IS NULL RETURNING id,status;
COMMIT;
```

**A**, after B's commit, run both protected projections. Each should return zero rows.

```sql
SELECT p.full_name AS patient_name, a.assigned_at
FROM public.care_assignments a
JOIN public.patient_profiles pp ON pp.id=a.patient_id
JOIN public.users p ON p.id=pp.user_id
JOIN public.users clinician ON clinician.id=a.provider_id
WHERE a.id=:'third' AND pp.id=:'profile' AND p.id=:'pat' AND p.cognito_sub=:'pat_sub'
  AND a.provider_id=:'pro' AND clinician.cognito_sub=:'pro_sub'
  AND a.status='ACTIVE' AND a.revoked_at IS NULL AND a.care_scope='MEDICAL';
SELECT clinician.full_name AS professional_name, a.assigned_at
FROM public.care_assignments a
JOIN public.patient_profiles pp ON pp.id=a.patient_id
JOIN public.users p ON p.id=pp.user_id
JOIN public.users clinician ON clinician.id=a.provider_id
WHERE a.id=:'third' AND a.patient_id=:'profile' AND pp.user_id=:'pat' AND p.cognito_sub=:'pat_sub'
  AND clinician.id=:'pro' AND clinician.cognito_sub=:'pro_sub'
  AND a.status='ACTIVE' AND a.revoked_at IS NULL AND a.care_scope='MEDICAL';
COMMIT;
```

A SELECT whose snapshot started before B commits can observe the prior state. This rehearsal verifies fresh statements, not retrieval of previously delivered results. At the end roll back any still-open transaction and save the session transcripts. Discard the designated disposable environments after verification using the owner cleanup workflow. Leave the existing development database and its assignment history intact.
