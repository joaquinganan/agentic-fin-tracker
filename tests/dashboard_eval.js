'use strict';
/* ---------- Dashboard: the formulas, computed ----------
 * A small evaluator for exactly what the Dashboard writes (SUMIFS by currency × rate, DATE, EDATE, SUM, INDEX on the
 * grid), run over Transactions. It checks the arithmetic, not only the formula text. */
/** today: optional () => Date for TODAY() (v1.1.95). sheetName: the sheet cellValue(r, c) reads (v1.1.116: the year grid
 * is on the Year tab); a formula may name another sheet (Year!$C$5) or a named range (RATE_USD, DASH_YEAR_NUM). */
function evaluator(ss, today, sheetName) {
  const serial = d => Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000);
  const colN = L => L.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const tx = ss.getSheetByName('Transactions').getDataRange().getValues();
  const home = sheetName || 'Dashboard';
  const cache = {};
  // each formula is evaluated with its own sheet as the one its plain references read
  let current = home;
  const valueOn = (name, r, c) => {
    const key = name + '!' + r + ',' + c;
    if (key in cache) return cache[key];
    const v = ss.getSheetByName(name).getRange(r, c).getValue();
    if (!(typeof v === 'string' && v.charAt(0) === '=')) return (cache[key] = v);
    const saved = current;
    current = name;
    try { return (cache[key] = evaluate(v.slice(1))); } finally { current = saved; }
  };
  const cellValue = (r, c) => valueOn(home, r, c);
  const match = (value, crit) => {
    const c = String(crit), m = c.match(/^(>=|<=|<>|>|<|=)?([\s\S]*)$/), op = m[1] || '=', rhs = m[2];
    const v = value && typeof value.getTime === 'function' ? serial(value) : value;   // dates from the script realm
    const num = Number(rhs);
    if (op === '=' ) return rhs === '' ? (v === '' || v === null || v === undefined) : String(v).toUpperCase() === rhs.toUpperCase();
    if (op === '<>') return String(v === null || v === undefined ? '' : v).toUpperCase() !== rhs.toUpperCase();
    if (typeof v !== 'number' || isNaN(num)) return false;
    return op === '>=' ? v >= num : op === '<=' ? v <= num : op === '>' ? v > num : v < num;
  };
  // v1.1.95: errors are values, as in Sheets — IFERROR catches them, everything else passes them on
  const ERR = { error: '#VALUE!' }, isErr = v => v === ERR;
  const toNumber = v => typeof v === 'number' ? v : v === '' || v === null || v === undefined ? 0
    : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : ERR;
  const isRange = v => !!v && typeof v === 'object' && (Array.isArray(v.array) || 'r1' in v);
  const values = v => Array.isArray(v.array) ? v.array : (() => { const out = [];
    for (let r = v.r1; r <= v.r2; r++) for (let c = v.c1; c <= v.c2; c++) { const x = valueOn(v.sheet, r, c); out.push(typeof x === 'number' ? x : x === '' || x === null || x === undefined ? 0 : x); }
    return out; })();
  function evaluate(src) {
    let i = 0;
    const peek = () => src[i], ws = () => { while (src[i] === ' ') i++; };
    // v1.1.95: comparisons (the Year helper: --$F$4>=2000), below & in precedence as in Sheets
    const expr = () => {
      let v = concat(); ws();
      const m = src.slice(i).match(/^(>=|<=|<>|>|<|=)/);
      if (!m) return v;
      i += m[0].length;
      const w = concat(); ws();
      if (isErr(v) || isErr(w)) return ERR;
      const o = m[1];
      const cmp = (x, y) => o === '>=' ? x >= y : o === '<=' ? x <= y : o === '>' ? x > y : o === '<' ? x < y : o === '=' ? x === y : x !== y;
      if (isRange(v)) return { array: values(v).map(x => cmp(x, w)) };   // v1.1.146: (P5:P30="Fixed") in SUMPRODUCT
      return cmp(v, w);
    };
    const concat = () => { let v = add(); ws(); while (peek() === '&') { i++; v = String(v) + String(add()); ws(); } return v; };
    const add = () => { let v = mul(); ws(); while (peek() === '+' || peek() === '-') { const o = src[i++]; const w = mul(); v = isErr(v) || isErr(w) ? ERR : o === '+' ? v + w : v - w; ws(); } return v; };
    const mul = () => { let v = atom(); ws(); while (peek() === '*' || peek() === '/') { const o = src[i++]; const w = atom();
      if (isRange(v) || isRange(w)) {   // v1.1.146: element by element (SUMPRODUCT)
        const a = values(v), b = values(w);
        v = { array: a.map((x, k) => o === '*' ? Number(x) * Number(b[k]) : Number(x) / Number(b[k])) };
      } else v = isErr(v) || isErr(w) || (o === '/' && Number(w) === 0) ? ERR : o === '*' ? v * w : v / w;   // v1.1.174: #DIV/0!, it was NaN
      ws(); } return v; };
    function atom() {
      ws();
      if (peek() === '-' && !/\d/.test(src[i + 1])) {   // v1.1.95: unary minus (-- turns a text year into a number)
        i++;
        const n = toNumber(atom());
        return isErr(n) ? ERR : -n;
      }
      if (peek() === '"') { const j = src.indexOf('"', i + 1); const s = src.slice(i + 1, j); i = j + 1; return s; }
      if (peek() === '(') { i++; const v = expr(); ws(); i++; return v; }
      if (peek() === '{') {   // v1.1.95: an array literal (the month names in C3)
        i++; const list = []; ws();
        while (peek() !== '}') { list.push(expr()); ws(); if (peek() === ',') i++; ws(); }
        i++;
        return { list: list };
      }
      let m = src.slice(i).match(/^-?\d+(\.\d+)?/);
      if (m) { i += m[0].length; return Number(m[0]); }
      m = src.slice(i).match(/^Transactions!\$([A-Z]+):\$[A-Z]+/);
      if (m) { i += m[0].length; return { col: colN(m[1]) - 1 }; }
      // v1.1.116: another sheet's range or cell (Year!$C$5:$N$5, Dashboard!$D$40)
      m = src.slice(i).match(/^([A-Za-z]+)!\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)/);
      if (m) { i += m[0].length; return { sheet: m[1], r1: +m[3], c1: colN(m[2]), r2: +m[5], c2: colN(m[4]) }; }
      m = src.slice(i).match(/^([A-Za-z]+)!\$?([A-Z]+)\$?(\d+)/);
      if (m) { i += m[0].length; return valueOn(m[1], +m[3], colN(m[2])); }
      m = src.slice(i).match(/^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)/);
      if (m) { i += m[0].length; return { sheet: current, r1: +m[2], c1: colN(m[1]), r2: +m[4], c2: colN(m[3]) }; }
      // v1.1.116: a named range (RATE_USD, DASH_YEAR_NUM…) — its one cell
      m = src.slice(i).match(/^([A-Z][A-Z0-9]*_[A-Z0-9_]+)(?![A-Z0-9_(!])/);
      if (m && ss.namedRanges[m[1]]) {
        i += m[0].length;
        const nr = ss.namedRanges[m[1]];
        return valueOn(nr.getSheet().getName(), nr.getRow(), nr.getColumn());
      }
      m = src.slice(i).match(/^([A-Z]+)\(/);
      if (m) {
        i += m[0].length; const args = []; ws();
        while (peek() !== ')') { args.push(expr()); ws(); if (peek() === ',') i++; ws(); }
        i++;
        return call(m[1], args);
      }
      m = src.slice(i).match(/^\$?([A-Z]+)\$?(\d+)/);
      if (m) { i += m[0].length; return valueOn(current, +m[2], colN(m[1])); }
      throw new Error('evaluator: cannot read ' + src.slice(i, i + 30));
    }
    function call(fn, a) {
      if (fn === 'DATE') return serial(new Date(a[0], a[1] - 1, a[2]));
      if (fn === 'EDATE') { const d = new Date(Date.UTC(1899, 11, 30) + a[0] * 86400000); return serial(new Date(d.getUTCFullYear(), d.getUTCMonth() + a[1], d.getUTCDate())); }
      if (fn === 'SUMIFS') {
        let total = 0;
        for (let r = 1; r < tx.length; r++) {
          let ok = true;
          for (let k = 1; k < a.length; k += 2) if (!match(tx[r][a[k].col], a[k + 1])) { ok = false; break; }
          const v = tx[r][a[0].col];
          if (ok && typeof v === 'number') total += v;
        }
        return total;
      }
      // v1.1.70: as in Sheets, SUM takes ranges and single values (the TOTAL adds the group rows: SUM(C20,C24,…))
      if (fn === 'SUM') {
        let t = 0;
        for (const g of a) {
          if (typeof g === 'number') { t += g; continue; }
          for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) { const v = valueOn(g.sheet, r, c); if (typeof v === 'number') t += v; }
        }
        return t;
      }
      // v1.1.191: SUMIF(range, criterion, what to add), and COUNTIFS over ranges of the same shape
      if ((fn === 'SUMIF' && a.length === 3) || fn === 'COUNTIFS') {
        const pairs = fn === 'SUMIF' ? [[a[0], a[1]]] : a.filter((_, k) => k % 2 === 0).map((g, k) => [g, a[2 * k + 1]]), g = pairs[0][0];
        let t = 0;
        for (let r = 0; r <= g.r2 - g.r1; r++) for (let c = 0; c <= g.c2 - g.c1; c++) {
          if (!pairs.every(([x, crit]) => match(valueOn(x.sheet, x.r1 + r, x.c1 + c), crit))) continue;
          const v = fn === 'SUMIF' ? valueOn(a[2].sheet, a[2].r1 + r, a[2].c1 + c) : 1;
          if (typeof v === 'number') t += v;
        }
        return t;
      }
      // v1.1.146: SUMIF / COUNTIF on a range with ">0" (the usual months), MAX of values
      if (fn === 'SUMIF' || fn === 'COUNTIF') {
        if (a[1] !== '>0') throw new Error('evaluator: only ">0" in ' + fn);
        let t = 0, n = 0; const g = a[0];
        for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) { const v = valueOn(g.sheet, r, c); if (typeof v === 'number' && v > 0) { t += v; n++; } }
        return fn === 'SUMIF' ? t : n;
      }
      if (fn === 'TEXT' && a[1] === 'yyyymm') { const d = new Date(Date.UTC(1899, 11, 30) + a[0] * 86400000); return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0'); }   // v1.1.146
      if (fn === 'TEXT' && a[1] === '#,##0') return isErr(a[0]) ? ERR : Math.round(a[0]).toLocaleString('en-US');   // v1.1.176
      if (fn === 'SUMPRODUCT') return values(a[0]).reduce((t, x) => t + (Number(x) || 0), 0);
      if (fn === 'AVERAGEIF') {
        if (a[1] !== '>0') throw new Error('evaluator: only ">0" in AVERAGEIF');
        const v = values(a[0]).filter(x => typeof x === 'number' && x > 0);
        return v.length ? v.reduce((t, x) => t + x, 0) / v.length : ERR;
      }
      if (fn === 'MAX') return a.some(isErr) ? ERR : Math.max.apply(null, a);
      if (fn === 'IFERROR') return isErr(a[0]) ? a[1] : a[0];
      if (fn === 'INDEX') { const g = a[0], r = a[1], c = a[2]; return valueOn(g.sheet, g.r1 + r - 1, g.c1 + c - 1); }
      // v1.1.95: the Year helper (E3)
      if (fn === 'IF') return isErr(a[0]) ? ERR : a[0] ? a[1] : a[2];
      if (fn === 'AND') return a.some(isErr) ? ERR : a.every(Boolean);
      if (fn === 'OR') return a.some(isErr) ? ERR : a.some(Boolean);   // v1.1.146
      if (fn === 'TODAY') return serial(today ? today() : new Date());
      if (fn === 'MONTH') { const d = new Date(Date.UTC(1899, 11, 30) + a[0] * 86400000); return d.getUTCMonth() + 1; }
      if (fn === 'MATCH') { const k = a[1].list.findIndex(x => String(x).toUpperCase() === String(a[0]).toUpperCase()); return k === -1 ? ERR : k + 1; }
      if (fn === 'ROUND') return a.some(isErr) ? ERR : Math.round(a[0] * 10 ** a[1]) / 10 ** a[1];   // v1.1.169
      if (fn === 'MIN') return Math.min.apply(null, a);
      if (fn === 'EOMONTH') { const d = new Date(Date.UTC(1899, 11, 30) + a[0] * 86400000); return serial(new Date(d.getUTCFullYear(), d.getUTCMonth() + a[1] + 1, 0)); }
      if (fn === 'DAY') { const d = new Date(Date.UTC(1899, 11, 30) + a[0] * 86400000); return d.getUTCDate(); }   // v1.1.116
      if (fn === 'YEAR') { const d = new Date(Date.UTC(1899, 11, 30) + a[0] * 86400000); return d.getUTCFullYear(); }
      throw new Error('evaluator: no function ' + fn);
    }
    return expr();
  }
  return { cellValue };
}

module.exports = { evaluator };
