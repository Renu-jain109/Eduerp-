'use strict';
// Isolated screenshot instance: no server.js scheduler and no business write endpoints.
const path = require('path');
const http = require('http');
const backendDir = path.resolve(__dirname, '../Eduerp-backend');
process.chdir(backendDir);
const express = require(path.join(backendDir, 'node_modules/express'));
const db = require(path.join(backendDir, 'src/config/db'));
const guard = express();
guard.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
      (req.method === 'POST' && ['/api/auth/login', '/api/auth/logout'].includes(req.path))) return next();
  return res.status(403).json({ success: false, message: 'Screenshot instance is read-only.' });
});
const frontend = express();
frontend.use('/api', (req, res) => {
  const proxy = http.request({ hostname: '127.0.0.1', port: 5317, method: req.method,
    path: req.originalUrl, headers: req.headers }, upstream => {
    res.writeHead(upstream.statusCode, upstream.headers); upstream.pipe(res);
  });
  proxy.on('error', () => { if (!res.headersSent) res.status(502).end(); });
  req.pipe(proxy);
});
frontend.use(express.static(path.join(__dirname, 'browser')));
frontend.use((req, res) => res.sendFile(path.join(__dirname, 'browser/index.html'), { dotfiles: 'allow' }));
(async () => {
  const [[row]] = await db.query('SELECT DATABASE() AS database_name');
  if (row.database_name !== 'eduerp_restore_verify_20261224_0610') throw Error('Unexpected database');
  guard.use(require(path.join(backendDir, 'src/app')));
  guard.listen(5317, '127.0.0.1');
  frontend.listen(5318, '127.0.0.1');
})().catch(() => process.exit(1));
