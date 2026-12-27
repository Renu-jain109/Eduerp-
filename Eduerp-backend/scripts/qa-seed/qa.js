'use strict';
const mysqlSrv = require('./qa-mysql');

const HELP = `EduERP QA seed (isolated database only)

  qa mysql init|start|stop|status    private MySQL on 127.0.0.1:3317 (never the shared server)
  qa db-init [--no-pending]          build schema + academic baseline in eduerp_qa_seed (reads shared DB read-only)
  qa plan                            dry run: planned inserts vs rows already present (writes nothing)
  qa seed --approve eduerp_qa_seed   insert missing QA rows (single transaction, idempotent)
  qa counts                          seed-owned row counts per table
  qa verify                          relationship/integrity checks + app/schema probes
  qa cleanup                         dry run of cleanup (lists seed-owned rows)
  qa cleanup --execute --approve eduerp_qa_seed   delete seed-owned rows only
  qa app [--port 3000]               run a separate backend against the QA DB (shared .env untouched)
  qa passwords [--apply --approve eduerp_qa_seed]   set QA_SEED_PASSWORD on the 6 QA logins (dry run by default)
qa login-check [--url http://127.0.0.1:3100]   real API login test against 'qa app'
qa env                             print the env vars that qa app injects (no secrets)
`;

const flag = (args, name) => { const i = args.indexOf(name); return i === -1 ? undefined : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const show = r => console.log(JSON.stringify(r, null, 2));

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case 'mysql': return mysqlSrv.run(args[0]);
    case 'db-init': return console.log((await require('./db-init').run({ withPending: !args.includes('--no-pending') })).join('\n'));
    case 'plan': {
      const r = await require('./seed').plan(); console.table(r.rows);
      console.log(`DRY RUN on ${r.database}: ${r.insertTotal} rows would be inserted, ${r.existingTotal} already present. Nothing written.`);
      if (r.problems.length) { console.log('PLAN LINT PROBLEMS:\n - ' + r.problems.join('\n - ')); process.exitCode = 1; } else console.log('Plan lint: OK (columns, NOT NULL, enums, lengths, unique keys).');
      return;
    }
    case 'seed': { const r = await require('./seed').apply({ approve: flag(args, '--approve') }); console.table(r.rows); return console.log(`Seeded ${r.database}: ${r.created} inserted, ${r.existing} already present.`); }
    case 'counts': { const r = await require('./seed').counts(); console.table(r.rows); return console.log(`Seed-owned rows in ${r.database}: ${r.seedOwnedTotal}`); }
    case 'verify': { const r = await require('./seed').verify(); console.table(r.results); console.table(r.probes); console.log(r.ok ? 'VERIFY OK' : 'VERIFY FAILED'); if (!r.ok) process.exitCode = 1; return; }
    case 'cleanup': return show(await require('./seed').cleanup({ execute: args.includes('--execute'), approve: flag(args, '--approve') }));
    case 'app': { // separate backend process pointed at the QA DB; .env files are not touched (dotenv never overrides preset vars)
      const lib = require('./lib'); const q = lib.qaConfig(); lib.assertIsolated(lib.sharedConfig(), q);
      const port = String(flag(args, '--port') || 3000);
      console.log(`Starting backend on http://localhost:${port} against ${q.database} (127.0.0.1:${q.port}). Press Ctrl+C to stop.`);
      const child = require('node:child_process').spawn(process.execPath, ['src/server.js'], { cwd: require('node:path').join(__dirname, '..', '..'), stdio: 'inherit',
        env: { ...process.env, DB_HOST: q.host, DB_PORT: String(q.port), DB_USER: q.user, DB_PASSWORD: q.password, DB_NAME: q.database, PORT: port, FRONTEND_ORIGIN: 'http://localhost:4500' } });
      return new Promise(res => child.on('exit', res));
    }
    case 'passwords': { const r = await require('./set-passwords').run({ apply: args.includes('--apply'), approve: flag(args, '--approve') }); console.table(r.report); return console.log(r.applied ? ('Passwords applied in ' + r.database) : ('DRY RUN on ' + r.database + ' (127.0.0.1:' + r.port + '). Nothing written.')); }
    case 'login-check': { const r = await require('./login-check').run({ base: flag(args, '--url') || undefined }); console.table(r.results); console.log(r.ok ? 'LOGIN CHECK OK' : 'LOGIN CHECK FAILED'); if (!r.ok) process.exitCode = 1; return; }
    case 'env': {
      const { qaConfig } = require('./lib'); const q = qaConfig();
      return console.log(['DB_HOST=' + q.host, 'DB_PORT=' + q.port, 'DB_USER=qa_seed', 'DB_PASSWORD=<see ' + require('./lib').QA_ENV_FILE + '>', 'DB_NAME=' + q.database, 'PORT=3100'].join('\n'));
    }
    default: return console.log(HELP);
  }
}
main().catch(e => { console.error('ERROR: ' + (e.message || e)); process.exitCode = 1; });
