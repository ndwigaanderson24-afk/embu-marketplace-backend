// routes/tempBackupRoutes.js
// TEMPORARY one-off database backup download. Delete this file (and its line
// in server.js, and the BACKUP_KEY setting on Render) as soon as the backup
// has been downloaded and checked.
//
// Open:  https://<your-backend>/api/tmp-backup?key=<BACKUP_KEY>
// Without the right key it answers "Not found", exactly like a missing page.
// It only READS the database. It never changes anything.

const express = require('express');
const crypto = require('crypto');
const pool = require('../db');

const router = express.Router();

const q = (n) => '`' + String(n).replace(/`/g, '``') + '`';

function lit(v) {
  if (v === null || v === undefined) return 'NULL';
  if (Buffer.isBuffer(v)) return v.length ? '0x' + v.toString('hex') : "''";
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (v instanceof Date) return "'" + v.toISOString().slice(0, 19).replace('T', ' ') + "'";
  if (typeof v === 'object') v = JSON.stringify(v);
  return "'" + String(v)
    .replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\x1a/g, '\\Z') + "'";
}

function keyOk(given) {
  const real = process.env.BACKUP_KEY || '';
  if (real.length < 24) return false; // refuse to run with a weak or missing key
  const a = Buffer.from(real);
  const b = Buffer.from(String(given || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

router.get('/', async (req, res) => {
  if (!keyOk(req.query.key)) return res.status(404).send('Not found');

  const w = (s) => new Promise((r) => (res.write(s) ? r() : res.once('drain', r)));
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="kenlynk-backup.sql"');
  res.setHeader('Cache-Control', 'no-store');

  try {
    await w(`-- KenLynk backup taken ${new Date().toISOString()}\n`);
    await w("SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\nSET UNIQUE_CHECKS=0;\nSET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';\n\n");

    const [objs] = await pool.query('SHOW FULL TABLES');
    const key = Object.keys(objs[0]).find((k) => k.startsWith('Tables_in_')) || Object.keys(objs[0])[0];
    const tables = objs.filter((o) => o.Table_type === 'BASE TABLE').map((o) => o[key]);
    const views = objs.filter((o) => o.Table_type === 'VIEW').map((o) => o[key]);

    let totalRows = 0;
    for (const t of tables) {
      const [[row]] = await pool.query(`SHOW CREATE TABLE ${q(t)}`);
      await w(`-- Table ${t}\nDROP TABLE IF EXISTS ${q(t)};\n${row['Create Table']};\n\n`);
      const [cols] = await pool.query(`SHOW COLUMNS FROM ${q(t)}`);
      const colList = cols.map((c) => q(c.Field)).join(',');
      let offset = 0, count = 0;
      const BATCH = 500;
      for (;;) {
        const [rows] = await pool.query(`SELECT * FROM ${q(t)} LIMIT ${BATCH} OFFSET ${offset}`);
        if (!rows.length) break;
        const values = rows.map((r) => '(' + cols.map((c) => lit(r[c.Field])).join(',') + ')').join(',\n');
        await w(`INSERT INTO ${q(t)} (${colList}) VALUES\n${values};\n`);
        count += rows.length; offset += rows.length;
        if (rows.length < BATCH) break;
      }
      const [[cnt]] = await pool.query(`SELECT COUNT(*) AS n FROM ${q(t)}`);
      if (Number(cnt.n) !== count) throw new Error(`Row count mismatch in ${t}: ${cnt.n} vs ${count}`);
      await w(`-- ${t}: ${count} rows\n\n`);
      totalRows += count;
    }
    for (const v of views) {
      const [[row]] = await pool.query(`SHOW CREATE VIEW ${q(v)}`);
      await w(`-- View ${v}\nDROP VIEW IF EXISTS ${q(v)};\n${row['Create View']};\n\n`);
    }
    await w(`SET FOREIGN_KEY_CHECKS=1;\nSET UNIQUE_CHECKS=1;\n-- END OF BACKUP: ${tables.length} tables, ${totalRows} rows\n`);
    res.end();
  } catch (e) {
    console.error('tmp-backup failed:', e.message);
    try { res.write(`\n-- BACKUP FAILED: ${e.message}\n`); } catch (_) {}
    res.end();
  }
});

module.exports = router;
