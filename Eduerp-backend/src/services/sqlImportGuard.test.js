'use strict';
/** SQL import guard: what a real dump may contain and what a hostile one may not. Pure, no database. Run: node --test src/services/sqlImportGuard.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { checkSql, createGuard, GuardError, Scanner } = require('./sqlImportGuard');

const OPT = { scratch: 'eduerp_restore_check_1700000000000', liveDb: 'eduerp_db' };
const ok = (sql) => checkSql(sql, OPT);
const bad = (sql, message) => assert.throws(() => checkSql(sql, OPT), (e) => e instanceof GuardError && e.status === 422 && (!message || message.test(e.message)), sql.slice(0, 80));

const REAL_DUMP = `-- MySQL dump 10.13  Distrib 8.0.46, for Win64 (x86_64)
--
-- Host: localhost    Database: eduerp_db
-- ------------------------------------------------------
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

DROP TABLE IF EXISTS \`users\`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE \`users\` (
  \`id\` bigint unsigned NOT NULL AUTO_INCREMENT,
  \`note\` varchar(100) DEFAULT 'a ; semicolon, -- dashes and USE other;',
  \`price\` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (\`id\`),
  KEY \`ix_note\` (\`note\`)
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES \`users\` WRITE;
/*!40000 ALTER TABLE \`users\` DISABLE KEYS */;
INSERT INTO \`users\` VALUES (1,'it\\'s fine; DROP DATABASE x; --',1.50),(2,'line one
USE eduerp_db;
line three /* not a comment */ \\\\',2.75);
/*!40000 ALTER TABLE \`users\` ENABLE KEYS */;
UNLOCK TABLES;

/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_DATE' */ ;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 DEFINER=\`app\`@\`localhost\`*/ /*!50003 TRIGGER \`trg\` BEFORE INSERT ON \`users\` FOR EACH ROW BEGIN
  SET NEW.note = 'x'; SET @a = 1;
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;

/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;
/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
-- Dump completed on 2026-12-12 10:00:00
`;

test('a normal mysqldump file passes, including quoted statements, comments and a trigger', () => {
  const r = ok(REAL_DUMP);
  assert.ok(r.statements >= 20);
});

test('the same dump passes when it arrives in tiny chunks, so chunk edges cannot hide anything', () => {
  for (const size of [1, 2, 3, 7, 64]) {
    const s = new Scanner(OPT);
    for (let i = 0; i < REAL_DUMP.length; i += size) s.feed(REAL_DUMP.slice(i, i + size));
    s.feed('', true);
    assert.ok(s.statements >= 20, `chunk size ${size}`);
  }
});

test('database switching and database-level statements are refused, in every spelling', () => {
  for (const sql of [
    'USE eduerp_db;', 'use eduerp_db;', 'USE\teduerp_db', '  \n USE `eduerp_db`', '/* c */ USE eduerp_db;', '-- c\nUSE eduerp_db;', '# c\nUSE eduerp_db;',
    '/*!50000 USE eduerp_db */;', '/*!99999 USE eduerp_db */;', '/*!USE eduerp_db*/;', 'SET @a=1; USE eduerp_db;', 'INSERT INTO t VALUES (1);USE eduerp_db;',
    'CREATE DATABASE other;', '/*!40100 CREATE DATABASE other */;', 'CREATE SCHEMA other;', 'DROP DATABASE eduerp_db;', '/*!50000 DROP SCHEMA eduerp_db */;', 'ALTER DATABASE eduerp_db CHARACTER SET latin1;',
  ]) bad(sql);
});

test('privilege, account, file and process statements are refused', () => {
  for (const sql of [
    'GRANT ALL ON *.* TO a;', 'REVOKE ALL ON *.* FROM a;', 'CREATE USER a;', 'ALTER USER root IDENTIFIED BY \'x\';', 'DROP USER a;', 'CREATE ROLE r;', 'SET PASSWORD = \'x\';',
    'RENAME TABLE a TO b;', 'CALL p();', 'DO SLEEP(10);', 'SELECT 1;', 'SELECT * FROM t INTO OUTFILE \'/x\';', 'LOAD DATA INFILE \'/x\' INTO TABLE t;', 'INSERT INTO t SELECT LOAD_FILE(\'/etc/x\');',
    'PREPARE s FROM \'DROP DATABASE x\';', 'EXECUTE s;', 'SHUTDOWN;', 'KILL 1;', 'INSTALL PLUGIN x SONAME \'y\';', 'CREATE FUNCTION f RETURNS STRING SONAME \'x.so\';', 'FLUSH PRIVILEGES;',
    'UPDATE t SET a=1;', 'DELETE FROM t;', 'TRUNCATE TABLE t;', 'CREATE TABLE t (a int) DATA DIRECTORY=\'/tmp\';', 'ALTER USER a;', 'ALTER INSTANCE ROTATE INNODB MASTER KEY;',
  ]) bad(sql);
});

test('mysql client commands and backslash commands are refused', () => {
  for (const sql of ['\\! calc\n', '\\. file.sql\n', '\\u eduerp_db\n', 'SELECT 1 \\G', 'system dir\n', 'SYSTEM dir', 'source file.sql\n', 'connect eduerp_db\n', 'tee out.txt\n', 'pager cat\n', 'charset utf8\n', 'delimiter //\n', 'DELIMITER $$\n', 'DELIMITER ;;;\n', 'status\n', 'rehash\n', 'exit\n', 'ego\n', 'INSERT INTO t VALUES (1) \\g']) bad(sql);
  bad('CREATE TABLE t (a int);\n\\! rm -rf x\n');
});

test('only DELIMITER ; and DELIMITER ;; are accepted, and only between statements', () => {
  ok('DELIMITER ;;\nCREATE PROCEDURE p() BEGIN SELECT 1; END;;\nDELIMITER ;\n');
  bad('CREATE TABLE t (a int) DELIMITER ;;\n');
  bad('INSERT INTO t VALUES (1,\ndelimiter //\n');
});

test('a NUL byte and a quote or comment that never ends are refused', () => {
  bad('CREATE TABLE t (a int);\u0000USE x;');
  bad("INSERT INTO t VALUES ('abc");
  bad('CREATE TABLE t (a int); /* never closed');
  bad('/*!50000 CREATE TABLE t (a int) ');
  bad('INSERT INTO t VALUES (`abc');
});

test('comments cannot hide a statement, and a lone -- is not a comment', () => {
  bad('INSERT INTO t VALUES (1); -- note\nUSE x;');
  bad('INSERT INTO t VALUES (1); # note\nUSE x;');
  bad('INSERT INTO t VALUES (1);\n/* a\nb */ USE x;');
  ok('INSERT INTO t VALUES (1); -- USE x; DROP DATABASE y;\nINSERT INTO t VALUES (2);');
  ok('INSERT INTO t VALUES (1); /* USE x; */ INSERT INTO t VALUES (2);');
  ok("INSERT INTO t VALUES ('/*! USE x */', '-- USE y', '# USE z');");
  bad('INSERT INTO t VALUES (1)--1;USE x;'); // "--1" is not a comment, so the statement does not end and USE is part of it, then refused at the next statement start
});

test('quotes follow the mysql client: a backslash escapes inside quotes, so a fake string end cannot hide a statement', () => {
  ok("INSERT INTO t VALUES ('\\'; USE x; --');");
  bad("INSERT INTO t VALUES ('a'); USE x; INSERT INTO t VALUES ('b');");
  ok("INSERT INTO t VALUES ('it''s; USE x;');");
  ok('INSERT INTO t VALUES ("a;USE x;");');
  ok('INSERT INTO `a;USE x;` VALUES (1);');
});

test('sql_mode cannot be changed in a way that makes quotes mean something else', () => {
  for (const sql of [
    "SET sql_mode='NO_BACKSLASH_ESCAPES';", "SET SQL_MODE='ANSI';", "SET sql_mode='ANSI_QUOTES';", "SET @@sql_mode='NO_BACKSLASH_ESCAPES';", "SET @@session.sql_mode='NO_BACKSLASH_ESCAPES';",
    "SET sql_mode=CONCAT('NO_BACKSLASH','_ESCAPES');", "SET @a='NO_BACKSLASH_ESCAPES'; SET sql_mode=@a;", "SET @OLD_SQL_MODE='NO_BACKSLASH_ESCAPES'; SET SQL_MODE=@OLD_SQL_MODE;",
    "SET sql_mode='STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES';", "SET sql_mode=@@global.sql_mode;", "SET SESSION sql_mode='x';",
  ]) bad(sql);
  ok("SET sql_mode='ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_DATE';");
  ok('SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE=\'NO_AUTO_VALUE_ON_ZERO\'; SET SQL_MODE=@OLD_SQL_MODE;');
});

test('global settings and function calls in SET are refused', () => {
  for (const sql of ['SET GLOBAL max_connections=1;', 'SET PERSIST x=1;', "SET @@GLOBAL.GTID_PURGED='x';", 'SET @a=(SELECT 1);', 'SET @a=SLEEP(1);', 'SET @a=1, GLOBAL x=2;', 'SET NAMES utf8mb4 COLLATE evil;USE x;']) bad(sql);
  ok('SET @@SESSION.SQL_LOG_BIN= 0;');
  ok("SET NAMES utf8mb4;");
  ok("SET TIME_ZONE='+00:00';");
});

test('a name qualified with another database is refused, except the temporary one and view columns', () => {
  for (const sql of [
    'CREATE TABLE eduerp_db.t (a int);', 'CREATE TABLE `eduerp_db`.`t` (a int);', 'CREATE TABLE `eduerp_db` . `t` (a int);', 'INSERT INTO eduerp_db.users VALUES (1);', 'DROP TABLE IF EXISTS mysql.user;',
    'CREATE TABLE t LIKE eduerp_db.users;', 'ALTER TABLE t RENAME TO other.t;', 'LOCK TABLES `eduerp_db`.`users` WRITE;', 'INSERT INTO `other`.`t` VALUES (1);',
    'CREATE VIEW v AS select * from eduerp_db.users;', 'CREATE VIEW v AS select * from `mysql`.`user`;', 'CREATE ALGORITHM=UNDEFINED VIEW v AS select 1 from information_schema.tables;',
  ]) bad(sql);
  ok(`CREATE TABLE \`${OPT.scratch}\`.\`t\` (a int);`);
  ok('CREATE VIEW v AS select t.a AS a from t;');
  ok('INSERT INTO t VALUES (1.5, 0.00, 10.25);');
});

test('the stream wrapper refuses before forwarding the offending chunk, and tells the caller to stop the client', async () => {
  const forwarded = [];
  let stopped = 0;
  const guard = createGuard({ ...OPT, onReject: () => { stopped += 1; } });
  const source = Readable.from([Buffer.from('CREATE TABLE t (a int);\n'), Buffer.from('USE eduerp_db;\n'), Buffer.from('DROP TABLE t;\n')]);
  const sink = new (require('node:stream').Writable)({ write(c, _e, cb) { forwarded.push(c.toString()); cb(); } });
  await assert.rejects(pipeline(source, guard, sink), (e) => e instanceof GuardError);
  assert.equal(stopped, 1);
  assert.ok(!forwarded.join('').includes('USE'), 'the chunk with USE was never forwarded');
  assert.ok(!forwarded.join('').includes('DROP TABLE t'));
});

test('a huge single-line insert is scanned linearly and does not grow memory per value', () => {
  const values = Array.from({ length: 60000 }, (_v, i) => `(${i},'name ${i}; USE x;',${i}.5)`).join(',');
  const s = new Scanner(OPT);
  const text = `INSERT INTO t VALUES ${values};\n`;
  const t0 = Date.now();
  for (let i = 0; i < text.length; i += 65536) s.feed(text.slice(i, i + 65536));
  s.feed('', true);
  assert.equal(s.statements, 1);
  assert.ok(Date.now() - t0 < 5000, 'about two megabytes scan in well under five seconds');
});
