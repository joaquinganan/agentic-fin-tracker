/**
 * INTERACTIVE BROKERS (IBKR) — v1.1.80
 *
 * IBKR doesn't email its movements with amounts (its "Deposit Activity Update" says "A USD ****** … deposit"), so the
 * tracker reads its Flex Web Service: a report ("Activity Flex Query") the user defines once in IBKR's portal, fetched
 * with a token that can only read reports — it can't trade or move money, and the user can revoke it there.
 *
 *   1. SendRequest?t=<token>&q=<query id>&v=3  → a reference code
 *   2. GetStatement?t=<token>&q=<reference>&v=3 → the report (XML), or "generation in progress" (try again shortly)
 *
 * IBKR builds the report from each business day's closing data, overnight: a movement shows up the day after.
 *
 * The token and the query id live in the script's properties — never in a sheet, the log or a summary (the token
 * travels in the URL, so URLs are never logged).
 */
const IBKR_ACCOUNT = 'IBKR';
const IBKR_TOKEN_PROPERTY = 'IBKR_FLEX_TOKEN';
const IBKR_QUERY_PROPERTY = 'IBKR_FLEX_QUERY_ID';
const IBKR_FLEX_BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/';
// the waits before each new GetStatement attempt while IBKR builds the report: 100 s in all. Seen in Apps Script on the
// first test: "in progress" (1019) for the whole 30 s the first version waited.
const IBKR_FLEX_WAITS_MS = [5000, 5000, 10000, 10000, 15000, 15000, 20000, 20000];
// a report IBKR hasn't finished stays requested: the next attempt collects it instead of asking for a new one (and
// starting the wait over). Its reference — useless without the token — is kept for up to IBKR_PENDING_MAX_AGE_MS.
const IBKR_PENDING_PROPERTY = 'IBKR_FLEX_PENDING';
const IBKR_PENDING_MAX_AGE_MS = 6 * 60 * 60 * 1000;
// GetStatement answers these for a reference it no longer has: ask for a new report
const IBKR_STALE_REFERENCE_CODES = ['1003', '1017'];
// GetStatement answers these while the report isn't ready (or IBKR is busy): wait and ask again
const IBKR_FLEX_RETRY_CODES = ['1001', '1004', '1005', '1006', '1007', '1008', '1009', '1019', '1021'];
// what the user can fix, said in words (the codes are IBKR's)
const IBKR_FLEX_ERROR_HINTS = {
  '1003': 'IBKR has no report for this query right now — try again later.',
  '1010': 'this is a legacy Flex Query, which IBKR no longer serves — create an Activity Flex Query.',
  '1011': 'the Flex Web Service is not active — turn it on in IBKR (Flex Queries › Flex Web Service Configuration).',
  '1012': 'the token has expired — generate a new one in IBKR and save it in 📊 Tracker › 🔗 Connect IBKR.',
  '1013': 'IBKR refused the request because of an IP restriction on the token — remove the restriction (Google runs the script from changing IPs).',
  '1014': 'the Query ID is not valid — check it in IBKR (Flex Queries, the number next to the query).',
  '1015': 'the token is not valid — copy it again from IBKR (Flex Web Service Configuration).',
  '1016': 'the account in the query is not valid.',
  '1018': 'too many requests to IBKR in a short time — wait a minute and try again.',
  '1020': 'IBKR could not validate the request — check the token and the Query ID.'
};

/** The saved connection → { queryId, token } (token '' if none). */
function ibkrConnection() {
  const props = PropertiesService.getScriptProperties();
  return { queryId: String(props.getProperty(IBKR_QUERY_PROPERTY) || ''), token: String(props.getProperty(IBKR_TOKEN_PROPERTY) || '') };
}

function isIbkrConnected() {
  const c = ibkrConnection();
  return !!(c.queryId && c.token);
}

/** XML text → its characters (the five entities and numeric references). */
function xmlUnescape(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&'; if (k === 'lt') return '<'; if (k === 'gt') return '>';
    if (k === 'quot') return '"'; if (k === 'apos') return "'";
    const code = k.charAt(1) === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return isFinite(code) ? String.fromCharCode(code) : m;
  });
}

/**
 * Every <tag …> element of a Flex report → an object of its attributes. Flex reports keep each row's data in the
 * attributes of one element (<CashTransaction currency="USD" amount="500" … />), so this is all the reading they need,
 * and it is plain JavaScript (testable in Node, unlike XmlService). Pure.
 */
function flexElements(xml, tag) {
  const out = [];
  // attribute by attribute, so a ">" inside a quoted value (legal in XML) doesn't end the element
  const re = new RegExp('<' + tag + '((?:\\s+[^\\s=>/]+\\s*=\\s*(?:"[^"]*"|\'[^\']*\'))*)\\s*/?>', 'g');
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const attrs = {};
    const attrRe = /([A-Za-z_][\w.\-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a;
    while ((a = attrRe.exec(m[1] || ''))) attrs[a[1]] = xmlUnescape(a[2] !== undefined ? a[2] : a[3]);
    out.push(attrs);
  }
  return out;
}

/** The text inside the first <tag>…</tag>, or ''. Pure. */
function flexText(xml, tag) {
  const m = String(xml || '').match(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>'));
  return m ? xmlUnescape(m[1]).trim() : '';
}

/**
 * A Flex Web Service answer → { kind: 'statement' } (the report itself), { kind: 'reference', reference, url }
 * (SendRequest accepted), { kind: 'wait', code, message } (not ready yet) or { kind: 'error', code, message }. Pure.
 */
function parseFlexServiceResponse(text) {
  const body = String(text || '');
  if (/<FlexQueryResponse[\s>]/.test(body)) return { kind: 'statement' };
  if (!/<FlexStatementResponse[\s>]/.test(body)) {
    return { kind: 'error', code: '', message: 'IBKR answered something that is not a Flex response' };
  }
  const status = flexText(body, 'Status');
  const code = flexText(body, 'ErrorCode');
  const message = flexText(body, 'ErrorMessage');
  if (/^success$/i.test(status) && flexText(body, 'ReferenceCode')) {
    return { kind: 'reference', reference: flexText(body, 'ReferenceCode'), url: flexText(body, 'Url') };
  }
  if (code && IBKR_FLEX_RETRY_CODES.indexOf(code) !== -1) return { kind: 'wait', code: code, message: message };
  return { kind: 'error', code: code, message: message || ('status "' + status + '"') };
}

/** An IBKR error → a sentence for the user (the hint when there is one, IBKR's own words otherwise). */
function describeFlexError(r) {
  const hint = IBKR_FLEX_ERROR_HINTS[r.code];
  return 'IBKR' + (r.code ? ' error ' + r.code : '') + ': ' + (hint || r.message || 'unknown error');
}

/**
 * v1.1.81: a network error in words, without its URL. Apps Script quotes the whole address ("DNS error: https://…?t=…&q=…"):
 * the token was masked, but the rest of the URL still reached the log. Now only the host is kept.
 */
function ibkrErrorText(error) {
  return String(error && error.message || error).replace(/https?:\/\/([^\/\s?#]+)\S*/g, '$1').replace(/t=[^&\s]+/g, 't=…');
}

/** v1.1.81: the host of an address (for the log). */
function ibkrHost(url) { const m = /^https?:\/\/([^\/?#]+)/.exec(String(url || '')); return m ? m[1] : ''; }

function ibkrFlexGet(url) {
  // muteHttpExceptions: an HTTP error comes back as a response, read below — never as an exception carrying the URL (token)
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  const code = response.getResponseCode();
  if (code !== 200) throw new Error('IBKR answered HTTP ' + code);
  return response.getContentText();
}

/**
 * Fetches the report of the saved query → { ok: true, xml } or { ok: false, error, pending }. Asks for it (SendRequest)
 * — or reuses a report requested before and not finished then — and collects it (GetStatement), waiting while IBKR
 * builds it. `pending`: IBKR is still at it; the next attempt collects the same report. opts.onWait() is called once,
 * before the first wait (a progress message). Never throws, never logs a URL.
 */
/** The report requested before and not collected yet, if it is of this query and recent enough → its reference, or null. */
function ibkrPendingReport(props, queryId) {
  let pending = null;
  try { pending = JSON.parse(props.getProperty(IBKR_PENDING_PROPERTY) || 'null'); } catch (error) { pending = null; }
  return pending && pending.queryId === queryId && pending.reference && pending.base &&
    Date.now() - Number(pending.at) < IBKR_PENDING_MAX_AGE_MS ? pending : null;
}

/** SendRequest: asks IBKR for a new report and keeps its reference → { ref } or { error }. Throws only on a network error. */
function ibkrSendRequest(c, props) {
  const sent = parseFlexServiceResponse(ibkrFlexGet(IBKR_FLEX_BASE + 'SendRequest?t=' + encodeURIComponent(c.token) +
    '&q=' + encodeURIComponent(c.queryId) + '&v=3'));
  if (sent.kind !== 'reference') return { error: describeFlexError(sent) };
  // IBKR names where to collect the report; only its own address is used (the token goes there)
  const ref = { queryId: c.queryId, reference: sent.reference, at: Date.now(),
    base: /^https:\/\/[a-z0-9.\-]+\.interactivebrokers\.com\//i.test(sent.url) ? sent.url : IBKR_FLEX_BASE + 'GetStatement' };
  props.setProperty(IBKR_PENDING_PROPERTY, JSON.stringify(ref));
  return { ref: ref };
}

/**
 * v1.1.80: the daily run asks IBKR for the report as it starts, and collects it in its investments step, minutes later
 * — IBKR builds it meanwhile (seen in Apps Script: more than 30 s). Does nothing if a recent request is still pending.
 * Never throws; returns whether a report is on its way.
 */
function requestIbkrReport() {
  try {
    const c = ibkrConnection();
    if (!c.queryId || !c.token) return false;
    const props = PropertiesService.getScriptProperties();
    if (ibkrPendingReport(props, c.queryId)) return true;
    const sent = ibkrSendRequest(c, props);
    if (sent.error) Logger.log('IBKR: could not request the report — ' + sent.error);
    else Logger.log('IBKR: report requested; it is collected in the investments step');
    return !sent.error;
  } catch (error) {
    Logger.log('IBKR: could not request the report — ' + ibkrErrorText(error));
    return false;
  }
}

function fetchIbkrFlexStatement(connection, opts) {
  opts = opts || {};
  const waits = opts.waits || IBKR_FLEX_WAITS_MS;
  const c = connection || ibkrConnection();
  if (!c.queryId || !c.token) return { ok: false, error: 'IBKR is not connected — 📊 Tracker › 🔗 Connect IBKR.' };
  const props = PropertiesService.getScriptProperties();
  const t = encodeURIComponent(c.token);
  let pending = ibkrPendingReport(props, c.queryId);
  let waited = false;
  try {
    for (let round = 0; round < 2; round++) {
      const reused = !!pending;
      let ref = pending;
      if (ref) {
        Logger.log('IBKR: collecting the report requested before');
      } else {
        const sent = ibkrSendRequest(c, props);
        if (sent.error) return { ok: false, error: sent.error };
        ref = sent.ref;
      }
      let last = null, stale = false;
      for (let attempt = 0; attempt <= waits.length; attempt++) {
        if (attempt) {
          if (!waited && opts.onWait) { try { opts.onWait(); } catch (error) { /* only a progress message */ } }
          waited = true;
          Utilities.sleep(waits[attempt - 1]);
        }
        const collect = () => ibkrFlexGet(ref.base + '?t=' + t + '&q=' + encodeURIComponent(ref.reference) + '&v=3');
        let text;
        try {
          text = collect();
        } catch (error) {
          // v1.1.81: IBKR names the server to collect from (seen: gdcdyn.…); when Google can't reach it ("DNS error",
          // Nov 5), the report is collected from the address the request went to
          const main = IBKR_FLEX_BASE + 'GetStatement';
          if (ref.base === main) throw error;
          Logger.log('IBKR: ' + ibkrHost(ref.base) + ' could not be reached (' + ibkrErrorText(error) + ') — collecting from ' + ibkrHost(main));
          ref = Object.assign({}, ref, { base: main });
          props.setProperty(IBKR_PENDING_PROPERTY, JSON.stringify(ref));
          text = collect();
        }
        const r = parseFlexServiceResponse(text);
        if (r.kind === 'statement') { props.deleteProperty(IBKR_PENDING_PROPERTY); return { ok: true, xml: text }; }
        if (r.kind === 'wait') { last = r; Logger.log('IBKR: report not ready yet (' + r.code + '), waiting'); continue; }
        props.deleteProperty(IBKR_PENDING_PROPERTY);
        if (reused && IBKR_STALE_REFERENCE_CODES.indexOf(r.code) !== -1) {
          Logger.log('IBKR: the report requested before is no longer there (' + r.code + ') — asking for a new one');
          stale = true;
          break;
        }
        return { ok: false, error: describeFlexError(r) };
      }
      if (stale) { pending = null; continue; }
      return { ok: false, pending: true, error: 'IBKR is still preparing the report (' + (last && last.message || 'in progress') +
        '). Try again in a few minutes: the next attempt collects this same report.' };
    }
    return { ok: false, error: 'IBKR did not keep the report it was asked for — try again.' };
  } catch (error) {
    return { ok: false, error: 'Could not reach IBKR: ' + ibkrErrorText(error) };
  }
}

/** A Flex report → what it holds, for the connection test. Pure. */
function summarizeFlexStatement(xml) {
  const st = flexElements(xml, 'FlexStatement')[0] || {};
  const account = String(st.accountId || '');
  return {
    account: account ? (account.length > 4 ? '…' + account.slice(-4) : account) : '',   // never the whole account number
    from: st.fromDate || '', to: st.toDate || '', generated: st.whenGenerated || '',
    statements: flexElements(xml, 'FlexStatement').length,
    cashTransactions: flexElements(xml, 'CashTransaction').length,
    trades: flexElements(xml, 'Trade').length,
    openPositions: flexElements(xml, 'OpenPosition').length,
    cashReport: flexElements(xml, 'CashReportCurrency').length
  };
}

/* ----------------------------------------------------------------------------------------------------------------------
 * v1.1.80: the report → Investment Ledger. Every row carries IBKR's own id (transactionID, tradeID), so the 30 days the
 * report repeats every day are saved once. Anything the tracker can't read with certainty goes to Unrecognized with the
 * reason — never a guess. First real report (Nov 2026): a deposit; the rows carry no accountId, a date without a time
 * ("20261102"), and empty sections come as <Trades>\n</Trades>.
 * -------------------------------------------------------------------------------------------------------------------- */
const IBKR_LAST_READ_PROPERTY = 'IBKR_LAST_READ';
// the daily run waits at most this long in its investments step (the report was requested as the run started);
// a report not ready by then stays pending and the next run, or 📈 Refresh Investments, collects it
const IBKR_RUN_WAITS_MS = [5000, 10000, 15000];
const IBKR_CASH_TOLERANCE = 0.01;   // US$: the Ledger's cash and IBKR's Cash Report must agree to the cent
const IBKR_START_HERE_STALE_DAYS = 3;
// Cash Transactions "type" → what it is in the Ledger. withholding: a Dividend row with a negative amount, so a
// dividend counts net — as HAPI's email gives it. interest: a Dividend row without a ticker (income, like a dividend).
const IBKR_CASH_TYPES = {
  'deposits/withdrawals': 'transfer',
  'dividends': 'dividend', 'payment in lieu of dividends': 'dividend',
  'withholding tax': 'withholding', '871(m) withholding': 'withholding',
  'broker interest received': 'interest', 'bond interest received': 'interest',
  'broker interest paid': 'fee', 'bond interest paid': 'fee', 'other fees': 'fee', 'broker fees': 'fee',
  'commission adjustments': 'fee', 'advisor fees': 'fee'
};

/** "20261102", "20261028;202000", "2026-11-02" → "2026-11-02", or ''. Pure. */
function flexDay(s) {
  const m = String(s || '').match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
}

/** A Flex date → that day at noon, local time (never the day before, whatever the time zone). Pure. */
function flexDate(s) {
  const k = flexDay(s);
  return k ? new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)), 12) : null;
}

/** A Flex number → a number, or NaN when it is empty or not a number. Pure. */
function flexNumber(s) {
  const t = String(s === undefined || s === null ? '' : s).replace(/,/g, '').trim();
  return t === '' ? NaN : Number(t);
}

/**
 * A Flex report → { error } or { from, to, events, unread, readIds, cash, positions }:
 *   events     Ledger events (Deposit, Withdrawal, Dividend, Fee, Buy, Sell), source 'ibkr', id 'ibkr:…'
 *   unread     rows not read, for Unrecognized ({ id, date, bank, subject, reason, snippet })
 *   readIds    the ids read cleanly (their Unrecognized rows, if any, are resolved)
 *   cash       { starting, ending } from the Cash Report (Base Currency Summary), or null if the query leaves it out
 *   positions  [{ ticker, qty, price, cost }] from Open Positions, or null if the query leaves the section out
 * Pure.
 */
function readIbkrReport(xml) {
  const statements = flexElements(xml, 'FlexStatement');
  if (statements.length !== 1) {
    return { error: statements.length ? 'the report has ' + statements.length + ' statements — make the Flex Query cover one account'
      : 'the report has no statement' };
  }
  const st = statements[0];
  const out = { from: flexDay(st.fromDate), to: flexDay(st.toDate), events: [], unread: [], readIds: [], cash: null, positions: null };
  const base = { account: IBKR_ACCOUNT, currency: 'USD', source: 'ibkr', ticker: '', qty: '', price: '', fee: '', notes: '' };
  const money = n => +(+n).toFixed(2);
  const unread = (id, row, section, reason) => {
    out.unread.push({ id: id, date: flexDate(row.tradeDate || row.dateTime) || flexDate(st.toDate) || new Date(), bank: IBKR_ACCOUNT,
      subject: 'IBKR report — ' + section, reason: 'IBKR row not read: ' + reason,
      snippet: [row.type || row.buySell || '', row.symbol || '', row.description || '', row.quantity ? 'quantity ' + row.quantity : '',
        row.amount || row.proceeds ? (row.currency || '') + ' ' + (row.amount || row.proceeds) : '', flexDay(row.tradeDate || row.dateTime)]
        .filter(Boolean).join(' · ') });
  };
  const missing = (row, fields) => fields.filter(f => String(row[f] === undefined ? '' : row[f]).trim() === '');

  flexElements(xml, 'CashTransaction').forEach(row => {
    const id = row.transactionID ? 'ibkr:' + row.transactionID : 'ibkr:cash:' + flexDay(row.dateTime) + ':' + (row.type || '') + ':' + (row.amount || '');
    const lacking = missing(row, ['transactionID', 'type', 'amount', 'currency', 'dateTime']);
    if (lacking.length) return unread(id, row, 'cash', 'the Flex Query leaves out ' + lacking.join(', ') + ' (Cash Transactions) — add it in IBKR');
    const kind = IBKR_CASH_TYPES[String(row.type).trim().toLowerCase()];
    if (!kind) return unread(id, row, 'cash', 'type "' + row.type + '" is not one the tracker knows — add it by hand if it moved money');
    const cur = String(row.currency).toUpperCase();
    if (cur !== 'USD') return unread(id, row, 'cash', 'in ' + cur + ' — the Ledger keeps IBKR in dollars; add it by hand, in US$');
    const amount = flexNumber(row.amount);
    if (!isFinite(amount)) return unread(id, row, 'cash', 'amount "' + row.amount + '" is not a number');
    if (Math.abs(amount) < 0.005) { out.readIds.push(id); return; }
    const ticker = String(row.symbol || '').trim().toUpperCase().replace(/\s+/g, '.');
    const e = Object.assign({}, base, { date: flexDate(row.dateTime), id: id });
    if (kind === 'transfer') Object.assign(e, { type: amount > 0 ? 'Deposit' : 'Withdrawal', amount: money(Math.abs(amount)),
      notes: amount > 0 ? 'Deposit (IBKR)' : 'Withdrawal (IBKR)' });
    else if (kind === 'dividend') Object.assign(e, { type: 'Dividend', ticker: ticker, amount: money(amount), notes: 'Dividend (IBKR), before tax' });
    else if (kind === 'withholding') Object.assign(e, { type: 'Dividend', ticker: ticker, amount: money(amount),
      notes: 'Tax withheld on the dividend (IBKR)' });
    else if (kind === 'interest') Object.assign(e, { type: 'Dividend', amount: money(amount), notes: 'Interest (IBKR)' });
    else Object.assign(e, { type: 'Fee', ticker: ticker, amount: money(-amount), notes: String(row.description || row.type).trim() });
    out.events.push(e);
    out.readIds.push(id);
  });

  flexElements(xml, 'Trade').forEach(row => {
    // only executions: an Order or Closed Lot row repeats them (if the query asks for those levels too)
    if (row.levelOfDetail && !/^EXECUTION$/i.test(row.levelOfDetail)) return;
    const ref = row.tradeID || row.transactionID;
    const id = ref ? 'ibkr:trade:' + ref : 'ibkr:trade:' + flexDay(row.tradeDate || row.dateTime) + ':' + (row.symbol || '') + ':' + (row.quantity || '');
    const lacking = missing(row, ['symbol', 'quantity', 'tradePrice', 'currency', 'buySell']).concat(ref ? [] : ['tradeID'])
      .concat(row.tradeDate || row.dateTime ? [] : ['tradeDate']);
    if (lacking.length) return unread(id, row, 'trade', 'the Flex Query leaves out ' + lacking.join(', ') + ' (Trades) — add it in IBKR');
    if (row.assetCategory && String(row.assetCategory).toUpperCase() !== 'STK') {
      return unread(id, row, 'trade', 'not a stock or ETF (' + row.assetCategory + ') — add it by hand');
    }
    const side = String(row.buySell).trim().toUpperCase();
    // "BUY (Ca.)" and the like: a trade cancelled or corrected by IBKR — its pair is another row
    if (side !== 'BUY' && side !== 'SELL') return unread(id, row, 'trade', 'side "' + row.buySell + '" (cancelled or corrected?) — check it by hand');
    const cur = String(row.currency).toUpperCase();
    if (cur !== 'USD') return unread(id, row, 'trade', 'in ' + cur + ' — the Ledger keeps IBKR in dollars; add it by hand');
    const qty = flexNumber(row.quantity), price = flexNumber(row.tradePrice);
    if (!(Math.abs(qty) > 0) || !(price > 0) || (side === 'BUY') !== (qty > 0)) {
      return unread(id, row, 'trade', 'quantity ' + row.quantity + ' and price ' + row.tradePrice + ' do not make a ' + side.toLowerCase());
    }
    const gross = Math.abs(qty) * price;
    const proceeds = flexNumber(row.proceeds);
    // a multiplier (options, futures) or a changed report would break quantity × price = proceeds: not read
    if (isFinite(proceeds) && Math.abs(Math.abs(proceeds) - gross) > Math.max(0.05, gross * 0.005)) {
      return unread(id, row, 'trade', 'quantity × price (' + gross.toFixed(2) + ') does not match the proceeds (' + row.proceeds + ')');
    }
    const commissionCur = String(row.ibCommissionCurrency || cur).toUpperCase();
    if (commissionCur !== cur) return unread(id, row, 'trade', 'commission in ' + commissionCur + ' — add it by hand');
    const commission = flexNumber(row.ibCommission);
    out.events.push(Object.assign({}, base, { date: flexDate(row.tradeDate || row.dateTime), id: id,
      type: side === 'BUY' ? 'Buy' : 'Sell', ticker: String(row.symbol).trim().toUpperCase().replace(/\s+/g, '.'),
      qty: Math.abs(qty), price: price, amount: money(isFinite(proceeds) ? Math.abs(proceeds) : gross),
      fee: isFinite(commission) ? money(-commission) : 0, notes: /^LMT$/i.test(row.orderType || '') ? 'Limit order' : '' }));
    out.readIds.push(id);
  });

  const cashRows = flexElements(xml, 'CashReportCurrency');
  const summary = cashRows.find(r => /^BASE_SUMMARY$/i.test(r.currency || '')) || cashRows.find(r => /^USD$/i.test(r.currency || ''));
  if (summary && isFinite(flexNumber(summary.endingCash))) {
    out.cash = { starting: flexNumber(summary.startingCash) || 0, ending: flexNumber(summary.endingCash) };
  }
  if (/<OpenPositions[\s>/]/.test(String(xml))) {
    out.positions = flexElements(xml, 'OpenPosition')
      .filter(p => !p.levelOfDetail || /^SUMMARY$/i.test(p.levelOfDetail))
      .map(p => ({ ticker: String(p.symbol || '').trim().toUpperCase().replace(/\s+/g, '.'), category: String(p.assetCategory || 'STK').toUpperCase(),
        qty: flexNumber(p.position !== undefined ? p.position : p.quantity), price: flexNumber(p.markPrice), cost: flexNumber(p.costBasisMoney) }))
      .filter(p => p.ticker && isFinite(p.qty) && Math.abs(p.qty) > 1e-9);
  }
  return out;
}

/**
 * The Ledger's first IBKR rows: when the report's 30 days don't reach back to the account's beginning — it starts with
 * cash, or holds shares its trades don't explain — a Snapshot on the report's last day (cash and positions as IBKR shows
 * them) is where the positions start; the movements of those days stay as history. Otherwise (an account opened within
 * the 30 days) the movements alone are the whole story: no Snapshot. Pure.
 */
function ibkrStartSnapshot(report) {
  if (!report.cash || !report.to) return [];
  const traded = {};
  report.events.filter(e => e.type === 'Buy' || e.type === 'Sell')
    .forEach(e => { traded[e.ticker] = (traded[e.ticker] || 0) + (e.type === 'Buy' ? e.qty : -e.qty); });
  const positions = report.positions || [];
  const heldBefore = positions.some(p => Math.abs(p.qty - (traded[p.ticker] || 0)) > 1e-6);
  if (Math.abs(report.cash.starting) <= IBKR_CASH_TOLERANCE && !heldBefore) return [];
  const day = flexDate(report.to);
  const row = (ticker, qty, price, amount) => ({ date: day, account: IBKR_ACCOUNT, type: 'Snapshot', ticker: ticker, qty: qty, price: price,
    amount: amount, fee: '', currency: 'USD', source: 'ibkr', notes: "From IBKR's report: where positions start", id: 'ibkr:snapshot:' + report.to + ':' + ticker });
  return [row('CASH', '', '', +report.cash.ending.toFixed(2))].concat(positions.map(p =>
    row(p.ticker, p.qty, isFinite(p.price) ? p.price : '', +(isFinite(p.cost) ? p.cost : p.qty * (p.price || 0)).toFixed(2))));
}

/**
 * The Ledger against IBKR's own figures on the report's last day: cash (Cash Report) and shares per ticker (Open
 * Positions) → warnings, [] when they agree. A difference means a row is missing or doubled (a row typed by hand, one in
 * Unrecognized, a Snapshot that is off). Pure.
 */
function checkIbkrLedger(ledgerValues, report) {
  if (!report.to) return [];
  const header = ledgerValues[0] || LEDGER_HEADERS;
  const mine = ledgerValues.slice(1).filter(r => String(r[LG.ACCOUNT] || '').trim() === IBKR_ACCOUNT && r[LG.DATE] &&
    normalizeDateForCompare(r[LG.DATE]) <= report.to);
  if (!mine.length) return [];
  const h = computeHoldings([header].concat(mine), { year: report.to.slice(0, 4) });
  const warnings = [];
  const usd = n => 'US$ ' + n.toFixed(2);
  if (report.cash) {
    const cash = (h.cash.find(c => c.account === IBKR_ACCOUNT) || { amount: 0 }).amount;
    if (Math.abs(cash - report.cash.ending) > IBKR_CASH_TOLERANCE) {
      warnings.push('IBKR: cash on ' + report.to + ' is ' + usd(cash) + ' in the Investment Ledger but ' + usd(report.cash.ending) +
        " in IBKR's report — a movement is missing or doubled (see Unrecognized and the IBKR rows of the ledger)");
    }
  }
  if (report.positions) {
    const held = {};
    h.positions.filter(p => p.account === IBKR_ACCOUNT).forEach(p => { held[p.ticker] = p.qty; });
    report.positions.filter(p => p.category === 'STK').forEach(p => { if (!(p.ticker in held)) held[p.ticker] = 0; });
    Object.keys(held).sort().forEach(t => {
      const theirs = (report.positions.find(p => p.ticker === t) || { qty: 0 }).qty;
      if (Math.abs(held[t] - theirs) > 1e-6) {
        warnings.push('IBKR: ' + t + ' is ' + +held[t].toFixed(6) + ' share(s) in the Investment Ledger but ' + +theirs.toFixed(6) +
          " in IBKR's report on " + report.to);
      }
    });
  }
  return warnings;
}

/** The last time the tracker read IBKR → { at, ok, pending, error, rows, to } or null. */
function ibkrLastRead() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(IBKR_LAST_READ_PROPERTY) || 'null'); } catch (error) { return null; }
}

/**
 * The IBKR part of the investments step: fetches the report and turns it into Ledger events (the start Snapshot the
 * first time, if the report needs one) → null when IBKR isn't connected, or { ok, error, pending, events, unrecognized,
 * readIds, report }. Saving is runInvestmentsStep's; checkIbkrLedger runs after it. Never throws.
 */
function readIbkrForLedger(ledgerValues, opts) {
  opts = opts || {};
  if (!isIbkrConnected()) return null;
  const none = { events: [], unrecognized: [], readIds: [], report: null };
  const fetched = fetchIbkrFlexStatement(null, { waits: opts.waits, onWait: opts.onWait });
  if (!fetched.ok) {
    Logger.log((fetched.pending ? '⏳ ' : '⚠️ ') + fetched.error);
    return Object.assign(none, { ok: false, pending: !!fetched.pending, error: fetched.error });
  }
  let report;
  try { report = readIbkrReport(fetched.xml); } catch (error) { report = { error: String(error) }; }
  if (report.error) {
    Logger.log('⚠️ IBKR report not read: ' + report.error);
    return Object.assign(none, { ok: false, pending: false, error: 'IBKR report not read: ' + report.error });
  }
  const started = ledgerValues.slice(1).some(r => String(r[LG.ACCOUNT] || '').trim() === IBKR_ACCOUNT);
  const events = (started ? [] : ibkrStartSnapshot(report)).concat(report.events);
  Logger.log('IBKR: report ' + report.from + ' to ' + report.to + ' — ' + report.events.length + ' movement(s), ' +
    report.unread.length + ' not read' + (events.length > report.events.length ? ', plus the start Snapshot' : ''));
  return { ok: true, pending: false, error: '', events: events, unrecognized: report.unread, readIds: report.readIds, report: report };
}

/**
 * v1.1.80: everything here counts on IBKR's report covering 30 days, so a day missed (the report not ready, a run cut
 * off) is read the next day. Reported: the report the 6 AM run got covered ONE day ("2026-11-03 to 2026-11-03") while
 * the ones run by hand from the portal covered 30 — with a report of a few days, a missed day is lost. → '' or what to
 * do. Pure.
 */
const IBKR_MIN_REPORT_DAYS = 7;
function ibkrPeriodWarning(report) {
  if (!report || !report.from || !report.to) return '';
  const days = daysBetween(report.from, report.to) + 1;
  if (!(days > 0) || days >= IBKR_MIN_REPORT_DAYS) return '';
  return "IBKR's report covers only " + days + ' day' + (days === 1 ? '' : 's') + ' (' + report.from +
    (days > 1 ? ' to ' + report.to : '') + '): a day the update misses would not be read. In IBKR, edit the Flex Query ' +
    '(Performance & Reports › Flex Queries) and set its Period to "Last 30 Calendar Days".';
}

/** Keeps how the last read went (for 📘 Start here and the summary): when, whether it worked, how many rows were new. */
function recordIbkrRead(r, fresh) {
  try {
    PropertiesService.getScriptProperties().setProperty(IBKR_LAST_READ_PROPERTY, JSON.stringify({ at: new Date().toISOString(),
      ok: !!r.ok, pending: !!r.pending, error: r.ok ? '' : String(r.error || ''), rows: fresh || 0,
      to: r.report ? r.report.to : '', unread: r.unrecognized ? r.unrecognized.length : 0,
      period: r.report ? ibkrPeriodWarning(r.report) : '' }));
  } catch (error) { /* only a status */ }
}

/** Checks the inputs of the Connect IBKR window → an error sentence, or null. Pure. */
function validateIbkrConnection(input, hasSavedToken) {
  if (!input || typeof input !== 'object') return 'Nothing received.';
  if (!/^\d{4,12}$/.test(String(input.queryId || '').trim())) return 'The Query ID is the number IBKR shows next to the query (digits only).';
  const token = String(input.token || '').trim();
  if (!token && !hasSavedToken) return 'Paste the token from IBKR (Flex Web Service Configuration).';
  if (token && !/^[A-Za-z0-9]{10,64}$/.test(token)) return 'The token is the code IBKR shows in Flex Web Service Configuration (letters and digits only).';
  const expires = String(input.expires || '').trim();   // v1.1.89
  if (expires && !isIbkrDateKey(expires)) return 'The expiry date is the day IBKR shows for the token, as yyyy-mm-dd (or leave it empty).';
  return null;
}

/**
 * v1.1.89 (asked): a warning before the token expires. IBKR's API doesn't say when a token expires (it only answers
 * error 1012 once it has), so the date IBKR shows next to the token is typed in 🔗 Connect IBKR and kept in the script
 * properties. From IBKR_TOKEN_WARN_DAYS before it, the run summary, the daily email and 📘 Start here say so.
 */
const IBKR_TOKEN_EXPIRES_PROPERTY = 'IBKR_FLEX_TOKEN_EXPIRES';
const IBKR_TOKEN_WARN_DAYS = 14;
function isIbkrDateKey(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
/** → null, or { tone: 'warn'|'error', title, text } when the token expires within IBKR_TOKEN_WARN_DAYS or has. Pure, ASCII. */
function ibkrTokenNotice(expiresKey, todayKey) {
  if (!isIbkrDateKey(expiresKey) || !isIbkrDateKey(todayKey)) return null;
  const days = daysBetween(todayKey, expiresKey);
  if (days > IBKR_TOKEN_WARN_DAYS) return null;
  const renew = 'generate a new one in IBKR (Performance & Reports > Flex Queries > Flex Web Service Configuration) and save it, ' +
    'with its new expiry date, in Connect IBKR (Tracker menu).';
  if (days < 0) {
    return { tone: 'error', title: 'Interactive Brokers: the token expired on ' + expiresKey,
      text: "IBKR's token expired on " + expiresKey + ': its report is not read until you ' + renew };
  }
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : 'in ' + days + ' days';
  return { tone: 'warn', title: 'Interactive Brokers: the token expires ' + when,
    text: "IBKR's token expires " + when + ' (' + expiresKey + '): ' + renew };
}
/** The saved expiry date ('' if none). */
function ibkrTokenExpires() {
  try { return String(PropertiesService.getScriptProperties().getProperty(IBKR_TOKEN_EXPIRES_PROPERTY) || ''); } catch (error) { return ''; }
}
/** The notice for today, or null (IBKR not connected, no date saved, or far off). */
function ibkrTokenWarning(now) {
  if (!isIbkrConnected()) return null;
  return ibkrTokenNotice(ibkrTokenExpires(), normalizeDateForCompare(now || new Date()));
}

/** Menu "🔗 Connect IBKR": the Query ID and the token. The token is never sent back to the window. */
function openIbkrDialog() {
  const c = ibkrConnection();
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const html = HtmlService.createHtmlOutput(`
<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_top"><style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; padding: 18px 20px; color: #1F2937; font-size: 14px; }
  label { display: block; font-weight: 600; font-size: 13px; margin: 14px 0 5px; }
  input { width: 100%; box-sizing: border-box; padding: 9px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 14px; }
  .hint { font-size: 12px; color: #6B7280; margin-top: 5px; line-height: 1.4; }
  .intro { font-size: 13px; line-height: 1.5; margin: 0 0 4px; }
  button { margin-top: 18px; width: 100%; padding: 11px; border: 0; border-radius: 7px; background: #0F766E; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  button.secondary { background: #fff; color: #B91C1C; border: 1px solid #FCA5A5; margin-top: 10px; padding: 8px; font-size: 13px; }
  button:disabled { opacity: .6; }
  #status { display: none; margin-top: 12px; padding: 10px; border-radius: 6px; font-size: 13px; }
  #status.error { display: block; background: #FDECEC; color: #B91C1C; } #status.info { display: block; background: #EAF1FE; color: #1D4ED8; }
</style></head><body>
  <p class="intro">The tracker reads Interactive Brokers through a <b>Flex Query</b> report: deposits, trades, dividends and
    positions, once a day. The token can only read reports — it cannot trade or move money.</p>
  <label for="queryId">Query ID</label>
  <input id="queryId" inputmode="numeric" placeholder="e.g. 1234567" value="${esc(c.queryId)}">
  <div class="hint">IBKR › Performance &amp; Reports › Flex Queries: the number next to your Activity Flex Query.</div>
  <label for="token">Token</label>
  <input id="token" type="password" autocomplete="off" placeholder="${c.token ? 'A token is saved — leave empty to keep it' : 'Paste the token'}">
  <div class="hint">Same page › Flex Web Service Configuration. It is kept in the script properties, never in a sheet.
    It expires on the date IBKR shows: then generate a new one and save it here.</div>
  <label for="expires">Token expires on (optional)</label>
  <input id="expires" type="date" value="${esc(ibkrTokenExpires())}">
  <div class="hint">The date IBKR shows next to the token. ${IBKR_TOKEN_WARN_DAYS} days before it, the daily email, the update
    summary and Start here remind you to renew it. With a new token, change it too.</div>
  <button id="save" onclick="save()">Save and test</button>
  ${c.token ? '<button class="secondary" id="remove" onclick="removeIt()">Disconnect IBKR (delete the saved token)</button>' : ''}
  <div id="status"></div>
<script>
  function el(id) { return document.getElementById(id); }
  function fail(m) { el('status').className = 'error'; el('status').textContent = m; el('save').disabled = false; }
  function save() {
    const e = { queryId: el('queryId').value.trim(), token: el('token').value.trim(), expires: el('expires').value.trim() };
    if (!/^[0-9]{4,12}$/.test(e.queryId)) return fail('The Query ID is digits only.');
    if (e.expires && !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(e.expires)) return fail('Pick the expiry date in the calendar, or leave it empty.');
    el('save').disabled = true;
    el('status').className = 'info';
    el('status').textContent = 'Saving and asking IBKR for the report (up to 2 minutes) — the result pops up in the sheet. This window will close.';
    google.script.run.withFailureHandler(function(err) { fail('Error: ' + err); }).saveIbkrConnection(e);
    setTimeout(function() { google.script.host.close(); }, 1500);
  }
  function removeIt() {
    el('remove').disabled = true;
    google.script.run.withFailureHandler(function(err) { fail('Error: ' + err); }).removeIbkrConnection();
    setTimeout(function() { google.script.host.close(); }, 800);
  }
</script></body></html>`).setWidth(460).setHeight(c.token ? 620 : 570);
  SpreadsheetApp.getUi().showModalDialog(html, '🔗 Connect IBKR');
}

/** Saves the connection, then asks IBKR for the report and says what came. */
function saveIbkrConnection(input) {
  const saved = ibkrConnection();
  const problem = validateIbkrConnection(input, !!saved.token);
  if (problem) { safeAlert('❌ IBKR not connected: ' + problem); return false; }
  const props = PropertiesService.getScriptProperties();
  const connection = { queryId: String(input.queryId).trim(), token: String(input.token || '').trim() || saved.token };
  props.setProperty(IBKR_QUERY_PROPERTY, connection.queryId);
  props.setProperty(IBKR_TOKEN_PROPERTY, connection.token);
  // v1.1.89: the window shows the saved date, so an empty field means none
  const expires = String(input.expires || '').trim();
  if (expires) props.setProperty(IBKR_TOKEN_EXPIRES_PROPERTY, expires);
  else props.deleteProperty(IBKR_TOKEN_EXPIRES_PROPERTY);
  const expiryLine = '\n\n' + (expires ? '📅 Token expires on ' + expires + ': you are reminded ' + IBKR_TOKEN_WARN_DAYS + ' days before.'
    : '📅 No expiry date saved: add the one IBKR shows for the token to be reminded before it expires.');
  Logger.log('IBKR: connection saved (query ' + connection.queryId + ')');
  safeToast('Asking IBKR for the report...', '🔗 IBKR', -1);
  const result = fetchIbkrFlexStatement(connection, {
    onWait: () => safeToast('Waiting for IBKR to prepare the report (up to 2 minutes)...', '🔗 IBKR', -1) });
  safeToast('Done.', '🔗 IBKR', 3);
  // v1.1.162 (reported): 📘 Start here kept showing the read that failed with the old token
  const last = ibkrLastRead();
  if (!result.ok && !result.pending) recordIbkrRead(result, 0);
  else if (last && !last.ok) props.deleteProperty(IBKR_LAST_READ_PROPERTY);
  if (!result.ok) {
    safeAlert((result.pending ? '⏳ IBKR connection saved: the token and the Query ID work.\n\n' + result.error
      : '⚠️ IBKR connection saved, but the test failed.\n\n' + result.error) + expiryLine);
    return false;
  }
  const s = summarizeFlexStatement(result.xml);
  safeAlert('✅ IBKR connected.\n\n' +
    'Report' + (s.account ? ' of account ' + s.account : '') + (s.from ? ', ' + s.from + ' to ' + s.to : '') + ':\n' +
    '· ' + s.cashTransactions + ' cash transaction(s) (deposits, dividends, fees)\n' +
    '· ' + s.trades + ' trade(s)\n' +
    '· ' + s.openPositions + ' open position(s)\n' +
    '· ' + s.cashReport + ' cash balance row(s)' +
    (s.statements !== 1 ? '\n\n⚠️ The report has ' + s.statements + ' statements — the query should cover one account.'
      : '\n\nThey go to the Investment Ledger with the next update (6 AM), or now with 📊 Tracker › 📈 Refresh Investments.') +
    expiryLine);
  return true;
}

/** The token, the Query ID and what was known of them (v1.1.89: its expiry; v1.1.162: the last read). */
function forgetIbkrConnection() {
  const props = PropertiesService.getScriptProperties();
  [IBKR_TOKEN_PROPERTY, IBKR_QUERY_PROPERTY, IBKR_PENDING_PROPERTY, IBKR_TOKEN_EXPIRES_PROPERTY, IBKR_LAST_READ_PROPERTY].forEach(p => props.deleteProperty(p));
}
function removeIbkrConnection() {
  forgetIbkrConnection();
  safeAlert('🔌 IBKR disconnected: the token and the Query ID were deleted from the script.\n' +
    'What was already read stays in the Investment Ledger. To revoke the token itself, do it in IBKR.');
  return true;
}

/** v1.1.80: what a run says about IBKR besides its warnings (a failed read is one of those) → lines. Pure. */
function ibkrRunLine(ibkr) {
  const lines = [];
  if (!ibkr) return lines;
  if (ibkr.pending) lines.push('⏳ IBKR: its report was not ready yet — the next update collects it (or 📈 Refresh Investments in a few minutes).');
  if (ibkr.unread) lines.push('🔎 IBKR: ' + ibkr.unread + ' row(s) of its report not read — see the Unrecognized sheet');
  return lines;
}
