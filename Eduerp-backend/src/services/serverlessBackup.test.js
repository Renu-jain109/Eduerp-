'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('Vercel backup attempts fail before any database or filesystem work', async () => {
  const previous = process.env.VERCEL;
  process.env.VERCEL = '1';
  try {
    const backup = require('./systemBackup.service');
    await assert.rejects(backup.run('manual', null), error => error.status === 503);
    assert.doesNotThrow(() => backup.startScheduler());
  } finally {
    if (previous === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous;
  }
});
