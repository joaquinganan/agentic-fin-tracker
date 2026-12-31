/**
 * THE RECORD OF EACH INVESTMENT YEAR — v1.1.193 (asked: keep each year's results, and what the money was in)
 *
 * "By year", in Holdings, works every year out again at each update, so one that had ended could still change: with today's US$ rate,
 * with a new Snapshot, with a row corrected. Two sheets keep it as plain figures:
 *  - Investment Years: a TOTAL and a row per account, in the account's currency and in US$ at the rate of each end of the year. Under them, and
 *    in none of their figures, the savings accounts and what everything adds up to (v1.1.200).
 *  - Year-end Positions: a row per position (sold ones, cash, funds and pension too): how it ended the year and what it did in it.
 * A year is written from December 25 on as *preliminary* and worked out again at every update. It is *final* from January 8 (movements of
 * the last days arrive late), once every balance, savings too, has its December statement and both rates are known, or after March 31 with what there
 * is. A final year is never touched again, unless you set the Status of its TOTAL row back to preliminary.
 */
const YEARS_SHEET = 'Investment Years', YEAR_POSITIONS_SHEET = 'Year-end Positions';
const YEARS_HEADERS = ['Year', 'Account', 'Status', 'Cur.', 'Start', 'Net deposits', 'Dividends', 'Realized P/L', 'Fees', 'End', 'Gain', 'Return',
  'Start US$', 'End US$', 'Gain US$', 'Return US$', 'Rate start', 'Rate end', 'From', 'To', 'Notes'];
const YC = { year: 0, account: 1, status: 2, cur: 3, start: 4, deposits: 5, dividends: 6, realized: 7, fees: 8, end: 9, gain: 10, back: 11,
  startUsd: 12, endUsd: 13, gainUsd: 14, backUsd: 15, rateStart: 16, rateEnd: 17, from: 18, to: 19, notes: 20 };
const YEAR_POSITIONS_HEADERS = ['Year', 'Account', 'Kind', 'Ticker', 'Quantity', 'Avg. cost', 'Cost', 'Price', 'Value US$', 'Weight', 'Unrealized', 'Unreal. %',
  'Bought', 'Sold', 'Dividends', 'Realized P/L', 'Year gain', 'Notes'];
const YP = { year: 0, account: 1, kind: 2, ticker: 3, qty: 4, average: 5, cost: 6, price: 7, value: 8, weight: 9, unrealized: 10, unrealizedPct: 11,
  bought: 12, sold: 13, dividends: 14, realized: 15, gain: 16, notes: 17 };
const YEAR_FINAL = 'final', YEAR_PRELIMINARY = 'preliminary';
// v1.1.200 (asked): the savings accounts, under the TOTAL and in none of its figures: money that comes and goes would make up a return. This
// Status is what tells them apart when the sheet is read back
const YEAR_SAVINGS = 'savings', YEAR_WITH_SAVINGS = 'INVESTED + SAVINGS';
const FIRST_YEAR_KEPT = 2026;   // Portfolio History, where the positions come from, exists since September 2026 (v1.1.32)
const YEAR_CLOSE_FROM = '-01-08', YEAR_CLOSE_LATEST = '-03-31';

// v1.1.194 (reported: a fund between two brokers): the order of the accounts in both sheets, as Accounts in Holdings; in each kind, by value
const YEAR_ACCOUNT_KINDS = ['broker', 'fund', 'pension'];
function yearAccountRank(a, kinds) {
  const at = YEAR_ACCOUNT_KINDS.indexOf(a.balance ? String((kinds || {})[accountKey(a.account)] || '').trim().toLowerCase() : 'broker');
  return at === -1 ? YEAR_ACCOUNT_KINDS.length : at;
}
const isPesos = r => String(r[LG.CURRENCY] || 'USD').toUpperCase() === 'DOP';
const round2 = v => (typeof v === 'number' && isFinite(v) ? +v.toFixed(2) : '');
const round6 = v => (typeof v === 'number' && isFinite(v) ? +v.toFixed(6) : '');

/**
 * v1.1.200: the interest the savings statements left in Transactions → [{ account, day, amount }], what was withheld from it negative. The
 * account is the one its balance goes to (rememberSavingsBalance): "BDI Savings USD". Pure.
 */
const SAVINGS_INTEREST_RE = /^(?:CAPITALIZACI[OÓ]N DE )?INTERES(?:ES)?$/i, SAVINGS_WITHHELD_RE = /^RETENCI[OÓ]N DE INTERES(?:ES)?$/i;
function savingsInterest(values) {
  const out = [];
  values.forEach(r => {
    const name = String(r[TX_COL.MERCHANT]).trim(), held = r[TX_COL.TYPE] === 'Transfer' && SAVINGS_WITHHELD_RE.test(name);
    if (!held && !(r[TX_COL.TYPE] === 'Incoming' && SAVINGS_INTEREST_RE.test(name))) return;
    if (!r[TX_COL.DATE] || isSplitPart(r[TX_COL.MESSAGE_ID])) return;
    out.push({ account: accountKey(savingsAccountName(r[TX_COL.BANK], r[TX_COL.CURRENCY])), day: normalizeDateForCompare(r[TX_COL.DATE]),
      amount: Math.abs(invNumber(r[TX_COL.AMOUNT])) * (held ? -1 : 1) });
  });
  return out;
}

/**
 * v1.1.200: what each savings account did in the year, by its balances in the ledger: [{ account, cur, start, end, atTurn, settled, interest,
 * deposits, startUsd, endUsd, interestUsd, note }]. It starts at its balance near January 1 or, the first year, at the first one known.
 * Its result is the interest (`interest`: savingsInterest's); the rest of what it moved, its deposits. Without a statement to say it, neither. Pure.
 */
function yearSavings(year, ledgerValues, interest, savings, rates) {
  const next = year + 1, money = (v, cur) => (cur === 'DOP' ? 'RD$' : 'US$') + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (savings || []).map(account => {
    const balances = ledgerValues.slice(1).filter(r => r[LG.DATE] && r[LG.TYPE] === 'Valuation' && accountKey(r[LG.ACCOUNT]) === accountKey(account))
      .map(r => ({ day: normalizeDateForCompare(r[LG.DATE]), value: invNumber(r[LG.AMOUNT]) || invNumber(r[LG.QTY]) * invNumber(r[LG.PRICE]), cur: isPesos(r) ? 'DOP' : 'USD',
        read: /^savings:/.test(String(r[LG.ID])) })).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    // as a fund's: the last one before the turn, if it is not too old
    const near = y => { const last = balances.filter(b => b.day <= y + YEAR_TURN_TO).pop(); return last && daysBetween(last.day, y + '-01-01') <= YEAR_TURN_BALANCE_DAYS ? last : null; };
    const turn = near(year), end = near(next), start = turn || balances.filter(b => b.day > year + YEAR_TURN_TO && b.day <= next + YEAR_TURN_TO)[0];
    if (!start) return null;
    const cur = start.cur, usd = (v, rate) => (cur === 'DOP' ? v / rate : v), inSpan = x => x.day > start.day && x.day <= (end || start).day;
    const mine = interest.filter(x => x.account === accountKey(account) && inSpan(x)), sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
    const known = !!end && (end === start || mine.length > 0 || balances.some(b => b.read && inSpan(b)));
    const net = sum(mine, x => x.amount), held = -sum(mine.filter(x => x.amount < 0), x => x.amount);
    const settled = !!end && end.day >= year + YEAR_TURN_FROM;
    const note = [!end ? 'No balance near the end of ' + year : settled ? '' : "Without December's balance",   // the days are in From and To
      !end ? '' : !known ? 'Its interest is not known: what it moved is not told apart' : mine.length ? 'Interest ' + money(net + held, cur) + (held ? ', less ' + money(held, cur) + ' withheld' : '') : ''].filter(Boolean).join('. ');
    return { account: account, cur: cur, start: start, end: end, atTurn: !!turn, settled: settled, note: note,
      interest: known ? net : null, deposits: known ? end.value - start.value - net : null, interestUsd: known ? sum(mine, x => usd(x.amount, rates.on(x.day))) : null,
      startUsd: usd(start.value, turn ? rates.start : rates.on(start.day)), endUsd: end ? usd(end.value, rates.end) : null };
  }).filter(Boolean);
}

/** A row of Investment Years: `own` in the account's currency, `usd` in US$. Pure. */
function yearRow(year, name, own, usd, o) {
  const r = YEARS_HEADERS.map(() => ''), known = usd.endValue !== null;
  r[YC.year] = year; r[YC.account] = name; r[YC.cur] = o.cur;
  r[YC.start] = round2(own.startValue); r[YC.deposits] = round2(own.netDeposits); r[YC.dividends] = round2(own.dividends);
  r[YC.realized] = own.sales ? round2(own.realized) : ''; r[YC.fees] = round2(own.fees); r[YC.end] = round2(own.endValue);
  r[YC.gain] = round2(own.gain); r[YC.back] = round6(own.periodReturn);
  r[YC.startUsd] = round2(usd.startValue); r[YC.endUsd] = round2(usd.endValue); r[YC.gainUsd] = round2(usd.gain); r[YC.backUsd] = round6(usd.periodReturn);
  // v1.1.194: in the TOTAL row alone, the one they are read from; on every row they said the same
  if (o.status) { r[YC.status] = o.status; r[YC.rateStart] = o.rateStart || ''; r[YC.rateEnd] = o.rateEnd || ''; }
  r[YC.from] = known && o.from ? noonOf(o.from) : ''; r[YC.to] = known && o.to ? noonOf(o.to) : ''; r[YC.notes] = o.notes;
  return r;
}
/**
 * v1.1.200: the savings accounts' rows (yearSavings') and, last, what everything adds up to; `invested`: the TOTAL's { startValue, endValue }.
 * An account's Gain is its interest, the one figure that isn't money put in or taken out; no return. Pure.
 */
function yearSavingsRows(year, saved, invested) {
  if (!saved.length) return [];
  const rows = saved.map(s => {
    const own = { startValue: s.start.value, endValue: s.end ? s.end.value : null, netDeposits: s.deposits, dividends: s.interest, gain: s.interest };
    const r = yearRow(year, s.account, own, { startValue: s.startUsd, endValue: s.endUsd, gain: s.interestUsd }, { cur: s.cur, from: s.start.day, to: s.end && s.end.day, notes: s.note });
    r[YC.status] = YEAR_SAVINGS;
    return r;
  });
  const newer = saved.filter(s => !s.atTurn).map(s => s.account), add = k => saved.reduce((t, s) => t + s[k], 0), whole = invested.endValue !== null && saved.every(s => s.end);
  const both = { startValue: newer.length || invested.startValue === null ? null : invested.startValue + add('startUsd'), endValue: whole ? invested.endValue + add('endUsd') : null };
  return rows.concat([yearRow(year, YEAR_WITH_SAVINGS, both, both, { cur: 'USD', notes: [newer.length ? 'No Start: ' + newer.join(', ') + ' had no balance near ' + year + '-01-01' : '',
    whole ? '' : 'No End: a value is missing above'].filter(Boolean).join('. ') })]);
}
/**
 * v1.1.200: a year already final whose savings accounts lacked their December balance, or its interest: the year's rows with theirs as they are
 * now, at the rates the year closed with, or null when there is nothing to complete. The TOTAL and the investments stay as they are in the
 * sheet, and so does everything when one of those accounts is no longer in the ledger. `rows`: the sheet's; `record`: readYearRecords'. Pure.
 */
function completedYear(year, rows, record, ledgerValues, opts) {
  const mine = rows.filter(isSavingsRow), key = r => accountKey(r[YC.account]);
  const done = new Set(mine.filter(r => r[YC.to] && normalizeDateForCompare(r[YC.to]) >= year + YEAR_TURN_FROM && typeof r[YC.gain] === 'number').map(key));
  if ((opts.savings || []).every(a => done.has(accountKey(a)))) return null;
  const end = record.rateEnd || opts.usdRate, rates = {};
  rates[year] = record.rateStart || end; rates[year + 1] = end;
  const saved = yearSavings(year, ledgerValues, opts.readInterest ? opts.readInterest() : [], opts.savings, yearRates(year, rates, opts.usdRate, opts.today));
  const still = new Set(saved.map(s => accountKey(s.account)));
  return mine.every(r => still.has(key(r))) ? rows.filter(r => !isSavingsRow(r) && !isWithSavingsRow(r)).concat(yearSavingsRows(year, saved, yearFromRecord(year, record))) : null;
}

/**
 * A year's rows for both sheets, { status, years, positions, endValue }, or null when no account was tracked in it. Pure.
 * opts: today, usdRate, savings (names), interest (savingsInterest's), kinds { accountKey: Kind }, rateStart and rateEnd (0: not known; then the other one, or today's).
 */
function yearRecord(year, ledgerValues, historyValues, opts) {
  const next = year + 1, today = opts.today > year + '-12-31' ? opts.today : next + '-01-01';   // still December: as if it had ended
  const end = opts.rateEnd || opts.usdRate, start = opts.rateStart || end, rates = {};
  rates[year] = start; rates[next] = end;
  const work = (ledger, o) => investmentYears(ledger, historyValues, {}, Object.assign({ today: today, savings: opts.savings, only: year }, o))[0];
  const y = work(ledgerValues, { usdRate: opts.usdRate, rates: rates });
  if (!y.missing.length && !y.accounts.some(a => a.asOf)) return null;

  const nameOf = r => String(r[LG.ACCOUNT]).trim(), savings = new Set((opts.savings || []).map(accountKey));
  const dated = ledgerValues.slice(1).filter(r => r[LG.DATE] && nameOf(r) && normalizeDateForCompare(r[LG.DATE]) <= next + YEAR_TURN_TO);
  const accounts = y.accounts.map(a => {
    const rows = dated.filter(r => nameOf(r) === a.account), pesos = a.balance && rows.length > 0 && rows.every(isPesos);
    // in its own currency: the same sums, a peso for a peso
    const own = pesos ? work([ledgerValues[0]].concat(rows), { usdRate: 1 }).accounts[0] || a : a;
    return Object.assign({}, a, { own: own, pesos: pesos, settled: !!a.asOf && (!a.balance || a.asOf >= year + YEAR_TURN_FROM) });
  }).sort((a, b) => yearAccountRank(a, opts.kinds) - yearAccountRank(b, opts.kinds));
  const byDay = yearRates(year, rates, opts.usdRate, today), saved = yearSavings(year, ledgerValues, opts.interest || [], opts.savings, byDay);   // v1.1.200
  const waiting = accounts.filter(a => !a.settled && (a.asOf || y.missing.indexOf(a.account) !== -1)).map(a => a.account);   // v1.1.200: not the savings, which are in none of its figures
  const noRates = saved.some(s => s.cur === 'DOP') || dated.some(r => isPesos(r) && !savings.has(accountKey(nameOf(r)))) ? [!opts.rateStart && 'start', !opts.rateEnd && 'end'].filter(Boolean) : [];
  const settledTime = opts.today >= next + YEAR_CLOSE_FROM, late = opts.today > next + YEAR_CLOSE_LATEST;
  const status = late || (settledTime && !waiting.length && !noRates.length) ? YEAR_FINAL : YEAR_PRELIMINARY;

  const middle = (start + end) / 2, sum = k => accounts.reduce((t, a) => t + (Number(a.own[k]) || 0) / (a.pesos ? middle : 1), 0);
  const sales = n => (n ? '. ' + n + (n === 1 ? ' sale' : ' sales') + ' with no known cost, not counted' : '');
  const positions = yearPositions(year, accounts, ledgerValues, historyValues, Object.assign({ rates: byDay }, opts));
  const accountNote = a => (!a.asOf ? (y.missing.indexOf(a.account) !== -1 ? 'No value near the start or the end of ' + year + ': add one with ➕ Add Balance or Deposit' : 'Not tracked yet that year')
    : a.balance ? 'Balance of ' + a.asOf + (a.settled ? '' : ". December's is not in yet")
    : positions.fromHistory[a.account] ? 'Portfolio History, ' + a.asOf : 'The value typed for ' + a.asOf) + sales(a.salesNoCost);
  const rateNote = noRates.map(k => 'the US$ rate of ' + (k === 'start' ? year : next) + '-01-01 in Rate ' + k).join(' and ');
  const totalNote = status === YEAR_FINAL ? ['Closed ' + opts.today].concat(waiting.length ? ['without a December value for ' + waiting.join(', ')] : [],
    rateNote ? ['not known: ' + rateNote] : [])
    : [].concat(rateNote ? ['Type ' + rateNote] : [], waiting.length ? ['Waiting for ' + waiting.join(', ')] : [], settledTime ? [] : ['Closes from ' + next + YEAR_CLOSE_FROM]);
  const total = Object.assign({}, y, { dividends: sum('dividends'), fees: sum('fees'), realized: sum('realized') });
  return {
    status: status, endValue: y.endValue, positions: positions.rows,
    years: [yearRow(year, HISTORY_TOTAL, total, total, { status: status, rateStart: opts.rateStart, rateEnd: opts.rateEnd, cur: 'USD', from: y.from, to: y.to, notes: totalNote.join('. ') })]
      .concat(accounts.map(a => yearRow(year, a.account, a.own, a, { cur: a.pesos ? 'DOP' : 'USD', from: a.from, to: a.asOf, notes: accountNote(a) })), yearSavingsRows(year, saved, y))
  };
}

/**
 * The year's rows of Year-end Positions, TOTAL first: { rows, fromHistory }. What each account held is Portfolio History's day its end
 * value is of; its cost, the ledger's up to that day. "Year gain" = value + sold + dividends − bought − what it was worth when the year
 * started: from Portfolio History too, zero for what was bought in the year, and empty when nobody knows it. `accounts`: yearRecord's. Pure.
 */
function yearPositions(year, accounts, ledgerValues, historyValues, opts) {
  const nameOf = r => String(r[LG.ACCOUNT]).trim(), tickerOf = r => String(r[LG.TICKER] || '').toUpperCase().trim(), days = {};
  historyValues.slice(1).forEach(r => {
    if (!r[0] || r[1] === HISTORY_TOTAL) return;
    const k = normalizeDateForCompare(r[0]) + '|' + String(r[1]).trim();
    (days[k] = days[k] || []).push({ ticker: String(r[2]).toUpperCase().trim(), qty: invNumber(r[3]), price: invNumber(r[4]), value: invNumber(r[5]) });
  });
  const byTicker = list => { const m = {}; (list || []).forEach(x => { m[x.ticker] = x; }); return m; };
  const ledger = withoutLaterSnapshots(ledgerValues, year), sales = computeHoldings(ledger, { usdRate: opts.usdRate, year: year, savings: opts.savings }).yearSales;
  const out = [], fromHistory = {};
  const add = (account, kind, ticker, x) => out.push(Object.assign({ account: account, kind: kind, ticker: ticker }, x));

  accounts.filter(a => a.asOf).forEach(a => {
    const rows = ledger.filter((r, i) => i && r[LG.DATE] && nameOf(r) === a.account).map(r => ({ r: r, type: r[LG.TYPE], key: normalizeDateForCompare(r[LG.DATE]), t: tickerOf(r) }))
      .sort((p, q) => (p.key < q.key ? -1 : p.key > q.key ? 1 : (q.type === 'Split') - (p.type === 'Split')));   // as computeHoldings
    if (a.balance) {
      const v = rows.filter(x => x.type === 'Valuation' && x.key === a.asOf).pop(), units = v ? invNumber(v.r[LG.QTY]) : 0;
      add(a.account, (opts.kinds || {})[accountKey(a.account)] || 'Balance', '', { qty: units || '', price: units ? a.endValue / units : '', value: a.endValue,
        bought: Math.max(a.netDeposits, 0), sold: Math.max(-a.netDeposits, 0), dividends: a.own.dividends / (a.pesos ? opts.rates.end : 1), gain: a.gain,
        note: a.pesos ? 'RD$' + Number(a.own.endValue).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' at ' + opts.rates.end.toFixed(2) : '' });
      return;
    }
    const held = days[a.asOf + '|' + a.account], at = byTicker(held);
    if (!held) { add(a.account, 'Balance', '', { value: a.endValue, gain: a.gain, note: 'Its positions of that day are not known' }); return; }
    fromHistory[a.account] = true;
    const costs = byTicker(computeHoldings([ledger[0]].concat(rows.filter(x => x.key <= a.asOf).map(x => x.r)), { usdRate: opts.usdRate, year: year }).positions);
    // where the year starts: from zero, from Portfolio History's day, from the Snapshot the account began with, or (null) with positions
    // whose value that day nobody knows
    const zero = !(a.startValue > 0), first = rows.filter(x => x.type === 'Snapshot' && x.key === a.from && x.t !== 'CASH');
    const snapshot = first.length && first.every(x => invNumber(x.r[LG.PRICE]) > 0) ? first.map(x => ({ ticker: x.t, value: invNumber(x.r[LG.QTY]) * invNumber(x.r[LG.PRICE]) })) : null;
    const start = days[a.from + '|' + a.account] || snapshot, before = zero ? {} : start ? byTicker(start) : null;
    const inYear = x => x.key.slice(0, 4) === String(year), inSpan = x => (zero ? x.key >= a.from : x.key > a.from) && x.key <= a.asOf;
    const total = (t, type, when) => rows.reduce((s, x) => s + (x.t === t && x.type === type && when(x) ? invNumber(x.r[LG.AMOUNT]) : 0), 0);
    const tickers = held.map(x => x.ticker).concat(rows.filter(x => inYear(x) && (x.type === 'Buy' || x.type === 'Sell' || x.type === 'Dividend')).map(x => x.t))
      .filter((t, i, all) => t && t !== 'CASH' && all.indexOf(t) === i);
    tickers.forEach(t => {
      const x = at[t] || { qty: 0, price: 0, value: 0 }, cost = costs[t], mine = rows.filter(m => m.t === t && inSpan(m)), s = sales[a.account + '|' + t];
      // the shares it had when the year started: this year's movements undone, newest first
      let shares = x.qty, moved = x.qty;
      for (let i = mine.length - 1; i >= 0; i--) {
        const q = invNumber(mine[i].r[LG.QTY]);
        if (mine[i].type === 'Split' && q > 0) shares /= q;
        else if (mine[i].type === 'Buy') { shares -= q; moved += q; } else if (mine[i].type === 'Sell') { shares += q; moved += q; }
      }
      const none = Math.abs(shares) <= Math.max(1e-6, moved * 1e-4), worth = before ? (before[t] || { value: 0 }).value : none ? 0 : null;
      const costKnown = cost && x.qty > 0 && Math.abs(cost.qty - x.qty) <= x.qty * 1e-3, last = rows.filter(m => m.t === t && m.type === 'Sell' && inYear(m)).pop();
      add(a.account, isCryptoPair(t) ? 'Crypto' : 'Stock/ETF', t, { qty: x.qty, price: x.price || (x.qty > 0 ? x.value / x.qty : ''), value: x.value, cost: costKnown ? cost.average * x.qty : '',
        bought: total(t, 'Buy', inYear), sold: total(t, 'Sell', inYear), dividends: total(t, 'Dividend', inYear), realized: s && s.sales ? s.realized : '',
        gain: worth === null ? '' : x.value + total(t, 'Sell', inSpan) + total(t, 'Dividend', inSpan) - total(t, 'Buy', inSpan) - worth, unknown: worth === null,
        note: [!x.qty && last ? 'Sold in full ' + last.key : '', worth === null ? heldBefore(year, a.from) : x.qty && none ? 'Bought in ' + year : '',
          s && s.noCost ? s.noCost + (s.noCost === 1 ? ' sale' : ' sales') + ' with no known cost' : ''].filter(Boolean).join('. ') });
    });
    const interest = total('', 'Dividend', inYear);   // IBKR's: a Dividend with no ticker
    if (at.CASH || interest) add(a.account, 'Cash', 'CASH', { value: at.CASH ? at.CASH.value : 0, dividends: interest, gain: interest || '', note: interest ? 'Interest, among the dividends' : '' });
  });

  const sum = k => out.reduce((t, x) => t + (Number(x[k]) || 0), 0), value = sum('value'), order = accounts.map(a => a.account);
  // v1.1.194 (asked): grouped by account and, in it, by Kind; they went by value, the crypto in among the stocks
  const KINDS = ['Cash', 'Stock/ETF', 'Crypto'];
  out.sort((p, q) => order.indexOf(p.account) - order.indexOf(q.account) || KINDS.indexOf(p.kind) - KINDS.indexOf(q.kind) || (Number(q.value) || 0) - (Number(p.value) || 0));
  const line = x => {
    const r = YEAR_POSITIONS_HEADERS.map(() => ''), known = typeof x.cost === 'number' && x.cost > 0, some = v => (v ? round2(v) : '');
    r[YP.year] = year; r[YP.account] = x.account; r[YP.kind] = x.kind; r[YP.ticker] = x.ticker; r[YP.qty] = x.qty === '' || x.qty === undefined ? '' : +Number(x.qty).toFixed(8);
    r[YP.price] = x.price ? +Number(x.price).toPrecision(10) : ''; r[YP.value] = round2(x.value); r[YP.weight] = value > 0 ? round6(x.value / value) : '';
    if (known) {
      r[YP.average] = x.qty > 0 ? +(x.cost / x.qty).toPrecision(10) : ''; r[YP.cost] = round2(x.cost);
      const gain = x.unrealized === undefined ? x.value - x.cost : x.unrealized;
      r[YP.unrealized] = round2(gain); r[YP.unrealizedPct] = round6(gain / x.cost);
    }
    r[YP.bought] = some(x.bought); r[YP.sold] = some(x.sold); r[YP.dividends] = some(x.dividends); r[YP.realized] = round2(x.realized); r[YP.gain] = round2(x.gain);
    r[YP.notes] = x.note || '';
    return r;
  };
  if (!out.length) return { rows: [], fromHistory: fromHistory };
  const costed = out.filter(x => typeof x.cost === 'number'), unknown = out.filter(x => x.unknown).length;
  const totalRow = line({ account: HISTORY_TOTAL, kind: '', ticker: '', value: value, cost: sum('cost') || '', unrealized: costed.reduce((t, x) => t + x.value - x.cost, 0),
    bought: sum('bought'), sold: sum('sold'), dividends: sum('dividends'), realized: out.some(x => typeof x.realized === 'number') ? sum('realized') : '',
    gain: unknown ? '' : sum('gain'), note: unknown ? unknown + (unknown === 1 ? ' position' : ' positions') + " without a Year gain: the whole year's is in Investment Years"
      : 'Value: End US$ of Investment Years. Year gain: before fees' });
  return { rows: [totalRow].concat(out.map(line)), fromHistory: fromHistory };
}

const isSavingsRow = r => String(r[YC.status]).trim().toLowerCase() === YEAR_SAVINGS, isWithSavingsRow = r => String(r[YC.account]).trim().toUpperCase() === YEAR_WITH_SAVINGS;
/** Investment Years as kept: { year: { status, rateStart, rateEnd, total, accounts } } — only the years with a TOTAL row. Pure. */
function readYearRecords(values) {
  const out = {};
  values.slice(1).forEach(r => {
    const year = Number(r[YC.year]), name = String(r[YC.account]).trim();
    if (!(year > 1900) || !name || isSavingsRow(r) || isWithSavingsRow(r)) return;   // v1.1.200: never one of the investments
    const y = out[year] = out[year] || { total: null, accounts: [] };
    if (name.toUpperCase() === HISTORY_TOTAL) y.total = r; else y.accounts.push(r);
  });
  Object.keys(out).forEach(k => {
    const y = out[k];
    if (!y.total) { delete out[k]; return; }
    y.status = String(y.total[YC.status]).trim().toLowerCase(); y.rateStart = invNumber(y.total[YC.rateStart]); y.rateEnd = invNumber(y.total[YC.rateEnd]);
  });
  return out;
}

/** The note of a position whose value when the year started nobody knows (Year gain's header says why it is empty). Pure. */
function heldBefore(year, from) { return 'Held before ' + (from > year + YEAR_TURN_TO ? from : year); }

/** The US$ rate each year started with, { year: rate }, from the years kept (readYearRecords): the one before's last, or the one typed. Pure. */
function recordedRates(records, thisYear) {
  const rates = {};
  Object.keys(records).map(Number).sort((a, b) => a - b).forEach(y => {
    if (records[y].rateEnd && y < thisYear) rates[y + 1] = records[y].rateEnd;
    if (records[y].rateStart) rates[y] = records[y].rateStart;
  });
  return rates;
}
/** A record sheet's values, header included; [[]] when it isn't there. */
function readYearSheet(name, width) {
  const s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  return s && s.getLastRow() > 1 ? s.getRange(1, 1, s.getLastRow(), width).getValues() : [[]];
}

/** A year kept → as investmentYears gives it, for Holdings' "By year". Pure. */
function yearFromRecord(year, record) {
  const rate = record.rateEnd ? ((record.rateStart || record.rateEnd) + record.rateEnd) / 2 : 0, num = v => (typeof v === 'number' ? v : null);
  const read = r => {
    const start = num(r[YC.startUsd]), end = num(r[YC.endUsd]), gain = num(r[YC.gainUsd]), known = start !== null && end !== null && gain !== null;
    const pesos = String(r[YC.cur]).toUpperCase() === 'DOP', usd = v => invNumber(v) / (pesos && rate ? rate : 1), day = v => (v ? normalizeDateForCompare(v) : '');
    return { startValue: start, endValue: end, gain: gain, periodReturn: num(r[YC.backUsd]), netDeposits: pesos && known ? +(end - start - gain).toFixed(2) : usd(r[YC.deposits]),
      dividends: usd(r[YC.dividends]), fees: usd(r[YC.fees]), realized: usd(r[YC.realized]), sales: r[YC.realized] === '' ? 0 : 1, salesNoCost: 0,
      from: day(r[YC.from]), to: day(r[YC.to]), kept: String(r[YC.notes] || '') };
  };
  return Object.assign({ year: year, running: false, status: record.status, missing: [], accounts: record.accounts.map(r => Object.assign({ account: String(r[YC.account]).trim() }, read(r)))
    .sort((a, b) => (b.endValue || 0) - (a.endValue || 0)) }, read(record.total));   // By year goes by value
}

/** Rewrites one year's rows of a record sheet (made if it isn't there), newest year first; every other row stays as it is. */
function writeYearRows(name, headers, year, rows) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  const last = sheet.getLastRow(), kept = (last > 1 ? sheet.getRange(2, 1, last - 1, headers.length).getValues() : []).filter(r => r.some(v => v !== '') && Number(r[0]) !== year);
  const all = rows.concat(kept).map((r, i) => ({ r: r, i: i })).sort((a, b) => (Number(b.r[0]) || 0) - (Number(a.r[0]) || 0) || a.i - b.i).map(x => x.r);
  replaceRows(sheet, all, headers.length);
}

/**
 * Every refresh: the years that ended and are not final are worked out again and written if they changed. → { rates (for investmentYears),
 * years (those kept, as "By year" shows them), warnings }. Nothing is written the rest of the year: one read.
 */
function keepInvestmentYears(ledgerValues, historyValues, opts) {
  const today = opts.today, thisYear = Number(today.slice(0, 4)), warnings = [];
  const records = readYearRecords(readYearSheet(YEARS_SHEET, YEARS_HEADERS.length));
  // v1.1.200: Transactions, read once and only for a year with something still open, when there are savings accounts
  let interest = null;
  const readInterest = () => (interest = interest || ((opts.savings || []).length && opts.readInterest ? opts.readInterest() : []));
  const text = rows => JSON.stringify(rows.map(r => r.map(v => (v instanceof Date ? normalizeDateForCompare(v) : typeof v === 'number' ? +v.toPrecision(10) : String(v)))));
  const keep = (name, headers, year, list, what) => {
    const rows = list.map(r => r.map(cellText));   // an account or a ticker may come from a broker's report
    if (text(readYearSheet(name, headers.length).filter(r => Number(r[0]) === year)) === text(rows)) return;
    writeYearRows(name, headers, year, rows);
    Logger.log('🗓️ ' + name + ': ' + year + ' written, ' + what);
  };
  for (let year = FIRST_YEAR_KEPT; year <= thisYear; year++) {
    const was = records[year], before = records[year - 1], next = year + 1;
    const closed = was && was.status === YEAR_FINAL;
    if ((closed && today > next + YEAR_CLOSE_LATEST) || today < year + YEAR_TURN_FROM) continue;
    if (!(opts.usdRate > 0)) { Logger.log('Investment Years: ' + year + ' waits, there is no US$ rate'); continue; }
    if (closed) {   // v1.1.200: until March 31 its savings rows are still completed, and nothing else of it
      const rows = readYearSheet(YEARS_SHEET, YEARS_HEADERS.length).filter(r => Number(r[0]) === year), full = completedYear(year, rows, was, ledgerValues, Object.assign({}, opts, { readInterest: readInterest }));
      if (full) keep(YEARS_SHEET, YEARS_HEADERS, year, full, 'its savings');
      continue;
    }
    // the rate the year starts with is the one the year before ended with, or the one you type; the last one, January 1's
    const rateStart = (was && was.rateStart) || (before && before.rateEnd) || 0;
    const rateEnd = today <= next + '-01-01' ? opts.usdRate : (was && was.rateEnd) || (today <= next + YEAR_TURN_TO ? opts.usdRate : 0);
    const record = yearRecord(year, ledgerValues, historyValues, Object.assign({}, opts, { interest: readInterest(), rateStart: rateStart, rateEnd: rateEnd }));
    if (!record) continue;
    const added = record.positions.length ? record.positions[0][YP.value] : 0;
    if (record.endValue !== null && Math.abs(added - record.endValue) > 1) {
      warnings.push('Year-end Positions ' + year + ': its positions add up to US$' + added.toFixed(2) + ' and Investment Years says US$' + record.endValue.toFixed(2));
    }
    // the positions first: the Status that says the year is done goes in last, so a run cut in between does it again
    keep(YEAR_POSITIONS_SHEET, YEAR_POSITIONS_HEADERS, year, record.positions, record.status);
    keep(YEARS_SHEET, YEARS_HEADERS, year, record.years, record.status);
    records[year] = readYearRecords([[]].concat(record.years))[year];
  }
  const years = {};
  Object.keys(records).map(Number).filter(y => y < thisYear).forEach(y => { years[y] = yearFromRecord(y, records[y]); });
  return { rates: recordedRates(records, thisYear), years: years, warnings: warnings };
}

/**
 * What each row's look depends on, to style a record sheet only when that changes (a year still preliminary has new figures at every
 * update, and styling both sheets took 10 s): the TOTAL rows, the currency, a rate to type. The colors of a gain follow it by themselves.
 */
const isTotalRow = r => String(r[YC.account]).trim().toUpperCase() === HISTORY_TOTAL;   // the same column in both sheets
const rateToType = (r, c) => r[c] === '' && isTotalRow(r) && String(r[YC.status]).trim().toLowerCase() === YEAR_PRELIMINARY;
const yearsLook = r => [isTotalRow(r), isSavingsRow(r), isWithSavingsRow(r), String(r[YC.cur]).toUpperCase(), rateToType(r, YC.rateStart), rateToType(r, YC.rateEnd)].join();
const yearPositionsLook = r => [isTotalRow(r), r[YP.year], r[YP.account], r[YP.kind]].join();   // v1.1.194: where each group starts
// v1.1.194 (asked): a color per account, in its own cell alone, the same in both sheets and every year. By its place in Investment Accounts
// (a new one at the end changes no other's); savings aside, with their own. No green, red or yellow: a gain, a loss, preliminary
const ACCOUNT_TINTS = [['#DCE8FB', '#1E4E9E'], ['#FCE4D0', '#84400C'], ['#FADFEB', '#8E2456'], ['#E8DFFA', '#5630A0'], ['#E9DFD4', '#5E4330'], ['#CFEFF6', '#0B5566'], ['#D9DFE8', '#37455A']];
const SAVINGS_TINTS = [5, 4, 6].map(i => ACCOUNT_TINTS[i]);   // v1.1.200 (asked): the last ones, that only a fifth investment account takes
function accountTints(accounts) {
  const savings = new Set(savingsAccounts(accounts).map(a => accountKey(a.account))), out = {};
  const keys = accounts.map(a => accountKey(a.account)).filter((k, i, all) => all.indexOf(k) === i), paint = (list, tints) => list.forEach((k, i) => { out[k] = tints[i % tints.length]; });
  paint(keys.filter(k => !savings.has(k)), ACCOUNT_TINTS); paint(keys.filter(k => savings.has(k)), SAVINGS_TINTS);
  return out;
}
const tintOf = (r, tints) => (!isTotalRow(r) && tints[accountKey(r[YC.account])]) || null;
// v1.1.200 (reported: they ran over the columns next to them): the Notes column, the last one, as wide as its longest text needs; past the
// widest, in more lines
const notesWidth = texts => Math.min(Math.max(300, Math.ceil(Math.max.apply(null, [0].concat(texts.map(t => String(t).length))) * 5.8) + 16), 560);
function styleRecordIfChanged(sheet, style, look, tints, opts) {
  const last = sheet.getLastRow(), rows = last > 1 ? sheet.getRange(2, 1, last - 1, Math.max(YC.rateEnd + 1, sheet.getLastColumn())).getValues() : [];
  return styleIfChanged(sheet, s => style(s, tints), Object.assign({}, opts, { extra: textHash(rows.map(r => look(r) + (tintOf(r, tints) || '')).join('|') + notesWidth(rows.map(r => r[(look === yearsLook ? YC : YP).notes]))) }));
}

/** Both sheets' look, by what their rows say: header in three colors, a TOTAL row per year, gains green or red. */
function styleRecordSheet(sheet, o) {
  const T = DASH_THEME, n = o.headers.length, max = Math.max(sheet.getMaxRows() - 1, 1), last = sheet.getLastRow(), border = SpreadsheetApp.BorderStyle;
  const rows = last > 1 ? sheet.getRange(2, 1, last - 1, n).getValues() : [], total = o.total || isTotalRow, faint = o.faint || (() => false);
  styleHeader(sheet, n);
  sheet.setHiddenGridlines(true);   // v1.1.194: as Holdings
  sheet.getRange(1, 1, 1, n).setBackgrounds([o.headers.map((h, i) => (i >= o.grey ? '#4B5B73' : i >= o.teal[0] && i <= o.teal[1] ? HOLDINGS_TEAL : T.navy))])
    .setFontFamily('Roboto').setFontSize(9);
  sheet.setFrozenColumns(2);   // Year and Account stay in sight at FHD
  // the cells of a column that go green or red: all of it, or the runs of rows between the faint ones
  const cells = c => {
    if (!rows.some(r => faint(c, r))) return [sheet.getRange(2, c + 1, max, 1)];
    const starts = rows.map((r, k) => k).filter(k => !faint(c, rows[k]) && (!k || faint(c, rows[k - 1])));
    return starts.map(k => { let to = k; while (to + 1 < rows.length && !faint(c, rows[to + 1])) to++; return sheet.getRange(k + 2, c + 1, to - k + 1, 1); });
  };
  const signed = [].concat.apply([], o.signed.map(cells)), rule = () => SpreadsheetApp.newConditionalFormatRule();
  sheet.setConditionalFormatRules([rule().whenNumberGreaterThan(0).setFontColor(T.good).setRanges(signed).build(),
    rule().whenNumberLessThan(0).setFontColor(T.bad).setRanges(signed).build()].concat(o.rules || []));
  const all = sheet.getRange(2, 1, max, n);
  all.setFontFamily('Roboto').setFontSize(9).setFontWeight('normal').setFontColor('#1F2937').setBackground('#FFFFFF').setVerticalAlignment('middle')
    .setHorizontalAlignment('right').setBorder(false, false, false, false, false, false);
  sheet.getRange(1, 1, 1, n).setHorizontalAlignment('right');
  // v1.1.194 (reported: some headers centered, others not): as Holdings, texts at the left and figures at the right, header and column alike
  o.left.forEach(c => sheet.getRange(1, c + 1, max + 1, 1).setHorizontalAlignment('left'));
  o.notes.forEach(([c, text]) => sheet.getRange(1, c + 1).setNote(text));
  o.widths.concat(notesWidth(rows.map(r => r[n - 1]))).forEach((w, i) => sheet.setColumnWidth(i + 1, w));
  sheet.getRange(2, n, max, 1).setWrap(true);
  if (!rows.length) return;
  const data = sheet.getRange(2, 1, rows.length, n), tint = rows.map(r => tintOf(r, o.tints)), isAccount = (i, k) => i === YC.account && tint[k];
  data.setNumberFormats(rows.map((r, k) => o.headers.map((h, i) => o.format(i, r, rows[k - 1]))));
  if (max > rows.length) sheet.getRange(rows.length + 2, 1, max - rows.length, n).setNumberFormat('General');   // v1.1.202: no hidden text left where a longer list was
  data.setBackgrounds(rows.map((r, k) => o.headers.map((h, i) => (isAccount(i, k) ? tint[k][0] : o.input(i, r) ? T.input : total(r) ? '#E3EEF0' : k % 2 ? T.stripe : '#FFFFFF'))));
  data.setFontColors(rows.map((r, k) => o.headers.map((h, i) => (isAccount(i, k) ? tint[k][1] : o.bold.indexOf(i) !== -1 ? T.navy : i >= o.grey || o.muted.indexOf(i) !== -1 || faint(i, r) ? '#5F6B7A' : '#1F2937'))));
  o.bold.forEach(c => sheet.getRange(2, c + 1, rows.length, 1).setFontWeight('bold'));
  const over = (k, color) => sheet.getRange(k + 2, 1, 1, n).setBorder(true, null, null, null, null, null, color, border.SOLID);
  rows.forEach((r, k) => {
    if (total(r)) over(k, HOLDINGS_TEAL).setFontWeight('bold');
    else if (o.part) { if (o.part(r) !== o.part(rows[k - 1] || r)) over(k, '#7F93A3'); }   // v1.1.200: where the savings start
    else if (o.kind !== undefined && k) {   // v1.1.194: a line where a group starts, darker where the account changes
      if (r[YP.account] !== rows[k - 1][YP.account]) over(k, '#7F93A3'); else if (r[o.kind] !== rows[k - 1][o.kind]) over(k, '#C5CFD8');
    }
  });
}
const RECORD_USD = '"US$"#,##0.00;"−US$"#,##0.00;"—"', RECORD_USD_SIGNED = '"▲ US$"#,##0.00;"▼ US$"#,##0.00;"US$"0.00', RECORD_PCT_SIGNED = '"▲ "0.0%;"▼ "0.0%;0.0%';
function styleYearsSheet(sheet, tints) {
  const pesos = r => String(r[YC.cur]).toUpperCase() === 'DOP', money = f => (r => (pesos(r) ? f.replace(/US\$/g, 'RD$') : f)), plain = money(RECORD_USD), signed = money(RECORD_USD_SIGNED);
  const status = sheet.getRange(2, YC.status + 1, Math.max(sheet.getMaxRows() - 1, 1), 1), chip = (t, bg, fg) => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(t).setBackground(bg).setFontColor(fg).setRanges([status]).build();
  const formats = {};
  [YC.start, YC.deposits, YC.dividends, YC.fees, YC.end].forEach(c => { formats[c] = plain; });
  [YC.realized, YC.gain].forEach(c => { formats[c] = signed; });
  [YC.startUsd, YC.endUsd].forEach(c => { formats[c] = () => RECORD_USD; });
  formats[YC.gainUsd] = () => RECORD_USD_SIGNED;
  [YC.back, YC.backUsd].forEach(c => { formats[c] = () => RECORD_PCT_SIGNED; });
  [YC.rateStart, YC.rateEnd].forEach(c => { formats[c] = () => '0.00'; });
  [YC.from, YC.to].forEach(c => { formats[c] = () => 'yyyy-MM-dd'; });
  formats[YC.year] = () => '0';
  styleRecordSheet(sheet, { headers: YEARS_HEADERS, teal: [YC.startUsd, YC.backUsd], grey: YC.rateStart, left: [YC.year, YC.account, YC.status, YC.cur, YC.notes],
    // an account in US$: these four say again what is at their left
    faint: (c, r) => c >= YC.startUsd && c <= YC.backUsd && !isTotalRow(r) && !isWithSavingsRow(r) && !pesos(r), tints: tints,
    total: r => isTotalRow(r) || isWithSavingsRow(r), part: isSavingsRow,   // v1.1.200
    bold: [YC.account], muted: [], signed: [YC.realized, YC.gain, YC.back, YC.gainUsd, YC.backUsd], format: (c, r) => (formats[c] ? formats[c](r) : 'General'),
    // a rate only you can give: where to type it
    input: (c, r) => (c === YC.rateStart || c === YC.rateEnd) && rateToType(r, c), rules: [chip(YEAR_FINAL, '#E8F5E9', '#256B29'), chip(YEAR_PRELIMINARY, '#FEF3C7', '#7A4A0A'), chip(YEAR_SAVINGS, '#EEF1F5', '#4B5B73')],
    widths: [50, 140, 92, 46, 100, 100, 82, 100, 78, 100, 108, 74, 92, 92, 100, 84, 78, 74, 84, 84],
    notes: [[YC.status, 'preliminary: worked out again at every update. final: never touched again.\n\nTo have a final year worked out again, set the Status of its TOTAL row to preliminary and run 📊 Tracker › 📈 Refresh Investments.'],
      [YC.start, 'In the account\'s own currency (Cur.); the TOTAL, in US$.'],
      [YC.dividends, 'Of a savings account, its interest less what was withheld from it: its Gain too. Those accounts are in no figure of the TOTAL.'],
      [YC.startUsd, 'In US$: Start at Rate start, End at Rate end, and each deposit in pesos at a rate between both, by its date.'],
      [YC.from, 'The day of the value in Start; To, of the one in End.'],
      [YC.rateStart, 'RD$ per US$ on January 1: the rate the year before ended with. The first year has none before it: type it in its TOTAL row (yellow).'],
      [YC.rateEnd, 'RD$ per US$ of the Dashboard on the January 1 after. Another one can be typed in the TOTAL row while the year is preliminary, from January 2 on.']] });
  status.clearDataValidations();
  // the list only in the TOTAL rows, the ones whose Status is read: on the whole column, every empty row had its arrow
  const last = sheet.getLastRow(), list = SpreadsheetApp.newDataValidation().requireValueInList([YEAR_PRELIMINARY, YEAR_FINAL], true).setAllowInvalid(true).build();
  (last > 1 ? sheet.getRange(2, YC.account + 1, last - 1, 1).getValues() : []).forEach((r, i) => {
    if (String(r[0]).trim().toUpperCase() === HISTORY_TOTAL) sheet.getRange(i + 2, YC.status + 1).setDataValidation(list);
  });
}
// v1.1.202 (asked): the account and the Kind said once, where each group starts, and the year with the account. The other rows still have
// them, out of sight: the sheet is read back, and a filter or a formula needs them in every row. Their color says whose they are
const saidAbove = (c, r, above) => !!above && c <= YP.kind && r[YP.year] === above[YP.year] && r[YP.account] === above[YP.account] && (c !== YP.kind || r[YP.kind] === above[YP.kind]);
function styleYearPositionsSheet(sheet, tints) {
  const price = USD_PRICE_FORMAT, formats = { [YP.year]: '0', [YP.qty]: '#,##0.########', [YP.average]: price, [YP.cost]: RECORD_USD, [YP.price]: price, [YP.value]: RECORD_USD, [YP.weight]: '0.0%',
    [YP.unrealized]: RECORD_USD_SIGNED, [YP.unrealizedPct]: RECORD_PCT_SIGNED, [YP.bought]: RECORD_USD, [YP.sold]: RECORD_USD, [YP.dividends]: RECORD_USD, [YP.realized]: RECORD_USD_SIGNED, [YP.gain]: RECORD_USD_SIGNED };
  styleRecordSheet(sheet, { headers: YEAR_POSITIONS_HEADERS, teal: [YP.bought, YP.gain], grey: YP.notes, left: [YP.year, YP.account, YP.kind, YP.ticker, YP.notes],
    bold: [YP.account, YP.ticker], muted: [YP.kind], kind: YP.kind, tints: tints, signed: [YP.unrealized, YP.unrealizedPct, YP.realized, YP.gain], format: (c, r, above) => (saidAbove(c, r, above) ? ';;;' : formats[c] || 'General'), input: () => false,
    widths: [50, 140, 86, 86, 120, 96, 96, 100, 100, 66, 106, 80, 96, 96, 86, 106, 106],
    notes: [[YP.account, 'Said once, where each account starts, like its Kind. Every row has both: click a cell to see it, and filters and formulas work.'],
      [YP.value, 'Everything here is in US$, funds and pension too: what they were in pesos is in Notes.'], [YP.bought, 'Purchases of the year; for a fund or a pension, what you put in less what you took out.'],
      [YP.gain, 'What it gave in the year: value + sold + dividends − bought − what it was worth when the year started. Empty for one "Held before" the year: nobody knows what it was worth that day. Fees are in Investment Years, by account.']] });
}
