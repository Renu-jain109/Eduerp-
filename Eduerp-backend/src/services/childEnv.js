'use strict';

/**
 * The environment for mysql and mysqldump child processes.
 * Only what the programs need to start is passed. The parent environment (JWT_SECRET, the application's DB password,
 * mail credentials, API keys and so on) is never inherited. The one secret passed is the password of the account the
 * child connects as, through MYSQL_PWD, which keeps it off the command line.
 */
const PASS_THROUGH = ['PATH', 'SystemRoot', 'windir', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL'];

function childEnv(password = '') {
  const env = {};
  for (const key of PASS_THROUGH) if (process.env[key] !== undefined) env[key] = process.env[key];
  env.MYSQL_PWD = String(password ?? '');
  return env;
}

module.exports = { childEnv, PASS_THROUGH };
