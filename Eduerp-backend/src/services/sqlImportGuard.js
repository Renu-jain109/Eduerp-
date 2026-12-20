'use strict';
/**
 * Defence in depth for the isolated restore test. The PRIMARY boundary is database isolation: the recovery account can only
 * touch eduerp_restore_check_* databases (see recoveryAccount.js), so even a dump that got past this guard cannot reach the main
 * database. This guard stops a hostile or damaged dump before it is sent to the mysql client at all.
 *
 * It reads the dump the way the mysql client does (quotes, backslash escapes inside ' and ", -- and # comments, block comments,
 * executable comments, DELIMITER) and allows only what a mysqldump file needs:
 *   statements  CREATE TABLE/VIEW/INDEX/TRIGGER/PROCEDURE/FUNCTION/EVENT, DROP of the same, ALTER TABLE, INSERT/REPLACE,
 *               LOCK/UNLOCK TABLES, SET (simple session settings only), and DELIMITER ; or ;;
 *   refused     everything else: USE, CREATE/DROP/ALTER DATABASE, GRANT, REVOKE, CREATE USER, RENAME, CALL, LOAD, SELECT,
 *               PREPARE/EXECUTE, SHUTDOWN, KILL, client commands (source, system, \!, \., \u, connect, tee, pager ...),
 *               a backslash outside quotes, a NUL byte, a custom DELIMITER, SET GLOBAL/PERSIST, and any schema-qualified name
 *               that is not the temporary database (views may qualify names, but never with the main or a system schema).
 * Executable comments (/*! ... *) are scanned as code, never skipped.
 * The mysql client splits statements without knowing the server's sql_mode, and it sends several statements at once. A dump
 * that switches the server to NO_BACKSLASH_ESCAPES or ANSI mode could therefore hide a statement inside a "string". So sql_mode
 * may only be set to a plain list of mode names without BACKSLASH or ANSI, or restored from the standard saved variables.
 */
class GuardError extends Error {
  constructor(message) { super(message); this.name = 'GuardError'; this.status = 422; }
}

const FIRST_WORDS = new Set(['CREATE', 'DROP', 'ALTER', 'INSERT', 'REPLACE', 'LOCK', 'UNLOCK', 'SET']);
const CREATE_NEXT = new Set(['TABLE', 'TEMPORARY', 'VIEW', 'OR', 'ALGORITHM', 'DEFINER', 'SQL', 'TRIGGER', 'PROCEDURE', 'FUNCTION', 'EVENT', 'INDEX', 'UNIQUE', 'FULLTEXT', 'SPATIAL']);
const DROP_NEXT = new Set(['TABLE', 'VIEW', 'TRIGGER', 'PROCEDURE', 'FUNCTION', 'EVENT', 'INDEX']);
const BAD_WORDS = new Set(['OUTFILE', 'DUMPFILE', 'INFILE', 'LOAD_FILE', 'DIRECTORY', 'SLEEP', 'BENCHMARK', 'SONAME', 'DELIMITER']);
const SYSTEM_SCHEMAS = new Set(['mysql', 'sys', 'information_schema', 'performance_schema']);
/** Session settings a mysqldump file sets. User variables (@name) are also allowed. Anything else, such as PASSWORD, is refused. */
const SET_VARIABLES = new Set([
  'character_set_client', 'character_set_results', 'character_set_connection', 'collation_connection', 'time_zone', 'unique_checks',
  'foreign_key_checks', 'sql_mode', 'sql_notes', 'sql_log_bin', 'sql_quote_show_create', 'autocommit',
]);
const MAX_HEAD = 2000;
const MAX_LIT = 300;
const isWordChar = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c === 64 || c >= 128;
const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12;

class Scanner {
  constructor({ scratch = '', liveDb = '' } = {}) {
    this.scratch = String(scratch).toLowerCase();
    this.live = String(liveDb).toLowerCase();
    this.mode = 'code'; // code | sq | dq | bq | line | block
    this.exec = false; // inside /*! ... */
    this.delim = ';';
    this.carry = '';
    this.statements = 0;
    this.bytes = 0;
    this.resetStatement();
  }

  resetStatement() {
    this.words = []; this.head = ''; this.lits = []; this.lit = ''; this.word = ''; this.wordIsIdent = false;
    this.prev = null; // last token: { type: 'word'|'num'|'bq'|'dot'|'other', text }
    this.pendingDot = false; this.isView = false; this.started = false; this.setDepth = 0;
  }

  fail(message) { throw new GuardError(`The backup contains ${message}, which is not allowed in a restore test.`); }

  append(text) { if (this.head.length < MAX_HEAD) this.head += text; }

  endWord() {
    if (!this.word) return;
    const w = this.word; this.word = '';
    const up = w.toUpperCase();
    const numeric = /^[0-9]/.test(w);
    if (!numeric) this.checkWord(w, up);
    if (this.pendingDot && this.prev && this.prev.type === 'dot') this.qualified(this.prev.qualifier);
    this.pendingDot = false;
    this.prev = { type: numeric ? 'num' : 'word', text: w };
    this.append(`${up} `);
  }

  checkWord(w, up) {
    if (BAD_WORDS.has(up)) this.fail(`the keyword ${up}`);
    if (this.words.length < 8) this.words.push(up);
    const n = this.words.length;
    const first = this.words[0];
    if (!this.started) {
      this.started = true;
      if (!FIRST_WORDS.has(first)) this.fail('a statement or client command that is not part of a backup');
    }
    if (n === 2 && first === 'CREATE' && !CREATE_NEXT.has(up)) this.fail(`CREATE ${up}`);
    if (n === 2 && first === 'DROP' && !DROP_NEXT.has(up)) this.fail(`DROP ${up}`);
    if (n === 2 && first === 'ALTER' && up !== 'TABLE') this.fail(`ALTER ${up}`);
    if (n === 2 && first === 'LOCK' && up !== 'TABLES' && up !== 'TABLE') this.fail('LOCK of something other than tables');
    if (n === 2 && first === 'UNLOCK' && up !== 'TABLES' && up !== 'TABLE') this.fail('UNLOCK of something other than tables');
    if (n === 3 && first === 'CREATE' && this.words[1] === 'SPATIAL' && up === 'REFERENCE') this.fail('CREATE SPATIAL REFERENCE SYSTEM');
    if (up === 'VIEW' && first === 'CREATE') this.isView = true;
    if (first === 'CREATE' && n <= 6 && this.words.slice(1).includes('VIEW')) this.isView = true;
  }

  qualified(schema) {
    const s = String(schema).toLowerCase();
    if (s.startsWith('@@')) return;
    if ((s === 'new' || s === 'old') && this.words[0] === 'CREATE' && this.words.slice(1, 8).includes('TRIGGER')) return; // NEW.col and OLD.col in a trigger body
    if (this.isView) { if (s === this.live || SYSTEM_SCHEMAS.has(s)) this.fail('a view that reads the main or a system database'); return; }
    if (s !== this.scratch) this.fail(`a name qualified with another database (${/^[A-Za-z0-9_$]{1,64}$/.test(s) ? s : 'unusual name'})`);
  }

  token(type, text) {
    if (this.pendingDot && this.prev && this.prev.type === 'dot') this.qualified(this.prev.qualifier);
    this.pendingDot = false;
    this.prev = { type, text };
  }

  dot() {
    const p = this.prev;
    const asSchema = p && (p.type === 'bq' || (p.type === 'word' && !p.text.startsWith('@')) || (p.type === 'word' && p.text.startsWith('@@')));
    this.append('.');
    if (asSchema) { this.prev = { type: 'dot', qualifier: p.text }; this.pendingDot = true; } else this.prev = { type: 'dot', qualifier: null };
  }

  endStatement() {
    this.endWord();
    if (!this.started) { this.resetStatement(); return; }
    this.statements += 1;
    const first = this.words[0];
    if (first === 'SET') this.checkSet();
    this.resetStatement();
  }

  checkSet() {
    const text = this.head.replace(/\s+/g, ' ').replace(/\s*\.\s*/g, '.').trim();
    if (/(^|[\s,=])(GLOBAL|PERSIST|PERSIST_ONLY)\b|@@(GLOBAL|PERSIST|PERSIST_ONLY)\b/i.test(text)) this.fail('a SET of a global setting');
    if (/[()]/.test(text)) this.fail('a SET that calls a function');
    if (/^SET NAMES (\?|[A-Z0-9_]+)( COLLATE [A-Z0-9_]+)?$/.test(text)) return;
    const body = text.replace(/^SET\s+/, '');
    const lits = [...this.lits];
    for (const part of body.split(',')) {
      const m = /^\s*([@A-Za-z_][@A-Za-z0-9_.]*)\s*(?::=|=)\s*(\S+)\s*$/.exec(part.replace(/\s+(?=[:=])/, ''));
      if (!m) this.fail('an unsupported SET statement');
      const lhs = m[1].toLowerCase(), rhs = m[2];
      const variable = lhs.replace(/^@@(session\.|local\.)?/, '').replace(/^(session|local)\./, '');
      if (!/^@[a-z_]/.test(lhs) && !SET_VARIABLES.has(variable)) this.fail(`a SET of the setting ${/^[a-z0-9_.@]{1,40}$/.test(lhs) ? lhs : 'with an unusual name'}`);
      if (!/^(\?|@{1,2}[A-Za-z_][A-Za-z0-9_.]*|-?\d+|[A-Za-z_][A-Za-z0-9_]*)$/.test(rhs)) this.fail('an unsupported SET value');
      const literal = rhs === '?' ? (lits.shift() ?? '') : null;
      if (/sql_mode/.test(lhs)) {
        const lhsSaved = lhs === '@old_sql_mode' || lhs === '@saved_sql_mode';
        if (lhsSaved) { if (!/^@@(session\.)?sql_mode$/i.test(rhs)) this.fail('a SET that stores something other than the current sql_mode'); continue; }
        if (literal !== null) { if (!/^[A-Za-z_,]*$/.test(literal) || /BACKSLASH|ANSI/i.test(literal)) this.fail('a sql_mode change that alters how quotes are read'); continue; }
        if (!/^@(old_sql_mode|saved_sql_mode)$/i.test(rhs)) this.fail('a sql_mode change from an arbitrary value');
      }
    }
  }

  /** Feed text (latin1). Throws GuardError on the first violation. Only whole lines are scanned until the end, so a line-level command is never split. */
  feed(text, final = false) {
    const data = this.carry + text;
    this.bytes += text.length;
    this.isFinal = final;
    let limit = data.length;
    if (!final) {
      const nl = data.lastIndexOf('\n');
      limit = nl >= 0 ? nl + 1 : 0;
      if (data.length - limit > 8 * 1024 * 1024) limit = data.length - 12; // one enormous line: scan it anyway
    }
    let i = 0;
    for (; i < limit; i += 1) {
      const c = data.charCodeAt(i);
      switch (this.mode) {
        case 'sq':
        case 'dq': {
          const quote = this.mode === 'sq' ? 39 : 34;
          if (c === 92) { if (this.lit.length < MAX_LIT) this.lit += data[i + 1] ?? ''; i += 1; } else if (c === quote) { this.mode = 'code'; if (this.words[0] === 'SET') this.lits.push(this.lit); this.lit = ''; this.append('? '); this.token('str', ''); } else if (this.lit.length < MAX_LIT) this.lit += data[i];
          break;
        }
        case 'bq':
          if (c === 96) { this.mode = 'code'; this.append('`x` '); this.token('bq', this.lit); this.lit = ''; } else if (this.lit.length < 200) this.lit += data[i];
          break;
        case 'line':
          if (c === 10) this.mode = 'code';
          break;
        case 'block':
          if (c === 42 && data.charCodeAt(i + 1) === 47) { this.mode = 'code'; i += 1; }
          break;
        default: i = this.code(data, i, c);
      }
    }
    this.carry = data.slice(i);
    if (final) this.finish();
  }

  code(data, i, c) {
    if (c === 0) this.fail('a NUL byte');
    if (isWordChar(c)) { this.word += data[i]; return i; }
    this.endWord();
    if (this.matchesDelimiter(data, i)) { const skip = this.delim.length - 1; this.endStatement(); return i + skip; }
    if (isSpace(c)) { if (this.head && !this.head.endsWith(' ')) this.head += ' '; return i; }
    const n1 = data.charCodeAt(i + 1), n2 = data.charCodeAt(i + 2);
    if (c === 92) this.fail('a backslash command');
    if (c === 39) { this.mode = 'sq'; this.lit = ''; return i; }
    if (c === 34) { this.mode = 'dq'; this.lit = ''; return i; }
    if (c === 96) { this.mode = 'bq'; this.lit = ''; return i; }
    if (c === 35) { this.mode = 'line'; return i; }
    if (c === 45 && n1 === 45 && (isSpace(n2) || Number.isNaN(n2) || n2 < 32)) { this.mode = 'line'; return i + 1; }
    if (c === 47 && n1 === 42) {
      if (n2 === 33) { // executable comment: its content is code
        this.exec = true;
        let j = i + 3, digits = 0;
        while (digits < 6 && /[0-9]/.test(data[j] || '')) { j += 1; digits += 1; }
        return j - 1;
      }
      this.mode = 'block';
      return i + 1;
    }
    if (c === 42 && n1 === 47 && this.exec) { this.exec = false; return i + 1; }
    if (c === 46) { this.dot(); return i; }
    this.token('other', data[i]);
    this.append(data[i]);
    return i;
  }

  matchesDelimiter(data, i) { return data.startsWith(this.delim, i); }

  finish() {
    if (this.mode !== 'code' && this.mode !== 'line') this.fail('a quoted string or comment that never ends');
    if (this.mode === 'block' || this.exec) this.fail('a comment that never ends');
    this.endStatement();
  }
}

/**
 * Handle `DELIMITER xx` lines before the scanner sees them. Only `DELIMITER ;` and `DELIMITER ;;` (what mysqldump writes) are
 * accepted, and only between statements. Anything else changes how the client splits statements, so it is refused.
 */
class DelimiterAwareScanner extends Scanner {
  code(data, i, c) {
    if (!this.started && this.word === '' && this.head === '' && (c === 68 || c === 100) && /^delimiter[ \t]/i.test(data.slice(i, i + 10))) {
      const eol = data.indexOf('\n', i);
      if (eol < 0 && !this.isFinal) this.fail('an unfinished DELIMITER line');
      const line = data.slice(i + 9, eol < 0 ? data.length : eol).trim();
      if (line !== ';' && line !== ';;') this.fail('a DELIMITER change that is not ; or ;;');
      this.delim = line;
      return eol < 0 ? data.length - 1 : eol;
    }
    return super.code(data, i, c);
  }
}

/** Pure check of a whole dump held in memory. Used by tests and small files. */
function checkSql(text, options) {
  const s = new DelimiterAwareScanner(options);
  s.feed(String(text), true);
  return { ok: true, statements: s.statements };
}

/** Transform stream for the restore pipeline. `onReject` runs before the error is passed on, so the caller can stop the mysql child. */
function createGuard({ scratch, liveDb, onReject } = {}) {
  const { Transform } = require('node:stream');
  const scanner = new DelimiterAwareScanner({ scratch, liveDb });
  const reject = (error, cb) => { try { onReject && onReject(error); } catch { /* the child is already gone */ } cb(error); };
  const guard = new Transform({
    transform(chunk, _enc, cb) {
      try { scanner.feed(chunk.toString('latin1')); } catch (e) { return reject(e, cb); }
      return cb(null, chunk);
    },
    flush(cb) {
      try { scanner.feed('', true); } catch (e) { return reject(e, cb); }
      return cb();
    },
  });
  guard.stats = () => ({ statements: scanner.statements, bytes: scanner.bytes });
  return guard;
}

module.exports = { GuardError, Scanner: DelimiterAwareScanner, checkSql, createGuard };
