'use strict';

// One backup or restore check at a time per server process. The database row check in
// systemBackup.service covers other processes; this closes the gap between "check" and "insert".
let holder = null;

function acquire(name) {
  if (holder) throw Object.assign(new Error(`A ${holder} is already running. Wait for it to finish.`), { status: 409 });
  holder = name;
  let released = false;
  return () => { if (!released && holder === name) { holder = null; released = true; } };
}

module.exports = { acquire, current: () => holder };
