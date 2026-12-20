# EduERP Backup, Isolated Restore Test and Disaster Recovery Runbook

Status: updated 2026-12-13. **A disposable-server verification has passed**: a real backup was created, integrity-checked, restored into an isolated database through a restricted account, and cleaned up, without touching `eduerp_db`. That evidence is saved below. A restore of the main database has still not been run, so nothing here may be called a production recovery until Part B, step 7 has passed on the main server.

Paths: project `D:\Eduerp-New`, backend `D:\Eduerp-New\Eduerp-backend`, backups `D:\Eduerp-New\Eduerp-backend\backups` (git-ignored).
MySQL 8.0.46 on localhost:3306, database `eduerp_db`, application login `eduerp_user` (SELECT, INSERT, UPDATE, DELETE only).
Client tools: `C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe` and `mysqldump.exe`.

## Rules that always apply

1. The Backup & Recovery page can only restore into a throw-away database named `eduerp_restore_check_<13 digits>`. It has no live restore.
2. `eduerp_user` never gets CREATE, DROP or global rights. The separate account `eduerp_restore` is the only one that may create test databases.
3. No step here drops, truncates or overwrites `eduerp_db` or an existing backup file.
4. Account creation, `.env` changes and any change to a MySQL privilege need written approval from the system owner first.
5. Every step records its output in `backups\evidence\` (create the folder; it is git-ignored). A step without saved output did not happen.

## Part A. Review of `database\proposals\restore_check_account.sql`

| Question | Answer |
|---|---|
| Can `eduerp_restore` touch `eduerp_db`? | Not by grant. The only schema grant is on ``eduerp\_restore\_check\_%``. The pattern cannot match `eduerp_db`. No global grant, no GRANT OPTION, no FILE, SUPER or PROCESS. **Proven only after the negative tests in Part B step 4 fail with access errors.** |
| Can it create or drop other databases? | Only names starting `eduerp_restore_check_`. |
| Are the rights enough to load a dump? | Yes for the current dump: tables, indexes, keys, data, lock tables. The live database has no views, triggers, routines or events, so no DEFINER problem. `gtid_mode` is OFF, so the dump has no GTID statements. |
| Query limit | No `MAX_QUERIES_PER_HOUR` is proposed. A restore loads every statement in the dump over one connection, so a query cap can stop a legitimate restore part-way. Only connection counts are capped: 2 simultaneous, 30 per hour. |
| Readiness | The check expands roles, refuses global rights, `ALL PRIVILEGES`, `GRANT OPTION`, PROXY and any grant outside the scratch pattern, and probes whether the account can see the main database. An over-privileged account keeps readiness red. |

## Part A.5. Automated disposable-server verification (completed)

Command, from `D:\Eduerp-New\Eduerp-backend`:

```powershell
$env:RUN_DISPOSABLE_BACKUP_MYSQL='1'; node --test src/services/backupRecovery.disposable.test.js
```

Result: 1 passed, 0 failed. Evidence: `D:\Eduerp-New\Eduerp-backend\backups\evidence\disposable-recovery-2026-12-13.md`.

The test starts its own temporary MySQL server on a dynamic loopback port, checks that the port is not 3306 and that `@@datadir` is its own temporary directory, then verifies account denial, backup creation, integrity, readiness, a real isolated restore, hostile-dump rejection, cleanup, unchanged source counts and audit rows. Without the environment flag it skips. It does not touch the main server, `eduerp_db` or the real backup folder.

## Part B. First real backup and first isolated restore test on the main server (one step at a time)

Do the steps in order. Send me the output of each step before starting the next.

1. **Baseline (read only).** Save row counts of the live database so we can prove nothing changed.
2. **Create the backup** from the page: Settings, Backup & Recovery, Create Backup. Do not use a PowerShell shortcut. Expect a new `eduerp-<stamp>-<id>.sql.gz` and `.sha256` in the backups folder, and a row in the history.
3. **Check the file independently** (size, SHA-256 against the `.sha256` file, first and last lines of the dump) and press Verify on the page. Both must agree.
4. **Create the restore account (DBA, after approval).** Create it with the proposal, then prove the boundary: `SHOW GRANTS`, then two commands that must fail (read `eduerp_db.users`, drop `eduerp_db`).
5. **Tell the backend about the account** by adding `RESTORE_DB_USER` and `RESTORE_DB_PASSWORD` to `.env` (append only; never overwrite the file; never commit it), then restart the backend.
6. **Readiness.** The page must show every check green, including "may create a temporary test database".
7. **Run the isolated restore test** from the page for the backup from step 2. All steps must pass, the test database must be removed, and "live restore performed" must stay false.
8. **After-check (read only).** No `eduerp_restore_check_%` database is left. The live counts equal step 1.

Exact commands for each step are given in the chat one step at a time. Failure drills (a missing mysql client, a wrong password, a damaged archive) are covered by the automated tests. Run a live drill only on a copy of the database, never on production.

## Part C. Disaster recovery, DBA-assisted (live database lost or corrupt)

Only the database administrator performs these steps, with the system owner present and a written approval for step 4.

1. **Freeze.** Stop the backend (`node` process) so nothing writes. Tell users the system is down.
2. **Keep the evidence.** Do not delete the damaged database. If it still starts, dump it first: `mysqldump --single-transaction eduerp_db` to a new file.
3. **Pick the backup.** Choose the newest backup that has a `Verified` integrity check and a **passed isolated restore test**. If none has, run Part B step 7 on the candidate first.
4. **Restore into a new database, never over the old one.** Create `eduerp_db_recovered_<yyyymmdd>`, unzip the backup, load it with `mysql`. Compare table counts and key row counts (users, students, faculty, attendance, results) with the last known figures.
5. **Switch.** Give `eduerp_user` SELECT, INSERT, UPDATE, DELETE on the new database only. Point `DB_NAME` in `.env` at it. Start the backend. Test sign-in and three modules.
6. **Record.** Save the commands, outputs, the backup used, the time lost (data since the backup is lost) and who approved.
7. **Later, after a week of normal use,** the owner may approve removing the old damaged database. Never earlier.

Rollback: stop the backend, set `DB_NAME` back, restart. The old database was never changed.

## Known limits (be honest about them)

- Backups sit on the same computer as the database. A disk failure loses both. Copy the `.sql.gz` and `.sha256` files to another machine or drive after each backup.
- The disposable test proves the restore workflow and account boundaries. It does not prove that the main MySQL server has the proposed account or that its DBA has run the proposal.
- The restore test proves the dump loads and the tables exist. It does not compare row data with the live database.
- Retention confirmation tokens live in server memory. A backend restart makes the admin ask again.
