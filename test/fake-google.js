const assert = require('node:assert'), vm = require('node:vm'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
module.exports = function load() {
  const sheets = new Map(), files = new Map(), props = {}, cache = new Map(), logs = [];
  // imitate Sheets: a leading ' means plain text; other text that looks like a number or date would be converted
  const put = v => typeof v !== 'string' ? v : v.startsWith("'") ? v.slice(1) : v === '' ? '' : /^[=+]/.test(v) || !isNaN(v) || /^\d{4}-\d\d-\d\d/.test(v) ? { converted: v } : v;
  const sheet = () => {
    const d = [];
    let max = 20; // small on purpose, to prove the backend adds rows
    const range = (r, c, n = 1, m = 1) => (assert.ok(r + n - 1 <= max, 'row out of bounds'), {
      setValues(v) { v.forEach((row, i) => { d[r - 1 + i] ||= []; row.forEach((x, j) => d[r - 1 + i][c - 1 + j] = put(x)); }); return this; },
      clearContent() { for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) if (d[r - 1 + i]) d[r - 1 + i][c - 1 + j] = ''; },
      setFontWeight() { return this; },
    });
    const last = () => { let n = d.length; while (n && !d[n - 1]?.some(x => x !== '')) n--; return n; };
    return { getMaxRows: () => max, insertRowsAfter: (_, k) => max += k, getRange: range, getLastRow: last, setFrozenRows() {}, getDataRange: () => ({ getValues: () => d.slice(0, last()).map(r => [...r]) }) };
  };
  const file = blob => { const id = crypto.randomUUID(); const f = { getId: () => id, getBlob: () => ({ getBytes: () => blob.bytes }), setTrashed: () => files.delete(id) }; files.set(id, f); return f; };
  const ctx = {
    console: { log: m => logs.push(m), error: console.error },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets.get(n), insertSheet: n => (sheets.set(n, sheet()), sheets.get(n)) }), flush() {} },
    DriveApp: { createFolder: () => ({ getId: () => 'folder' }), getFolderById: () => ({ createFile: file }), getFileById: id => files.get(id) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k], setProperty: (k, v) => props[k] = v }) },
    CacheService: { getScriptCache: () => ({ get: k => cache.get(k), put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: s => ({ setMimeType() { return this; }, text: s }) },
    Utilities: {
      DigestAlgorithm: {}, Charset: {}, getUuid: () => crypto.randomUUID(),
      computeDigest: (_, s) => [...new Int8Array(crypto.createHash('sha256').update(s).digest())],
      formatDate: () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 19).replace('T', ' '),
      base64Decode: s => Buffer.from(s, 'base64'), base64Encode: b => Buffer.from(b).toString('base64'),
      newBlob: bytes => ({ bytes }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8'), ctx);
  ctx.setup();
  return { ctx, logs, files, post: body => ctx.doPost({ postData: { contents: body } }).text };
};
