/**
 * INVESTMENTS — v1.1.29
 *
 * The same idea as the bank side: every movement becomes a row of a ledger,
 * whatever its source, and values are computed from it.
 *
 *   Investment Ledger  every movement: Buy / Sell / Dividend / Deposit /
 *                      Withdrawal / Fee, plus Snapshot (positions as shown by
 *                      the broker on a date) and Valuation (the value of an
 *                      account tracked by balance, e.g. a fund or pension)
 *   Holdings           positions computed from the ledger and valued with
 *                      GOOGLEFINANCE, plus the other accounts and a total
 *   Investment Accounts  accounts, and the keyword that identifies the bank
 *                      transfers that fund each one
 *
 * Sources:
 *   · HAPI emails (no-reply@hapi.trade): executed orders (ticker, quantity,
 *     average price, cost and the per-order fee) and dividends (net amount).
 *     "Deposit Completed" has no amount — deposits come from the bank side.
 *     v1.1.93: "Your deposit arrived" has it — a Deposit unless a bank transfer already counts it.
 *   · Bank transfers already in Transactions whose beneficiary contains an
 *     account's deposit keyword → Deposit rows (the transfer itself stays in
 *     whatever category you give it, e.g. "Exclude", so it isn't spending).
 *   · Rows you type: Snapshot, Valuation, anything a broker doesn't email.
 *
 * Positions start from each account's most recent Snapshot and apply the
 * movements dated AFTER that day — so re-reading old emails never counts a
 * trade twice. Earlier movements stay in the ledger as history (dividends,
 * fees and contributions of the year still count them).
 */
const INVESTMENT_LEDGER_SHEET = 'Investment Ledger';
const HOLDINGS_SHEET = 'Holdings';
const INVESTMENT_ACCOUNTS_SHEET = 'Investment Accounts';
const LEDGER_HEADERS = ['Date', 'Account', 'Type', 'Ticker', 'Quantity', 'Price', 'Amount', 'Fee', 'Currency', 'Source', 'Notes', 'Id'];
const LG = { DATE: 0, ACCOUNT: 1, TYPE: 2, TICKER: 3, QTY: 4, PRICE: 5, AMOUNT: 6, FEE: 7, CURRENCY: 8, SOURCE: 9, NOTES: 10, ID: 11 };
// v1.1.42: Notice — a broker said a deposit happened but not how much (HAPI's "Deposit Completed"); it moves nothing
// v1.1.81: Split — a stock split, typed by hand (brokers don't email them): Quantity = new shares per old share (3 for a
// 3-for-1 split, 0.1 for a 1-for-10 reverse split), dated the first day the stock trades split (the ex-date)
const LEDGER_TYPES = ['Buy', 'Sell', 'Dividend', 'Deposit', 'Withdrawal', 'Fee', 'Snapshot', 'Valuation', 'Notice', 'Split'];
// v1.1.93: the Notes of a row read from HAPI's "Your deposit arrived" (it has the amount). settleDepositNotices finds these
// rows by it and switches them between Notice and Deposit; a row you typed never carries it, so it is never switched.
// v1.1.94: shortened (the v1.1.93 text spilled over the next columns). The old text is still recognized, and the rows that
// carry it are rewritten with the short one on the next refresh (applyDepositNoticeTypes).
const HAPI_ARRIVED_NOTE = 'Deposit arrived (HAPI email)';
const HAPI_ARRIVED_OLD_NOTES = ['Deposit arrived (HAPI email) — a Deposit unless a bank transfer near its date already counts it'];
function isHapiArrivedNote(notes) {
  const s = String(notes || '');
  return s === HAPI_ARRIVED_NOTE || HAPI_ARRIVED_OLD_NOTES.indexOf(s) !== -1;
}
// v1.1.165: the minimum, for a savings account (Kind = Savings): its balance is in Holdings, apart from the investments
const ACCOUNTS_HEADERS = ['Account', 'Kind', 'Deposit keyword', 'Notes', 'Minimum (US$)'];
const SAVINGS_KIND = 'Savings';
const DEFAULT_INVESTMENT_ACCOUNTS = [
  ['HAPI', 'Broker', 'OUROSR', "Orders and dividends come from HAPI's emails; deposits from bank transfers whose " +
    "beneficiary contains the keyword (HAPI's collection account in the DR).", '']
];
const BROKER_PATTERNS = {
  HAPI: { searchQuery: 'from:no-reply@hapi.trade', sender: 'hapi.trade', parse: parseHapiMessage }
};
// GOOGLEFINANCE symbols for tickers it doesn't know as they are. v1.1.30: any crypto pair — 6+ letters ending in USD
// (ETHUSD, SHIBUSD…) — is CURRENCY:<pair>; US stock tickers have at most 5 letters, so none is caught by mistake.
const PRICE_SYMBOLS = {};
function priceSymbol(ticker) {
  if (PRICE_SYMBOLS[ticker]) return PRICE_SYMBOLS[ticker];
  return /^[A-Z]{3,}USD$/.test(ticker) && ticker.length >= 6 ? 'CURRENCY:' + ticker : ticker;
}
/**
 * v1.1.31: GOOGLEFINANCE doesn't price crypto pairs — ETHUSD and SHIBUSD returned errors in a live sheet (a known
 * limitation). Crypto comes from Coinbase's public spot price (no key), fetched by the script on every refresh;
 * stocks and ETFs stay on GOOGLEFINANCE. Crypto prices therefore update when the tracker runs, not continuously.
 */
const CRYPTO_PRICE_URL = pair => 'https://api.coinbase.com/v2/prices/' + pair + '/spot';
function isCryptoPair(ticker) { return /^[A-Z]{3,}USD$/.test(ticker) && ticker.length >= 6; }
// v1.1.31: the sanity check only trusts a RECENT last known price — after months without trades a 50%+ move is real
// (the first version would have frozen such a position at its old price, labelled "check symbol").
const SANITY_MAX_AGE_DAYS = 90;
// v1.1.153: the same when the last known price comes from Portfolio History: that symbol already gave a right price once, so
// a 50%+ jump is a split or a real move. Time enough to add the Split row; then the live price is trusted.
const SANITY_HISTORY_MAX_AGE_DAYS = 30;
function daysBetween(fromKey, toKey) {
  const d = k => { const p = String(k).split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); };
  return Math.round((d(toKey) - d(fromKey)) / 86400000);
}
function addDaysKey(key, n) {
  const p = String(key).split('-').map(Number);
  return normalizeDateForCompare(new Date(p[0], p[1] - 1, p[2] + n, 12));
}

/** Coinbase spot prices for the crypto pairs among `tickers` → { TICKER: price }; missing on any failure. */
function fetchCryptoPrices(tickers) {
  const pairs = tickers.filter(isCryptoPair).filter((t, i, a) => a.indexOf(t) === i);
  const out = {};
  if (!pairs.length) return out;
  let responses;
  try {
    responses = UrlFetchApp.fetchAll(pairs.map(t => ({ url: CRYPTO_PRICE_URL(t.slice(0, -3) + '-USD'), muteHttpExceptions: true })));
  } catch (error) {
    Logger.log('Crypto prices unavailable: ' + error);
    return out;
  }
  responses.forEach((response, i) => {
    try {
      if (response.getResponseCode() !== 200) return;
      const amount = Number(JSON.parse(response.getContentText()).data.amount);
      if (amount > 0) out[pairs[i]] = amount;
    } catch (error) {
      Logger.log('Crypto price for ' + pairs[i] + ' unreadable: ' + error);
    }
  });
  return out;
}

/*
 * v1.1.73: the daily summary reports yesterday as it ended, at 12:00 AM. Stocks already are: the 6 AM snapshot has
 * their last close. Crypto trades around the clock, so its 6 AM spot price had six hours of today in it. For the
 * summary, each snapshot's crypto is valued at 12:00 AM of the snapshot's day (the end of the day before), with the
 * open of Coinbase's hourly candle that starts then (public, no key). Portfolio History itself keeps the spot price.
 */
const CRYPTO_CANDLE_URL = (pair, startMs) => 'https://api.exchange.coinbase.com/products/' + pair +
  '/candles?granularity=3600&start=' + new Date(startMs).toISOString() + '&end=' + new Date(startMs + 3600000).toISOString();
function localMidnightMs(dayKey) {
  const p = String(dayKey).split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2], 0, 0, 0).getTime();
}

/** Coinbase prices at 12:00 AM of each day in `dayKeys` → { dayKey: { TICKER: price } }; missing on any failure. */
function fetchCryptoMidnightPrices(tickers, dayKeys) {
  const pairs = tickers.filter(isCryptoPair).filter((t, i, a) => a.indexOf(t) === i);
  const out = {};
  const asks = [];
  dayKeys.forEach(day => { out[day] = {}; pairs.forEach(t => asks.push({ day: day, ticker: t, start: localMidnightMs(day) })); });
  if (!asks.length) return out;
  let responses;
  try {
    responses = UrlFetchApp.fetchAll(asks.map(a => ({ url: CRYPTO_CANDLE_URL(a.ticker.slice(0, -3) + '-USD', a.start), muteHttpExceptions: true })));
  } catch (error) {
    Logger.log('Crypto prices at 12:00 AM unavailable: ' + error);
    return out;
  }
  responses.forEach((response, i) => {
    const a = asks[i];
    try {
      if (response.getResponseCode() !== 200) return;
      // each candle is [time, low, high, open, close, volume]; the one that starts at midnight opens at its price
      const candle = JSON.parse(response.getContentText()).filter(c => c[0] * 1000 === a.start)[0];
      if (candle && Number(candle[3]) > 0) out[a.day][a.ticker] = Number(candle[3]);
    } catch (error) {
      Logger.log('Crypto price at 12:00 AM for ' + a.ticker + ' unreadable: ' + error);
    }
  });
  return out;
}

/**
 * v1.1.134 (requested: crypto had no "Day" nor "30 days" — GOOGLEFINANCE has no crypto history): Coinbase's daily
 * candles (public, no key; one request per pair, all at once) → { TICKER: { closes: [close, …], prevClose } }: the closes
 * oldest first, the last CRYPTO_SPARK_DAYS; v1.1.185: prevClose, the close of the last finished day ('' without it).
 * Missing on any failure.
 */
const CRYPTO_SPARK_DAYS = 30;
const CRYPTO_DAILY_URL = (pair, endMs) => 'https://api.exchange.coinbase.com/products/' + pair + '/candles?granularity=86400&start=' +
  new Date(endMs - CRYPTO_SPARK_DAYS * 86400000).toISOString() + '&end=' + new Date(endMs).toISOString();
function fetchCryptoDaily(tickers, nowMs) {
  const pairs = tickers.filter(isCryptoPair).filter((t, i, a) => a.indexOf(t) === i);
  const out = {};
  if (!pairs.length) return out;
  let responses;
  try {
    responses = UrlFetchApp.fetchAll(pairs.map(t => ({ url: CRYPTO_DAILY_URL(t.slice(0, -3) + '-USD', nowMs), muteHttpExceptions: true })));
  } catch (error) {
    Logger.log('Crypto daily prices unavailable: ' + error);
    return out;
  }
  responses.forEach((response, i) => {
    try {
      if (response.getResponseCode() !== 200) return;
      // each candle is [time, low, high, open, close, volume], newest first
      const candles = JSON.parse(response.getContentText()).filter(c => Number(c[4]) > 0).sort((a, b) => a[0] - b[0]);
      if (candles.length >= 2) out[pairs[i]] = { closes: candles.map(c => Number(c[4])).slice(-CRYPTO_SPARK_DAYS), prevClose: cryptoPrevClose(candles, nowMs) };
    } catch (error) {
      Logger.log('Crypto daily prices for ' + pairs[i] + ' unreadable: ' + error);
    }
  });
  return out;
}

/**
 * v1.1.185 (reported: ETHUSD's Day was +0.24% where TradingView said −2.84%): the crypto market's day turns at 00:00 UTC
 * (8:00 PM in Santo Domingo), and its change is against the close of the day before. Counted from 12:00 AM here, the first
 * four hours were missing. The daily summary keeps 12:00 AM: it reports your day. The close of yesterday's candle (UTC),
 * or '' — never an older one's, which would be the change of several days. Pure.
 */
function cryptoPrevClose(candles, nowMs) {
  const today = Math.floor(nowMs / 86400000) * 86400;   // a candle's time is its start, in seconds
  const c = candles.filter(x => Number(x[0]) === today - 86400)[0];
  return c && Number(c[4]) > 0 ? Number(c[4]) : '';
}

/** v1.1.134: a crypto's change today — its price now against the last daily close (v1.1.185) → a fraction, or ''. Pure. */
function cryptoDayChange(now, prevClose) {
  return Number(now) > 0 && Number(prevClose) > 0 ? Number(now) / Number(prevClose) - 1 : '';
}

/** v1.1.134: the 30 days of a crypto as a SPARKLINE of the closes written in the formula. Pure. */
function cryptoSparkFormula(closes, color) {
  if (!closes || closes.length < 2) return '';
  return '=SPARKLINE({' + closes.map(x => +Number(x).toPrecision(6)).join(',') + '},{"charttype","line";"color","' + color + '";"linewidth",1.5})';
}

/**
 * Portfolio History with the crypto rows of the days in `prices` revalued at those prices, and their TOTAL rows
 * adjusted. Returns { history, repriced, missing } — the counts are for `countDay`. Pure.
 */
function valueCryptoAtMidnight(historyValues, prices, countDay) {
  const delta = {};
  let repriced = 0, missing = 0;
  const out = historyValues.map((r, i) => {
    if (i === 0 || !r[0] || !isCryptoPair(String(r[2] || '')) || r[1] === HISTORY_TOTAL) return r;
    const day = normalizeDateForCompare(r[0]);
    if (!(day in prices)) return r;
    const qty = invNumber(r[3]);
    if (!(qty > 0)) return r;
    const price = prices[day][String(r[2])];
    if (!(price > 0)) { if (day === countDay) missing++; return r; }
    if (day === countDay) repriced++;
    const value = +(qty * price).toFixed(2);
    delta[day] = (delta[day] || 0) + value - invNumber(r[5]);
    const row = r.slice();
    row[4] = +Number(price).toPrecision(10);
    row[5] = value;
    return row;
  });
  const history = out.map((r, i) => {
    if (i === 0 || !r[0] || r[1] !== HISTORY_TOTAL) return r;
    const day = normalizeDateForCompare(r[0]);
    if (!delta[day]) return r;
    const row = r.slice();
    row[5] = +(invNumber(r[5]) + delta[day]).toFixed(2);
    return row;
  });
  return { history: history, repriced: repriced, missing: missing };
}

// prices under a cent (e.g. SHIB) keep 8 decimals instead of showing US$0.00
const USD_PRICE_FORMAT = '[<0.01]"US$"0.00000000;"US$"#,##0.00';
// A live price this far from the last known one is treated as a wrong symbol (e.g. a ticker Google maps to another security)
const PRICE_SANITY = 0.5;
// v1.1.81: stock splits. A price (or a day's change) within 12% of 1/n of the one before, n a whole number from 2 to
// SPLIT_MAX_RATIO, is read as a possible n-for-1 split; a Split row in the ledger this many days around confirms it.
const SPLIT_TOLERANCE = 0.1;
const SPLIT_MAX_RATIO = 50;
const SPLIT_LEDGER_WINDOW_DAYS = 7;

const invNumber = value => {
  if (typeof value === 'number') return value;
  const n = Number(String(value || '').replace(/[,$\s]/g, ''));
  return isNaN(n) ? 0 : n;
};

/** Visible text of an email, whitespace collapsed (plain part, or the HTML stripped). */
function investmentMessageText(message) {
  let text = '';
  try { text = message.getPlainBody() || ''; } catch (error) { text = ''; }
  if (!/[A-Za-z]{3}/.test(text) && typeof message.getBody === 'function') {
    text = String(message.getBody() || '').replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  }
  return text.replace(/[\u200b\u200c\u034f\u00a0]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * One HAPI email → { kind: 'event', event } | { kind: 'skipped', reason } |
 * { kind: 'unparsed', reason }. An order is only accepted when its own numbers
 * agree (quantity × average price = cost), so a changed template can't write
 * a wrong position silently. Pure — see tests/.
 */
function parseHapiMessage(message) {
  const subject = String(message.getSubject() || '');
  const text = investmentMessageText(message);
  const base = { account: 'HAPI', currency: 'USD', source: 'email', id: 'gmail:' + message.getId(), fee: 0, notes: '' };

  if (/Order Executed/i.test(subject) || /Your order has been executed/i.test(text)) {
    const side = (text.match(/Buy\/Sell:\s*(Buy|Sell)\b/i) || [])[1];
    const ticker = (text.match(/Ticker:\s*([A-Z0-9.\-]{1,12})\b/) || [])[1];
    // the quantity is followed by the order fee, in a row whose label HAPI's template leaves empty
    const qty = text.match(/Quantity(?: Shares)?:\s*([\d,]*\.?\d+)(?:\s*US\$\s*([\d,]*\.?\d+))?/i);
    const price = (text.match(/Average price:\s*US\$\s*([\d,]*\.?\d+)/i) || [])[1];
    const cost = (text.match(/Cost:\s*US\$\s*([\d,]*\.?\d+)/i) || [])[1];
    const status = ((text.match(/Status:\s*(.*?)(?:\s+(?:Your funds|Any questions)\b|$)/i) || [])[1] || '').trim();
    if (!side || !ticker || !qty || !price || !cost) {
      return { kind: 'unparsed', reason: 'order email without side, ticker, quantity, price or cost' };
    }
    if (!/completed/i.test(status)) return { kind: 'unparsed', reason: 'order status "' + status + '"' };
    const q = invNumber(qty[1]), p = invNumber(price), cost$ = invNumber(cost), fee = qty[2] ? invNumber(qty[2]) : 0;
    const tolerance = Math.max(0.05, cost$ * 0.005), gross = q * p;
    // v1.1.38: a market order's Cost is quantity × price (the fee apart); a LIMIT order's Cost includes the fee
    // (e.g. 2 × 150.25 + 2.99 = 303.49 — the rule seen in a live email). Either way the cost basis is quantity × price, as HAPI shows it.
    // v1.1.153: the tolerance is wider than a fee of cents, so both can hold: the closest one is the Cost's (with the fee
    // in it, a US$0.10 fee was counted twice, in the cost basis and in the fee)
    const apartBy = Math.abs(gross - cost$), withFeeBy = fee > 0 ? Math.min(Math.abs(gross + fee - cost$), Math.abs(gross - fee - cost$)) : Infinity;
    const feeIncluded = withFeeBy <= tolerance && withFeeBy < apartBy, feeApart = !feeIncluded && apartBy <= tolerance;
    if (!(q > 0) || !(p > 0) || !(feeApart || feeIncluded)) {
      return { kind: 'unparsed', reason: 'quantity × average price does not match the cost' };
    }
    const orderType = ((text.match(/Order type:\s*(.+?)\s+Buy\/Sell:/i) || [])[1] || '').trim();
    return { kind: 'event', event: Object.assign(base, {
      date: message.getDate(), type: side.charAt(0).toUpperCase() + side.slice(1).toLowerCase(), ticker: ticker,
      qty: q, price: p, amount: feeApart ? cost$ : +gross.toFixed(2), fee: fee,
      notes: /limit/i.test(orderType) ? 'Limit order' : ''
    }) };
  }
  if (/Dividend/i.test(subject)) {
    const ticker = (subject.match(/Dividend from ([A-Z0-9.\-]{1,12})\b/i) ||
      text.match(/dividends? from (?:your shares in )?([A-Z0-9.\-]{1,12})\b/) || [])[1];
    const amount = (text.match(/Net amount received:\s*(?:US)?\$\s*([\d,]*\.?\d+)/i) || [])[1];
    if (!ticker || !amount) return { kind: 'unparsed', reason: 'dividend email without ticker or amount' };
    const paid = text.match(/Payment date:\s*(\d{4})-(\d{2})-(\d{2})/);
    const date = paid ? new Date(Number(paid[1]), Number(paid[2]) - 1, Number(paid[3]), 12) : message.getDate();
    return { kind: 'event', event: Object.assign(base, {
      date: date, type: 'Dividend', ticker: ticker.toUpperCase(), qty: '', price: '', amount: invNumber(amount),
      notes: 'net amount received'
    }) };
  }
  if (/deposit arrived/i.test(subject) || /is now in your buying power/i.test(text)) {
    // v1.1.93: HAPI's newer template says how much arrived. Kept as a Notice WITH its amount: settleDepositNotices makes it
    // the Deposit unless a bank transfer to HAPI near its date already counts that money (deposits through Airtm have none)
    const m = text.match(/(?:USD|US\$)\s*([\d,]*\.?\d+)\s+is now in your buying power/i) ||
      text.match(/([\d,]*\.?\d+)\s*USD\s+is now in your buying power/i);
    const amount = m ? invNumber(m[1]) : 0;
    if (!(amount > 0)) return { kind: 'unparsed', reason: 'deposit email without amount' };
    return { kind: 'event', event: Object.assign(base, { date: message.getDate(), type: 'Notice', ticker: '', qty: '', price: '',
      amount: amount, notes: HAPI_ARRIVED_NOTE }) };
  }
  if (/Deposit Completed/i.test(subject)) {
    // v1.1.42: no amount, but the date says a deposit happened — kept as a Notice, checked against recorded deposits
    return { kind: 'event', event: Object.assign(base, { date: message.getDate(), type: 'Notice', ticker: '', qty: '', price: '',
      amount: '', notes: 'Deposit completed — HAPI sends no amount' }) };
  }
  return { kind: 'skipped', reason: 'not an order or a dividend' };
}

/** Broker emails in the run's range → { events, parsed, skipped, unparsed, threads, failedThreadIds }. */
function captureBrokerEmails(range, skipIds) {
  skipIds = skipIds || new Set();   // v1.1.36: emails already in the ledger aren't read again
  const out = { events: [], parsed: 0, skipped: 0, unparsed: 0, queries: [], threads: [], failedThreadIds: new Set(), unrecognized: [], readIds: [] };
  Object.keys(BROKER_PATTERNS).forEach(broker => {
    const p = BROKER_PATTERNS[broker];
    const query = p.searchQuery + ' after:' + toEpochSeconds(range.start) + ' before:' + toEpochSeconds(range.endExclusive);
    out.queries.push(query);   // v1.1.173: to mark only the threads not marked yet
    gmailSearchAll(query, MAX_THREADS_PER_RUN).threads.forEach(thread => {
      thread.getMessages().forEach(message => {
        if (!senderIs(message.getFrom(), p.sender)) return;
        const when = message.getDate();
        if (when < range.start || when >= range.endExclusive) return;
        if (skipIds.has('gmail:' + message.getId())) return;
        let result;
        try { result = p.parse(message); } catch (error) { result = { kind: 'unparsed', reason: String(error) }; }
        if (result.kind === 'event') {
          out.events.push(result.event); out.parsed++;
          if (result.event.type !== 'Notice') out.readIds.push(message.getId());   // a Notice's Unrecognized row is managed by checkDepositNotices
        }
        else if (result.kind === 'skipped') { out.skipped++; out.readIds.push(message.getId()); }
        else {
          out.unparsed++;
          out.failedThreadIds.add(thread.getId());
          out.unrecognized.push({ id: message.getId(), date: when, bank: broker, subject: message.getSubject() || '',   // v1.1.35
            reason: 'Broker email not read: ' + result.reason, snippet: investmentMessageText(message).substring(0, 700) });
          Logger.log('⚠️ ' + broker + ' email not read (' + result.reason + '): "' + message.getSubject() + '" ' + when);
        }
      });
      out.threads.push(thread);
    });
  });
  return out;
}

/** Investment Accounts sheet (created with the defaults) → [{account, kind, keyword, minimum}]. */
function readInvestmentAccounts() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(INVESTMENT_ACCOUNTS_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(INVESTMENT_ACCOUNTS_SHEET);
    sheet.getRange(1, 1, 1, ACCOUNTS_HEADERS.length).setValues([ACCOUNTS_HEADERS]);
    sheet.getRange(2, 1, DEFAULT_INVESTMENT_ACCOUNTS.length, ACCOUNTS_HEADERS.length).setValues(DEFAULT_INVESTMENT_ACCOUNTS);
  }
  // v1.1.165: a sheet from before gets the new column's title
  ensureColumnCapacity(sheet, ACCOUNTS_HEADERS.length);
  if (!String(sheet.getRange(1, ACCOUNTS_HEADERS.length).getValue()).trim()) sheet.getRange(1, ACCOUNTS_HEADERS.length).setValue(ACCOUNTS_HEADERS[ACCOUNTS_HEADERS.length - 1]);
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, ACCOUNTS_HEADERS.length).getValues()
    .filter(r => String(r[0]).trim())
    .map(r => ({ account: String(r[0]).trim(), kind: String(r[1]).trim(), keyword: String(r[2]).trim(), minimum: Math.max(0, invNumber(r[4])) }));
}

/** v1.1.165: the accounts of kind Savings (read without creating the sheet) → [{account, minimum}]. */
function savingsAccounts(listed) {
  return (listed || listedAccounts()).filter(a => a.kind.toLowerCase() === SAVINGS_KIND.toLowerCase());
}
/**
 * v1.1.200: savings accounts with balances in the ledger that are not in Investment Accounts → their names. Taken out of that list, their money
 * counted as an investment, without a word. They are known by the Id of a statement's balance, or by their rows of Investment Years
 * (`readYears`: its values, read only if some account is not listed). In the list with another Kind, it is what the list says. Pure.
 */
function unlistedSavings(ledgerValues, listed, readYears) {
  const known = new Set(listed.map(a => accountKey(a.account))), out = {}, byStatement = new Set();
  ledgerValues.slice(1).forEach(r => {
    const k = accountKey(r[LG.ACCOUNT]);
    if (!k || known.has(k) || r[LG.TYPE] !== 'Valuation') return;
    out[k] = String(r[LG.ACCOUNT]).trim();
    if (/^savings:/.test(String(r[LG.ID]))) byStatement.add(k);
  });
  if (!Object.keys(out).length) return [];
  readYears().slice(1).filter(isSavingsRow).forEach(r => byStatement.add(accountKey(r[YC.account])));
  return Object.keys(out).filter(k => byStatement.has(k)).map(k => out[k]);
}

/**
 * v1.1.165: the closing balances of the savings statements read, kept until the investments step (which may be left for the
 * next run) saves them in the ledger.
 */
const SAVINGS_BALANCES_PROPERTY = 'SAVINGS_BALANCES';
function readSavingsBalances() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(SAVINGS_BALANCES_PROPERTY) || '[]') || []; } catch (error) { return []; }
}
/** The savings account a bank's statements fill. */
function savingsAccountName(bank, currency) { return bank + ' Savings ' + currency; }
function rememberSavingsBalance(bank, balance) {
  try {
    const key = savingsAccountName(bank, balance.currency), rest = readSavingsBalances().filter(x => x.account !== key || x.cut !== balance.cut);
    rest.push({ account: key, cut: balance.cut, closing: balance.closing, currency: balance.currency });
    PropertiesService.getScriptProperties().setProperty(SAVINGS_BALANCES_PROPERTY, JSON.stringify(rest));
  } catch (error) { Logger.log('Savings balance not kept: ' + error); }
}
/** → Valuation events, one per account and day. Pure. */
function savingsEvents(balances) {
  return balances.map(x => { const p = x.cut.split('-').map(Number);
    return { date: new Date(p[0], p[1] - 1, p[2], 12), account: x.account, type: 'Valuation', amount: x.closing, currency: x.currency, source: 'statement',
      notes: x.account + ' statement', id: 'savings:' + x.account + ':' + x.cut }; });
}

/**
 * v1.1.70: the deposit keywords of Investment Accounts — a transfer whose beneficiary contains one is Investments &
 * savings, not spending (computeRecategorization). Reads the sheet without creating it: before it exists, the
 * defaults (HAPI's collection account).
 */
function investmentDepositKeywords() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_ACCOUNTS_SHEET);
  const rows = sheet && sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues()
    : DEFAULT_INVESTMENT_ACCOUNTS;
  return rows.filter(r => String(r[0]).trim()).map(r => String(r[2] === null || r[2] === undefined ? '' : r[2]).trim()).filter(k => k);
}

/** Bank transfers (Transactions) whose beneficiary contains an account's deposit keyword → Deposit events. Pure. */
function brokerDepositsFromTransactions(values, accounts) {
  const withKeyword = accounts.filter(a => a.keyword);
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if ((r[TX_COL.TYPE] || '') !== 'Transfer' || !r[TX_COL.DATE] || isSplitPart(r[TX_COL.MESSAGE_ID])) continue;   // v1.1.187: a part is money its row already counts
    const merchant = String(r[TX_COL.MERCHANT] || '').toUpperCase();
    const account = withKeyword.find(a => merchant.indexOf(a.keyword.toUpperCase()) !== -1);
    if (!account) continue;
    const amount = Math.abs(invNumber(r[TX_COL.AMOUNT]));
    if (!amount) continue;
    const ref = r[TX_COL.MESSAGE_ID] || r[TX_COL.TX_REF] || (normalizeDateForCompare(r[TX_COL.DATE]) + ':' + amount);
    out.push({ date: r[TX_COL.DATE], account: account.account, type: 'Deposit', ticker: '', qty: '', price: '',
      amount: amount, fee: '', currency: r[TX_COL.CURRENCY] || 'DOP', source: 'bank',
      notes: (r[TX_COL.BANK] || '') + ' → ' + r[TX_COL.MERCHANT], id: 'bank:' + ref });
  }
  return out;
}

/** v1.1.187: the deposits a version before saved for the parts of a split transfer, on top of the transfer's own → deleted. Returns the rows left. */
function removeSplitPartDeposits(sheet, values) {
  const isPart = r => String(r[LG.ID] || '').indexOf('bank:' + SPLIT_ID_PREFIX) === 0;
  const left = values.filter(r => !isPart(r)), n = values.length - left.length;
  for (let i = values.length - 1; n && i > 0; i--) if (isPart(values[i])) sheet.deleteRow(i + 1);
  if (n) Logger.log('Investment Ledger: ' + n + ' deposit row(s) of the parts of a split removed — the transfer itself already counts them');
  return left;
}

/**
 * v1.1.187: "Hapi", "HAPI " and "HAPI" are one account: written in two ways it was two, with its balance counted twice and its orders
 * apart from its Snapshot. The rows are not touched: whoever computes reads them through readLedger. The name used is the
 * tracker's own (HAPI, IBKR), else the one in Investment Accounts, else the oldest row's (the last: newest first).
 */
function accountKey(name) { return String(name === null || name === undefined ? '' : name).replace(/\s+/g, ' ').trim().toLowerCase(); }
/** → { key: name } of the ledger's accounts and of the `listed` ones ([{account}]). Pure. */
function accountNames(ledgerValues, listed) {
  const names = {};
  Object.keys(BROKER_PATTERNS).concat([IBKR_ACCOUNT], (listed || []).map(a => a.account), ledgerValues.slice(1).map(r => r[LG.ACCOUNT]).reverse())
    .forEach(name => { const k = accountKey(name); if (k && !names[k]) names[k] = String(name).trim(); });
  return names;
}
/** The rows with each account by its one name (`col`, from 0); the history's TOTAL rows stay. Pure. */
function sameAccountNames(values, col, names) {
  return values.map((r, i) => {
    const name = i && r[col] !== HISTORY_TOTAL ? names[accountKey(r[col])] : '';
    if (!name || name === r[col]) return r;
    const row = r.slice();
    row[col] = name;
    return row;
  });
}
/** The Investment Ledger's values, one name per account. `listed`: Investment Accounts, `values`: the ledger, when already read. */
function readLedger(sheet, listed, values) {
  values = values || sheet.getDataRange().getValues();
  return sameAccountNames(values, LG.ACCOUNT, accountNames(values, listed || listedAccounts()));
}
/** Investment Accounts, without creating it. */
function listedAccounts() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_ACCOUNTS_SHEET) ? readInvestmentAccounts() : [];
}

function ledgerRow(e) {
  return [e.date, e.account, e.type, e.ticker || '', e.qty === '' || e.qty === undefined ? '' : e.qty,
    e.price === '' || e.price === undefined ? '' : e.price, e.amount, e.fee || '', e.currency || 'USD',
    e.source || 'manual', cellText(e.notes || ''), e.id || ''];
}

function getOrCreateLedgerSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(INVESTMENT_LEDGER_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(INVESTMENT_LEDGER_SHEET);
    sheet.getRange(1, 1, 1, LEDGER_HEADERS.length).setValues([LEDGER_HEADERS]);
    sheet.hideColumns(LG.ID + 1);          // internal: email / bank reference, used to skip duplicates
    ensureAutoFilter(sheet, LEDGER_HEADERS.length, 1000);
  }
  return sheet;
}

/** Appends the events not saved yet (by Id), newest first. Rows you typed (no Id) are never touched. */
function saveInvestmentEvents(events) {
  const sheet = getOrCreateLedgerSheet();
  const last = sheet.getLastRow();
  const seen = new Set(last > 1 ? sheet.getRange(2, LG.ID + 1, last - 1, 1).getValues().map(r => String(r[0])).filter(Boolean) : []);
  const fresh = [];
  let duplicates = 0;
  events.forEach(e => {
    if (e.id && seen.has(e.id)) { duplicates++; return; }
    if (e.id) seen.add(e.id);
    fresh.push(ledgerRow(e));
  });
  if (fresh.length) {
    ensureRowCapacity(sheet, last + fresh.length);
    sheet.getRange(last + 1, 1, fresh.length, LEDGER_HEADERS.length).setValues(fresh);
    sortSheetByDateDesc(sheet, LG.DATE + 1);
  }
  return { saved: fresh.length, duplicates: duplicates };
}

/**
 * v1.1.155 (requested): the average cost per share each sale before its account's latest Snapshot had → Map(row → average).
 * A sale leaves the average as it was and a purchase adds its amount, so from the Snapshot's shares and cost the ledger is
 * undone row by row, newest first. A sale gets none when nothing is left to go by: sold out, bought again after selling
 * out, or purchases that don't fit in the Snapshot (a row is missing). `rows` in date order, as computeHoldings has them. Pure.
 */
function costBeforeSnapshot(rows, snapshotDay) {
  const held = {}, out = new Map();
  const read = r => ({ a: String(r[LG.ACCOUNT]).trim(), t: String(r[LG.TICKER] || '').toUpperCase().trim(), q: invNumber(r[LG.QTY]), amount: invNumber(r[LG.AMOUNT]) });
  rows.forEach(({ r, key }) => {
    const x = read(r);
    if (r[LG.TYPE] !== 'Snapshot' || key !== snapshotDay[x.a] || !x.t || x.t === 'CASH') return;
    const s = held[x.a + '|' + x.t] || (held[x.a + '|' + x.t] = { qty: 0, cost: 0 });
    s.qty += x.q; s.cost += x.amount;
  });
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i].r, type = r[LG.TYPE], x = read(r), s = held[x.a + '|' + x.t];
    if (!s || !(x.q > 0) || rows[i].key > snapshotDay[x.a]) continue;
    if (type === 'Split') s.qty /= x.q;
    else if (type === 'Buy') { s.qty -= x.q; s.cost -= x.amount; }
    else if (type === 'Sell') {
      const average = s.cost / s.qty;
      out.set(r, average);
      s.qty += x.q; s.cost += average * x.q;
    }
    if (!(s.qty > 1e-6 && s.cost > 0)) delete held[x.a + '|' + x.t];
  }
  return out;
}

/**
 * Ledger → positions, cash, other accounts and the year's figures. Pure — see tests/.
 * Average-cost method: a sale removes cost at the position's average cost and the
 * difference is realized P/L. DOP deposits after a snapshot are converted at opts.usdRate
 * to estimate the broker's cash (the broker converts at its own rate).
 * v1.1.165: opts.savings, the names of the savings accounts — only their last balance is kept, apart (`savings`).
 */
function computeHoldings(values, opts) {
  opts = opts || {};
  const year = String(opts.year || new Date().getFullYear());
  const usdRate = Number(opts.usdRate) || 0;
  // v1.1.43: a row without a date can't be placed in time, so it isn't counted — and that is now said, not silent
  const undated = values.slice(1).filter(r => !r[LG.DATE] && String(r[LG.ACCOUNT]).trim() && r[LG.TYPE]).length;
  const rows = values.slice(1).filter(r => r[LG.DATE] && String(r[LG.ACCOUNT]).trim() && LEDGER_TYPES.indexOf(r[LG.TYPE]) !== -1)
    .map(r => ({ r: r, key: normalizeDateForCompare(r[LG.DATE]) }))
    // v1.1.81: on the same day a Split goes first — a buy on the ex-date is already in split shares and prices
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : (b.r[LG.TYPE] === 'Split') - (a.r[LG.TYPE] === 'Split'));
  const snapshotDay = {};
  rows.filter(x => x.r[LG.TYPE] === 'Snapshot').forEach(x => {
    const a = String(x.r[LG.ACCOUNT]).trim();
    if (!snapshotDay[a] || x.key > snapshotDay[a]) snapshotDay[a] = x.key;
  });
  const positions = {}, cash = {}, cashEstimated = {}, valuations = {}, savings = {};
  const isSavings = new Set((opts.savings || []).map(a => String(a).trim().toLowerCase()));
  // v1.1.39: a Valuation of an account that has positions (a broker's value on a past date) only marks where its return
  // starts — it isn't an "other account", and its value isn't added twice
  const positionAccounts = new Set(rows.filter(x => ['Snapshot', 'Buy', 'Sell'].indexOf(x.r[LG.TYPE]) !== -1)
    .map(x => String(x.r[LG.ACCOUNT]).trim()));
  const totals = { dividendsYtd: 0, feesYtd: 0, realizedYtd: 0, salesYtd: 0, salesBeforeSnapshotYtd: 0, contributionsYtd: { USD: 0, DOP: 0 } };
  const yearSales = {};   // v1.1.193: the year's sales of each position, by account|ticker (Year-end Positions)
  const sold = (a, t, gain) => {
    const x = yearSales[a + '|' + t] = yearSales[a + '|' + t] || { realized: 0, sales: 0, noCost: 0 };
    if (gain === null) { x.noCost++; totals.salesBeforeSnapshotYtd++; } else { x.realized += gain; x.sales++; totals.realizedYtd += gain; totals.salesYtd++; }
  };
  const warnings = [];
  if (undated) warnings.push(undated + ' Investment Ledger row(s) have no date and are not counted — add their date');
  const pos = (a, t) => positions[a + '|' + t] ||
    (positions[a + '|' + t] = { account: a, ticker: t, qty: 0, cost: 0, realized: 0, dividends: 0, lastPrice: 0, lastPriceDay: '', splits: [] });

  const earlyCost = costBeforeSnapshot(rows, snapshotDay);
  rows.forEach(({ r, key }) => {
    const a = String(r[LG.ACCOUNT]).trim(), type = r[LG.TYPE], t = String(r[LG.TICKER] || '').toUpperCase().trim();
    const q = invNumber(r[LG.QTY]), p = invNumber(r[LG.PRICE]), amount = invNumber(r[LG.AMOUNT]), fee = invNumber(r[LG.FEE]);
    const cur = String(r[LG.CURRENCY] || 'USD').toUpperCase();
    const inYear = key.slice(0, 4) === year;
    if (isSavings.has(a.toLowerCase())) {   // v1.1.165: money that comes and goes — never a return, a deposit nor invested
      if (type === 'Valuation' && (!savings[a] || key >= savings[a].day)) savings[a] = { account: a, value: amount || q * p, currency: cur, day: key };
      return;
    }
    if (type === 'Valuation') {
      if (positionAccounts.has(a)) return;
      const value = amount || q * p;
      if (!valuations[a] || key >= valuations[a].day) valuations[a] = { account: a, value: value, currency: cur, day: key, units: q, unitPrice: p };
      return;
    }
    // the year's figures count every movement, before or after a snapshot
    if (inYear) {
      if (type === 'Dividend') totals.dividendsYtd += amount;
      if (type === 'Fee') totals.feesYtd += amount;
      if (fee && (type === 'Buy' || type === 'Sell')) totals.feesYtd += fee;
      if (type === 'Deposit') totals.contributionsYtd[cur === 'DOP' ? 'DOP' : 'USD'] += amount;
    }
    if (t && t !== 'CASH' && p > 0 && (type === 'Buy' || type === 'Sell' || type === 'Snapshot')) {
      const x = pos(a, t);
      if (key >= x.lastPriceDay) { x.lastPrice = p; x.lastPriceDay = key; }
    }
    if (type === 'Dividend' && t) pos(a, t).dividends += amount;

    const snap = snapshotDay[a];
    if (type === 'Snapshot') {
      if (key !== snap) return;                  // only the account's latest snapshot is the base
      if (t === 'CASH') cash[a] = (cash[a] || 0) + amount;
      else { const x = pos(a, t); x.qty += q; x.cost += amount; }
      return;
    }
    if (type === 'Split') {
      // v1.1.81: more shares, same cost. A last known price from before the split is in old shares: divided too, or
      // the live price would fail the sanity check against it (and the position would stay at its old price)
      if (!t || !(q > 0)) { warnings.push(a + ' ' + (t || '(no ticker)') + ': split on ' + key + ' without a ratio — put new shares per old share in Quantity (3 for 3-for-1)'); return; }
      const x = positions[a + '|' + t];
      if (x && x.lastPrice > 0 && x.lastPriceDay < key) x.lastPrice /= q;   // its day stays: the sanity check's age is the trade's
      if (snap && key <= snap) return;           // the snapshot already has the split shares
      if (!x || x.qty <= 1e-9) { warnings.push(a + ' ' + t + ': split on ' + key + ' with no position'); return; }
      x.qty *= q;
      x.splits.push({ day: key, ratio: q });
      return;
    }
    if (snap && key <= snap) {                   // already inside the snapshot
      // v1.1.155: against the average cost it had, worked back from the Snapshot; without one, counted apart
      if (type === 'Sell' && inYear) {
        const average = earlyCost.get(r);
        sold(a, t, average > 0 ? amount - average * q : null);
      }
      return;
    }
    const toUsd = value => {
      if (cur !== 'DOP') return value;
      cashEstimated[a] = true;
      return usdRate > 0 ? value / usdRate : 0;
    };
    if (type === 'Buy') {
      const x = pos(a, t); x.qty += q; x.cost += amount;
      cash[a] = (cash[a] || 0) - amount - fee;
    } else if (type === 'Sell') {
      const x = pos(a, t);
      if (x.qty <= 1e-9) {
        warnings.push(a + ' ' + t + ': sale on ' + key + ' with no position — add a Snapshot of this account');
        return;
      }
      const shares = Math.min(q, x.qty), average = x.cost / x.qty;
      if (q > x.qty + 1e-6) warnings.push(a + ' ' + t + ': sold ' + q + ' but held ' + +x.qty.toFixed(6) + ' on ' + key);
      x.qty -= shares; x.cost -= average * shares;
      const gain = amount * (shares / q) - average * shares;
      x.realized += gain;
      if (inYear) sold(a, t, gain);
      cash[a] = (cash[a] || 0) + amount - fee;
    } else if (type === 'Dividend') {
      cash[a] = (cash[a] || 0) + amount;
    } else if (type === 'Deposit') {
      cash[a] = (cash[a] || 0) + toUsd(amount);
    } else if (type === 'Withdrawal') {
      cash[a] = (cash[a] || 0) - toUsd(amount);
    } else if (type === 'Fee') {
      cash[a] = (cash[a] || 0) - amount;
    }
  });

  const open = Object.keys(positions).map(k => positions[k]).filter(x => x.qty > 1e-9)
    .map(x => Object.assign(x, { qty: +x.qty.toFixed(8), cost: +x.cost.toFixed(2), average: x.cost / x.qty }))
    .sort((a, b) => b.cost - a.cost);
  // v1.1.115 (reported: "AFP Popular · Cash (≈)" among the positions): an account kept by its balance (Valuation, no
  // positions) has no cash — its deposits and withdrawals are inside the next balance. Since v1.1.108 the AFP and fund
  // statements add their contributions as Deposits, and each became "cash" of its own on top of the balance.
  Object.keys(cash).forEach(a => { if (valuations[a] && !positionAccounts.has(a)) { delete cash[a]; delete cashEstimated[a]; } });
  Object.keys(cashEstimated).forEach(a => {
    if (usdRate <= 0) warnings.push(a + ': cash leaves out DOP deposits — set the USD rate on the Dashboard');
  });
  return {
    positions: open,
    closed: Object.keys(positions).map(k => positions[k]).filter(x => x.qty <= 1e-9 && (x.realized || x.dividends)),
    cash: Object.keys(cash).map(a => ({ account: a, amount: +cash[a].toFixed(2), estimated: !!cashEstimated[a] })),
    valuations: Object.keys(valuations).map(a => valuations[a]),
    savings: Object.keys(savings).map(a => savings[a]),
    totals: totals, warnings: warnings, snapshotDay: snapshotDay, yearSales: yearSales
  };
}

/**
 * A number as formula text: 10 significant digits, never scientific notation. v1.1.30: the last
 * known price used to be rounded to 6 decimals, which turned a SHIB-sized 0.0000061234 into 0.000006 (−2%).
 */
function formulaNumber(x) {
  const n = Number(Number(x).toPrecision(10));
  return /e/i.test(String(n)) ? n.toFixed(20).replace(/0+$/, '').replace(/\.$/, '') : String(n);
}

/**
 * v1.1.153 (reported: a stock held at its purchase price): the last known price of a position, { price, day, maxAge } — the last
 * trade's, or the one Portfolio History recorded on a later day (`seen`: by account|ticker, in today's shares). Compared
 * with the last trade only, a stock that rose over 50% in a few weeks was taken for a wrong symbol. Pure.
 */
function lastKnownPrice(p, seen) {
  const x = (seen || {})[p.account + '|' + p.ticker];
  if (x && x.price > 0 && x.day > (p.lastPriceDay || '')) return { price: x.price, day: x.day, maxAge: SANITY_HISTORY_MAX_AGE_DAYS };
  return { price: p.lastPrice, day: p.lastPriceDay, maxAge: SANITY_MAX_AGE_DAYS };
}

/**
 * Price and Price source cells of a position. Stocks/ETFs: GOOGLEFINANCE formulas (live in the sheet). Crypto: the
 * value fetched from Coinbase (opts.fetched). Both fall back to the last known price, and both are compared with it
 * when that price is recent (see PRICE_SANITY, SANITY_MAX_AGE_DAYS).
 */
function holdingPriceFormulas(ticker, lastPrice, opts) {
  opts = opts || {};
  const recent = !(opts.lastPriceDay && opts.today) || daysBetween(opts.lastPriceDay, opts.today) <= (opts.maxAge || SANITY_MAX_AGE_DAYS);
  if (isCryptoPair(ticker)) {
    const fetched = Number(opts.fetched) || 0;
    if (fetched > 0 && !(lastPrice > 0 && recent && Math.abs(fetched / lastPrice - 1) > PRICE_SANITY)) {
      return { price: fetched, source: 'Coinbase' + (opts.fetchedAt ? ' · ' + opts.fetchedAt : '') };
    }
    if (fetched > 0) return { price: lastPrice, source: 'last known — check Coinbase price' };
    return { price: lastPrice > 0 ? lastPrice : 0, source: lastPrice > 0 ? 'last known (Coinbase unavailable)' : 'no price' };
  }
  const symbol = priceSymbol(ticker);
  const live = 'GOOGLEFINANCE("' + symbol + '","price")';
  if (!(lastPrice > 0)) {
    return { price: '=IFERROR(' + live + ',0)', source: '=IF(ISERROR(' + live + '),"no price","live")' };
  }
  const last = formulaNumber(lastPrice);
  if (!recent) {
    return { price: '=IFERROR(' + live + ',' + last + ')', source: '=IF(ISERROR(' + live + '),"last known","live")' };
  }
  const off = 'ABS(' + live + '/' + last + '-1)>' + PRICE_SANITY;
  // v1.1.81: a live price close to 1/n (or n×) of the last known one is most likely a split, not a wrong symbol —
  // said in the source, so the run can ask for the Split row (see splitHintWarnings)
  const down = last + '/' + live, up = live + '/' + last, tol = formulaNumber(SPLIT_TOLERANCE);
  const why = 'IF(ABS(' + down + '/ROUND(' + down + ')-1)<=' + tol + ',"last known — possible "&ROUND(' + down + ')&"-for-1 split",' +
    'IF(ABS(' + up + '/ROUND(' + up + ')-1)<=' + tol + ',"last known — possible 1-for-"&ROUND(' + up + ')&" reverse split",' +
    '"last known — check symbol"))';
  return {
    price: '=IFERROR(IF(' + off + ',' + last + ',' + live + '),' + last + ')',
    source: '=IFERROR(IF(' + off + ',' + why + ',"live"),"last known")'
  };
}

/**
 * v1.1.117: where each thing is on Holdings — the approved mock, as Sheets allows. Positions: ticker, account, weight (a
 * bar and the %), the folded avg cost / cost basis / dividends, shares, price, market value, day, P/L, P/L %, 30 days and
 * the price's source with its sign (✓ / ⚠). Hidden: the source's own text (the live-price wait and the split hint read
 * it), each stock's changepct (T), the value-over-time data and the all-accounts return.
 */
const HC = {
  ticker: 2, account: 3, weightBar: 4, weight: 5, avg: 6, cost: 7, div: 8, qty: 9, price: 10, value: 11, day: 12, pl: 13, plPct: 14,
  spark: 15, source: 16, margin: 17, sourceRaw: 18, currency: 19, history: 21, returnNum: 23
};
// v1.1.119 (reported): shares, a crypto price and an account's name were cut — wider I, J, K
// v1.1.156: hidden cells (column W) for what the cards show and is only known at the end, after the prices: the cards hold
// their formulas from the start, and nothing writes in a merged card once Sheets has drawn it
const HOLDINGS_LATE = { whereValue: 3, whereNote: 4, returnValue: 5, returnNote: 6 };
const HOLDINGS_SESSION_ROW = 7;   // v1.1.168: in the same hidden column, the day of the stocks' last trade
const sessionDayFormula = ticker => '=IFERROR(INT(GOOGLEFINANCE("' + priceSymbol(ticker) + '","tradetime")),"")';
const HOLDINGS_POSITIONS_ROW = 8;   // the title of the positions, their headers under it, then one row each

/**
 * v1.1.168 (reported: before the market opened, TODAY showed the day before's change): GOOGLEFINANCE's changepct is the last
 * session's until the next one starts, so the card's title follows the day of the last trade: `today` on that day,
 * `before` and the date otherwise (also weekends and holidays), `unknown` without a date. Only crypto: its change is
 * since 00:00 UTC (v1.1.185), always today's. A formula, so it turns by itself when the market opens. Pure.
 */
function sessionLabel(hasStocks, today, before, unknown) {
  if (!hasStocks) return today;
  const day = '$' + columnLetter(HC.returnNum) + '$' + HOLDINGS_SESSION_ROW;
  return '=IF(' + day + '="","' + unknown + '",IF(' + day + '>=TODAY(),"' + today + '","' + before + ' · "&UPPER(TEXT(' + day + ',"mmm d"))))';
}
const HOLDINGS_WIDTHS = { 1: 14, 2: 92, 3: 110, 4: 120, 5: 52, 6: 90, 7: 100, 8: 90, 9: 104, 10: 112, 11: 140, 12: 74, 13: 104, 14: 74, 15: 130, 16: 120, 17: 14 };
const HOLDINGS_TEAL = '#0F5257', HOLDINGS_CARD_TINT = '#EAF3F4';
// v1.1.124: the wide layout (2K / 4K, 2560 wide; the mock approved): every column open, and the right panel in X:AC — past
// the hidden helpers R:W, so on screen it sits right beside the positions. Other accounts (at the panel's top),
// Performance and the value over time; "where it is" becomes a card.
// v1.1.126 (reported: AC cut at 2560, a crypto's avg cost cut in F): at most 2,360 px (tests/v226), F wider
const HOLDINGS_WIDTHS_WIDE = Object.assign({}, HOLDINGS_WIDTHS, { 3: 100, 4: 110, 6: 112, 7: 104, 8: 92, 11: 120, 12: 76, 13: 110, 14: 76,
  15: 120, 16: 110, 17: 16, 24: 150, 25: 105, 26: 100, 27: 110, 28: 150, 29: 140, 30: 14 });
function holdingsLayout(size) {
  if (size === 'WIDE') {
    // no merge may cross the hidden helpers R:W (the value-over-time data runs down U:V from row 1); Other accounts shares
    // its rows with the positions, so its hidden date goes to W, not R (the price's source text)
    return { wide: true, last: 29, margin: 30, widths: HOLDINGS_WIDTHS_WIDE, perf: { c1: 24, c2: 29 }, chartRows: 10,
      other: { c1: 24, c2: 29, acct: 24, acctN: 1, value: 25, units: 26, unitsN: 3, usd: 29, date: HC.returnNum } };
  }
  return { wide: false, last: HC.source, margin: HC.margin, widths: HOLDINGS_WIDTHS, perf: { c1: HC.value, c2: HC.source }, chartRows: 7,
    other: { c1: HC.ticker, c2: HC.price, acct: HC.ticker, acctN: 2, value: HC.weightBar, units: HC.weight, unitsN: 5, usd: HC.price, date: HC.sourceRaw } };
}

/** The rows of the positions table, in h.positions' order, and each stock's Day change formula. */
function writeHoldingPositions(sheet, h, prices, R) {
  const L = c => String.fromCharCode(64 + c), tot = R.posTotal;
  if (!h.positions.length) {
    sheet.getRange(R.posFirst, HC.ticker).setValue('No positions yet — add a Snapshot to the Investment Ledger');
    return;
  }
  // v1.1.168: the day of the last trade, of the largest stock (the rows are written again by weight): one in another market,
  // open hours before, doesn't make the rest today's
  const stock = h.positions.find(p => !isCryptoPair(p.ticker)), session = sheet.getRange(HOLDINGS_SESSION_ROW, HC.returnNum);
  // v1.1.196: this refresh's spelling of the quotes, so Google is really asked again (17_livePrices.gs)
  const ask = x => (typeof x === 'string' && x.charAt(0) === '=' ? respellQuotes(x, prices.ask || 0) : x);
  if (stock) session.setFormula(ask(sessionDayFormula(stock.ticker))); else session.clearContent();
  // v1.1.173: the whole table in four writes, not some 16 a row — at 6 AM each call is slow (48 s for 18 rows, and 19 s more to
  // write them again by weight; 7 s and 1 s the afternoon before). A "=…" in setValues is a formula
  const names = [], cells = [], raws = [], days = [];
  h.positions.forEach((p, i) => {
    const known = lastKnownPrice(p, prices.seen);
    const r = R.posFirst + i, f = holdingPriceFormulas(p.ticker, known.price, { lastPriceDay: known.day, maxAge: known.maxAge,
      today: prices.today, fetched: (prices.fetched || {})[p.ticker], fetchedAt: prices.fetchedAt });
    const at = c => L(c) + r;
    const row = {};
    row[HC.ticker] = p.ticker; row[HC.account] = p.account;
    row[HC.weight] = '=IF($' + L(HC.value) + '$' + tot + '>0,' + at(HC.value) + '/$' + L(HC.value) + '$' + tot + ',"")';
    row[HC.avg] = '=' + at(HC.cost) + '/' + at(HC.qty);
    row[HC.cost] = p.cost; row[HC.div] = p.dividends; row[HC.qty] = p.qty; row[HC.price] = f.price;
    row[HC.value] = '=' + at(HC.qty) + '*' + at(HC.price);
    row[HC.pl] = '=' + at(HC.value) + '-' + at(HC.cost);
    row[HC.plPct] = '=IF(' + at(HC.cost) + '>0,' + at(HC.pl) + '/' + at(HC.cost) + ',"")';
    row[HC.sourceRaw] = f.source;
    // the source with its sign: ✓ and the time of the price (v1.1.196), ⚠ anything else (its own text stays in the hidden column for the run)
    row[HC.source] = priceSourceFormula(p.ticker, at(HC.sourceRaw), quoteShift((prices.zones || {})[p.ticker], prices.now || new Date()));
    row[HC.day] = '=IF(T' + r + '="","",T' + r + ')';
    // v1.1.56: each stock's change in the last session, in a hidden helper column — the "biggest moves" of the daily report
    // v1.1.134: crypto — from Coinbase; v1.1.185: since its last daily close, 00:00 UTC, as TradingView
    const daily = (prices.cryptoDaily || {})[p.ticker] || {};
    if (isCryptoPair(p.ticker)) {
      row[DAY_CHANGE_COL] = cryptoDayChange((prices.fetched || {})[p.ticker], daily.prevClose);
    } else row[DAY_CHANGE_COL] = '=IFERROR(GOOGLEFINANCE("' + priceSymbol(p.ticker) + '","changepct")/100,"")';
    // v1.1.110: the last 30 days; v1.1.134: crypto's from Coinbase's daily closes (GOOGLEFINANCE has no crypto history)
    if (isCryptoPair(p.ticker)) {
      const closes = daily.closes;
      row[HC.spark] = cryptoSparkFormula(closes, closes && closes[closes.length - 1] < closes[0] ? DASH_THEME.bad : DASH_THEME.accent);
    } else row[HC.spark] = '=IFERROR(SPARKLINE(GOOGLEFINANCE("' + priceSymbol(p.ticker) + '","close",TODAY()-30,TODAY())' +
      ',{"charttype","line";"color",IF(' + at(HC.plPct) + '<0,"' + DASH_THEME.bad + '","' + DASH_THEME.accent + '");"linewidth",1.5}),"")';
    const from = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => row[a + k] === undefined ? '' : row[a + k]);
    [HC.price, HC.source, HC.sourceRaw, DAY_CHANGE_COL].forEach(c => { row[c] = ask(row[c]); });
    names.push(from(HC.ticker, HC.account));
    cells.push(from(HC.weight, HC.source));
    raws.push([row[HC.sourceRaw]]);
    days.push([row[DAY_CHANGE_COL]]);
  });
  const n = h.positions.length;
  sheet.getRange(R.posFirst, HC.ticker, n, 2).setValues(names);
  sheet.getRange(R.posFirst, HC.weight, n, HC.source - HC.weight + 1).setValues(cells);
  sheet.getRange(R.posFirst, HC.sourceRaw, n, 1).setValues(raws);
  sheet.getRange(R.posFirst, DAY_CHANGE_COL, n, 1).setValues(days);
}

/**
 * v1.1.134: the value chart's vertical axis → { min, max }: a margin of a tenth of the range (at least 2% of the top)
 * around the values, rounded out to a round step (a tenth of the top's order of magnitude: 1,000 for US$24,500), never
 * below 0. The line was flat on an axis from 0. Pure.
 */
function chartAxisWindow(values) {
  const v = (values || []).map(Number).filter(x => isFinite(x));
  if (!v.length) return { min: 0, max: 1 };
  const lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
  const pad = Math.max((hi - lo) * 0.1, Math.abs(hi) * 0.02, 1);
  const step = Math.pow(10, Math.max(0, Math.floor(Math.log10(Math.max(Math.abs(hi), 1))) - 1));
  return { min: Math.max(0, Math.floor((lo - pad) / step) * step), max: Math.ceil((hi + pad) / step) * step };
}

/**
 * v1.1.82: the positions' indexes, largest market value first (Weight is market value ÷ the total, so the same order).
 * Ties keep their place; a value that isn't a number goes last. Pure.
 */
function positionOrderByValue(marketValues) {
  const value = i => { const v = Number(marketValues[i]); return isFinite(v) ? v : -1; };
  return marketValues.map((_, i) => i).sort((a, b) => value(b) - value(a) || a - b);
}

/* ----------------------------------------------------------------------
 * v1.1.190: drawn on paper first. Holdings was cleared and drawn again whole at every refresh: over half of a daily run's calls
 * to Sheets, for a look that is the same as the day before's. The build now runs first on a sheet that isn't one: it notes what it
 * is told to paint and keeps the texts and formulas. When what it would paint is what the sheet was last painted with, only the
 * texts and formulas are written; anything else (another account, a warning, the size, a new version) draws it whole, with the
 * same code. 📈 Refresh Investments always does, so a look changed by hand has a way back.
 * ---------------------------------------------------------------------- */
const PAPER_RANGE_LOOKS = ['merge', 'mergeAcross', 'setBackground', 'setBackgrounds', 'setBorder', 'setFontColor', 'setFontFamily', 'setFontSize',
  'setFontWeight', 'setHorizontalAlignment', 'setVerticalAlignment', 'setNumberFormat', 'setWrap', 'shiftColumnGroupDepth', 'shiftRowGroupDepth'];
const PAPER_SHEET_LOOKS = ['setColumnWidth', 'setRowHeight', 'hideColumns', 'setFrozenRows', 'setHiddenGridlines', 'setTabColor',
  'setColumnGroupControlPosition', 'setRowGroupControlPosition', 'setConditionalFormatRules'];
const PAPER_RULE_LOOKS = ['whenNumberGreaterThan', 'whenNumberLessThan', 'whenTextStartsWith', 'whenTextContains', 'setFontColor', 'setRanges'];

/** A stand-in for a sheet, with what the build of Holdings calls: a method it doesn't have fails, so nothing goes unnoticed. Pure. */
function sheetPaper() {
  const looks = [], cells = {}, notes = [], hidden = {};   // hidden: the cells under a merge, but its first
  const plain = x => (Array.isArray(x) ? x.map(plain) : x && x.paperAt ? x.paperAt : x && typeof x === 'object' ? String(x) : x);
  const note = (self, what, names) => names.forEach(name => { self[name] = (...args) => { looks.push([name, what, plain(args)]); return self; }; });
  const range = (row, col, rows, cols) => {
    const at = [row, col, rows || 1, cols || 1], self = { paperAt: at };
    const each = fn => { for (let i = 0; i < at[2]; i++) for (let j = 0; j < at[3]; j++) fn((row + i) + ',' + (col + j), i, j); };
    note(self, at, PAPER_RANGE_LOOKS);
    const merge = self.merge, across = self.mergeAcross;
    self.merge = () => { each((k, i, j) => { if (i || j) hidden[k] = true; }); return merge(); };
    self.mergeAcross = () => { each((k, i, j) => { if (j) hidden[k] = true; }); return across(); };
    self.setValues = self.setFormulas = values => { each((k, i, j) => { cells[k] = values[i][j]; }); return self; };
    self.setValue = self.setFormula = value => { each(k => { if (!hidden[k]) cells[k] = value; }); return self; };
    self.clearContent = () => {
      Object.keys(cells).forEach(k => { const [r, c] = k.split(',').map(Number); if (r >= row && r < row + at[2] && c >= col && c < col + at[3]) delete cells[k]; });
      return self;
    };
    self.setNotes = values => { notes.push({ at: at, values: values }); return self; };
    self.setNote = value => self.setNotes([[value]]);
    return self;
  };
  const paper = { paper: true, cells: cells, notes: notes, hidden: hidden, chart: null, getRange: range, getMaxRows: () => 1e6, getMaxColumns: () => 1e3,
    getConditionalFormatRules: () => [],
    newRule: () => { const made = [], rule = { build: () => made }; PAPER_RULE_LOOKS.forEach(name => { rule[name] = value => { made.push([name, plain(value)]); return rule; }; }); return rule; },
    // the chart's own data changes every day: its place is the look, the rest is drawn again
    drawChart: chart => { paper.chart = chart; looks.push(['chart', chart.row, chart.c1, chart.c2, chart.rows]); },
    look: () => looks.length + '.' + textHash(JSON.stringify(looks)) };
  const fold = kind => (...at) => ({ collapse: () => looks.push([kind, at]) });
  paper.getRowGroup = fold('foldRows');
  paper.getColumnGroup = fold('foldColumns');
  note(paper, 'sheet', PAPER_SHEET_LOOKS);
  return paper;
}
/** A new conditional format rule, on the sheet or on paper. */
function newRuleFor(sheet) { return sheet.paper ? sheet.newRule() : SpreadsheetApp.newConditionalFormatRule(); }

/** Everything written on a paper as one block, with its gaps empty → { row, col, values }. Pure. */
function paperBlock(paper) {
  const at = Object.keys(paper.cells).map(k => k.split(',').map(Number));
  const row = Math.min.apply(null, at.map(x => x[0])), col = Math.min.apply(null, at.map(x => x[1]));
  const rows = Math.max.apply(null, at.map(x => x[0])) - row + 1, cols = Math.max.apply(null, at.map(x => x[1])) - col + 1;
  const values = Array.from({ length: rows }, () => new Array(cols).fill(''));
  at.forEach(([r, c]) => { values[r - row][c - col] = paper.cells[r + ',' + c]; });
  return { row: row, col: col, values: values };
}
/** The same in as few blocks as cover only its own cells and the ones hidden under a merge: around them there are others'. Pure. */
function paperBlocks(paper) {
  const rows = {};
  Object.keys(paper.cells).forEach(k => { const [r, c] = k.split(',').map(Number); (rows[r] = rows[r] || []).push(c); });
  const out = [], open = {};   // open: the block that ends in the row before, by its columns
  Object.keys(rows).map(Number).sort((a, b) => a - b).forEach(r => {
    const cols = rows[r].sort((a, b) => a - b), runs = [];
    cols.forEach(c => {
      const run = runs[runs.length - 1];
      let next = run ? run[1] + 1 : 0;
      while (run && next < c && paper.hidden[r + ',' + next]) next++;
      if (run && next === c) run[1] = c; else runs.push([c, c]);
    });
    runs.forEach(([from, to]) => {
      const line = Array.from({ length: to - from + 1 }, (_, i) => { const v = paper.cells[r + ',' + (from + i)]; return v === undefined ? '' : v; });
      const key = from + '-' + to, block = open[key];
      if (block && block.row + block.values.length === r) block.values.push(line);
      else out.push(open[key] = { row: r, col: from, values: [line] });
    });
  });
  return out;
}

/** What Holdings is drawn as, up to its own look: the version, the sheet and its size (rows or columns put in by hand move everything). */
function holdingsDrawnOn(sheet) { return [SCRIPT_VERSION, sheet.getSheetId(), sheet.getMaxRows(), sheet.getMaxColumns()].join('|'); }

/**
 * The texts and formulas of the first part over yesterday's look. The sheet is emptied first and that reaches Sheets before they are
 * written, as when it was drawn whole: a GOOGLEFINANCE left as it was could still show the price of the day before as live.
 */
function writeHoldingsTexts(sheet, paper) {
  sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns()).clearContent();
  SpreadsheetApp.flush();
  const b = paperBlock(paper);
  sheet.getRange(b.row, b.col, b.values.length, b.values[0].length).setValues(b.values);
  SpreadsheetApp.flush();   // Sheets may only tell of an error in a write here: in time to draw it whole
}
/** The same for what goes under the positions, known once the prices are in; its notes and the chart. */
function writeHoldingsLowerTexts(sheet, paper) {
  paperBlocks(paper).forEach(b => sheet.getRange(b.row, b.col, b.values.length, b.values[0].length).setValues(b.values));
  paper.notes.forEach(n => sheet.getRange(n.at[0], n.at[1], n.at[2], n.at[3]).setNotes(n.values));
  sheet.getCharts().forEach(c => sheet.removeChart(c));
  if (paper.chart) drawValueChart(sheet, paper.chart);
  SpreadsheetApp.flush();
}

/**
 * Writes the Holdings sheet from computeHoldings() — v1.1.117: the approved mock, as Sheets allows: a teal band, the
 * warnings band, six cards, the positions, and below them, side by side, Other accounts and "Where it is" (left) and
 * Performance and the value over time (right, written by writePerformanceBlock once the returns are known). Prices stay
 * live: stocks/ETFs are GOOGLEFINANCE formulas. Every column is in HC. `paper` (v1.1.190): drawn there, the sheet untouched.
 */
function buildHoldingsSheet(h, prices, paper) {
  prices = prices || {};
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const HL = holdingsLayout(displaySize()), O = HL.other;   // v1.1.124
  let sheet = paper || ss.getSheetByName(HOLDINGS_SHEET);
  if (paper) { /* nothing on it yet */ } else if (sheet) {
    const resetAt = Date.now();   // v1.1.134: the reset's time in the log ("holdings table: 195 s" on Dec 14)
    sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns()).breakApart();
    removeSheetGroups(sheet);   // v1.1.110: the folded columns and notes of the last build (v1.1.134: where it put them)
    // v1.1.119 (reported: "Where it is" showed 2 of 4 accounts): rows a folded group hid stay hidden once the group is
    // gone — the notes of the last build were where "Where it is" is now
    sheet.showRows(1, sheet.getMaxRows());
    // v1.1.134 (reported: some position rows taller than others): a row's height outlives clear() — the heights of
    // another layout's title and card rows stayed; every row starts at the default, the build sets its own
    sheet.setRowHeights(1, sheet.getMaxRows(), 21);
    clearSheetLeftovers(sheet);   // v1.1.131–132: clear() leaves notes and the borders of the other size's cards
    sheet.clear();
    sheet.clearFormats();
    Logger.log('⏱ Holdings › reset: ' + Math.round((Date.now() - resetAt) / 1000) + ' s');
    resetNumberFormats(sheet);   // v1.1.122: an old build's ';;;' can outlive clear()
    sheet.setConditionalFormatRules([]);
    sheet.getCharts().forEach(c => sheet.removeChart(c));   // sheet.clear() keeps embedded charts
    if (sheet.showColumns) sheet.showColumns(1, sheet.getMaxColumns());   // v1.1.117: the hidden helpers moved
  } else sheet = ss.insertSheet(HOLDINGS_SHEET);
  ensureColumnCapacity(sheet, HL.margin);
  const T = DASH_THEME, border = SpreadsheetApp.BorderStyle, usd = '"US$"#,##0.00', usd0 = '"US$"#,##0', year = new Date().getFullYear();
  const L = columnLetter;
  const nPos = Math.max(h.positions.length, 1), nCash = h.cash.length, nVal = Math.max(h.valuations.length, 1);
  const brokers = h.positions.concat(h.cash).map(x => x.account).filter((a, i, all) => all.indexOf(a) === i);   // v1.1.164
  const R = { kpiLabel: 4, kpiValue: 5, kpiNote: 6, posHead: HOLDINGS_POSITIONS_ROW, posCols: HOLDINGS_POSITIONS_ROW + 1, posFirst: HOLDINGS_POSITIONS_ROW + 2 };
  R.posLast = R.posFirst + nPos - 1; R.cashFirst = R.posLast + 1; R.posTotal = R.cashFirst + nCash;
  R.lower = R.posTotal + 2;                                            // the two columns below the positions
  R.valHead = HL.wide ? R.posHead : R.lower;                           // v1.1.124: wide — at the top of the right panel
  R.valCols = R.valHead + 1; R.brokerFirst = R.valCols + 1; R.valFirst = R.brokerFirst + brokers.length; R.valLast = R.valFirst + nVal - 1;
  R.grand = R.valLast + 1;
  const saved = h.savings || [];   // v1.1.165: the savings accounts, under the total of what is invested
  R.savHead = R.grand + 2; R.savFirst = R.savHead + 2; R.savSum = R.savFirst + saved.length;
  R.savTotal = R.savSum + 2;   // v1.1.170: on its own, a row below the table
  const accountsEnd = saved.length ? R.savTotal : R.grand;
  if (HL.wide) { R.lower = accountsEnd + 2; R.whereHead = null; R.bottom = Math.max(R.posTotal, accountsEnd); }   // Performance under it
  else { R.whereHead = accountsEnd + 2; R.bottom = accountsEnd; }
  ensureRowCapacity(sheet, Math.max(R.lower, R.whereHead || 0) + 60);

  // v1.1.121: noteCols — a long note gets more columns (the Positions one was cut on the left)
  const section = (row, c1, c2, text, note, noteCols) => {
    const nc = note ? (noteCols || 2) : 0;
    sheet.getRange(row, c1, 1, c2 - c1 + 1).setBackground(T.panel).setBorder(null, null, true, null, null, null, T.line, border.SOLID);
    sheet.getRange(row, c1, 1, c2 - c1 + 1 - nc).merge().setValue(text).setFontWeight('bold').setFontSize(11).setFontColor(HOLDINGS_TEAL);
    if (note) sheet.getRange(row, c2 - nc + 1, 1, nc).merge().setValue(note).setFontSize(8).setFontColor(T.muted).setHorizontalAlignment('right');
    sheet.setRowHeight(row, 28);
  };
  const tableHead = (row, cells) => cells.forEach(([c, text, n, align]) => {
    const range = sheet.getRange(row, c, 1, n || 1);
    if ((n || 1) > 1) range.merge();
    range.setValue(text).setFontWeight('bold').setFontSize(8).setFontColor(T.muted).setBackground(T.soft)
      .setBorder(null, null, true, null, null, null, T.line, border.SOLID).setHorizontalAlignment(align || 'left');
  });
  const stripe = (row, c1, rows, cols) => sheet.getRange(row, c1, rows, cols).setBackgrounds(
    Array.from({ length: rows }, (_, i) => new Array(cols).fill(i % 2 ? T.stripe : '#FFFFFF')));
  const totalRow = (row, c1, cols) => sheet.getRange(row, c1, 1, cols).setFontWeight('bold').setBackground('#E3EEF0')
    .setBorder(true, null, null, null, null, null, HOLDINGS_TEAL, border.SOLID);

  // ---- the page: grey; every block paints itself white (as the Dashboard, v1.1.113)
  sheet.getRange(1, 1, Math.max(R.lower, R.whereHead || 0) + 40, HL.margin).setFontFamily('Roboto').setFontSize(10).setVerticalAlignment('middle').setBackground(T.page);
  Object.keys(HL.widths).forEach(c => sheet.setColumnWidth(Number(c), HL.widths[c]));

  // ---- 1-2 the band: what is in it, and when
  const accounts = [];
  h.positions.concat(h.cash).concat(h.valuations).forEach(x => { if (accounts.indexOf(x.account) === -1) accounts.push(x.account); });
  const lastStatement = h.valuations.map(v => v.day).sort().pop();
  const shortDay = k => { const p = String(k).split('-').map(Number); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][p[1] - 1] + ' ' + p[2]; };
  sheet.setRowHeight(1, 44);
  sheet.setRowHeight(2, 22);
  sheet.getRange(1, 1, 2, HL.margin).setBackground(HOLDINGS_TEAL);
  sheet.getRange(1, 2, 1, 6).merge().setValue('📈  Holdings').setFontSize(20).setFontWeight('bold').setFontColor('#FFFFFF');
  const accountsAt = HL.wide ? HL.perf.c1 : HC.price;   // v1.1.124: wide — over the right panel, not across R:W
  sheet.getRange(1, accountsAt, 1, HL.last - accountsAt + 1).merge()
    .setValue(accounts.join(' · ') + (lastStatement ? '  —  statements ' + shortDay(lastStatement) : ''))
    .setFontSize(9).setFontWeight('bold').setFontColor('#FFFFFF').setHorizontalAlignment('right');
  sheet.getRange(2, 2, 1, HC.source - 1).merge().setValue('All accounts  ·  US$' + (Number(h.usdRate) > 0 ? ' (RD$ at ' + Number(h.usdRate).toFixed(2) + ')' : '') +
    '  ·  stocks and ETFs from GOOGLEFINANCE, crypto from Coinbase  ·  built ' +
    Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm')).setFontColor('#BFE3E0');

  // v1.1.115 (reported: "Value (US$)" empty): the rate by its name, or — if the name is broken — the rate this build read
  const RATE = 'IFERROR(1*RATE_USD,' + (Number(h.usdRate) > 0 ? Number(h.usdRate) : '""') + ')';
  // ---- 4-6 six cards, never on a folded column (v1.1.115): B:C · D:E · I:J · K:L · M:N · O:P
  // v1.1.110: TODAY from each position's change of the day (the hidden column T: changepct, so value × c / (1 + c))
  const col = c => L(c) + R.posFirst + ':' + L(c) + R.posLast;
  const dayUsd = 'SUMPRODUCT(' + col(HC.value) + ',IFERROR(' + col(DAY_CHANGE_COL) + '/(1+' + col(DAY_CHANGE_COL) + '),0))';
  const at = (c, r) => L(c) + r;
  // v1.1.124: where each card is — FHD B:C · D:E · I:J · K:L · M:N · O:P; wide B:C · D:E · F:G · H:I, realized J:K, L:N, cash
  // O:P, and over the right panel dividends X:Y, the day's movers Z:AA and where it is AB:AC (v1.1.154)
  const kc = HL.wide ? [[2, 2], [4, 2], [6, 2], [8, 2], [12, 3], [24, 2]] : [[2, 2], [4, 2], [HC.qty, 2], [HC.value, 2], [HC.pl, 2], [HC.spark, 2]];
  // v1.1.154 (requested): what the year's sales gained — out of Unrealized P/L, and shown nowhere. A sale before the
  // account's Snapshot counts too (v1.1.155) unless its cost can't be worked back: counted apart and said. FHD has no room for a card: in Unrealized's note.
  const sales = h.totals.salesYtd, early = h.totals.salesBeforeSnapshotYtd, gained = h.totals.realizedYtd, plural = n => n + ' sale' + (n === 1 ? '' : 's');
  const realizedText = (gained < -0.5 ? '−' : gained >= 0.5 ? '+' : '') + 'US$' + Math.abs(Math.round(gained)).toLocaleString('en-US');
  const late = (key, empty) => { const cell = '$' + at(HC.returnNum, '$' + HOLDINGS_LATE[key]); return '=IF(' + cell + '="","' + empty + '",' + cell + ')'; };
  const hasStocks = h.positions.some(p => !isCryptoPair(p.ticker));   // v1.1.168
  const kpis = [
    { c: 2, w: 2, label: 'PORTFOLIO VALUE', value: '=' + at(O.usd, R.grand) + '', fmt: usd0,
      note: '=IFERROR("RD$"&TEXT(' + at(O.usd, R.grand) + '*' + RATE + ',"#,##0")&" · ' +
        // v1.1.166 (requested): the savings beside it, never in the figure — it is what the returns are measured on
        (saved.length ? 'US$"&TEXT(' + at(O.usd, R.savTotal) + ',"#,##0")&" w/ savings' : 'DOP-equivalent') + '","")' },
    { c: 4, w: 2, label: sessionLabel(hasStocks, 'TODAY', 'LAST SESSION', 'DAY CHANGE'), value: h.positions.length ? '=IFERROR(' + dayUsd + ',"")' : '—', fmt: '"▲ US$"#,##0;"▼ US$"#,##0;"US$"0',
      note: h.positions.length ? '=IFERROR(TEXT(' + dayUsd + '/(' + at(HC.value, R.posTotal) + '-' + dayUsd + '),"+0.00%;-0.00%")&" on positions","")' : 'No positions' },
    { c: HC.qty, w: 2, label: 'INVESTED (COST)', value: '=' + at(HC.cost, R.posTotal), fmt: usd0, note: 'positions + cash, from the ledger' },
    { c: HC.value, w: 2, label: 'UNREALIZED P/L', value: '=' + at(HC.pl, R.posTotal), fmt: '"▲ US$"#,##0;"▼ US$"#,##0',
      note: '=IFERROR(TEXT(' + at(HC.plPct, R.posTotal) + ',"+0.0%;-0.0%")&" on cost' + (!HL.wide && sales ? ' · ' + year + ' realized ' + realizedText : '') + '","")' },
    { c: HC.pl, w: 2, label: 'RETURN SINCE START', value: late('returnValue', '—'), fmt: '"▲ "0.0%;"▼ "0.0%;0.0%', note: late('returnNote', 'deposits left out · Modified Dietz') },
    { c: HC.spark, w: 2, label: year + ' · DIVIDENDS', value: h.totals.dividendsYtd, fmt: usd,
      // v1.1.121: whole numbers — the cents ran past the card
      note: 'fees US$' + h.totals.feesYtd.toFixed(2) + ' · deposits RD$' + Math.round(h.totals.contributionsYtd.DOP).toLocaleString('en-US') +
        (h.totals.contributionsYtd.USD ? ' + US$' + Math.round(h.totals.contributionsYtd.USD).toLocaleString('en-US') : '') }
  ];
  kpis.forEach((k, i) => { k.c = kc[i][0]; k.w = kc[i][1]; });
  if (HL.wide) {
    const tick = col(HC.ticker), move = col(DAY_CHANGE_COL), sign = '"▲ 0.0%;▼ 0.0%;0.0%"';
    const pick = fn => 'INDEX(' + tick + ',MATCH(' + fn + '(' + move + '),' + move + ',0))&"  "&TEXT(' + fn + '(' + move + '),' + sign + ')';
    kpis.push({ c: 10, w: 2, label: year + ' · REALIZED P/L', value: sales ? gained : '—', fmt: '"▲ US$"#,##0;"▼ US$"#,##0;"US$"0',
      note: (sales ? plural(sales) : 'no sales') + (early ? ' · ' + early + ' with no known cost' : '') });
    kpis.push({ c: 15, w: 2, label: 'CASH', value: nCash ? '=SUM(' + at(HC.value, R.cashFirst) + ':' + at(HC.value, R.posTotal - 1) + ')' : 0, fmt: usd0,
      note: nCash ? h.cash.map(c => c.account + ' US$' + Math.round(c.amount).toLocaleString('en-US')).join(' · ') : 'no cash in the ledger' });
    kpis.push({ c: 26, w: 2, label: sessionLabel(hasStocks, 'TODAY\'S MOVERS', 'MOVERS', 'MOVERS'), value: h.positions.length ? '=IFERROR(' + pick('MAX') + ',"—")' : '—', fmt: '0',   // v1.1.190: a text either way; not '@' (plain text), where a formula written later stays as text
      note: h.positions.length ? '=IFERROR("worst: "&' + pick('MIN') + ',"")' : '' });
    kpis.push({ c: 28, w: 2, label: 'WHERE IT IS', value: late('whereValue', '—'), fmt: '0', note: late('whereNote', 'by account, after the refresh') });
  }
  sheet.setRowHeight(R.kpiLabel, 22); sheet.setRowHeight(R.kpiValue, 38); sheet.setRowHeight(R.kpiNote, 22);
  // v1.1.159 (reported: grey lines inside two cards, gone on reloading the tab, back as the prices change): the browser misplaces
  // a merged card's side borders, so the cards have none. Their background tells them apart: white and a light teal in turns
  const shade = {};
  [c => c < HC.sourceRaw, c => c > HC.returnNum].forEach(side => kpis.map(k => k.c).filter(side).sort((a, b) => a - b)
    .forEach((c, i) => { shade[c] = i % 2 ? HOLDINGS_CARD_TINT : T.panel; }));
  sheet.getRange(R.kpiLabel, 1, 3, HL.margin).setBorder(false, false, false, false, false, false);
  kpis.forEach(k => {
    const block = sheet.getRange(R.kpiLabel, k.c, 3, k.w);
    block.mergeAcross();
    block.setBackground(shade[k.c]).setHorizontalAlignment('center');   // v1.1.157 (requested): centered
    sheet.getRange(R.kpiLabel, k.c, 1, k.w).setBorder(true, null, null, null, null, null, HOLDINGS_TEAL, border.SOLID_THICK);
    sheet.getRange(R.kpiLabel, k.c).setValue(k.label).setFontSize(8).setFontWeight('bold').setFontColor(T.muted);
    // v1.1.119 (reported: "US$12,345.6…" cut): whole dollars, 18 pt
    sheet.getRange(R.kpiValue, k.c).setValue(k.value).setFontSize(18).setFontWeight('bold').setFontColor('#202124').setNumberFormat(k.fmt);
    sheet.getRange(R.kpiNote, k.c).setValue(k.note).setFontSize(8).setFontColor(T.muted);
  });
  if (HL.wide) [26, 28].forEach(c => sheet.getRange(R.kpiValue, c).setFontSize(14));   // the day's movers and "where it is": longer texts
  sheet.setRowHeight(7, 10);

  // ---- positions
  section(R.posHead, HC.ticker, HC.source, '📊  Positions', HL.wide ? 'every column open  ·  30 days: the close of each day' :
    'avg cost · cost basis · dividends: + above the columns', 4);
  tableHead(R.posCols, [[HC.ticker, 'Ticker'], [HC.account, 'Account'], [HC.weightBar, 'Weight', 2], [HC.avg, 'Avg cost', 1, 'right'],
    [HC.cost, 'Cost basis', 1, 'right'], [HC.div, 'Dividends', 1, 'right'], [HC.qty, 'Shares', 1, 'right'], [HC.price, 'Price', 1, 'right'],
    [HC.value, 'Market value', 1, 'right'], [HC.day, 'Day', 1, 'right'], [HC.pl, 'Unrealized P/L', 1, 'right'], [HC.plPct, 'P/L %', 1, 'right'],
    [HC.spark, '30 days'], [HC.source, 'Price as of']]);
  sheet.getRange(1, DAY_CHANGE_COL, sheet.getMaxRows(), 1).clearContent();
  writeHoldingPositions(sheet, h, prices, R);
  h.cash.forEach((c, i) => {
    const r = R.cashFirst + i;
    sheet.getRange(r, HC.ticker, 1, 2).setValues([['Cash' + (c.estimated ? ' (≈)' : ''), c.account]]);
    sheet.getRange(r, HC.cost).setValue(c.amount);
    sheet.getRange(r, HC.value).setValue(c.amount);
    sheet.getRange(r, HC.weight).setFormula('=IF($' + L(HC.value) + '$' + R.posTotal + '>0,' + at(HC.value, r) + '/$' + L(HC.value) + '$' + R.posTotal + ',"")');
    sheet.getRange(r, HC.source).setValue(c.estimated ? 'DOP deposits at the Dashboard rate' : 'ledger');
  });
  const nRows = R.posTotal - R.posFirst + 1, body = R.posTotal - R.posFirst;
  // the weight as a bar, against the largest
  sheet.getRange(R.posFirst, HC.weightBar, body, 1).setFormulas(Array.from({ length: body }, (_, i) =>
    ['=SPARKLINE(' + at(HC.weight, R.posFirst + i) + ',{"charttype","bar";"max",MAX(' + col(HC.weight).replace(/\d+$/, String(R.posTotal - 1)) +
      ');"color1","#5B9BD5"})']));
  stripe(R.posFirst, HC.ticker, body, HC.source - 1);
  const sum = c => '=SUM(' + at(c, R.posFirst) + ':' + at(c, R.posTotal - 1) + ')';
  sheet.getRange(R.posTotal, HC.ticker, 1, 2).merge().setValue('TOTAL · ' + h.positions.length + ' position' + (h.positions.length === 1 ? '' : 's') +
    (nCash ? ' + cash' : ''));
  sheet.getRange(R.posTotal, HC.cost).setFormula(sum(HC.cost));
  sheet.getRange(R.posTotal, HC.div).setFormula(sum(HC.div));
  sheet.getRange(R.posTotal, HC.value).setFormula(sum(HC.value));
  sheet.getRange(R.posTotal, HC.pl).setFormula(sum(HC.pl));
  sheet.getRange(R.posTotal, HC.plPct).setFormula('=IF(' + at(HC.cost, R.posTotal) + '>0,' + at(HC.pl, R.posTotal) + '/' + at(HC.cost, R.posTotal) + ',"")');
  if (h.positions.length) sheet.getRange(R.posTotal, HC.day).setFormula('=IFERROR(' + dayUsd + '/(' + at(HC.value, R.posTotal) + '-' + dayUsd + '),"")');
  totalRow(R.posTotal, HC.ticker, HC.source - 1);
  const rows = c => sheet.getRange(R.posFirst, c, nRows, 1);
  sheet.getRange(R.posFirst, HC.ticker, body, 1).setFontWeight('bold').setFontColor('#202124');
  sheet.getRange(R.posFirst, HC.account, body, 1).setFontSize(9).setFontColor(T.muted);
  rows(HC.qty).setNumberFormat('#,##0.#####');
  [HC.avg, HC.price].forEach(c => rows(c).setNumberFormat(USD_PRICE_FORMAT));
  [HC.cost, HC.div, HC.value].forEach(c => rows(c).setNumberFormat(usd));
  rows(HC.pl).setNumberFormat('"+US$"#,##0.00;"−US$"#,##0.00;"US$"0.00');
  rows(HC.plPct).setNumberFormat('"▲ "0.0%;"▼ "0.0%;0.0%');
  rows(HC.day).setNumberFormat('"▲ "0.00%;"▼ "0.00%;0.00%');
  rows(HC.weight).setNumberFormat('0%');
  sheet.getRange(R.posFirst, HC.avg, nRows, HC.plPct - HC.avg + 1).setHorizontalAlignment('right');
  rows(HC.source).setFontSize(9);
  sheet.hideColumns(HC.sourceRaw, 2);   // the source's text, an account's currency
  if (h.positions.length) sheet.hideColumns(DAY_CHANGE_COL);

  // ---- left, below: every account (the brokers, then the ones kept by their balance), TOTAL INVESTED
  // v1.1.124: its columns from the layout (O) — FHD under the positions, B:J; wide at the top of the right panel, X:AC
  section(R.valHead, O.c1, O.c2, '🏦  Accounts', 'live, or their last statement');
  // v1.1.119 (reported: "Units × uni…" cut — E is narrow while F:H are folded): no currency column (the value says RD$
  // or US$; the currency itself hidden in S), units × unit price · as of across E:I
  tableHead(R.valCols, [[O.acct, 'Account', O.acctN], [O.value, 'Value', 1, 'right'], [O.units, 'Units × unit price  ·  as of', O.unitsN], [O.usd, 'US$', 1, 'right']]);
  const dayDate = k => { const p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };
  // v1.1.164 (reported: HAPI's amount in RD$ was nowhere, and the total counted accounts not listed): the brokers first, each
  // the sum of its positions and cash
  const ofAccount = c => '$' + L(c) + '$' + R.posFirst + ':$' + L(c) + '$' + (R.posTotal - 1);
  brokers.forEach((a, i) => {
    const r = R.brokerFirst + i, name = sheet.getRange(r, O.acct, 1, O.acctN);
    const held = h.positions.filter(p => p.account === a).length, cash = h.cash.some(c => c.account === a);
    (O.acctN > 1 ? name.merge() : name).setValue(a).setFontWeight('bold');
    sheet.getRange(r, O.value).setFormula('=IFERROR(' + at(O.usd, r) + '*' + RATE + ',"")').setNumberFormat('"RD$"#,##0');
    sheet.getRange(r, O.units, 1, O.unitsN).merge().setValue((held ? held + ' position' + (held === 1 ? '' : 's') + (cash ? ' + cash' : '') : 'cash') + '  ·  live')
      .setFontSize(9).setFontColor(T.muted);
    sheet.getRange(r, O.usd).setFormula('=SUMIF(' + ofAccount(HC.account) + ',"' + a.replace(/"/g, '""') + '",' + ofAccount(HC.value) + ')').setNumberFormat('"US$"#,##0');
  });
  if (h.valuations.length) {
    h.valuations.forEach((v, i) => {
      const r = R.valFirst + i;
      const name = sheet.getRange(r, O.acct, 1, O.acctN);
      (O.acctN > 1 ? name.merge() : name).setValue(v.account).setFontWeight('bold');
      sheet.getRange(r, O.value).setValue(v.value)
        .setNumberFormat((v.currency === 'DOP' ? '"RD$"' : '"US$"') + '#,##0');
      sheet.getRange(r, O.units, 1, O.unitsN).merge().setValue(v.units && v.unitPrice ? (+Number(v.units).toFixed(4)).toLocaleString('en-US') + ' × ' +
        Number(v.unitPrice).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '  ·  ' + shortDay(v.day) : '—  ·  ' + shortDay(v.day))
        .setFontSize(9).setFontColor(T.muted);
      sheet.getRange(r, HC.currency).setValue(v.currency);
      sheet.getRange(r, O.usd).setFormula('=IF(' + at(HC.currency, r) + '="DOP",IFERROR(' + at(O.value, r) + '/' + RATE + ',""),' + at(O.value, r) + ')')
        .setNumberFormat('"US$"#,##0');
      sheet.getRange(r, O.date).setValue(dayDate(v.day)).setNumberFormat('yyyy-mm-dd');   // v1.1.34: the date as a date (hidden)
    });
  } else {
    sheet.getRange(R.valFirst, O.c1, 1, O.c2 - O.c1 + 1).merge().setValue('Add a balance: 📊 Tracker › ➕ Add Balance or Deposit').setFontColor(T.muted);
  }
  stripe(R.brokerFirst, O.c1, brokers.length + nVal, O.c2 - O.c1 + 1);
  // TOTAL INVESTED: the positions and these accounts, in US$ and RD$
  const grandName = sheet.getRange(R.grand, O.acct, 1, O.acctN);
  (O.acctN > 1 ? grandName.merge() : grandName).setValue('TOTAL INVESTED');
  sheet.getRange(R.grand, O.value).setFormula('=IFERROR(' + at(O.usd, R.grand) + '*' + RATE + ',"")').setNumberFormat('"RD$"#,##0');
  sheet.getRange(R.grand, O.usd).setFormula('=' + at(HC.value, R.posTotal) + '+SUM(' + at(O.usd, R.valFirst) + ':' + at(O.usd, R.valLast) + ')')
    .setNumberFormat('"US$"#,##0');
  totalRow(R.grand, O.c1, O.c2 - O.c1 + 1);

  // ---- v1.1.165 (requested): savings accounts — their last balance, its day and the minimum to keep; in no return and no total above
  if (saved.length) {
    section(R.savHead, O.c1, O.c2, '💵  Savings', 'not in the returns');
    if (HL.wide) sheet.setRowHeight(R.savHead, 21);   // it shares its row with a position (v1.1.134)
    tableHead(R.savHead + 1, [[O.acct, 'Account', O.acctN], [O.value, 'Balance', 1, 'right'], [O.units, 'Minimum  ·  as of', O.unitsN], [O.usd, 'US$', 1, 'right']]);
    stripe(R.savFirst, O.c1, saved.length, O.c2 - O.c1 + 1);
    saved.forEach((v, i) => {
      const r = R.savFirst + i, name = sheet.getRange(r, O.acct, 1, O.acctN), usdAt = at(O.usd, r), min = Number(v.minimum) || 0;
      (O.acctN > 1 ? name.merge() : name).setValue(v.account).setFontWeight('bold');
      sheet.getRange(r, O.value).setValue(v.value).setNumberFormat((v.currency === 'DOP' ? '"RD$"' : '"US$"') + '#,##0');
      const status = sheet.getRange(r, O.units, 1, O.unitsN).merge().setFontSize(9).setFontColor(T.muted);
      if (min > 0) {
        status.setFormula('=IF(' + usdAt + '<' + (min - 0.5) + ',"⚠ US$"&TEXT(' + min + '-' + usdAt + ',"#,##0")&" short","✓ min. US$' +
          Math.round(min).toLocaleString('en-US') + '")&"  ·  ' + shortDay(v.day) + '"');
      } else status.setValue(shortDay(v.day));
      sheet.getRange(r, O.usd).setFormula(v.currency === 'DOP' ? '=IFERROR(' + at(O.value, r) + '/' + RATE + ',"")' : '=' + at(O.value, r)).setNumberFormat('"US$"#,##0');
    });
    // v1.1.170 (reported: INVESTED + SAVINGS read as the table's own total): the table closes with its total, and the sum with
    // the investments goes apart, past an empty row
    const line = (row, text, usdFormula) => {
      const name = sheet.getRange(row, O.acct, 1, O.acctN);
      (O.acctN > 1 ? name.merge() : name).setValue(text);
      sheet.getRange(row, O.value).setFormula('=IFERROR(' + at(O.usd, row) + '*' + RATE + ',"")').setNumberFormat('"RD$"#,##0');
      sheet.getRange(row, O.usd).setFormula(usdFormula).setNumberFormat('"US$"#,##0');
      totalRow(row, O.c1, O.c2 - O.c1 + 1);
    };
    line(R.savSum, 'TOTAL SAVINGS', '=SUM(' + at(O.usd, R.savFirst) + ':' + at(O.usd, R.savSum - 1) + ')');
    line(R.savTotal, 'INVESTED + SAVINGS', '=' + at(O.usd, R.grand) + '+' + at(O.usd, R.savSum));
    // v1.1.171 (requested): the total of everything, in the title band's colors — not one more table's total. The row keeps its
    // height: at 2K / 4K it can share it with a position
    sheet.getRange(R.savTotal, O.c1, 1, O.c2 - O.c1 + 1).setBackground(HOLDINGS_TEAL).setFontColor('#FFFFFF').setFontSize(11)
      .setBorder(false, null, null, null, null, null);
  }

  // ---- the conditional looks: P/L and day colours, the price's sign
  const rule = () => newRuleFor(sheet);
  sheet.setConditionalFormatRules([
    rule().whenNumberGreaterThan(0).setFontColor(T.good).setRanges([rows(HC.pl), rows(HC.plPct), rows(HC.day)]).build(),
    rule().whenNumberLessThan(0).setFontColor(T.bad).setRanges([rows(HC.pl), rows(HC.plPct), rows(HC.day)]).build(),
    rule().whenTextStartsWith('✓').setFontColor('#2E7D32').setRanges([rows(HC.source)]).build(),
    rule().whenTextStartsWith('⚠').setFontColor('#B45309').setRanges([rows(HC.source)]).build()
  ].concat(saved.length ? [rule().whenTextStartsWith('⚠').setFontColor('#B45309').setRanges([sheet.getRange(R.savFirst, O.units, saved.length, 1)]).build()] : [])
    .concat(HL.wide ? [   // v1.1.124: the day's movers card
    rule().whenTextContains('▲').setFontColor(T.good).setRanges([sheet.getRange(R.kpiValue, 26)]).build(),
    rule().whenTextContains('▼').setFontColor(T.bad).setRanges([sheet.getRange(R.kpiValue, 26)]).build()] : []));

  // ---- folded: avg cost, cost basis and dividends (F:H) — v1.1.124: open in the wide layout
  if (!HL.wide) {
    sheet.setColumnGroupControlPosition(SpreadsheetApp.GroupControlTogglePosition.BEFORE);
    sheet.getRange(1, HC.avg, 1, 3).shiftColumnGroupDepth(1);
    if (!paper) rememberSheetGroup(sheet, 'cols', HC.avg, HC.avg + 2);   // v1.1.134
    const g = sheet.getColumnGroup(HC.avg, 1);
    if (g) g.collapse();
  }
  // the warnings' band (row 3), Performance and the notes: writeHoldingsLower, once the prices are in
  sheet.setFrozenRows(2);
  sheet.setHiddenGridlines(true);
  sheet.setTabColor(TAB_COLORS[HOLDINGS_SHEET]);
  R.notesEnd = R.whereHead;   // where the lower blocks start (Performance at the right, "Where it is" at the left)
  return { sheet: sheet, rows: R, layout: HL };
}

/** v1.1.117: the notes and every warning, folded under the tables (the band at the top shows the first). */
function writeHoldingsNotes(sheet, warnings, row) {
  const T = DASH_THEME;
  const notes = ['Notes — how positions are computed' + ((warnings || []).length ? ', and the warnings (' + warnings.length + ')' : '') + '   (+ at the left)',
    'Positions start from each account\'s latest Snapshot and add the movements after that day. ' +
    'Funds and pensions: 📊 Tracker › ➕ Add Balance or Deposit. This sheet is rebuilt on every refresh — edit the ledger, not this.']
    .concat((warnings || []).map(w => '⚠️ ' + w));
  ensureRowCapacity(sheet, row + notes.length + 2);
  sheet.getRange(row, HC.ticker, 1, HC.source - 1).merge().setValue(notes[0]).setFontWeight('bold').setFontColor(HOLDINGS_TEAL).setBackground(T.panel);
  sheet.getRange(row + 1, HC.ticker, notes.length - 1, 1).setValues(notes.slice(1).map(n => [n])).setFontSize(8).setFontColor(T.muted);
  sheet.setRowGroupControlPosition(SpreadsheetApp.GroupControlTogglePosition.BEFORE);
  sheet.getRange(row + 1, 1, notes.length - 1, 1).shiftRowGroupDepth(1);
  if (!sheet.paper) rememberSheetGroup(sheet, 'rows', row + 1, row + notes.length - 1);   // v1.1.134
  const group = sheet.getRowGroup(row + 1, 1);
  if (group) group.collapse();
  return row + notes.length - 1;
}


/** v1.1.110: the warnings band at the top of Holdings (row 3): the first one, and how many more are below. `over`: the right panel's
 *  columns at 2K / 4K, { c1, c2 }: the band goes on over them, painted (v1.1.124: no merge across the hidden R:W). */
const HOLDINGS_BANNER_ROW = 3;
function setHoldingsBanner(sheet, warnings, over) {
  const band = sheet.getRange(HOLDINGS_BANNER_ROW, 2, 1, 15);   // v1.1.117: B:P
  band.merge();
  const tail = over ? sheet.getRange(HOLDINGS_BANNER_ROW, over.c1, 1, over.c2 - over.c1 + 1) : null;
  sheet.getRange(HOLDINGS_BANNER_ROW, 2).setNote('');
  if (!(warnings || []).length) {
    band.setValue('').setBackground(DASH_THEME.page); if (tail) tail.setBackground(DASH_THEME.page);   // v1.1.156: it was white
    sheet.setRowHeight(HOLDINGS_BANNER_ROW, 10); return;
  }
  if (tail) tail.setBackground('#FFF4E0');   // v1.1.124: wide — the band goes on over the right panel
  band.setValue('⚠️  ' + warnings[0] + (warnings.length > 1 ? '   (+' + (warnings.length - 1) + ' more under the tables)' : ''))
    .setBackground('#FFF4E0').setFontColor('#7A4F00').setFontSize(9).setWrap(true);
  sheet.getRange(HOLDINGS_BANNER_ROW, 2).setNote(warnings.join('\n\n'));
  sheet.setRowHeight(HOLDINGS_BANNER_ROW, 30);
}

/** v1.1.40: accounts whose purchases since the start exceed their recorded deposits, for the band and the notes. Pure. */
function fundingGaps(returns) {
  return returns.accounts.filter(x => x.unfunded > 0).map(x => x.account + ': purchases since ' + x.start + ' (net US$' +
    x.netBought.toFixed(2) + ') exceed the deposits recorded (US$' + x.netDeposits.toFixed(2) + ')' +
    (x.startCash ? ' and the start-day sale proceeds (US$' + x.startCash.toFixed(2) + ')' : '') + ' by US$' + x.unfunded.toFixed(2) +
    ' — unless that came from cash already in the account, deposits are missing and show up as gain. Add them: 📊 Tracker › ➕ Add Balance or Deposit.');
}

/** What is only known once the prices are in: the warnings' band, Performance with the value over time, the years and the notes. */
function writeHoldingsLower(sheet, built, h, history, byAccount) {
  const R = built.rows, HL = built.layout;
  setHoldingsBanner(sheet, h.warnings, HL.wide ? HL.perf : null);
  // v1.1.117: Performance and the value over time at the right of Other accounts, "Where it is" under them; then the notes
  const end = writePerformanceBlock(sheet, R.lower, h.returns, history, Object.keys(byAccount).map(a => ({ account: a, value: byAccount[a] })),
    { whereRow: R.whereHead, perf: HL.perf, chartRows: HL.chartRows, whereCard: HL.wide });   // v1.1.124: the layout's
  // v1.1.178: by year, the whole width of the positions — wide: right under them; FHD: under the two columns below them
  const below = Math.max(end, R.bottom), yearsEnd = writeYearsBlock(sheet, HL.wide ? R.posTotal + 2 : below + 2, h.years, HL);
  writeHoldingsNotes(sheet, h.warnings, Math.max(below, yearsEnd) + 2);
}

function styleLedgerSheet(sheet) {
  styleHeader(sheet, LEDGER_HEADERS.length);
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, LG.DATE + 1, rows, 1).setNumberFormat('yyyy-MM-dd').setHorizontalAlignment('center');
  sheet.getRange(2, LG.ACCOUNT + 1, rows, 1).setFontWeight('bold').setFontColor(DASH_THEME.navy);
  sheet.getRange(2, LG.TICKER + 1, rows, 1).setFontWeight('bold').setHorizontalAlignment('center');
  sheet.getRange(2, LG.QTY + 1, rows, 1).setNumberFormat('#,##0.00000###');
  sheet.getRange(2, LG.PRICE + 1, rows, 1).setNumberFormat('#,##0.00######');   // up to 8 decimals (SHIB-sized prices)
  sheet.getRange(2, LG.AMOUNT + 1, rows, 2).setNumberFormat('#,##0.00');
  sheet.getRange(2, LG.CURRENCY + 1, rows, 2).setHorizontalAlignment('center');
  sheet.getRange(2, LG.NOTES + 1, rows, 1).setFontColor('#6B7280');
  sheet.getRange(2, LG.TYPE + 1, rows, 1).setHorizontalAlignment('center').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(LEDGER_TYPES, true).setAllowInvalid(false).build());
  const colours = { Buy: ['#E8F5E9', '#2E7D32'], Sell: ['#FDECEC', '#B91C1C'], Dividend: ['#F3E8FF', '#7E22CE'],
    Deposit: ['#EAF1FE', '#1D4ED8'], Withdrawal: ['#FFF4E5', '#B45309'], Fee: ['#F3F4F6', '#4B5563'],
    Snapshot: ['#E0F2F1', '#00695C'], Valuation: ['#FEF9C3', '#854D0E'], Notice: ['#EEF2F7', '#475569'],
    Split: ['#FCE7F3', '#9D174D'] };
  const sources = { email: ['#EAF1FE', '#1D4ED8'], bank: ['#E0F2F1', '#00695C'], manual: ['#F3F4F6', '#4B5563'] };
  const typeCol = sheet.getRange(2, LG.TYPE + 1, rows, 1), sourceCol = sheet.getRange(2, LG.SOURCE + 1, rows, 1);
  const rules = Object.keys(colours).map(t => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(t)
    .setBackground(colours[t][0]).setFontColor(colours[t][1]).setRanges([typeCol]).build())
    .concat(Object.keys(sources).map(s => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(s)
      .setBackground(sources[s][0]).setFontColor(sources[s][1]).setRanges([sourceCol]).build()));
  rules.unshift(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($A2="",$B2<>"")')   // v1.1.43: no date
    .setBackground(SHEET_THEME.problem).setRanges([sheet.getRange(2, 1, rows, 1)]).build());
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($A2<>"",ISEVEN(ROW()))')
    .setBackground(SHEET_THEME.stripe).setRanges([sheet.getRange(2, 1, rows, LEDGER_HEADERS.length)]).build());
  sheet.setConditionalFormatRules(rules);
  [95, 150, 95, 80, 115, 115, 110, 70, 75, 75, 280].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
}

/** v1.1.34: Portfolio History — day bands, TOTAL rows stand out, number formats. */
function styleHistorySheet(sheet) {
  styleHeader(sheet, HISTORY_HEADERS.length);
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, 1, rows, 1).setNumberFormat('yyyy-MM-dd').setHorizontalAlignment('center');
  sheet.getRange(2, 3, rows, 1).setFontWeight('bold').setHorizontalAlignment('center');
  sheet.getRange(2, 4, rows, 1).setNumberFormat('#,##0.00000###');
  sheet.getRange(2, 5, rows, 1).setNumberFormat(USD_PRICE_FORMAT);
  sheet.getRange(2, 6, rows, 1).setNumberFormat('"US$"#,##0.00');
  const all = sheet.getRange(2, 1, rows, HISTORY_HEADERS.length);
  sheet.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$B2="' + HISTORY_TOTAL + '"')
      .setBackground(DASH_THEME.total).setFontColor(DASH_THEME.navy).setBold(true).setRanges([all]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($A2<>"",ISEVEN(INT($A2)))')   // alternate by day
      .setBackground(HISTORY_DAY_BAND).setRanges([all]).build()]);   // v1.1.39: the row stripe was too faint to see days
  [95, 150, 90, 120, 120, 130].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
}

/** v1.1.34: Investment Accounts — kind chips, readable notes. */
function styleAccountsSheet(sheet) {
  styleHeader(sheet, ACCOUNTS_HEADERS.length);
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  sheet.getRange(2, 1, rows, 1).setFontWeight('bold').setFontColor(DASH_THEME.navy);
  sheet.getRange(2, 2, rows, 1).setHorizontalAlignment('center');
  sheet.getRange(2, 4, rows, 1).setWrap(true).setFontSize(9).setFontColor('#6B7280');
  const kinds = { Broker: ['#EAF1FE', '#1D4ED8'], Fund: ['#FEF9C3', '#854D0E'], Pension: ['#F3E8FF', '#7E22CE'], Savings: ['#E8F5E9', '#2E7D32'], Other: ['#F3F4F6', '#4B5563'] };
  sheet.setConditionalFormatRules(Object.keys(kinds).map(k => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(k)
    .setBackground(kinds[k][0]).setFontColor(kinds[k][1]).setRanges([sheet.getRange(2, 2, rows, 1)]).build()));
  sheet.getRange(2, 5, rows, 1).setNumberFormat('"US$"#,##0');   // v1.1.165
  [170, 90, 150, 460, 120].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
}

/** The investments part of a run: broker emails → ledger, bank deposits → ledger, Holdings rebuilt. */
function runInvestmentsStep(range, opts) {
  opts = opts || {};
  const timeLap = lapTimer('investments');
  const ledgerSheet = getOrCreateLedgerSheet();
  const accounts = readInvestmentAccounts();
  const ledgerValues = readLedger(ledgerSheet, accounts, removeSplitPartDeposits(ledgerSheet, ledgerSheet.getDataRange().getValues()));
  const ledgerIds = new Set(ledgerValues.slice(1).map(r => String(r[LG.ID] || '')).filter(Boolean));
  const capture = range ? captureBrokerEmails(range, ledgerIds)
    : { events: [], parsed: 0, skipped: 0, unparsed: 0, threads: [], failedThreadIds: new Set(), unrecognized: [], readIds: [] };
  timeLap('broker emails');
  // v1.1.108: AFP Popular and BHD Fondos statements (locked PDFs) → Valuation, Deposit and Withdrawal rows
  const funds = range ? captureFundStatements(range, ledgerIds, accounts)
    : { events: [], parsed: 0, skipped: 0, unparsed: 0, threads: [], failedThreadIds: new Set(), unrecognized: [], readIds: [] };
  const typed = new Set(ledgerValues.slice(1).filter(r => r[LG.TYPE] === 'Valuation' && r[LG.DATE])   // a balance you typed for that day stays
    .map(r => String(r[LG.ACCOUNT]).trim().toLowerCase() + '|' + normalizeDateForCompare(r[LG.DATE])));
  const fundEvents = funds.events.filter(e => e.type !== 'Valuation' || !typed.has(e.account.toLowerCase() + '|' + normalizeDateForCompare(e.date)))
    .concat(afpContributionDeposits(funds.events, ledgerValues));
  // v1.1.165: the savings statements read by this run, or by one that left this step for later
  const savedBalances = readSavingsBalances();
  const balances = savingsEvents(savedBalances).filter(e => !typed.has(e.account.toLowerCase() + '|' + normalizeDateForCompare(e.date)));
  balances.forEach(e => ensureInvestmentAccount(e.account, SAVINGS_KIND, 'Balance from its emailed statements. The minimum you want to keep, in US$, goes in the last column (v1.1.165)'));
  fundEvents.filter(e => e.type === 'Valuation').forEach(e => ensureInvestmentAccount(e.account, /^afp:/.test(e.id) ? 'Pension' : 'Fund',
    'Balance from its emailed statements (v1.1.108)'));
  if (funds.events.length || funds.unparsed) timeLap('pension and fund statements');
  const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
  const deposits = tx ? brokerDepositsFromTransactions(tx.getDataRange().getValues(), accounts) : [];
  timeLap('bank deposits');
  // v1.1.80: Interactive Brokers, from its Flex report (only when connected)
  const ibkr = readIbkrForLedger(ledgerValues, { waits: opts.ibkrWaits, onWait: opts.onIbkrWait });
  const ibkrFresh = ibkr ? ibkr.events.filter(e => !ledgerIds.has(e.id)).length : 0;
  if (ibkr) timeLap('IBKR report');
  const saved = saveInvestmentEvents(capture.events.concat(deposits, ibkr ? ibkr.events : [], fundEvents, balances));
  if (savedBalances.length) PropertiesService.getScriptProperties().deleteProperty(SAVINGS_BALANCES_PROPERTY);
  if (capture.threads.length) markEmailsAsProcessed(capture.threads, capture.failedThreadIds, { queries: capture.queries });
  noteStatements(funds.statements, []);   // v1.1.167
  if (funds.threads.length) markEmailsAsProcessed(funds.threads, funds.failedThreadIds, { queries: funds.queries });   // v1.1.108
  timeLap('ledger save');
  let ibkrWarnings = [];
  if (ibkr) {
    if (ibkr.ok) {
      ensureInvestmentAccount(IBKR_ACCOUNT, 'Broker', "Read from IBKR's Flex report (🔗 Connect IBKR) — deposits come in the report, " +
        'so leave the deposit keyword empty');
      ibkrWarnings = checkIbkrLedger(readLedger(ledgerSheet, accounts), ibkr.report);
      const period = ibkrPeriodWarning(ibkr.report);   // v1.1.80
      if (period) { ibkrWarnings.push(period); Logger.log('⚠️ ' + period); }
    } else if (!ibkr.pending) ibkrWarnings = [ibkr.error];
    const token = ibkrTokenWarning(new Date());   // v1.1.89: the token about to expire (or expired)
    if (token) { ibkrWarnings.push(token.text); Logger.log('⚠️ ' + token.text); }
    recordIbkrRead(ibkr, ibkrFresh);
    timeLap('IBKR check');
  }
  const holdings = refreshHoldings(timeLap, { redraw: opts.redraw });
  ensureLivePricesTrigger();   // v1.1.196
  return { parsed: capture.parsed, skipped: capture.skipped, unparsed: capture.unparsed, deposits: deposits.length,
    unreadIds: capture.unrecognized.concat(funds.unrecognized).map(e => e.id),   // v1.1.148
    saved: saved.saved, duplicates: saved.duplicates, positions: holdings.positions.length, warnings: ibkrWarnings.concat(holdings.warnings),
    unrecognized: capture.unrecognized.concat(ibkr ? ibkr.unrecognized : [], funds.unrecognized), readIds: capture.readIds.concat(ibkr ? ibkr.readIds : [], funds.readIds),
    statements: funds.parsed,   // v1.1.108
    ibkr: ibkr ? { ok: ibkr.ok, pending: ibkr.pending, error: ibkr.error, saved: ibkrFresh, unread: ibkr.unrecognized.length } : null };
}

/** v1.1.80: lists an account in Investment Accounts if it isn't there (no deposit keyword). */
function ensureInvestmentAccount(name, kind, notes) {
  readInvestmentAccounts();
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_ACCOUNTS_SHEET);
  const names = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().map(r => accountKey(r[0])) : [];
  if (names.indexOf(accountKey(name)) !== -1) return false;
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, ACCOUNTS_HEADERS.length).setValues([[name, kind, '', notes, '']]);
  return true;
}

/** v1.1.188: the Kind chosen in "Balance or deposit", for a new account or one already listed (it was ignored). → what changed, to say it. */
function saveAccountKind(name, kind) {
  kind = cellText(String(kind || '').trim());
  if (ensureInvestmentAccount(name, kind || 'Other', 'Balance from statements (Valuation rows)') || !kind) return '';
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_ACCOUNTS_SHEET);
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  const i = rows.findIndex(r => accountKey(r[0]) === accountKey(name)), was = String(rows[i][1]).trim();
  if (was.toLowerCase() === kind.toLowerCase()) return '';
  sheet.getRange(i + 2, 2).setValue(kind);
  return '\n\nIts Kind in Investment Accounts is now ' + kind + (was ? ' (it was ' + was + ').' : '.');
}

/** Rebuilds Holdings from the ledger. `opts.redraw` (v1.1.190): drawn whole even if its look didn't change. */
function refreshHoldings(timeLap, opts) {
  timeLap = timeLap || (() => {});   // v1.1.87: the run's timings
  const ledger = getOrCreateLedgerSheet(), listed = listedAccounts();
  applyDepositNoticeTypes(ledger, listed);   // v1.1.93: HAPI "deposit arrived" rows → Deposit, unless a bank transfer counts them
  const ledgerValues = readLedger(ledger, listed), names = accountNames(ledgerValues, listed);   // v1.1.187: read once — nothing below writes in it
  let usdRate = 0;
  try { usdRate = readDashboardRates(SpreadsheetApp.getActiveSpreadsheet()).USD; } catch (error) { usdRate = 0; }
  const unlisted = unlistedSavings(ledgerValues, listed, () => readYearSheet(YEARS_SHEET, YEARS_HEADERS.length));   // v1.1.200
  const savings = savingsAccounts(listed).concat(unlisted.map(account => ({ account: account, kind: SAVINGS_KIND, minimum: 0 })));   // v1.1.165
  const h = computeHoldings(ledgerValues, { usdRate: usdRate, year: new Date().getFullYear(), savings: savings.map(a => a.account) });
  if (unlisted.length) h.warnings.push(unlisted.join(', ') + ': not in Investment Accounts, and still counted as savings, not as an investment. Add ' + (unlisted.length === 1 ? 'it' : 'them') +
    ' there with Kind Savings, or delete ' + (unlisted.length === 1 ? 'its' : 'their') + ' rows from the Investment Ledger');
  h.savings.forEach(v => { const a = savings.filter(x => x.account.toLowerCase() === v.account.toLowerCase())[0]; v.minimum = a ? a.minimum : 0; });
  const now = new Date(), todayKey = normalizeDateForCompare(now);
  const fetched = fetchCryptoPrices(h.positions.map(p => p.ticker));
  const priceOpts = { today: todayKey, fetched: fetched, fetchedAt: Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm'),
    // v1.1.134: crypto's day and its 30 days, from Coinbase; v1.1.185: both from the daily candles
    cryptoDaily: fetchCryptoDaily(h.positions.map(p => p.ticker), now.getTime()),
    ask: nextQuoteAsk(), zones: readLivePrices().zones, now: now };   // v1.1.196
  timeLap('holdings and crypto prices');
  const seenWithDay = latestHistoryPrices(readHistory(names), todayKey, true), prevPrices = splitAdjustedPrices(seenWithDay, h.positions);
  priceOpts.seen = {};
  Object.keys(seenWithDay).forEach(k => { priceOpts.seen[k] = { day: seenWithDay[k].day, price: prevPrices[k] }; });
  h.usdRate = usdRate;   // v1.1.115: the fallback of RATE_USD in its formulas
  // v1.1.173: from the start in the order of the last prices known, so the rows are rarely written again by weight
  const about = h.positions.map(p => (fetched[p.ticker] > 0 ? fetched[p.ticker] : prevPrices[p.account + '|' + p.ticker] || p.lastPrice) * p.qty);
  h.positions = positionOrderByValue(about).map(i => h.positions[i]);
  // v1.1.190: on paper first; over the same look, only the texts and formulas
  const paper = sheetPaper(), base = buildHoldingsSheet(h, priceOpts, paper), look = paper.look();
  const drawnAs = readSheetStyles()[HOLDINGS_SHEET] || '', before = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOLDINGS_SHEET);
  let built = null, why = opts && opts.redraw ? 'asked for' : !before || !drawnAs ? 'the first time, or the last one did not finish' :
    drawnAs.indexOf(holdingsDrawnOn(before) + '|' + look + '|') !== 0 ? 'its look changed' : '';
  const drawWhole = reason => { why = reason; built = buildHoldingsSheet(h, priceOpts); };
  forgetSheetStyle(HOLDINGS_SHEET);   // until this one is finished, no look on record: cut off or failed anywhere, the next one draws it whole
  if (why) drawWhole(why); else {
    try { writeHoldingsTexts(before, paper); built = { sheet: before, rows: base.rows, layout: base.layout }; }
    catch (error) { drawWhole('its texts could not be written over the last look: ' + error); }
  }
  timeLap('holdings table');
  // v1.1.32: read what GOOGLEFINANCE computed, record today's values, then the Performance block
  let marketValues = null, live = null, dayChange = null;
  if (h.positions.length) {
    SpreadsheetApp.flush();
    timeLap('flush');
    // v1.1.56: GOOGLEFINANCE loads after the formulas are written; read too soon, every stock fell back to its last known
    // (ledger) price — so the history kept the same prices day after day: no "biggest moves", stale daily changes
    const seen = {};
    live = waitForLivePrices(built.sheet, built.rows.posFirst, h.positions.length, { out: seen, col: HC.sourceRaw });
    timeLap('live prices');
    splitHintWarnings(h.positions, seen.sources).forEach(w => { h.warnings.push(w); Logger.log('⚠️ ' + w); });   // v1.1.81
    marketValues = built.sheet.getRange(built.rows.posFirst, HC.value, h.positions.length, 1).getValues().map(r => r[0]);   // v1.1.117: HC
    dayChange = built.sheet.getRange(built.rows.posFirst, DAY_CHANGE_COL, h.positions.length, 1).getValues().map(r => r[0]);
    // v1.1.82: largest Weight first. The market values only exist once GOOGLEFINANCE has loaded, so the table is built first
    // and its rows are written again if the order differs; the values read above are the ones recorded.
    const order = positionOrderByValue(marketValues);
    if (order.some((o, i) => o !== i)) {
      const inOrder = list => order.map(i => list[i]);
      h.positions = inOrder(h.positions); marketValues = inOrder(marketValues); dayChange = inOrder(dayChange); live = inOrder(live);
      writeHoldingPositions(built.sheet, h, priceOpts, built.rows);
    }
    timeLap('order by weight');
    try { fixQuoteTimes(built.sheet, now); } catch (error) { Logger.log('⚠️ The time of the prices: ' + error); }   // v1.1.196
  }
  const valueRows = holdingsValueRows(h, marketValues, { fetched: fetched, usdRate: usdRate, live: live, dayChange: dayChange,
    prevPrices: prevPrices });
  recordPortfolioHistory(valueRows, todayKey);
  rememberSnapshotRate(todayKey, usdRate);   // v1.1.202
  timeLap('portfolio history');
  const current = {};
  valueRows.forEach(r => { current[r.account] = (current[r.account] || 0) + (Number(r.value) || 0); });
  const byAccount = {};
  valueRows.forEach(r => { byAccount[r.account] = (byAccount[r.account] || 0) + (Number(r.value) || 0); });
  const history = readHistory(names);
  // v1.1.193: the years that ended, kept as they closed (Investment Years); only the others are worked out here
  let kept = { rates: {}, years: {}, warnings: [] };
  const kinds = {};
  listed.forEach(a => { kinds[accountKey(a.account)] = a.kind; });
  const readInterest = () => {   // v1.1.200
    const tx = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TRANSACTIONS_SHEET);
    return tx && tx.getLastRow() > 1 ? savingsInterest(tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues()) : [];
  };
  try { kept = keepInvestmentYears(ledgerValues, history, { today: todayKey, usdRate: usdRate, savings: savings.map(a => a.account), kinds: kinds, readInterest: readInterest }); }
  catch (error) { Logger.log('⚠️ Investment Years: ' + (error && error.stack || error)); kept.warnings.push('Investment Years could not be updated: ' + error); }
  kept.warnings.forEach(w => h.warnings.push(w));
  timeLap('investment years');
  h.returns = computeReturns(ledgerValues, current, { usdRate: usdRate, today: todayKey, rates: kept.rates });   // v1.1.193: the years' rates
  h.years = investmentYears(ledgerValues, history, current,   // v1.1.178
    { usdRate: usdRate, today: todayKey, savings: savings.map(a => a.account), rates: kept.rates })
    .filter(y => !kept.years[y.year]).concat(Object.keys(kept.years).map(y => kept.years[y])).sort((a, b) => b.year - a.year);
  fundingGaps(h.returns).forEach(g => h.warnings.push(g));   // v1.1.117: in the notes too
  const lower = sheetPaper();
  writeHoldingsLower(lower, built, h, history, byAccount);
  const whole = look + '|' + lower.look();
  if (!why && drawnAs !== holdingsDrawnOn(built.sheet) + '|' + whole) drawWhole('its look changed');   // an account, a year or a warning more, or one less
  if (!why) {
    try { writeHoldingsLowerTexts(built.sheet, lower); } catch (error) { drawWhole('its texts could not be written over the last look: ' + error); }
  }
  if (why) writeHoldingsLower(built.sheet, built, h, history, byAccount);
  rememberSheetStyle(HOLDINGS_SHEET, holdingsDrawnOn(built.sheet) + '|' + whole);   // its rows as they are now: the chart's data may have added some
  Logger.log('🎨 Holdings: ' + (why ? 'drawn whole (' + why + ')' : 'the same look, only its figures written'));
  timeLap('performance');
  // v1.1.42: every deposit notice without a recorded deposit goes to Unrecognized; recorded ones drop off it
  const notices = checkDepositNotices(ledgerValues);
  if (notices.missing.length || notices.matchedIds.length) {
    recordUnrecognized(notices.missing, notices.matchedIds, new Date());
    h.unmatchedDeposits = notices.missing.length;
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(UNRECOGNIZED_SHEET);
    if (sheet) styleUnrecognizedIfChanged(sheet);   // v1.1.173
  }
  timeLap('deposit notices');
  return h;
}

const NOTICE_WINDOW_BEFORE_DAYS = 7;   // a bank transfer usually leaves a few days before the broker completes the deposit
const NOTICE_WINDOW_AFTER_DAYS = 2;

/**
 * v1.1.42: pairs each deposit Notice with a recorded Deposit of the same account dated from 7 days before to 2 days after
 * it (each deposit used once, the closest first). Notices on or before the account's tracking start (its first Snapshot
 * or balance) are inside the start value and aren't checked. Returns the Unrecognized entries for the unpaired ones and
 * the Gmail ids of the paired ones. Pure.
 */
function checkDepositNotices(ledgerValues) {
  const rows = ledgerValues.slice(1).filter(r => r[LG.DATE] && String(r[LG.ACCOUNT]).trim())
    .map(r => ({ r: r, key: normalizeDateForCompare(r[LG.DATE]), account: String(r[LG.ACCOUNT]).trim() }));
  const start = {};
  rows.filter(x => x.r[LG.TYPE] === 'Snapshot' || x.r[LG.TYPE] === 'Valuation')
    .forEach(x => { if (!start[x.account] || x.key < start[x.account]) start[x.account] = x.key; });
  const deposits = rows.filter(x => x.r[LG.TYPE] === 'Deposit').map(x => ({ account: x.account, key: x.key, used: false }));
  const missing = [], matchedIds = [];
  // v1.1.45: a Notice you turned into the Deposit itself (type changed, amount typed — same row, same Id) is resolved;
  // its Unrecognized row used to stay forever, since no Notice was left to pair
  rows.filter(x => x.r[LG.TYPE] === 'Deposit' && /^gmail:/.test(String(x.r[LG.ID] || '')))
    .forEach(x => matchedIds.push(String(x.r[LG.ID]).replace(/^gmail:/, '')));
  rows.filter(x => x.r[LG.TYPE] === 'Notice').sort((a, b) => a.key < b.key ? -1 : 1).forEach(n => {
    const id = String(n.r[LG.ID] || '').replace(/^gmail:/, '');
    if (start[n.account] && n.key <= start[n.account]) { if (id) matchedIds.push(id); return; }
    const candidates = deposits.filter(d => !d.used && d.account === n.account &&
      daysBetween(d.key, n.key) <= NOTICE_WINDOW_BEFORE_DAYS && daysBetween(n.key, d.key) <= NOTICE_WINDOW_AFTER_DAYS)
      .sort((a, b) => Math.abs(daysBetween(a.key, n.key)) - Math.abs(daysBetween(b.key, n.key)));
    if (candidates.length) {
      candidates[0].used = true;
      if (id) matchedIds.push(id);
    } else {
      missing.push({ id: id || ('notice:' + n.account + ':' + n.key), date: n.r[LG.DATE], bank: n.account, subject: 'Deposit Completed',
        reason: 'Deposit without amount — add it: 📊 Tracker › ➕ Add Balance or Deposit › A deposit (' + n.key + ')',
        snippet: n.account + ' confirmed a deposit on ' + n.key + ' but its email has no amount, and no deposit is recorded near that date.' });
    }
  });
  return { missing: missing, matchedIds: matchedIds };
}

/**
 * v1.1.93: the rows read from HAPI's "Your deposit arrived" (Notes = HAPI_ARRIVED_NOTE, with an amount) are the deposit
 * itself unless another Deposit of the account — a bank transfer to HAPI's collection account, or one you typed — lies
 * in the same window as for notices (7 days before to 2 after; each used once, the closest first). Re-decided on every
 * refresh, so one promoted before its bank transfer was read goes back to a Notice and the money is counted once.
 * Rows on or before the account's tracking start are inside the start value and are left as they are.
 * Returns the Ids whose Type must change. Pure.
 */
function settleDepositNotices(ledgerValues) {
  const rows = ledgerValues.slice(1).filter(r => r[LG.DATE] && String(r[LG.ACCOUNT]).trim())
    .map(r => ({ r: r, key: normalizeDateForCompare(r[LG.DATE]), account: String(r[LG.ACCOUNT]).trim() }));
  const start = {};
  rows.filter(x => x.r[LG.TYPE] === 'Snapshot' || x.r[LG.TYPE] === 'Valuation')
    .forEach(x => { if (!start[x.account] || x.key < start[x.account]) start[x.account] = x.key; });
  const isArrived = x => isHapiArrivedNote(x.r[LG.NOTES]) && invNumber(x.r[LG.AMOUNT]) > 0 &&
    String(x.r[LG.ID] || '') && (x.r[LG.TYPE] === 'Notice' || x.r[LG.TYPE] === 'Deposit');
  const others = rows.filter(x => x.r[LG.TYPE] === 'Deposit' && !isArrived(x)).map(x => ({ account: x.account, key: x.key, used: false }));
  const out = { toDeposit: [], toNotice: [] };
  rows.filter(isArrived).sort((a, b) => a.key < b.key ? -1 : 1).forEach(n => {
    if (start[n.account] && n.key <= start[n.account]) return;
    const candidates = others.filter(d => !d.used && d.account === n.account &&
      daysBetween(d.key, n.key) <= NOTICE_WINDOW_BEFORE_DAYS && daysBetween(n.key, d.key) <= NOTICE_WINDOW_AFTER_DAYS)
      .sort((a, b) => Math.abs(daysBetween(a.key, n.key)) - Math.abs(daysBetween(b.key, n.key)));
    if (candidates.length) candidates[0].used = true;
    const want = candidates.length ? 'Notice' : 'Deposit';
    if (n.r[LG.TYPE] !== want) out[want === 'Deposit' ? 'toDeposit' : 'toNotice'].push(String(n.r[LG.ID]));
  });
  return out;
}

/** v1.1.93: writes the Type changes settleDepositNotices asks for (a few cells, found by Id).
 *  v1.1.94: also rewrites the long v1.1.93 note of those rows with the short one. */
function applyDepositNoticeTypes(ledger, listed) {
  const values = readLedger(ledger, listed);
  const change = settleDepositNotices(values);
  const type = {};
  change.toDeposit.forEach(id => { type[id] = 'Deposit'; });
  change.toNotice.forEach(id => { type[id] = 'Notice'; });
  let n = 0;
  values.forEach((r, i) => {
    if (i > 0 && HAPI_ARRIVED_OLD_NOTES.indexOf(String(r[LG.NOTES] || '')) !== -1) {
      ledger.getRange(i + 1, LG.NOTES + 1).setValue(HAPI_ARRIVED_NOTE);
    }
    const id = String(r[LG.ID] || '');
    if (i === 0 || !type[id]) return;
    ledger.getRange(i + 1, LG.TYPE + 1).setValue(type[id]);
    Logger.log('Investment Ledger: ' + r[LG.ACCOUNT] + ' deposit of ' + r[LG.AMOUNT] + ' ' + r[LG.CURRENCY] + ' on ' +
      normalizeDateForCompare(r[LG.DATE]) + ' → ' + type[id] + (type[id] === 'Notice' ? ' (a bank transfer already counts it)' : ''));
    n++;
  });
  return n;
}

/** Menu "📈 Refresh Investments": deposits from bank transfers + Holdings (emails are read by the regular runs). */
function refreshInvestmentsNow() {
  const config = requireConfig();
  if (!config) return;
  withRunLock(() => {
    try {
      safeToast('Refreshing investments...', '📈 Investments', -1);
      // v1.1.80: also reads IBKR, if connected — here it may wait the full 100 s for the report
      const r = runInvestmentsStep(null, { redraw: true, onIbkrWait: () => safeToast('Waiting for IBKR to prepare its report (up to 2 minutes)...', '📈 Investments', -1) });
      if (r.unrecognized.length || r.readIds.length) {
        recordUnrecognized(r.unrecognized, r.readIds, new Date());
        const unrecognized = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(UNRECOGNIZED_SHEET);
        if (unrecognized) styleUnrecognizedIfChanged(unrecognized);   // v1.1.173
      }
      formatInvestmentSheets();   // v1.1.193: it was every data sheet
      ensureSheetOrder();
      const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOLDINGS_SHEET);
      if (sheet) SpreadsheetApp.setActiveSheet(sheet);
      hideStorageSheets();   // v1.1.193: as every other update (reported: Categories stayed in sight)
      safeToast('Done.', '📈 Investments', 3);   // v1.1.33: the progress toast used to stay open
      safeAlert('📈 Investments refreshed\n\n' + r.positions + ' position(s) · ' + r.saved + ' new ledger row(s)' +
        (r.ibkr ? ' (' + r.ibkr.saved + ' from IBKR)' : ' from bank deposits') +
        (r.ibkr ? ibkrRunLine(r.ibkr).map(l => '\n' + l).join('') : '') +
        (r.warnings.length ? '\n\n⚠️ ' + r.warnings.join('\n⚠️ ') : ''));
    } catch (error) {
      safeAlert('❌ Could not refresh investments: ' + error);
    }
  }, { protect: true });   // v1.1.80: the sheets it rewrites warn before an edit
}

/* ======================================================================
 * PORTFOLIO HISTORY, RETURNS AND REPORT DATA — v1.1.32
 * ====================================================================== */
const HISTORY_SHEET = 'Portfolio History';
// v1.1.56: Day change — the market's own change of the last session (GOOGLEFINANCE "changepct"), for stocks and ETFs
const HISTORY_HEADERS = ['Date', 'Account', 'Ticker', 'Quantity', 'Price (US$)', 'Value (US$)', 'Day change'];
const DAY_CHANGE_COL = 20;          // Holdings: a hidden helper column (T) with each position's changepct
const LIVE_PRICE_WAIT_MS = 15000;   // how long a refresh waits for GOOGLEFINANCE to load
const LIVE_PRICE_CALM_POLLS = 4;    // …and stops earlier after this many checks without progress (a symbol it doesn't know)
const HISTORY_TOTAL = 'TOTAL';
const HISTORY_DAY_BAND = '#E8EEF8';   // v1.1.39: every other day, so one day's rows read as a block
const ANNUALIZE_MIN_DAYS = 180;   // annualizing a few weeks of returns gives absurd numbers

/**
 * Every position, cash balance and balance-tracked account in US$ — the Market value
 * GOOGLEFINANCE already computed in Holdings (marketValues, one per position row), or
 * quantity × (Coinbase price or last known price) when that cell isn't a number yet. Pure.
 */
function holdingsValueRows(h, marketValues, opts) {
  opts = opts || {};
  const fetched = opts.fetched || {}, usdRate = Number(opts.usdRate) || 0;
  const rows = h.positions.map((p, i) => {
    const mv = marketValues ? Number(marketValues[i]) : NaN;
    const price = isFinite(mv) && mv > 0 ? mv / p.qty : (fetched[p.ticker] > 0 ? fetched[p.ticker] : p.lastPrice);
    const dc = opts.dayChange ? opts.dayChange[i] : '';
    // v1.1.134: crypto's day in Holdings is since 00:00 UTC (v1.1.185), not a session — Portfolio History keeps none for it, as before
    // (the daily summary values crypto at midnight by itself; a session change would count its move twice)
    const dayChange = !isCryptoPair(p.ticker) && typeof dc === 'number' && isFinite(dc) ? dc : '';
    if (opts.live && !opts.live[i]) {
      // v1.1.56: no live price this time — valued at the latest price the history has (not the snapshot's), and no
      // price recorded for today, so it can't make a move that didn't happen
      const prev = (opts.prevPrices || {})[p.account + '|' + p.ticker];
      const at = prev > 0 ? prev : price;
      return { account: p.account, ticker: p.ticker, qty: p.qty, price: '', value: p.qty * at, dayChange: dayChange, stale: true };
    }
    return { account: p.account, ticker: p.ticker, qty: p.qty, price: price, value: isFinite(mv) && mv > 0 ? mv : p.qty * price, dayChange: dayChange };
  });
  h.cash.forEach(c => rows.push({ account: c.account, ticker: 'CASH', qty: '', price: '', value: c.amount }));
  h.valuations.forEach(v => rows.push({ account: v.account, ticker: '', qty: v.units || '', price: '',
    value: v.currency === 'DOP' ? (usdRate > 0 ? v.value / usdRate : 0) : v.value }));
  return rows;
}

/**
 * v1.1.81: a later run of the same day keeps each stock's market data from the first run. Reported: a run after the close of
 * the 5th replaced the 6 AM snapshot, the 6 AM snapshot of the 6th then had the same prices — which reads as "no session"
 * (investmentsDailyBrief) — and the email counted the stocks as 0 on a day they fell. Quantities, cash, balances and crypto
 * (no sessions) follow the last run. The new row stands when the first had no price, or a split came between the runs
 * (the old price × the new shares would multiply the value). Pure.
 */
function keepFirstMarketData(valueRows, earlierRows) {
  const first = {};
  earlierRows.forEach(r => { first[r[1] + '|' + r[2]] = r; });
  return valueRows.map(r => {
    const e = first[r.account + '|' + r.ticker];
    const price = e ? invNumber(e[4]) : 0;
    if (!(price > 0) || !r.ticker || isCryptoPair(r.ticker)) return r;
    const now = Number(r.price);
    if (now > 0) {
      const moved = now / price - 1;
      if (Math.abs(moved) > PRICE_SANITY || splitRatioFromChange(moved) !== null) return r;
    } else if (Number(r.qty) !== invNumber(e[3])) {
      return r;
    }
    return Object.assign({}, r, { price: price, value: Number(r.qty) * price, dayChange: e[6] });
  });
}

/**
 * v1.1.202: the RD$ per US$ each of the last snapshots valued the balances in pesos at. Portfolio History is in dollars, so without it the daily
 * email could not tell the rate from the market: sent twice in a day, the same day of the market showed −US$84 and then −US$143.
 */
const SNAPSHOT_RATES_PROPERTY = 'SNAPSHOT_RATES';   // { yyyy-mm-dd: rate }
const SNAPSHOT_RATES_DAYS = 7;
function readSnapshotRates() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(SNAPSHOT_RATES_PROPERTY) || '{}') || {}; } catch (error) { return {}; }
}
function rememberSnapshotRate(dayKey, rate) {
  if (!(rate > 0)) return;
  try {
    const all = readSnapshotRates(), kept = {};
    all[dayKey] = rate;
    Object.keys(all).sort().slice(-SNAPSHOT_RATES_DAYS).forEach(d => { kept[d] = all[d]; });
    PropertiesService.getScriptProperties().setProperty(SNAPSHOT_RATES_PROPERTY, JSON.stringify(kept));
  } catch (error) { Logger.log('The rate of the snapshot was not kept: ' + error); }
}

/** Writes today's rows (a later run of the same day replaces them, see keepFirstMarketData) and a TOTAL row. */
function recordPortfolioHistory(valueRows, todayKey) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(HISTORY_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(HISTORY_SHEET);
    sheet.getRange(1, 1, 1, HISTORY_HEADERS.length).setValues([HISTORY_HEADERS]);
  }
  const last = sheet.getLastRow();
  sheet.getRange(1, 1, 1, HISTORY_HEADERS.length).setValues([HISTORY_HEADERS]);   // v1.1.56: a history from before has 6 columns
  const stored = last > 1 ? sheet.getRange(2, 1, last - 1, HISTORY_HEADERS.length).getValues().filter(r => r[0]) : [];
  const kept = stored.filter(r => normalizeDateForCompare(r[0]) !== todayKey);
  const rowsToday = keepFirstMarketData(valueRows, stored.filter(r => normalizeDateForCompare(r[0]) === todayKey));
  const parts = todayKey.split('-').map(Number);
  const day = new Date(parts[0], parts[1] - 1, parts[2], 12);
  const total = rowsToday.reduce((s, r) => s + (Number(r.value) || 0), 0);
  const today = rowsToday.map(r => [day, r.account, r.ticker, r.qty, r.price === '' ? '' : +Number(r.price).toPrecision(10), +Number(r.value).toFixed(2),
    r.dayChange === '' || r.dayChange === undefined ? '' : +Number(r.dayChange).toPrecision(6)])
    .concat([[day, HISTORY_TOTAL, '', '', '', +total.toFixed(2), '']]);
  replaceRows(sheet, today.concat(kept), HISTORY_HEADERS.length);   // v1.1.187
  sortSheetByDateDesc(sheet, 1);
  return { rows: today.length, total: total };
}

function readHistory(names) {   // v1.1.187: names (accountNames), each account by its one name
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HISTORY_SHEET);
  return sheet ? sameAccountNames(sheet.getDataRange().getValues(), 1, names || {}) : [HISTORY_HEADERS];
}

/**
 * Newton's method on Σ cf_i / (1+r)^(t_i/365) = 0. Flows: [{ day: 'yyyy-MM-dd', amount }]
 * (money in = negative). Returns the annual rate, or null when it doesn't converge.
 */
function xirr(flows) {
  if (flows.length < 2 || !flows.some(f => f.amount < 0) || !flows.some(f => f.amount > 0)) return null;
  const t0 = flows[0].day;
  const years = flows.map(f => daysBetween(t0, f.day) / 365);
  let r = 0.1;
  for (let k = 0; k < 100; k++) {
    let f = 0, df = 0;
    flows.forEach((c, i) => { const d = Math.pow(1 + r, years[i]); f += c.amount / d; df -= years[i] * c.amount / (d * (1 + r)); });
    if (Math.abs(df) < 1e-12) return null;
    const next = r - f / df;
    if (!isFinite(next) || next <= -0.9999) return null;
    if (Math.abs(next - r) < 1e-9) return next;
    r = next;
  }
  return null;
}

/**
 * Return since each account started being tracked — its latest Snapshot, first Valuation,
 * or first movement — and for all accounts together. Period return: Modified Dietz
 * (deposits weighted by how long they were invested). Annualized (XIRR) only after
 * ANNUALIZE_MIN_DAYS. DOP flows and values are converted at opts.usdRate; v1.1.193: with opts.rates (investmentYears'), at each
 * date's, so the return is the one in US$ and the same "By year" gives. Pure.
 */
function computeReturns(ledgerValues, currentValues, opts) {
  opts = opts || {};
  const usdRate = Number(opts.usdRate) || 0, today = opts.today, rateOn = rateByDate(opts.rates, usdRate, today);
  const toUsd = (amount, cur, key) => {
    if (String(cur || 'USD').toUpperCase() !== 'DOP') return amount;
    const rate = rateOn(key);
    return rate > 0 ? amount / rate : 0;
  };
  const rows = ledgerValues.slice(1).filter(r => r[LG.DATE] && String(r[LG.ACCOUNT]).trim())
    .map(r => ({ r: r, key: normalizeDateForCompare(r[LG.DATE]), account: String(r[LG.ACCOUNT]).trim() }))
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const accounts = {};
  Object.keys(currentValues).forEach(a => { accounts[a] = { account: a, start: null, startValue: 0, flows: [] }; });
  const snapDay = {};
  rows.filter(x => x.r[LG.TYPE] === 'Snapshot').forEach(x => { if (!snapDay[x.account] || x.key > snapDay[x.account]) snapDay[x.account] = x.key; });
  Object.keys(accounts).forEach(a => {
    const acc = accounts[a];
    const mine = rows.filter(x => x.account === a);
    if (snapDay[a]) {
      // v1.1.39: from the EARLIEST of its first Snapshot and its first balance (e.g. the broker's value on January 1)
      // — it used to start at the latest snapshot, so a portfolio snapshotted in September was "tracked since" September
      const firstSnap = mine.find(x => x.r[LG.TYPE] === 'Snapshot');
      const firstVal = mine.find(x => x.r[LG.TYPE] === 'Valuation');
      if (firstVal && firstVal.key < firstSnap.key) {
        acc.start = firstVal.key;
        acc.startValue = toUsd(invNumber(firstVal.r[LG.AMOUNT]) || invNumber(firstVal.r[LG.QTY]) * invNumber(firstVal.r[LG.PRICE]),
          firstVal.r[LG.CURRENCY], firstVal.key);
      } else {
        acc.start = firstSnap.key;
        mine.filter(x => x.r[LG.TYPE] === 'Snapshot' && x.key === firstSnap.key).forEach(x => {
          const t = String(x.r[LG.TICKER]).toUpperCase().trim();
          acc.startValue += t === 'CASH' ? invNumber(x.r[LG.AMOUNT]) : invNumber(x.r[LG.QTY]) * invNumber(x.r[LG.PRICE]);
        });
      }
    } else {
      const firstVal = mine.find(x => x.r[LG.TYPE] === 'Valuation');
      if (firstVal && !mine.some(x => x.r[LG.TYPE] === 'Deposit' && x.key < firstVal.key)) {
        acc.start = firstVal.key;
        const v = invNumber(firstVal.r[LG.AMOUNT]) || invNumber(firstVal.r[LG.QTY]) * invNumber(firstVal.r[LG.PRICE]);
        acc.startValue = toUsd(v, firstVal.r[LG.CURRENCY], firstVal.key);
      } else if (mine.length) {
        acc.start = mine[0].key;                         // starts from zero; its first deposit is a flow
        acc.startValue = 0;
      }
    }
    if (!acc.start) return;
    mine.forEach(x => {
      const type = x.r[LG.TYPE];
      if (type !== 'Deposit' && type !== 'Withdrawal') return;
      if (acc.startValue > 0 ? x.key <= acc.start : x.key < acc.start) return;
      const amount = toUsd(invNumber(x.r[LG.AMOUNT]), x.r[LG.CURRENCY], x.key);
      acc.flows.push({ day: x.key, amount: type === 'Deposit' ? amount : -amount });
    });
  });
  const measure = (start, startValue, flows, value) => {
    if (!start || !today) return null;
    const T = Math.max(daysBetween(start, today), 0);
    const net = flows.reduce((s, f) => s + f.amount, 0);
    const weighted = flows.reduce((s, f) => s + f.amount * (T > 0 ? (T - daysBetween(start, f.day)) / T : 1), 0);
    const gain = value - startValue - net;
    const base = startValue + weighted;
    const annual = T >= ANNUALIZE_MIN_DAYS
      ? xirr([{ day: start, amount: -startValue }].concat(flows.map(f => ({ day: f.day, amount: -f.amount })))
        .concat([{ day: today, amount: value }]).filter(f => f.amount !== 0)) : null;
    return { start: start, days: T, startValue: startValue, netDeposits: net, value: value, gain: gain,
      periodReturn: base > 0 ? gain / base : null, annualized: annual };
  };
  const list = Object.keys(accounts).map(a => {
    const acc = accounts[a];
    const m = Object.assign({ account: a }, measure(acc.start, acc.startValue, acc.flows, currentValues[a]) || {});
    if (m.start) {
      // v1.1.40: money spent on purchases since the start (net of sales and dividends) had to come from somewhere —
      // deposits, or cash already in the account. Far more bought than deposited usually means deposits are missing,
      // and every missing deposit shows up as gain (reported: HAPI's 2026 gain included purchases' funding).
      let bought = 0;
      rows.filter(x => x.account === a && x.key > m.start).forEach(x => {
        const type = x.r[LG.TYPE], amt = toUsd(invNumber(x.r[LG.AMOUNT]), x.r[LG.CURRENCY], x.key), fee = toUsd(invNumber(x.r[LG.FEE]), x.r[LG.CURRENCY], x.key);
        if (type === 'Buy') bought += amt + fee;
        else if (type === 'Sell') bought -= amt - fee;
        else if (type === 'Dividend') bought -= amt;
      });
      m.netBought = bought;
      // v1.1.44: a sale made on the start day is already inside the start value as cash (e.g. a sale on Dec 31 that
      // settles in January) — its proceeds fund purchases without any deposit
      m.startCash = rows.filter(x => x.account === a && x.key === m.start && x.r[LG.TYPE] === 'Sell')
        .reduce((t, x) => t + toUsd(invNumber(x.r[LG.AMOUNT]) - invNumber(x.r[LG.FEE]), x.r[LG.CURRENCY], x.key), 0);
      const gap = bought - m.netDeposits - m.startCash;
      m.unfunded = gap > Math.max(50, bought * 0.05) ? gap : 0;
    }
    return m;
  }).filter(x => x.start);
  // all accounts together: accounts that start later enter as a flow on their start day
  const started = list.map(x => x.start).sort();
  const start = started[0] || null;
  const flows = [];
  let startValue = 0, value = 0;
  list.forEach(x => {
    value += x.value;
    if (x.start === start) startValue += x.startValue;
    else if (x.startValue) flows.push({ day: x.start, amount: x.startValue });
    accounts[x.account].flows.forEach(f => flows.push(f));
  });
  flows.sort((a, b) => a.day < b.day ? -1 : 1);
  const total = start ? measure(start, startValue, flows, value) : null;
  if (total) {
    // v1.1.34: the return counts later-starting accounts as flows, but the row must read right — "Start value" is every
    // account's start value and "Net deposits" only real deposits (it showed accounts' start values as deposits)
    total.startValue = list.reduce((s, x) => s + x.startValue, 0);
    total.netDeposits = list.reduce((s, x) => s + x.netDeposits, 0);
  }
  return { accounts: list, total: total };
}

/**
 * v1.1.178 (asked: what happens to Holdings in 2027): the cards count the running year, so on January 1 the year before was
 * nowhere on the sheet. One row per year, newest first, and one per account: dividends, fees and realized P/L as the cards count them
 * (computeHoldings), deposits less withdrawals, and the year's return, measured as Performance's (computeReturns) between
 * two turns of the year. An account's value at a turn: one kept by its balance, its last Valuation up to then (a December
 * statement that comes in January corrects it); one with positions, Portfolio History's day closest to January 1, or a
 * Valuation typed for those days. An account first tracked during the year counts from that day. A value missing → no
 * return (and `missing` says whose), never a guess. currentValues: { account: US$ } today. Pure.
 * v1.1.193: opts.rates, { year: the US$ rate when it starts } — pesos are taken at each date's rate, so an ended year no longer
 * moves with today's. opts.only: that year alone, even one in which nothing moved. Each account also says the day of its end value
 * (`asOf`) and whether it goes by its balance (`balance`).
 */
const YEAR_TURN_FROM = '-12-25', YEAR_TURN_TO = '-01-03', YEAR_TURN_BALANCE_DAYS = 62;
/** The US$ rates of a year: `start`, `end` (the running one's: today's) and `on(day)`, on the line between both. Pure. */
function yearRates(year, rates, usdRate, today) {
  const running = year === Number(today.slice(0, 4)), later = running ? [] : Object.keys(rates || {}).map(Number).filter(y => y > year && rates[y]);
  const end = later.length ? rates[Math.min.apply(null, later)] : usdRate, start = (rates || {})[year] || end;   // the first one known after it
  const first = year + '-01-01', length = Math.max(daysBetween(first, running ? today : year + '-12-31'), 1);
  return { start: start, end: end, on: key => start + (end - start) * Math.min(Math.max(daysBetween(first, key) / length, 0), 1) };
}
/** v1.1.193: day → its US$ rate, from the rates each year started with (`rates`; none known: today's for every day). Pure. */
function rateByDate(rates, usdRate, today) {
  const years = {};
  return key => {
    const y = String(key).slice(0, 4);
    return (years[y] = years[y] || yearRates(Number(y), rates, usdRate, today)).on(key);
  };
}
/**
 * v1.1.193: the ledger as a year that ended knew it: a Snapshot made later is the new base of its account, so a position sold out before
 * it had no known cost any more and its realized P/L left the year. An account with no other Snapshot keeps it. Pure.
 */
function withoutLaterSnapshots(ledgerValues, year) {
  const last = year + '-12-31', isSnapshot = r => r[LG.TYPE] === 'Snapshot' && r[LG.DATE], account = r => String(r[LG.ACCOUNT]).trim();
  const own = new Set(ledgerValues.slice(1).filter(r => isSnapshot(r) && normalizeDateForCompare(r[LG.DATE]) <= last).map(account));
  return ledgerValues.filter((r, i) => !i || !isSnapshot(r) || normalizeDateForCompare(r[LG.DATE]) <= last || !own.has(account(r)));
}
function investmentYears(ledgerValues, historyValues, currentValues, opts) {
  const usdRate = Number(opts.usdRate) || 0, today = opts.today, thisYear = Number(today.slice(0, 4));
  const isSavings = new Set((opts.savings || []).map(a => String(a).trim().toLowerCase()));
  const toUsd = (amount, cur, rate) => String(cur || 'USD').toUpperCase() === 'DOP' ? (rate > 0 ? amount / rate : 0) : amount;
  const ratesOf = year => yearRates(year, opts.rates, usdRate, today);
  const MOVES = ['Deposit', 'Withdrawal', 'Dividend', 'Fee', 'Buy', 'Sell'];
  const rows = ledgerValues.slice(1).filter(r => r[LG.DATE] && String(r[LG.ACCOUNT]).trim())
    .map(r => ({ r: r, type: r[LG.TYPE], key: normalizeDateForCompare(r[LG.DATE]), account: String(r[LG.ACCOUNT]).trim() }))
    .filter(x => !isSavings.has(x.account.toLowerCase()) && (MOVES.indexOf(x.type) !== -1 || x.type === 'Snapshot' || x.type === 'Valuation'))
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const accounts = {};
  rows.forEach(x => {
    const a = accounts[x.account] = accounts[x.account] || { rows: [], first: x.key, tracked: '', positions: false };
    a.rows.push(x);
    if (x.type === 'Snapshot' || x.type === 'Valuation') a.tracked = a.tracked || x.key;
    if (['Snapshot', 'Buy', 'Sell'].indexOf(x.type) !== -1) a.positions = true;
  });
  // v1.1.193: a broker with money in it and nothing bought yet has no balance typed: Portfolio History has its cash
  Object.keys(accounts).forEach(n => { if (!accounts[n].rows.some(x => x.type === 'Valuation')) accounts[n].positions = true; });
  // Portfolio History's days around each January 1, and each account's value on them
  const history = {};
  historyValues.slice(1).forEach(r => {
    if (!r[0] || r[1] === HISTORY_TOTAL) return;
    const key = normalizeDateForCompare(r[0]), md = key.slice(4);
    if (md < YEAR_TURN_FROM && md > YEAR_TURN_TO) return;
    const day = history[key] = history[key] || {}, a = String(r[1]).trim();
    day[a] = (day[a] || 0) + invNumber(r[5]);
  });
  const rowValue = (x, rate) => toUsd(invNumber(x.r[LG.AMOUNT]) || invNumber(x.r[LG.QTY]) * invNumber(x.r[LG.PRICE]), x.r[LG.CURRENCY], rate);
  // an account's value when `year` starts: { isNew } not tracked before that turn; { day, value }; null when it isn't known
  const atTurn = (name, year, rate) => {
    const a = accounts[name], from = (year - 1) + YEAR_TURN_FROM, to = year + YEAR_TURN_TO, jan1 = year + '-01-01';
    if ((a.tracked || a.first) >= from) return { isNew: true };
    const balances = a.rows.filter(x => x.type === 'Valuation' && x.key <= to);
    const last = balances[balances.length - 1];
    if (!a.positions) return last && daysBetween(last.key, jan1) <= YEAR_TURN_BALANCE_DAYS ? { day: last.key, value: rowValue(last, rate) } : null;
    const days = Object.keys(history).filter(k => k >= from && k <= to)
      .sort((x, y) => Math.abs(daysBetween(x, jan1)) - Math.abs(daysBetween(y, jan1)) || (x < y ? -1 : 1));
    if (days.length) return { day: days[0], value: history[days[0]][name] || 0 };
    return last && last.key >= from ? { day: last.key, value: rowValue(last, rate) } : null;
  };
  // v1.1.193: a movement in pesos, in US$ at its day's rate
  const inUsd = (x, rates) => {
    if (String(x.r[LG.CURRENCY] || 'USD').toUpperCase() !== 'DOP') return x.r;
    const r = x.r.slice();
    r[LG.AMOUNT] = x.type === 'Valuation' ? rowValue(x, rates.on(x.key)) : toUsd(invNumber(r[LG.AMOUNT]), 'DOP', rates.on(x.key));
    r[LG.CURRENCY] = 'USD';
    return r;
  };
  const returnsOf = year => {
    const ledger = [ledgerValues[0]], values = {}, missing = [], closes = {}, rates = ratesOf(year);
    let end = year === thisYear ? today : '';
    Object.keys(accounts).forEach(name => {
      const a = accounts[name], start = atTurn(name, year, rates.start);
      if ((a.tracked || a.first) > (year === thisYear ? today : year + '-12-24')) return;   // not yet: it is the next year's
      const close = year === thisYear ? { day: today, value: Number(currentValues[name]) || 0 } : atTurn(name, year + 1, rates.end);
      if (!start || !close) { missing.push(name); return; }
      if (!start.isNew && start.value > 0) {
        const r = ledgerValues[0].map(() => '');
        r[LG.DATE] = start.day; r[LG.ACCOUNT] = name; r[LG.TYPE] = 'Valuation'; r[LG.AMOUNT] = start.value; r[LG.CURRENCY] = 'USD';
        ledger.push(r);
      }
      a.rows.forEach(x => { if ((start.isNew || x.key > start.day) && x.key <= close.day) ledger.push(inUsd(x, rates)); });
      values[name] = close.value; closes[name] = close.day;
      if (close.day > end) end = close.day;
    });
    const back = computeReturns(ledger, values, { usdRate: usdRate, today: end });
    return { missing: missing, accounts: back.accounts, total: missing.length ? null : back.total, to: end, closes: closes };
  };
  const accountOf = r => String(r[LG.ACCOUNT]).trim();
  // the figures as the cards count them, of every account or of one (with its splits)
  const figures = (year, name, ledger) => {
    const rates = ratesOf(year);
    const t = computeHoldings(name ? ledger.filter((r, i) => !i || accountOf(r) === name) : ledger,
      { usdRate: usdRate, year: year, savings: opts.savings }).totals;
    const moved = rows.filter(x => Number(x.key.slice(0, 4)) === year && (!name || x.account === name) && (x.type === 'Deposit' || x.type === 'Withdrawal'));
    return { dividends: t.dividendsYtd, fees: t.feesYtd, realized: t.realizedYtd, sales: t.salesYtd, salesNoCost: t.salesBeforeSnapshotYtd,
      moves: moved.length, netDeposits: moved.reduce((s, x) => s + (x.type === 'Deposit' ? 1 : -1) * toUsd(invNumber(x.r[LG.AMOUNT]), x.r[LG.CURRENCY], rates.on(x.key)), 0) };
  };
  // with a return, the deposits it counted: start + deposits + gain = end (one inside the start value isn't a deposit again)
  const withReturn = (f, x, to) => Object.assign(f, { startValue: null, endValue: null, gain: null, periodReturn: null },
    x ? { startValue: x.startValue, endValue: x.value, gain: x.gain, periodReturn: x.periodReturn, netDeposits: x.netDeposits, from: x.start, to: to } : {});
  const years = opts.only ? [opts.only] : rows.filter(x => MOVES.indexOf(x.type) !== -1 && x.key <= today).map(x => Number(x.key.slice(0, 4))).concat([thisYear])
    .filter((y, i, all) => all.indexOf(y) === i).sort((a, b) => b - a);
  return years.map(year => {
    const back = returnsOf(year), ledger = year === thisYear ? ledgerValues : withoutLaterSnapshots(ledgerValues, year);
    const list = Object.keys(accounts).map(name => {
      const x = back.accounts.filter(r => r.account === name)[0], f = figures(year, name, ledger);
      const shown = x || back.missing.indexOf(name) !== -1 || f.dividends || f.fees || f.sales || f.salesNoCost || f.moves;
      return shown ? Object.assign({ account: name, balance: !accounts[name].positions, asOf: back.closes[name] || '' }, withReturn(f, x, back.to)) : null;
    }).filter(x => x).sort((a, b) => (b.endValue || 0) - (a.endValue || 0));
    return Object.assign({ year: year, running: year === thisYear, missing: back.missing, accounts: list }, withReturn(figures(year, '', ledger), back.total, back.to));
  // reported: a 2025 with a few cents of fees, every other cell empty — a past year needs a figure that says something
  }).filter(y => y.running || opts.only || y.periodReturn !== null || y.dividends || y.sales || Math.round(y.netDeposits));
}

/**
 * v1.1.178: "By year" across the positions' width (B:P): a row per year and, under it, one per account. No column under the
 * folded F:H: the net deposits go across E:I. → its last row.
 */
function writeYearsBlock(sheet, row, years, HL) {
  const T = DASH_THEME, border = SpreadsheetApp.BorderStyle, c1 = HC.ticker, width = HC.source - HC.ticker + 1;
  const lines = [];
  (years || []).forEach(y => {
    lines.push({ name: y.year + (y.running ? ' to date' : y.status ? '  ·  ' + y.status : ''), x: y, year: y.year, total: true, missing: y.missing });
    y.accounts.forEach(a => lines.push({ name: a.account, x: a, year: y.year, missing: y.missing.indexOf(a.account) !== -1 ? [a.account] : [] }));
  });
  if (!lines.length) return row;
  const n = lines.length, first = row + 2, last = first + n - 1;
  ensureRowCapacity(sheet, last + 12);
  const all = sheet.getRange(row, c1, n + 2, width);
  all.setFontFamily('Roboto').setFontSize(9).setVerticalAlignment('middle').setHorizontalAlignment('right');
  sheet.getRange(row, c1, 1, width).setBackground(T.panel).setBorder(null, null, true, null, null, null, T.line, border.SOLID);
  sheet.getRange(row, c1, 1, 4).merge().setValue('🗓️  By year').setFontWeight('bold').setFontSize(11).setFontColor(HOLDINGS_TEAL).setHorizontalAlignment('left');
  sheet.getRange(row, HC.pl, 1, 4).merge().setValue('US$  ·  gain and return with deposits left out').setFontSize(8).setFontColor(T.muted);
  if (!HL.wide) sheet.setRowHeight(row, 28);   // wide: it shares its row with the right panel
  const cells = (name, x) => {
    const out = new Array(width).fill(''), put = (c, v) => { out[c - c1] = v; };
    put(HC.ticker, name); put(HC.weightBar, x.start); put(HC.weight, x.deposits); put(HC.price, x.dividends); put(HC.value, x.realized);
    put(HC.day, x.fees); put(HC.pl, x.end); put(HC.plPct, x.gain); put(HC.source, x.back);
    return out;
  };
  const known = v => v === null || v === undefined ? '—' : v;
  const pct = v => (v >= 0 ? '▲ ' : '▼ ') + Math.abs(v * 100).toFixed(1) + '%';
  const table = [cells('Year  ·  account', { start: 'Start', deposits: 'Net deposits', dividends: 'Dividends', realized: 'Realized P/L', fees: 'Fees', end: 'End',
    gain: 'Gain', back: 'Return' })].concat(lines.map(l => cells(l.name, { start: known(l.x.startValue), deposits: l.x.netDeposits, dividends: l.x.dividends,
    realized: l.x.sales ? l.x.realized : '—', fees: l.x.fees, end: known(l.x.endValue), gain: known(l.x.gain), back: known(l.x.periodReturn) === '—' ? '—' : pct(l.x.periodReturn) })));
  [[HC.ticker, 2], [HC.weight, 5], [HC.plPct, 2]].forEach(([c, w]) => sheet.getRange(row + 1, c, n + 1, w).mergeAcross());
  sheet.getRange(row + 1, c1, n + 1, width).setValues(table)
    .setBackgrounds([new Array(width).fill(T.soft)].concat(lines.map((l, i) => new Array(width).fill(l.total ? '#E3EEF0' : i % 2 ? T.stripe : '#FFFFFF'))));
  sheet.getRange(row + 1, c1, 1, width).setFontWeight('bold').setFontSize(8).setFontColor(T.muted).setBorder(null, null, true, null, null, null, T.line, border.SOLID);
  sheet.getRange(row + 1, c1, n + 1, 1).setHorizontalAlignment('left');
  const column = c => sheet.getRange(first, c, n, 1), usd0 = '"US$"#,##0;"−US$"#,##0', signed = '"▲ US$"#,##0;"▼ US$"#,##0;"US$"0';
  [HC.weightBar, HC.weight, HC.price, HC.pl].forEach(c => column(c).setNumberFormat(usd0));
  column(HC.day).setNumberFormat('"US$"#,##0.00');
  [HC.value, HC.plPct].forEach(c => column(c).setNumberFormat(signed));
  lines.forEach((l, i) => { if (l.total) sheet.getRange(first + i, c1, 1, width).setFontWeight('bold').setBorder(true, null, null, null, null, null, HOLDINGS_TEAL, border.SOLID); });
  column(HC.value).setNotes(lines.map(l => [l.x.salesNoCost ? l.x.salesNoCost + ' sale' + (l.x.salesNoCost === 1 ? '' : 's') + ' with no known cost, not counted.' : '']));
  column(HC.source).setNotes(lines.map(l => [l.x.periodReturn !== null ? 'From ' + l.x.from + ' to ' + l.x.to + '.' + (l.x.kept === undefined ? '' : ' Kept in Investment Years.')
    : l.x.kept ? l.x.kept + '.'
    : l.missing.length ? 'No value near the start or the end of ' + l.year + ': ' + l.missing.join(', ') + '.' : 'Not tracked yet that year.']));
  const rule = () => newRuleFor(sheet), money = [column(HC.value), column(HC.plPct)], back = [column(HC.source)];
  sheet.setConditionalFormatRules(sheet.getConditionalFormatRules().concat([
    rule().whenTextContains('▲').setFontColor(T.good).setRanges(back).build(), rule().whenTextContains('▼').setFontColor(T.bad).setRanges(back).build(),
    rule().whenNumberGreaterThan(0).setFontColor(T.good).setRanges(money).build(), rule().whenNumberLessThan(0).setFontColor(T.bad).setRanges(money).build()]));
  return last;
}

/** v1.1.81: n when a change looks like an n-for-1 split (1/n for a 1-for-n reverse split), else null. Pure. */
function splitRatioFromChange(change) {
  const x = 1 + Number(change);
  if (change === '' || change === null || !isFinite(x) || x <= 0) return null;
  if (x < 1) {
    const n = Math.round(1 / x);
    return n >= 2 && n <= SPLIT_MAX_RATIO && Math.abs(x * n - 1) <= SPLIT_TOLERANCE ? n : null;
  }
  const n = Math.round(x);
  return n >= 2 && n <= SPLIT_MAX_RATIO && Math.abs(x / n - 1) <= SPLIT_TOLERANCE ? 1 / n : null;
}

/** v1.1.81: "3-for-1" / "1-for-10 reverse" — a split ratio (new shares per old share) in words. */
function splitRatioLabel(ratio) {
  return ratio >= 1 ? +ratio.toFixed(4) + '-for-1' : '1-for-' + +(1 / ratio).toFixed(4) + ' reverse';
}

/** v1.1.81: the ledger's Split rows by "account|TICKER": [{ day, ratio }]. Pure. */
function ledgerSplits(ledgerValues) {
  const out = {};
  ledgerValues.slice(1).forEach(r => {
    if (!r[LG.DATE] || r[LG.TYPE] !== 'Split' || !(invNumber(r[LG.QTY]) > 0)) return;
    const k = String(r[LG.ACCOUNT]).trim() + '|' + String(r[LG.TICKER] || '').toUpperCase().trim();
    (out[k] = out[k] || []).push({ day: normalizeDateForCompare(r[LG.DATE]), ratio: invNumber(r[LG.QTY]) });
  });
  return out;
}

/** v1.1.81: the product of the splits dated within SPLIT_LEDGER_WINDOW_DAYS of `day`, or null when there are none. Pure. */
function splitRatioNear(splits, day) {
  const near = (splits || []).filter(s => Math.abs(daysBetween(s.day, day)) <= SPLIT_LEDGER_WINDOW_DAYS);
  return near.length ? near.reduce((p, s) => p * s.ratio, 1) : null;
}

/**
 * v1.1.81: a stock's day change on the day of its split. GOOGLEFINANCE's "changepct" compares the first split price with
 * the close before the split (SOXX's 3-for-1: −67.71% for a −3.1% day). With a Split row near that day the change is
 * put back in the new shares ((1 + change) × ratio − 1); without one, a change like 1/n is a possible split: not a
 * real move, so it counts nowhere until the Split row says so. Returns { change } or { possible: ratio }. Pure.
 */
function splitDayChange(change, splitRatio) {
  if (splitRatio && splitRatio !== 1) {
    const adjusted = (1 + change) * splitRatio - 1;
    if (Math.abs(adjusted) < Math.abs(change) && Math.abs(adjusted) <= 0.25) return { change: adjusted };
    return { change: change };
  }
  const possible = splitRatioFromChange(change);
  return possible ? { possible: possible } : { change: change };
}

/**
 * What the daily email shows: today's total vs the previous recorded day, the gain in
 * between without deposits, and the positions whose price moved most. Pure.
 */
function investmentsDailyBrief(historyValues, ledgerValues, opts) {
  opts = opts || {};
  const usdRate = Number(opts.usdRate) || 0;
  const rows = historyValues.slice(1).filter(r => r[0]).map(r => ({ day: normalizeDateForCompare(r[0]), account: r[1],
    ticker: String(r[2] || ''), qty: invNumber(r[3]), price: invNumber(r[4]), value: invNumber(r[5]),
    dayChange: r[6] === '' || r[6] === null || r[6] === undefined ? null : Number(r[6]) }));
  const days = rows.filter(r => r.account === HISTORY_TOTAL).map(r => r.day).sort();
  if (!days.length) return null;
  // v1.1.74: only the change of one day — the snapshot of the day before, or none. After a day without an update the
  // change spanned every day since, under the same label.
  const today = days[days.length - 1];
  const prev = days.length > 1 && daysBetween(days[days.length - 2], today) === 1 ? days[days.length - 2] : null;
  const totalOn = d => rows.filter(r => r.day === d && r.account === HISTORY_TOTAL).reduce((s, r) => s + r.value, 0);
  const brief = { day: today, total: totalOn(today), totalDop: usdRate > 0 ? totalOn(today) * usdRate : null, prevDay: prev,
    missingDay: days.length > 1 && !prev ? addDaysKey(today, -1) : null,
    change: null, changePct: null, deposits: 0, movers: [], added: [], returns: opts.returns || null,
    // v1.1.56: positions that had no live price at the update (recorded without a price)
    stale: rows.filter(r => r.day === today && r.account !== HISTORY_TOTAL && r.ticker && r.ticker !== 'CASH' && !(r.price > 0) && r.value > 0).length };
  // v1.1.81: splits — a Split row puts the split day's change back in the new shares; a change like 1/n without one is
  // a possible split, left out of the change and the moves and named in the email
  const splits = ledgerSplits(ledgerValues);
  const splitNear = r => isCryptoPair(r.ticker) ? null : splitRatioNear(splits[r.account + '|' + r.ticker], today);
  brief.possibleSplits = [];
  rows.filter(r => r.day === today && r.dayChange !== null && isFinite(r.dayChange) && !isCryptoPair(r.ticker)).forEach(r => {
    const s = splitDayChange(r.dayChange, splitNear(r));
    if (s.possible) { brief.possibleSplits.push({ account: r.account, ticker: r.ticker, ratio: s.possible, change: r.dayChange }); r.dayChange = null; r.possibleSplit = true; }
    else r.dayChange = s.change;
  });
  // v1.1.56: the market's own change of the last session — so a Monday shows Friday's moves instead of nothing.
  // v1.1.81: only positions with a price this time (SOXX, held at its last known price after its split, was listed at −67.71%)
  const session = rows.filter(r => r.day === today && r.dayChange !== null && isFinite(r.dayChange) && r.price > 0)
    .map(r => ({ ticker: r.ticker, account: r.account, change: r.dayChange, session: true }));
  if (prev) {
    // v1.1.37: compared account by account. An account added to the tracker since the previous day (a fund's first
    // balance, say) isn't gain — comparing totals counted it as one (+US$17,104 on the day two accounts were added).
    // v1.1.74: what the market moved in what was held, position by position — not this snapshot's value minus the
    // previous one's minus deposits. Reported: a run during market hours replaced the snapshot of the day (the close
    // of the day before) with midday prices, and a clear gain for the stocks came out as a loss. A run during the day
    // also takes in that day's deposits and buys, so a deposit's date can't say which snapshot has it. Now:
    //  · a stock: quantity × (price − the close before its last session, price ÷ (1 + day change)); 0 when its price
    //    has not moved since the previous snapshot (no session in between: a weekend, a holiday);
    //  · crypto, or a stock without a day change: quantity × (price − the previous snapshot's price);
    //  · cash: 0 — money deposited or spent on a buy is not gain;
    //  · a balance without a ticker (a fund, a pension): its change, less that account's deposits, as before.
    // The quantity is the previous snapshot's: what was held at the start of the day (a position bought since adds 0).
    const accountsOn = d => {
      const m = {};
      rows.filter(r => r.day === d && r.account !== HISTORY_TOTAL).forEach(r => { m[r.account] = (m[r.account] || 0) + r.value; });
      return m;
    };
    const now = accountsOn(today), then = accountsOn(prev);
    const common = Object.keys(now).filter(a => a in then);
    brief.added = Object.keys(now).filter(a => !(a in then));
    const latest = {};
    rows.filter(r => r.day === today).forEach(r => { latest[r.account + '|' + r.ticker] = r; });
    const balanceAccounts = {};
    const prevPrice = {};   // v1.1.81: in today's shares — a split since the day before divides it
    let change = 0;
    rows.filter(r => r.day === prev && common.indexOf(r.account) !== -1).forEach(r => {
      if (!r.ticker) { balanceAccounts[r.account] = true; return; }
      const n = latest[r.account + '|' + r.ticker];
      // v1.1.81: the Split row reached Holdings between the two snapshots when the quantity grew by its ratio
      const f = n ? splitNear(r) : null;
      const split = f && r.qty > 0 && Math.abs(n.qty / (r.qty * f) - 1) < 1e-4 ? f : 1;
      const qty = r.qty * split, price = r.price / split;
      if (r.price > 0) prevPrice[r.account + '|' + r.ticker] = price;
      if (!n || !(n.price > 0) || n.possibleSplit) return;   // cash has no price; a possible split counts nowhere
      if (!isCryptoPair(r.ticker) && n.dayChange !== null && isFinite(n.dayChange)) {
        if (n.price !== price) change += qty * (n.price - n.price / (1 + n.dayChange));
      } else if (r.price > 0) {
        change += qty * (n.price - price);
      }
    });
    rows.filter(r => !r.ticker && r.account !== HISTORY_TOTAL && balanceAccounts[r.account] && (r.day === today || r.day === prev))
      .forEach(r => { change += r.day === today ? r.value : -r.value; });
    ledgerValues.slice(1).forEach(r => {
      if (!r[LG.DATE] || (r[LG.TYPE] !== 'Deposit' && r[LG.TYPE] !== 'Withdrawal')) return;
      if (common.indexOf(String(r[LG.ACCOUNT]).trim()) === -1) return;
      const k = normalizeDateForCompare(r[LG.DATE]);
      if (k <= prev || k > today) return;
      const cur = String(r[LG.CURRENCY] || 'USD').toUpperCase();
      const amount = cur === 'DOP' ? (usdRate > 0 ? invNumber(r[LG.AMOUNT]) / usdRate : 0) : invNumber(r[LG.AMOUNT]);
      const signed = r[LG.TYPE] === 'Deposit' ? amount : -amount;
      brief.deposits += signed;   // shown as "deposits left out"
      if (balanceAccounts[String(r[LG.ACCOUNT]).trim()]) change -= signed;
    });
    const after = common.reduce((t, a) => t + now[a], 0), before = after - change - brief.deposits;
    brief.change = change;
    brief.changePct = before > 0 ? change / before : null;
    brief.byRate = changeByRate(rows, balanceAccounts, ledgerValues, prev, today, opts.snapshotRates || {});
    const bySession = {};
    session.forEach(m => { bySession[m.account + '|' + m.ticker] = true; });
    const byPrice = rows.filter(r => r.day === today && r.price > 0 && prevPrice[r.account + '|' + r.ticker] > 0 && !bySession[r.account + '|' + r.ticker] && !r.possibleSplit)
      .map(r => ({ ticker: r.ticker, account: r.account, change: r.price / prevPrice[r.account + '|' + r.ticker] - 1 }));
    // v1.1.75: a stock's session is a move of this day only if its price moved since the snapshot before, as in the
    // change above. Reported: the email of Sunday the 25th ("23 → 24 Oct", a Saturday) listed Friday's session moves
    // of three stocks while the change counted only crypto.
    const moved = m => latest[m.account + '|' + m.ticker].price !== prevPrice[m.account + '|' + m.ticker];
    const inDay = session.filter(m => prevPrice[m.account + '|' + m.ticker] > 0 && moved(m));
    brief.stocksClosed = session.some(m => prevPrice[m.account + '|' + m.ticker] > 0) && !inDay.length;
    brief.movers = inDay.concat(byPrice).filter(m => Math.abs(m.change) >= 0.0005)
      .sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 3);
  } else {
    brief.movers = session.filter(m => Math.abs(m.change) >= 0.0005).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 3);
  }
  return brief;
}

/**
 * v1.1.202: how much of the day's change is only the dollar's rate: the balances in pesos of the day before, at the rate of each snapshot. A statement
 * that arrived in between is not in it. → { amount, from, to, accounts } or null without both rates. Pure.
 */
function changeByRate(rows, balanceAccounts, ledgerValues, prev, today, rates) {
  const from = Number(rates[prev]), to = Number(rates[today]), latest = {};
  if (!(from > 0) || !(to > 0)) return null;
  ledgerValues.slice(1).forEach(r => {   // the currency of an account's last balance is the one it is kept in (computeHoldings)
    if (!r[LG.DATE] || r[LG.TYPE] !== 'Valuation') return;
    const a = String(r[LG.ACCOUNT]).trim(), key = normalizeDateForCompare(r[LG.DATE]);
    if (!latest[a] || key >= latest[a].key) latest[a] = { key: key, pesos: String(r[LG.CURRENCY] || 'USD').toUpperCase() === 'DOP' };
  });
  const held = rows.filter(r => r.day === prev && !r.ticker && r.value > 0 && balanceAccounts[r.account] && latest[r.account] && latest[r.account].pesos);
  if (!held.length) return null;
  return { amount: held.reduce((t, r) => t + r.value * (from / to - 1), 0), from: from, to: to, accounts: held.map(r => r.account) };
}

/** What the monthly email shows for the month of opts.month: value change, deposits, gain, dividends, fees, allocation. Pure. */
function investmentsMonthlyBrief(historyValues, ledgerValues, opts) {
  opts = opts || {};
  const usdRate = Number(opts.usdRate) || 0;
  const monthKey = normalizeDateForCompare(opts.month).slice(0, 7);
  const rows = historyValues.slice(1).filter(r => r[0]).map(r => ({ day: normalizeDateForCompare(r[0]), account: r[1], value: invNumber(r[5]) }));
  const days = rows.filter(r => r.account === HISTORY_TOTAL).map(r => r.day).sort();
  const inMonth = days.filter(d => d.slice(0, 7) === monthKey);
  if (!inMonth.length) return null;
  const endDay = inMonth[inMonth.length - 1];
  const before = days.filter(d => d.slice(0, 7) < monthKey);
  const startDay = before.length ? before[before.length - 1] : inMonth[0];
  const valueOn = d => {
    const m = {};
    rows.filter(r => r.day === d && r.account !== HISTORY_TOTAL).forEach(r => { m[r.account] = (m[r.account] || 0) + r.value; });
    return m;
  };
  // v1.1.37: account by account — an account's start is its value when the month began, or, if it was added during
  // the month, its first recorded value (so adding an account is not counted as gain)
  const end = valueOn(endDay), start = valueOn(startDay), from = {}, added = [];
  const accounts = Object.keys(end).concat(Object.keys(start).filter(a => !(a in end)));
  accounts.forEach(a => {
    if (a in start) { from[a] = { day: startDay, value: start[a] }; return; }
    const first = inMonth.find(d => rows.some(r => r.day === d && r.account === a));
    from[a] = { day: first, value: valueOn(first)[a] || 0 };
    added.push(a);
  });
  const brief = { endDay: endDay, startDay: startDay, startValue: accounts.reduce((t, a) => t + from[a].value, 0),
    endValue: accounts.reduce((t, a) => t + (end[a] || 0), 0), deposits: 0, dividends: 0, fees: 0, allocation: [],
    added: added, returns: opts.returns || null, partial: !before.length };
  ledgerValues.slice(1).forEach(r => {
    if (!r[LG.DATE]) return;
    const k = normalizeDateForCompare(r[LG.DATE]);
    const cur = String(r[LG.CURRENCY] || 'USD').toUpperCase();
    const usd = v => cur === 'DOP' ? (usdRate > 0 ? v / usdRate : 0) : v;
    if (k.slice(0, 7) === monthKey) {
      if (r[LG.TYPE] === 'Dividend') brief.dividends += usd(invNumber(r[LG.AMOUNT]));
      if (r[LG.TYPE] === 'Fee') brief.fees += usd(invNumber(r[LG.AMOUNT]));
      if (r[LG.TYPE] === 'Buy' || r[LG.TYPE] === 'Sell') brief.fees += usd(invNumber(r[LG.FEE]));
    }
    const a = String(r[LG.ACCOUNT]).trim();
    if ((r[LG.TYPE] === 'Deposit' || r[LG.TYPE] === 'Withdrawal') && from[a] && k > from[a].day && k <= endDay) {
      brief.deposits += (r[LG.TYPE] === 'Deposit' ? 1 : -1) * usd(invNumber(r[LG.AMOUNT]));
    }
  });
  brief.gain = brief.endValue - brief.startValue - brief.deposits;
  brief.gainPct = brief.startValue > 0 ? brief.gain / brief.startValue : null;
  brief.allocation = Object.keys(end).map(a => ({ account: a, value: end[a], share: brief.endValue > 0 ? end[a] / brief.endValue : 0 }))
    .sort((x, y) => y.value - x.value);
  return brief;
}

/** The value over time, a line chart: `totals` ([day, US$]) in hidden U:V, the chart over `rows` rows from `row`, across c1–c2. */
function drawValueChart(sheet, chart) {
  const T = DASH_THEME, totals = chart.totals;
  ensureRowCapacity(sheet, totals.length + 1);
  sheet.getRange(1, HC.history, totals.length + 1, 2).setValues([['Date', 'Total (US$)']].concat(totals));
  sheet.getRange(2, HC.history, totals.length, 1).setNumberFormat('yyyy-mm-dd');
  sheet.getRange(2, HC.history + 1, totals.length, 1).setNumberFormat('"US$"#,##0');   // v1.1.134: the axis follows its data
  const axis = chartAxisWindow(totals.map(t => t[1]));
  let w = 0; for (let c = chart.c1; c <= chart.c2; c++) w += Number(sheet.getColumnWidth(c)) || 100;
  sheet.insertChart(sheet.newChart().setChartType(Charts.ChartType.LINE)
    .addRange(sheet.getRange(1, HC.history, totals.length + 1, 2)).setNumHeaders(1)
    .setHiddenDimensionStrategy(Charts.ChartHiddenDimensionStrategy.SHOW_BOTH)   // v1.1.114: its data is in hidden columns
    .setPosition(chart.row, chart.c1, 4, 2).setOption('legend', { position: 'none' })
    .setOption('colors', [T.accent]).setOption('backgroundColor', T.panel)
    // v1.1.134 (reported: a flat line from 0 to 30000, no US$): the axis from a little under the lowest day to a little
    // over the highest, in US$
    .setOption('vAxis', { format: '"US$"#,##0', viewWindow: { min: axis.min, max: axis.max }, gridlines: { color: T.page, count: 5 },
      textStyle: { color: T.muted, fontSize: 9 } })
    .setOption('hAxis', { textStyle: { color: T.muted, fontSize: 9 } })
    .setOption('width', w - 8).setOption('height', chart.rows * 21 - 4).build());
}

/**
 * Holdings: the Performance block and the value over time (right, K:P), "Where it is" (left, B:J), the KPI return.
 * v1.1.117: side by side under the positions, as in the approved mock. → the last row used.
 */
function writePerformanceBlock(sheet, startRow, returns, historyValues, allocation, kpi) {
  const T = DASH_THEME, border = SpreadsheetApp.BorderStyle;
  const L = columnLetter;
  // v1.1.124: its columns from the layout — FHD K:P, wide X:AC
  const c1 = kpi && kpi.perf ? kpi.perf.c1 : HC.value, c2 = kpi && kpi.perf ? kpi.perf.c2 : HC.source, width = c2 - c1 + 1;
  const head = (row, a, b, text, note) => {
    sheet.getRange(row, a, 1, b - a + 1).setBackground(T.panel).setBorder(null, null, true, null, null, null, T.line, border.SOLID);
    sheet.getRange(row, a, 1, b - a + 1 - (note ? 2 : 0)).merge().setValue(text).setFontWeight('bold').setFontSize(11).setFontColor(HOLDINGS_TEAL);
    if (note) sheet.getRange(row, b - 1, 1, 2).merge().setValue(note).setFontSize(8).setFontColor(T.muted).setHorizontalAlignment('right');
    // v1.1.134 (reported: uneven rows in Positions): at 2K / 4K this block shares its rows with the positions — a taller
    // title row stretched a position's row (as the Dashboard's right column did, v1.1.112); FHD puts it below them
    if (a <= HC.source) sheet.setRowHeight(row, 28);
  };
  head(startRow, c1, c2, '📐  Performance', 'US$  ·  deposits left out');   // v1.1.164 (reported): its currency
  const heads = ['Account', 'Since', 'Start', 'Net deposits', 'Now  ·  gain', 'Return  ·  annual.'];
  sheet.getRange(startRow + 1, c1, 1, width).setValues([heads]).setFontWeight('bold').setFontSize(8).setFontColor(T.muted)
    .setBackground(T.soft).setBorder(null, null, true, null, null, null, T.line, border.SOLID);
  sheet.getRange(startRow + 1, c1 + 1, 1, width - 1).setHorizontalAlignment('right');   // v1.1.169: Since too, over its dates
  const dayDate = k => { const p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); };
  const n0 = v => Math.round(v).toLocaleString('en-US');
  const pct = v => (v >= 0 ? '▲ ' : '▼ ') + Math.abs(v * 100).toFixed(1) + '%';
  const line = x => [x.account, dayDate(x.start), x.startValue, x.netDeposits,
    'US$' + n0(x.value) + ' · ' + (x.gain >= 0 ? '+' : '−') + n0(Math.abs(x.gain)),
    // v1.1.121: not yet annualized → the return alone ("· after 180 d" ran over the cell beside it; it goes in a note)
    (x.periodReturn === null ? '—' : pct(x.periodReturn)) + (x.annualized === null ? '' : '  ·  ' + pct(x.annualized).replace(/^[▲▼] /, ''))];
  const body = returns.accounts.map(line);
  if (returns.total) body.push(line(Object.assign({ account: 'All accounts' }, returns.total)));
  if (!body.length) body.push(['Performance appears after the first refresh', '', '', '', '', '']);
  const first = startRow + 2;
  sheet.getRange(first, c1, body.length, width).setValues(body)
    .setBackgrounds(body.map((_, i) => new Array(width).fill(i % 2 ? T.stripe : '#FFFFFF')));
  sheet.getRange(first, c1, body.length, 1).setFontWeight('bold');
  const pending = returns.accounts.concat(returns.total ? [returns.total] : []);
  sheet.getRange(first, c2, body.length, 1).setNotes(body.map((_, i) => [pending[i] && pending[i].annualized === null && pending[i].periodReturn !== null ?
    'Return since the start; annualized after ' + ANNUALIZE_MIN_DAYS + ' days.' : '']));
  sheet.getRange(first, c1 + 1, body.length, 1).setNumberFormat('yyyy-mm-dd').setFontSize(9).setFontColor(T.muted);
  sheet.getRange(first, c1 + 2, body.length, 2).setNumberFormat('"US$"#,##0');
  sheet.getRange(first, c1 + 2, body.length, width - 2).setHorizontalAlignment('right');
  const totalRow = first + body.length - 1;
  if (returns.total) {
    sheet.getRange(totalRow, c1, 1, width).setFontWeight('bold').setBackground('#E3EEF0')
      .setBorder(true, null, null, null, null, null, HOLDINGS_TEAL, border.SOLID);
    if (kpi) {   // the KPI card shows the all-accounts return (a number, kept in a hidden cell)
      sheet.getRange(totalRow, HC.returnNum).setValue(returns.total.periodReturn === null ? '' : returns.total.periodReturn);
      // v1.1.156 (reported: a grey line inside two cards, L|M and AB|AC in rows 5-6): never in the card itself
      sheet.getRange(HOLDINGS_LATE.returnValue, HC.returnNum).setValue(returns.total.periodReturn === null ? '' : returns.total.periodReturn);
      sheet.getRange(HOLDINGS_LATE.returnNote, HC.returnNum).setValue('since ' + returns.total.start + ' · deposits left out');
    }
  }
  sheet.setConditionalFormatRules(sheet.getConditionalFormatRules().concat([
    newRuleFor(sheet).whenTextContains('▲').setFontColor(T.good).setRanges([sheet.getRange(first, c2, body.length, 1)]).build(),
    newRuleFor(sheet).whenTextContains('▼').setFontColor(T.bad).setRanges([sheet.getRange(first, c2, body.length, 1)]).build()]));

  // ---- right: the value over time, a line chart (its data in hidden U:V)
  const chartHead = totalRow + 2, chartRows = kpi && kpi.chartRows || 7;
  head(chartHead, c1, c2, 'Value over time', 'US$ · every recorded day');
  sheet.getRange(chartHead + 1, c1, chartRows, width).setBackground(T.panel);
  const totals = historyValues.slice(1).filter(r => r[0] && r[1] === HISTORY_TOTAL)
    .map(r => [r[0], invNumber(r[5])]).sort((a, b) => normalizeDateForCompare(a[0]) < normalizeDateForCompare(b[0]) ? -1 : 1);
  if (totals.length >= 2) {
    const chart = { row: chartHead + 1, c1: c1, c2: c2, rows: chartRows, totals: totals };
    if (sheet.paper) sheet.drawChart(chart); else drawValueChart(sheet, chart);
  } else {
    sheet.getRange(chartHead + 1, c1, 1, width).merge().setValue('The value chart appears once there are two days of history.')
      .setFontSize(9).setFontColor(T.muted);
  }
  sheet.hideColumns(HC.history, HC.returnNum - HC.history + 1);
  let end = chartHead + chartRows;

  // ---- left: where it is — ranked bars (v1.1.110), one hue, largest first, with US$ and share
  const alloc = (allocation || []).filter(a => a.value > 0).sort((a, b) => b.value - a.value);
  const whereRow = kpi && kpi.whereRow ? kpi.whereRow : null;
  // v1.1.124: wide — a card: the two largest, the rest under them
  if (kpi && kpi.whereCard && alloc.length) {
    const total = alloc.reduce((s, a) => s + a.value, 0), share = a => a.account + ' ' + Math.round(total > 0 ? 100 * a.value / total : 0) + '%';
    sheet.getRange(HOLDINGS_LATE.whereValue, HC.returnNum).setValue(alloc.slice(0, 2).map(share).join(' · '));
    sheet.getRange(HOLDINGS_LATE.whereNote, HC.returnNum).setValue(alloc.slice(2).map(share).join(' · ') || 'all of it');
  }
  if (whereRow && alloc.length) {
    const lc1 = HC.ticker, lc2 = HC.price, total = alloc.reduce((s, a) => s + a.value, 0);
    head(whereRow, lc1, lc2, 'Where it is', 'share of the total');
    const firstW = whereRow + 1, lastW = firstW + alloc.length - 1;
    ensureRowCapacity(sheet, lastW + 2);
    alloc.forEach((a, i) => {
      const r = firstW + i;
      sheet.getRange(r, lc1, 1, 2).merge().setValue(a.account);
      sheet.getRange(r, HC.weightBar, 1, 5).merge();
      sheet.getRange(r, HC.qty).setValue(+a.value.toFixed(2)).setNumberFormat('"US$"#,##0');
      sheet.getRange(r, HC.price).setValue(total > 0 ? a.value / total : 0).setNumberFormat('0%');
      sheet.getRange(r, HC.weightBar).setFormula('=SPARKLINE(' + L(HC.qty) + r + ',{"charttype","bar";"max",MAX(' + L(HC.qty) + firstW + ':' +
        L(HC.qty) + lastW + ');"color1","' + T.accent + '"})');
    });
    sheet.getRange(firstW, lc1, alloc.length, lc2 - lc1 + 1).setBackgrounds(alloc.map((_, i) => new Array(lc2 - lc1 + 1).fill(i % 2 ? T.stripe : '#FFFFFF')));
    sheet.getRange(firstW, HC.qty, alloc.length, 2).setHorizontalAlignment('right');
    end = Math.max(end, lastW);
  }
  return end;
}

/** For the summary emails: the investments brief from Portfolio History and the ledger (null when there's none). */
function investmentsReportData(kind, opts) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ledgerSheet = ss.getSheetByName(INVESTMENT_LEDGER_SHEET);
  if (!ledgerSheet) return null;
  const listed = listedAccounts(), ledger = readLedger(ledgerSheet, listed);
  let history = readHistory(accountNames(ledger, listed));
  if (history.length < 2) return null;
  const usdRate = opts.rates && opts.rates.USD || 0;
  let cryptoAt = null;
  if (kind === 'daily') {   // v1.1.73: crypto at 12:00 AM of the last two snapshots (the ends of the days compared)
    const days = history.slice(1).filter(r => r[0] && r[1] === HISTORY_TOTAL).map(r => normalizeDateForCompare(r[0]))
      .sort().slice(-2);
    const tickers = history.slice(1).filter(r => r[0] && days.indexOf(normalizeDateForCompare(r[0])) !== -1)
      .map(r => String(r[2] || '')).filter(isCryptoPair);
    if (tickers.length) {
      let prices = {};
      // v1.1.90: the daily summary's steps (the only call outside Google — the summary cut off on Nov 20 logged nothing)
      if (opts.step) opts.step('investments: crypto prices');
      try { prices = fetchCryptoMidnightPrices(tickers, days); } catch (error) { Logger.log('Crypto prices at 12:00 AM: ' + error); }
      if (opts.step) opts.step('investments: brief');
      const valued = valueCryptoAtMidnight(history, prices, days[days.length - 1]);
      history = valued.history;
      cryptoAt = { repriced: valued.repriced, missing: valued.missing };
    }
  }
  const rows = history.slice(1).filter(r => r[0]);
  const latest = rows.map(r => normalizeDateForCompare(r[0])).sort().pop();
  const current = {};
  rows.filter(r => normalizeDateForCompare(r[0]) === latest && r[1] !== HISTORY_TOTAL)
    .forEach(r => { current[r[1]] = (current[r[1]] || 0) + invNumber(r[5]); });
  // v1.1.193: at the rates of Investment Years, as Holdings
  const returns = computeReturns(ledger, current, { usdRate: usdRate, today: latest,
    rates: recordedRates(readYearRecords(readYearSheet(YEARS_SHEET, YEARS_HEADERS.length)), Number(latest.slice(0, 4))) }).total;
  if (kind === 'daily') {
    const brief = investmentsDailyBrief(history, ledger, { usdRate: usdRate, returns: returns, snapshotRates: readSnapshotRates() });
    if (brief) brief.cryptoAt = cryptoAt;
    return brief;
  }
  const monthly = investmentsMonthlyBrief(history, ledger, { usdRate: usdRate, returns: returns, month: opts.month });
  if (monthly) return monthly;
  // v1.1.49: a month before the history began used to leave the section out without a word (reported: "nothing about
  // investments in the monthly report") — say when it starts instead
  const first = rows.map(r => normalizeDateForCompare(r[0])).sort()[0];
  const p = first.split('-').map(Number);
  return { none: true, firstDay: first, firstReport: Utilities.formatDate(new Date(p[0], p[1], 1, 12), Session.getScriptTimeZone(), 'yyyy-MM-dd') };
}

/* ======================================================================
 * FUND / PENSION BALANCES — v1.1.33
 * A dialog that adds a Valuation row, so balances aren't typed by hand into the ledger.
 * ====================================================================== */
const VALUATION_KINDS = ['Fund', 'Pension', 'Broker', 'Savings', 'Other'];   // v1.1.165: Savings

/** null when the entry can be saved, otherwise what's wrong. Pure. */
function validateValuationEntry(e, todayKey) {
  if (!e || !String(e.account || '').trim()) return 'Give the account a name.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.date || ''))) return 'Pick the statement date.';
  if (todayKey && e.date > todayKey) return 'The statement date is in the future.';
  if (['DOP', 'USD'].indexOf(e.currency) === -1) return 'Currency must be DOP or USD.';
  if (e.mode === 'units') {
    if (!(Number(e.units) > 0) || !(Number(e.unitPrice) > 0)) return 'Units and unit price must both be greater than 0.';
  } else if (!(Number(e.amount) > 0)) {
    return e.mode === 'deposit' ? 'The deposit must be greater than 0.' : 'The balance must be greater than 0.';
  }
  return null;
}

/** Ledger row of a validated entry. Pure. */
function valuationRow(e) {
  const p = e.date.split('-').map(Number);
  const units = e.mode === 'units';
  if (e.mode === 'deposit') {   // v1.1.40: money put into the account
    return [new Date(p[0], p[1] - 1, p[2], 12), String(e.account).trim(), 'Deposit', '', '', '', Number(e.amount), '', e.currency,
      'manual', String(e.notes || '').trim(), ''];
  }
  return [new Date(p[0], p[1] - 1, p[2], 12), String(e.account).trim(), 'Valuation', '', units ? Number(e.units) : '',
    units ? Number(e.unitPrice) : '', units ? '' : Number(e.amount), '', e.currency, 'manual', String(e.notes || '').trim(), ''];
}

function openValuationDialog() {
  const config = getConfig();
  if (!config) {
    SpreadsheetApp.getUi().alert("❌ Setup not completed. Please run Setup Wizard first.");
    return;
  }
  const ledger = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_LEDGER_SHEET);
  const known = [];
  if (ledger && ledger.getLastRow() > 1) {
    readLedger(ledger).slice(1).forEach(r => {
      const a = String(r[LG.ACCOUNT] || '').trim();
      if (r[LG.TYPE] === 'Valuation' && a && known.indexOf(a) === -1) known.push(a);
    });
  }
  // v1.1.188: the Kind each listed account has (one of your own included): the window shows it, and changing it there is saved
  const kinds = VALUATION_KINDS.slice(), kindOf = {};
  listedAccounts().filter(a => a.kind).forEach(a => {
    let kind = kinds.find(k => k.toLowerCase() === a.kind.toLowerCase());
    if (!kind) kinds.push(kind = a.kind);
    kindOf[accountKey(a.account)] = kind;
  });
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const html = HtmlService.createHtmlOutput(`
<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_top"><style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; padding: 18px 20px; color: #1F2937; font-size: 14px; }
  label { display: block; font-weight: 600; font-size: 13px; margin: 12px 0 5px; }
  input, select { width: 100%; box-sizing: border-box; padding: 9px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 14px; }
  .row { display: flex; gap: 10px; } .row > div { flex: 1; }
  .modes { display: flex; gap: 16px; margin-top: 4px; } .modes label { font-weight: 400; margin: 0; display: flex; gap: 6px; align-items: center; }
  .modes input { width: auto; }
  .hint { font-size: 12px; color: #6B7280; margin-top: 5px; line-height: 1.4; }
  #kindHint { height: 34px; overflow: hidden; }
  button { margin-top: 18px; width: 100%; padding: 11px; border: 0; border-radius: 7px; background: #0F766E; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: .6; }
  #status { display: none; margin-top: 12px; padding: 10px; border-radius: 6px; font-size: 13px; }
  #status.error { display: block; background: #FDECEC; color: #B91C1C; } #status.info { display: block; background: #EAF1FE; color: #1D4ED8; }
</style></head><body>
  <label for="account">Account</label>
  <input id="account" list="known" placeholder="e.g. Liquidity fund, Pension fund" value="" onchange="accountChosen()">
  <datalist id="known">${known.map(a => `<option value="${esc(a)}">`).join('')}</datalist>
  <div class="hint">Use the same name every time — Holdings keeps the latest balance of each account.
    A broker with positions (e.g. HAPI): its total value on a past date sets where its return starts.</div>
  <div class="row">
    <div><label for="kind">Kind</label><select id="kind">${kinds.map(k => `<option>${esc(k)}</option>`).join('')}</select></div>
    <div><label for="date" id="dateLabel">Statement date</label><input id="date" type="date" value="${today}" max="${today}"></div>
  </div>
  <div class="hint" id="kindHint"></div><!-- its height is fixed: text appearing here moved what you were clicking -->
  <label>What to record</label>
  <div class="modes">
    <label><input type="radio" name="mode" value="units" checked onchange="mode()"> Units × unit price</label>
    <label><input type="radio" name="mode" value="amount" onchange="mode()"> A balance</label>
    <label><input type="radio" name="mode" value="deposit" onchange="mode()"> A deposit</label>
  </div>
  <div id="unitsBox" class="row">
    <div><label for="units">Units</label><input id="units" type="number" step="any" min="0"></div>
    <div><label for="unitPrice">Unit price</label><input id="unitPrice" type="number" step="any" min="0"></div>
  </div>
  <div class="hint" id="unitsHint">A fund: units (cuotas) are in your statement; the unit price (valor cuota) in the fund's fact sheet.</div>
  <div id="amountBox" style="display:none"><label for="amount" id="amountLabel">Balance</label><input id="amount" type="number" step="any" min="0">
    <div class="hint" id="amountHint">A pension: the balance of your latest statement.</div></div>
  <div class="row">
    <div><label for="currency">Currency</label><select id="currency"><option>DOP</option><option>USD</option></select></div>
    <div><label for="notes">Notes</label><input id="notes" placeholder="optional"></div>
  </div>
  <button id="save" onclick="save()">Save balance</button>
  <div id="status"></div>
<script>${SAVE_FIRST_JS}
  const KIND_OF = ${JSON.stringify(kindOf).replace(/</g, '\\u003c')};
  function el(id) { return document.getElementById(id); }
  function accountChosen() {
    const kind = KIND_OF[el('account').value.replace(/\\s+/g, ' ').trim().toLowerCase()];
    if (kind) el('kind').value = kind;
    el('kindHint').textContent = kind ? 'This account is listed as ' + kind + '. Another Kind chosen here is saved in Investment Accounts.' : '';
  }
  function pick() { return document.querySelector('input[name="mode"]:checked').value; }
  function mode() {
    const u = pick() === 'units';
    el('unitsBox').style.display = u ? 'flex' : 'none'; el('unitsHint').style.display = u ? 'block' : 'none';
    el('amountBox').style.display = u ? 'none' : 'block';
    const d = pick() === 'deposit';
    el('amountLabel').textContent = d ? 'Deposit' : 'Balance';
    el('amountHint').textContent = d ? 'Money you put into the account on that date — only deposits NOT already in the Investment Ledger ' +
      '(bank transfers that match the keyword in Investment Accounts are added by themselves).' : 'A pension: the balance of your latest statement.';
    el('save').textContent = d ? 'Save deposit' : 'Save balance';
    el('dateLabel').textContent = d ? 'Deposit date' : 'Statement date';
  }
  function fail(m) { el('status').className = 'error'; el('status').textContent = m; el('save').disabled = false; }
  function save() {
    const e = { account: el('account').value.trim(), kind: el('kind').value, date: el('date').value, mode: pick(),
      units: el('units').value, unitPrice: el('unitPrice').value, amount: el('amount').value,
      currency: el('currency').value, notes: el('notes').value };
    if (!e.account) return fail('Give the account a name.');
    if (e.mode === 'units' && !(Number(e.units) > 0 && Number(e.unitPrice) > 0)) return fail('Units and unit price must both be greater than 0.');
    if (e.mode !== 'units' && !(Number(e.amount) > 0)) return fail(e.mode === 'deposit' ? 'The deposit must be greater than 0.' : 'The balance must be greater than 0.');
    el('save').disabled = true;
    el('status').className = 'info';
    el('status').textContent = '⏳ Saving...';
    saveFirst(function (r) {   // v1.1.188: closed only once it is saved
      el('status').textContent = '✅ Saved. Holdings is updated in the background; a summary pops up in the sheet.';
      google.script.run.finishInvestmentEntry(r.message);
    }, fail).addValuationEntry(e);
  }
</script></body></html>`).setWidth(460).setHeight(650);
  SpreadsheetApp.getUi().showModalDialog(html, '➕ Balance or deposit');
}

/** The second call of "Balance or deposit" and "Paste", with the window closed: Holdings and the summary of what was saved. */
function finishInvestmentEntry(message) {
  return withRunLock(() => {
    try {
      safeToast('Updating Holdings...', '📈 Investments', -1);
      refreshHoldings();
      formatInvestmentSheets();   // v1.1.193
      ensureSheetOrder();
      safeToast('Done.', '📈 Investments', 3);
      safeAlert(message);
      return true;
    } catch (error) {
      safeAlert(message + '\n\n⚠️ Holdings could not be updated: ' + error + '\nTry 📊 Tracker › 📈 Refresh Investments.');
      return false;
    }
  }, { busy: message + '\n\n⏳ Another run is in progress: when it finishes, 📊 Tracker › 📈 Refresh Investments shows it in Holdings.' });
}

/** Saves one balance as a Valuation row (a new row every statement — history is kept) → { ok, message }. */
function addValuationEntry(entry) {
  const todayKey = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const problem = validateValuationEntry(entry, todayKey);
  if (problem) return { ok: false, message: problem };
  return saveFromWindow(() => {
    const sheet = getOrCreateLedgerSheet();
    const row = valuationRow(entry);
    // v1.1.35: the same account and statement date again UPDATES that balance instead of adding a duplicate
    const last = sheet.getLastRow();
    const existing = last > 1 ? sheet.getRange(2, 1, last - 1, LEDGER_HEADERS.length).getValues() : [];
    const same = existing.findIndex(r => r[LG.TYPE] === 'Valuation' && r[LG.DATE] &&
      String(r[LG.ACCOUNT]).trim().toLowerCase() === row[LG.ACCOUNT].toLowerCase() &&
      normalizeDateForCompare(r[LG.DATE]) === entry.date);
    if (entry.mode === 'deposit') {   // v1.1.40
      const twice = existing.some(r => r[LG.TYPE] === 'Deposit' && r[LG.DATE] && normalizeDateForCompare(r[LG.DATE]) === entry.date &&
        String(r[LG.ACCOUNT]).trim().toLowerCase() === row[LG.ACCOUNT].toLowerCase() && Math.abs(invNumber(r[LG.AMOUNT]) - row[LG.AMOUNT]) < 0.005);
      if (twice) {
        return { ok: false, message: 'Not saved: ' + row[LG.ACCOUNT] + ' already has a deposit of ' + entry.currency + ' ' + row[LG.AMOUNT] + ' on ' + entry.date + '.' };
      }
    }
    const updated = entry.mode !== 'deposit' && same !== -1;
    if (updated) {
      sheet.getRange(same + 2, 1, 1, LEDGER_HEADERS.length).setValues([row]);
    } else {
      ensureRowCapacity(sheet, last + 1);
      sheet.getRange(last + 1, 1, 1, LEDGER_HEADERS.length).setValues([row]);
    }
    sortSheetByDateDesc(sheet, LG.DATE + 1);
    // the account is listed in Investment Accounts (no deposit keyword needed for a balance)
    const kindNote = saveAccountKind(row[LG.ACCOUNT], entry.kind);
    const value = entry.mode === 'units' ? Number(entry.units) * Number(entry.unitPrice) : Number(entry.amount);
    if (entry.mode === 'deposit') {
      return { ok: true, message: '✅ Deposit saved\n\n' + row[LG.ACCOUNT] + ' — ' + entry.currency + ' ' + Number(entry.amount).toLocaleString('en-US',
        { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' on ' + entry.date + '\n\nIt counts as money put in, not as gain (Holdings › Performance).' + kindNote };
    }
    return { ok: true, message: (updated ? '✅ Balance updated (same account and date)\n\n' : '✅ Balance saved\n\n') + row[LG.ACCOUNT] + ' — ' + entry.currency + ' ' +
      value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' as of ' + entry.date +
      (entry.mode === 'units' ? ' (' + entry.units + ' × ' + entry.unitPrice + ')' : '') +
      (isPositionAccount(row[LG.ACCOUNT]) ? '\n\nThis account has positions: the balance sets where its return starts (Holdings › Performance).'
        : '\n\nIt shows in Holdings › Accounts. Add a new balance with every statement.') + kindNote };
  });
}

/** v1.1.39: whether the ledger holds positions (Snapshot, Buy or Sell rows) for this account. */
function isPositionAccount(account) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_LEDGER_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return false;
  const name = String(account).trim().toLowerCase();
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, LEDGER_HEADERS.length).getValues()
    .some(r => String(r[LG.ACCOUNT]).trim().toLowerCase() === name && ['Snapshot', 'Buy', 'Sell'].indexOf(r[LG.TYPE]) !== -1);
}

/** v1.1.193: the investment tabs → how each is styled when it changed, (sheet, opts) → whether it was. One list for everyone. */
function investmentSheetStyles() {
  const by = style => (sheet, opts) => styleIfChanged(sheet, style, opts), record = (style, look) => (sheet, opts) => styleRecordIfChanged(sheet, style, look, colors(), opts);
  let tints = null;
  const colors = () => tints || (tints = accountTints(listedAccounts()));   // v1.1.194: read once, for both sheets
  return { [INVESTMENT_LEDGER_SHEET]: by(styleLedgerSheet), [INVESTMENT_ACCOUNTS_SHEET]: by(styleAccountsSheet), [HISTORY_SHEET]: by(styleHistorySheet),
    [YEARS_SHEET]: record(styleYearsSheet, yearsLook), [YEAR_POSITIONS_SHEET]: record(styleYearPositionsSheet, yearPositionsLook) };
}
/** v1.1.43: the investment tabs only (after the investments step; the full styling runs with recategorize). */
function styleInvestmentSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), styles = investmentSheetStyles(), known = readSheetStyles(), styled = [];
  Object.keys(styles).forEach(name => {
    const sheet = ss.getSheetByName(name);
    if (!sheet) return;
    try { if (styles[name](sheet, { known: known })) styled.push(name); } catch (error) { Logger.log('Could not style ' + name + ': ' + error); }
  });
  Logger.log('🎨 Styled (investments): ' + (styled.join(', ') || 'none, nothing changed'));
}
/** v1.1.193: after Refresh Investments or a balance typed: only the investment tabs. Every data sheet's columns were fitted again (8 s). */
function formatInvestmentSheets() {
  const timeLap = lapTimer('investment sheets'), investments = investmentSheetStyles();
  styleInvestmentSheets();
  timeLap('styles');
  autoFitDataSheets(name => !!investments[name]);
  timeLap('column widths');
}

/* ======================================================================
 * PASTE A BROKER'S PORTFOLIO — v1.1.48
 * The positions screen (HAPI's "My Assets") copied from the browser and pasted in a dialog becomes a Snapshot:
 * per ticker, quantity; value; gain — cost = value − gain, price = value ÷ quantity. "Total assets" in the paste is
 * checked against the positions' sum (a position left out of the copy shows up), "Total money" becomes the CASH row.
 * ====================================================================== */
const PASTE_TOTAL_TOLERANCE = 0.1;   // US$: values on the screen are rounded to cents, one rounding per position

/** Text as copied from the broker's screen → { positions, cash, totalAssets, warnings }. Pure. */
function parsePortfolioPaste(text) {
  const lines = String(text || '').split(/\r?\n/)
    .map(l => l.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[\u00a0\u200b]/g, ' ').trim())   // [text](link) → text
    .filter(Boolean);
  const money = s => { const m = String(s).match(/^([+\-−]?)\s*(?:US)?\$\s*([\d,]*\.?\d+)/); return m ? (m[1] && m[1] !== '+' ? -1 : 1) * Number(m[2].replace(/,/g, '')) : null; };
  const number = s => /^[\d,]*\.?\d+$/.test(s) ? Number(s.replace(/,/g, '')) : null;
  const isTicker = s => /^[A-Z][A-Z0-9.\-]{0,11}$/.test(s);
  const out = { positions: [], cash: null, totalAssets: null, warnings: [] };
  const labelled = (label, i) => {   // "Total money $7.77" or "Total money" / "$7.77" on the next line
    const same = lines[i].slice(label.length).trim();
    if (money(same) !== null) return money(same);
    return i + 1 < lines.length && money(lines[i + 1]) !== null ? money(lines[i + 1]) : null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^total money/i.test(line)) { out.cash = labelled('Total money', i); continue; }
    if (/^total assets/i.test(line)) { out.totalAssets = labelled('Total assets', i); continue; }
    if (!isTicker(line)) continue;
    const qty = number(lines[i + 1] || ''), value = money(lines[i + 2] || ''), gain = money(lines[i + 3] || '');
    if (qty === null || value === null || gain === null) continue;   // a word in capitals, not a position
    if (!(qty > 0)) { out.warnings.push(line + ': quantity is 0 — skipped'); continue; }
    if (out.positions.some(p => p.ticker === line)) { out.warnings.push(line + ' appears twice — the first one is kept'); i += 3; continue; }
    const cost = +(value - gain).toFixed(2);
    out.positions.push({ ticker: line, qty: qty, value: value, gain: gain, cost: cost, price: Number((value / qty).toPrecision(10)) });
    i += 3;
  }
  if (!out.positions.length) out.warnings.push('No positions found. Copy the list of assets from the broker\'s portfolio screen — ticker, quantity, value and gain for each.');
  const sum = out.positions.reduce((t, p) => t + p.value, 0);
  out.positionsValue = +sum.toFixed(2);
  if (out.totalAssets !== null && Math.abs(out.totalAssets - sum) > PASTE_TOTAL_TOLERANCE) {
    out.warnings.push('The positions add up to US$' + sum.toFixed(2) + ' but the screen says US$' + out.totalAssets.toFixed(2) +
      ' — US$' + Math.abs(out.totalAssets - sum).toFixed(2) + (out.totalAssets > sum ? ' is missing: a position was probably left out of the copy (scroll down the list and copy again).'
        : ' too much: a position may be pasted twice.'));
  }
  return out;
}

/** Rows of the Snapshot to save. Pure. */
function snapshotRows(parsed, account, dateKey) {
  const p = dateKey.split('-').map(Number), when = new Date(p[0], p[1] - 1, p[2], 12);
  const rows = parsed.positions.map(x => [when, account, 'Snapshot', x.ticker, x.qty, x.price, x.cost, '', 'USD', 'manual', 'pasted from the broker\'s screen', '']);
  if (parsed.cash !== null) rows.push([when, account, 'Snapshot', 'CASH', '', '', parsed.cash, '', 'USD', 'manual', 'pasted from the broker\'s screen', '']);
  return rows;
}

/** From the dialog: what the paste would save (nothing is written). */
function previewPortfolioPaste(text) {
  return parsePortfolioPaste(text);
}

/** From the dialog: saves the Snapshot — replacing that account's snapshot of the same day → { ok, message }. */
function savePortfolioPaste(entry) {
  const account = String(entry && entry.account || '').trim();
  const todayKey = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (!account) return { ok: false, message: 'Not saved: give the account a name.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(entry.date || '')) || entry.date > todayKey) return { ok: false, message: 'Not saved: pick the date the screen shows (today or earlier).' };
  const parsed = parsePortfolioPaste(entry.text);
  if (!parsed.positions.length) return { ok: false, message: 'Not saved: ' + parsed.warnings.join(' ') };
  return saveFromWindow(() => {
    const sheet = getOrCreateLedgerSheet();
    const last = sheet.getLastRow();
    const width = LEDGER_HEADERS.length;
    const existing = last > 1 ? sheet.getRange(2, 1, last - 1, width).getValues() : [];
    const same = r => r[LG.TYPE] === 'Snapshot' && r[LG.DATE] && normalizeDateForCompare(r[LG.DATE]) === entry.date &&
      String(r[LG.ACCOUNT]).trim().toLowerCase() === account.toLowerCase();
    const kept = existing.filter(r => !same(r));
    const replaced = existing.length - kept.length;
    replaceRows(sheet, kept.concat(snapshotRows(parsed, account, entry.date)), width);   // v1.1.187
    sortSheetByDateDesc(sheet, LG.DATE + 1);
    readInvestmentAccounts();
    return { ok: true, message: '✅ Snapshot saved — ' + account + ', ' + entry.date + '\n\n' + parsed.positions.length + ' position(s), US$' +
      parsed.positionsValue.toFixed(2) + (parsed.cash !== null ? ' + cash US$' + parsed.cash.toFixed(2) : '') +
      (replaced ? '\nIt replaced the ' + replaced + ' row(s) of that day\'s earlier snapshot.' : '') +
      (parsed.warnings.length ? '\n\n⚠️ ' + parsed.warnings.join('\n⚠️ ') : '') +
      '\n\nPositions now start from this snapshot; movements after that day are added from the broker\'s emails.' };
  });
}

function openPortfolioPasteDialog() {
  const ledger = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(INVESTMENT_LEDGER_SHEET);
  const known = ['HAPI'];
  if (ledger && ledger.getLastRow() > 1) {
    readLedger(ledger).slice(1).forEach(r => {
      const a = String(r[LG.ACCOUNT] || '').trim();
      if (a && ['Snapshot', 'Buy', 'Sell'].indexOf(r[LG.TYPE]) !== -1 && known.indexOf(a) === -1) known.push(a);
    });
  }
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const html = HtmlService.createHtmlOutput(`
<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_top"><style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; margin: 0; padding: 16px 18px; color: #1F2937; font-size: 13px; }
  label { display: block; font-weight: 600; margin: 10px 0 4px; }
  input, textarea { width: 100%; box-sizing: border-box; padding: 8px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 13px; }
  textarea { height: 150px; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; }
  .row { display: flex; gap: 10px; } .row > div { flex: 1; }
  .hint { font-size: 12px; color: #6B7280; margin-top: 4px; line-height: 1.4; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
  th, td { padding: 4px 6px; border-bottom: 1px solid #EEF1F5; text-align: right; } th:first-child, td:first-child { text-align: left; }
  th { color: #6B7280; font-weight: 600; font-size: 11px; }
  .warn { background: #FFF4D6; color: #92400E; padding: 8px; border-radius: 6px; margin-top: 8px; font-size: 12px; }
  .ok { background: #E8F5E9; color: #2E7D32; padding: 8px; border-radius: 6px; margin-top: 8px; font-size: 12px; }
  .buttons { display: flex; gap: 8px; margin-top: 12px; }
  button { flex: 1; padding: 10px; border-radius: 7px; font-size: 14px; font-weight: 600; cursor: pointer; border: 1px solid #0F766E; }
  #preview { background: #fff; color: #0F766E; } #save { background: #0F766E; color: #fff; } button:disabled { opacity: .5; cursor: default; }
  #result { max-height: 200px; overflow-y: auto; }
</style></head><body>
  <div class="row">
    <div><label for="account">Account</label><input id="account" list="known" value="${esc(known[0])}">
      <datalist id="known">${known.map(a => '<option value="' + esc(a) + '">').join('')}</datalist></div>
    <div><label for="date">Date on the screen</label><input id="date" type="date" value="${today}" max="${today}"></div>
  </div>
  <label for="text">The broker's portfolio screen, pasted</label>
  <textarea id="text" placeholder="Total assets&#10;$0.00&#10;Total money&#10;$0.00&#10;GOOGL&#10;1.5&#10;$450.00&#10;+$50.00 (+12.50%)&#10;..."></textarea>
  <div class="hint">In the broker's app on the web, open the portfolio, select from <b>Total balance</b> down to the last asset
    (scroll to the end of the list), copy and paste here. Each asset needs its ticker, quantity, value and gain.
    Including <b>Total assets</b> lets the tracker check nothing was left out; <b>Total money</b> becomes the cash.</div>
  <div class="buttons"><button id="preview" onclick="preview()">Preview</button><button id="save" onclick="save()" disabled>Save snapshot</button></div>
  <div id="result"></div>
<script>${SAVE_FIRST_JS}
  function el(id) { return document.getElementById(id); }
  function money(n) { return 'US$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function show(r) {
    var h = '';
    if (r.positions.length) {
      h += '<table><tr><th>Ticker</th><th>Quantity</th><th>Value</th><th>Cost</th></tr>';
      r.positions.forEach(function (p) { h += '<tr><td>' + esc(p.ticker) + '</td><td>' + p.qty + '</td><td>' + money(p.value) + '</td><td>' + money(p.cost) + '</td></tr>'; });
      h += '</table>';
      h += '<div class="' + (r.warnings.length ? 'warn' : 'ok') + '">' + r.positions.length + ' position(s), ' + money(r.positionsValue) +
        (r.cash !== null ? ' + cash ' + money(r.cash) : ' · no Total money in the paste: no cash row') +
        (r.totalAssets !== null && !r.warnings.length ? ' · matches Total assets ✓' : '') + '</div>';
    }
    r.warnings.forEach(function (w) { h += '<div class="warn">⚠️ ' + esc(w) + '</div>'; });
    el('result').innerHTML = h;
    el('save').disabled = !r.positions.length;
    el('save').textContent = r.warnings.length ? 'Save anyway' : 'Save snapshot';   // a known gap is saved on purpose
  }
  function preview() {
    el('save').disabled = true;
    el('result').innerHTML = '<div class="hint">Reading…</div>';
    google.script.run.withSuccessHandler(show).withFailureHandler(function (e) { el('result').innerHTML = '<div class="warn">' + esc(e) + '</div>'; })
      .previewPortfolioPaste(el('text').value);
  }
  function save() {
    el('save').disabled = true; el('preview').disabled = true;
    el('result').innerHTML = '<div class="ok">⏳ Saving...</div>';
    saveFirst(function (r) {   // v1.1.188: closed only once it is saved
      el('result').innerHTML = '<div class="ok">✅ Saved. Holdings is updated in the background; a summary pops up in the sheet.</div>';
      google.script.run.finishInvestmentEntry(r.message);
    }, function (m) {
      el('result').innerHTML = '<div class="warn">' + esc(m) + '</div>';
      el('save').disabled = false; el('preview').disabled = false;
    }).savePortfolioPaste({ account: el('account').value.trim(), date: el('date').value, text: el('text').value });
  }
  el('text').addEventListener('input', function () { el('save').disabled = true; });
</script></body></html>`).setWidth(520).setHeight(640);
  SpreadsheetApp.getUi().showModalDialog(html, '📋 Paste broker positions');
}

/**
 * v1.1.56: waits for GOOGLEFINANCE after Holdings is written — checks each position's Price source until every one is
 * live (stocks "live", crypto "Coinbase · …"), stopping early after LIVE_PRICE_CALM_POLLS checks without progress (a
 * symbol Google Finance doesn't know never loads) and at LIVE_PRICE_WAIT_MS. Returns which positions are live.
 */
function waitForLivePrices(sheet, firstRow, count, opts) {
  opts = opts || {};
  const clock = opts.clock || (() => Date.now());
  const sleep = opts.sleep || (ms => Utilities.sleep(ms));
  const maxMs = opts.maxMs || LIVE_PRICE_WAIT_MS, started = clock();
  const isLive = s => s === 'live' || /^Coinbase/.test(s);
  // v1.1.117: the source's own text, in its hidden column (the visible one adds ✓ / ⚠)
  const read = () => sheet.getRange(firstRow, opts.col || HC.sourceRaw, count, 1).getValues().map(r => String(r[0]));
  let sources = read(), pending = sources.filter(s => !isLive(s)).length, calm = 0;
  while (pending && calm < LIVE_PRICE_CALM_POLLS && clock() - started < maxMs) {
    sleep(1500);
    SpreadsheetApp.flush();
    sources = read();
    const now = sources.filter(s => !isLive(s)).length;
    calm = now < pending ? 0 : calm + 1;
    pending = now;
  }
  if (pending) Logger.log('Holdings: ' + pending + ' position(s) without a live price after ' + Math.round((clock() - started) / 1000) + ' s');
  if (opts.out) opts.out.sources = sources;   // v1.1.81: the Price source texts (a possible split is said there)
  return sources.map(isLive);
}

/** The latest price the history has for each account|ticker, from days before `beforeKey` ({ day, price } with withDay). */
function latestHistoryPrices(historyValues, beforeKey, withDay) {
  const best = {};
  historyValues.slice(1).forEach(r => {
    if (!r[0] || !(invNumber(r[4]) > 0)) return;
    const day = normalizeDateForCompare(r[0]), key = r[1] + '|' + r[2];
    if (day >= beforeKey) return;
    if (!best[key] || best[key].day < day) best[key] = { day: day, price: invNumber(r[4]) };
  });
  if (withDay) return best;
  const out = {};
  Object.keys(best).forEach(k => { out[k] = best[k].price; });
  return out;
}

/**
 * v1.1.81: the history's latest prices in today's shares — divided by the ratio of each split the position took on or after
 * that price's day (a snapshot holds the close of the day before, so the ex-date's snapshot is still in old shares).
 * A position without a live price is valued at that price × today's quantity (holdingsValueRows):
 * after a 3-for-1 split, the old price × the new quantity tripled its value. Pure.
 */
function splitAdjustedPrices(latestWithDay, positions) {
  const splits = {};
  (positions || []).forEach(p => { if (p.splits && p.splits.length) splits[p.account + '|' + p.ticker] = p.splits; });
  const out = {};
  Object.keys(latestWithDay).forEach(k => {
    const b = latestWithDay[k];
    out[k] = (splits[k] || []).filter(s => s.day >= b.day).reduce((price, s) => price / s.ratio, b.price);
  });
  return out;
}

/**
 * v1.1.81: a warning for each position whose live price was set aside as about 1/n of its last known one (the Price
 * source says "possible … split") — until its Split row is in the ledger it stays at its old price. Pure.
 */
function splitHintWarnings(positions, sources) {
  const out = [];
  (positions || []).forEach((p, i) => {
    const m = /^last known — possible (\S+) (reverse )?split$/.exec(String((sources || [])[i] || ''));
    if (!m) return;
    const ratio = m[2] ? String(+(1 / Number(m[1].replace(/^1-for-/, ''))).toFixed(6)) : m[1].replace(/-for-1$/, '');
    out.push(p.account + ' ' + p.ticker + ': its price looks like a ' + m[1] + (m[2] ? ' reverse' : '') + ' split — add a Split row to ' +
      'the Investment Ledger (Quantity ' + ratio + ', dated the split day); until then it stays at its last known price');
  });
  return out;
}
