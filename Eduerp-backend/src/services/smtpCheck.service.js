const dns = require('node:dns').promises;
const net = require('node:net');
const tls = require('node:tls');

// An SMTP check reaches out to an address an administrator typed in, so private networks are refused.
function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const value = address.toLowerCase();
  if (value.startsWith('::ffff:')) return isPrivateAddress(value.slice(7));
  return value === '::' || value === '::1' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80');
}

function fail(status, message) { return Object.assign(new Error(message), { status }); }

async function check({ host, port, secure }) {
  if (!host) throw fail(400, 'Save the SMTP host before testing the connection.');
  let address;
  try {
    const result = await dns.lookup(host, { all: false });
    address = result.address;
  } catch { throw fail(502, 'The SMTP host name could not be resolved.'); }
  if (isPrivateAddress(address)) throw fail(400, 'The SMTP host must be a public mail server.');

  return new Promise((resolve, reject) => {
    const options = { host: address, port, servername: host, timeout: 8000 };
    const socket = secure && port === 465 ? tls.connect(options) : net.connect(options);
    let buffer = '';
    let done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      socket.destroy();
      error ? reject(error) : resolve(value);
    };
    socket.setEncoding('utf8');
    socket.once('timeout', () => finish(fail(502, 'The SMTP server did not respond in time.')));
    socket.once('error', error => finish(fail(502, `Could not connect to the SMTP server (${error.code || 'network error'}).`)));
    socket.on('data', chunk => {
      buffer += chunk;
      if (!buffer.includes('\n')) return;
      const line = buffer.split(/\r?\n/)[0];
      if (/^220[ -]/.test(line)) {
        try { socket.write('QUIT\r\n'); } catch { /* connection already closed */ }
        finish(null, { reachable: true, greeting: line.slice(0, 120) });
      } else finish(fail(502, 'The server answered, but it did not look like an SMTP service.'));
    });
  });
}

module.exports = { check };
