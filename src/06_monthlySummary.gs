/**
 * MONTHLY SUMMARY EMAIL — v1.1.26
 *
 * Sent on the 1st of each month about the PREVIOUS calendar month — the same
 * period as the Dashboard's month columns and as a monthly salary. By the
 * time it runs (the hour chosen in the Setup Wizard), the 6 AM update of the
 * 1st has already swept the whole previous month (see computeDailyWindow()),
 * so the month's last day is included.
 *
 * Same rules as the Dashboard and the daily email: spending = Transaction and
 * Transfer rows with a category other than "Exclude" (or Investments & savings, v1.1.70), in DOP-equivalent at
 * the Dashboard's rates. Uses the email kit in 05_dailySummary.gs.
 *
 * Menu "🗓️ Send Monthly Summary Now" sends the last complete month on demand.
 */
const SUMMARY_SUBSCRIPTIONS_CATEGORY = 'Subscriptions';   // v1.1.70 (was 'Streaming & Subscriptions')
const MONTHLY_TOP_DAYS = 3;          // v1.1.141: the highest days named under the calendar
const MONTHLY_HEAT_PERCENTILE = 0.9; // v1.1.141: the calendar's darkest shade starts here, not at the single highest day
const MONTHLY_WAS_RATIO = 2;         // v1.1.141: a category at 2× (or ½) last month's says "was RD$…", not "+900%"


/**
 * v1.1.200: spending added up by store, not by the text the bank wrote: storeEntry gives the entry to add to, storeList one per store with the
 * shortest of its names, the highest first. Someone you sent money to goes by their exact name: two people can begin alike. Pure.
 */
function storeEntry(by, merchant, purchase) {
  const k = (purchase && storeKey(merchant)) || merchant, e = by[k] || (by[k] = { key: k, merchant: merchant, store: false, total: 0, count: 0 });
  if (purchase) e.store = true;
  return e;
}
function storeList(by) {
  const out = [];
  Object.keys(by).sort((a, b) => a.length - b.length).forEach(k => {
    const e = by[k], same = e.store && out.filter(x => x.store && sameStore(x.key, k))[0];
    if (same) { same.total += e.total; same.count += e.count; } else out.push(Object.assign({}, e));
  });
  return out.sort((a, b) => b.total - a.total);
}

/** Everything the monthly email needs. Pure — see tests/. opts as computeDailySummary() plus optional `month` (a Date in it). */
function computeMonthlySummary(values, opts) {
  const rates = opts.rates;
  const ref = opts.today;
  const month = opts.month
    ? new Date(opts.month.getFullYear(), opts.month.getMonth(), 1, 12)
    : new Date(ref.getFullYear(), ref.getMonth() - 1, 1, 12);
  const monthKeyOf = d => normalizeDateForCompare(d).slice(0, 7);
  const monthKey = monthKeyOf(month);
  const prevMonth = new Date(month.getFullYear(), month.getMonth() - 1, 1, 12);
  const prevKey = monthKeyOf(prevMonth);
  const lastKeys = [1, 2, 3].map(k => monthKeyOf(new Date(month.getFullYear(), month.getMonth() - k, 1, 12)));
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const toDop = (amount, cur) => (Number(amount) || 0) * ({ USD: rates.USD, EUR: rates.EUR, COP: rates.COP }[cur] || 1);

  const m = {
    month: month, monthKey: monthKey, prevMonth: prevMonth, daysInMonth: daysInMonth,
    netIncomeDop: Number(opts.netIncomeDop) || 0,
    spent: 0, byCategory: {}, byDay: new Array(daysInMonth + 1).fill(0), byDayToDay: new Array(daysInMonth + 1).fill(0),
    byBank: {}, merchants: {}, subs: {},
    prevSubs: {}, prevByCategory: {}, monthTotals: {}, dayToDayTotals: {}, dayMerchants: {},
    fixed: 0, variable: 0, transfersOut: 0, transfersCount: 0, openCount: 0, openTotal: 0,
    placeholders: 0, unmatchedReversals: 0, purchases: 0, biggest: null,
    missed: { total: 0 }
  };

  const byMonth = {};   // v1.1.191: for the usual month
  const monthRows = [], recentRows = [];   // v1.1.104: for the cashback left on the table and the recurring charges
  // v1.1.189: a split purchase is one: its merchant without the "↳", one payment, one purchase of all its parts
  const splits = splitIndex(values), paid = {}, bought = {};
  const subscribed = {};   // v1.1.200
  const first = (seen, id) => { if (!id) return 1; if (seen[id]) return 0; seen[id] = true; return 1; };
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!r[TX_COL.DATE]) continue;
    const key = normalizeDateForCompare(r[TX_COL.DATE]);
    const mk = key.slice(0, 7);
    const type = r[TX_COL.TYPE] || 'Transaction';
    const saved = canonicalCategory(r[TX_COL.CATEGORY]);   // v1.1.144: case and spaces as the Dashboard's SUMIFS
    const open = type === 'Transfer' && saved === '', cat = open ? OPEN_TRANSFERS_LABEL : saved;   // v1.1.175: counted, as in the Dashboard
    const amt = toDop(r[TX_COL.AMOUNT], r[TX_COL.CURRENCY]);
    const merchant = splitMerchant(r[TX_COL.MERCHANT]);
    const part = splits.of(r), whole = toDop(part.whole, r[TX_COL.CURRENCY]);
    const bank = String(r[TX_COL.BANK] || '');
    const spend = (type === 'Transaction' || type === 'Transfer' || type === 'Incoming') && isSpendingCategory(cat);   // v1.1.51; v1.1.70: nor Investments & savings
    if (spend) {
      m.monthTotals[mk] = (m.monthTotals[mk] || 0) + amt;
      const sums = byMonth[mk] || (byMonth[mk] = {}); sums[cat] = (sums[cat] || 0) + amt;
    }
    if (spend && isDayToDay(type, cat)) m.dayToDayTotals[mk] = (m.dayToDayTotals[mk] || 0) + amt;   // v1.1.141

    if (mk === monthKey) {
      if (spend) {
        m.spent += amt;
        m.byCategory[cat] = (m.byCategory[cat] || 0) + amt;
        m.byDay[Number(key.slice(8, 10))] += amt;
        if (isDayToDay(type, cat)) {   // calendar colours: no rent/bill spikes; v1.1.202: nor transfers
          const d = Number(key.slice(8, 10));
          m.byDayToDay[d] += amt;
          const dm = m.dayMerchants[d] || (m.dayMerchants[d] = {});   // v1.1.141: what made a day high
          storeEntry(dm, merchant, true).total += amt;
        }
        m.byBank[bank] = (m.byBank[bank] || 0) + amt;
        const g = storeEntry(m.merchants, merchant, type === 'Transaction');
        g.total += amt; g.count += first(paid, part.purchase);
        if (isFixedCategory(cat)) m.fixed += amt; else if (!open) m.variable += amt;   // v1.1.70: one list of fixed categories
        if (amt > 0 && type === 'Transaction') {
          const id = part.purchase, sum = (id && bought[id] || 0) + amt;
          if (!id || !bought[id]) m.purchases++;
          if (id) bought[id] = sum;
          if (!m.biggest || sum > m.biggest.amount) m.biggest = { merchant: merchant, amount: sum, bank: bank, date: key };
        }
        if (cat === SUMMARY_SUBSCRIPTIONS_CATEGORY) {
          const sg = storeEntry(m.subs, merchant, true);
          sg.total += amt; if (amt > 0) sg.count += first(subscribed, part.purchase);
        }
        if (!open) monthRows.push({ day: key, bank: bank, merchant: merchant, category: cat, amount: amt, type: type, whole: whole });   // v1.1.104
      }
      if (type === 'Transfer' && !isReservedCategory(cat)) { m.transfersOut += amt; m.transfersCount++; }
      if (open) { m.openCount++; m.openTotal += amt; }
      if (merchant === GARBLED_PLACEHOLDER) m.placeholders++;
      if (merchant === REVERSAL_UNMATCHED) m.unmatchedReversals++;
    }
    if (spend && mk === prevKey) {
      m.prevByCategory[cat] = (m.prevByCategory[cat] || 0) + amt;
      if (cat === SUMMARY_SUBSCRIPTIONS_CATEGORY) storeEntry(m.prevSubs, merchant, true);
    }
    if (spend && !open && (mk === monthKey || lastKeys.indexOf(mk) !== -1)) recentRows.push({ day: key, bank: bank, merchant: merchant, category: cat, amount: amt, type: type, purchase: part.purchase });
  }

  // comparisons
  m.prevTotal = m.monthTotals[prevKey] || 0;
  const usual = usualMonth(byMonth, monthKey, monthKeyOf(ref), opts.usualPerYear);   // v1.1.191: the Dashboard's, not the three months before
  m.usualTotal = usual.total;
  m.usualMonths = usual.months.length;
  m.usualPerYear = !!opts.usualPerYear;   // v1.1.201
  m.vsPrev = m.prevTotal > 0 ? m.spent / m.prevTotal - 1 : null;
  m.vsUsual = m.usualTotal > 0 ? m.spent / m.usualTotal - 1 : null;
  m.leftOver = m.netIncomeDop > 0 ? m.netIncomeDop - m.spent : null;
  m.savingsRate = m.netIncomeDop > 0 ? m.leftOver / m.netIncomeDop : null;
  m.incomeUsed = m.netIncomeDop > 0 ? m.spent / m.netIncomeDop : null;
  // v1.1.141: day-to-day spending (no fixed categories) per day, against the usual months' (each over its own days)
  m.perDay = m.byDayToDay.reduce((a, v) => a + v, 0) / daysInMonth;
  const usualDays = usual.months.reduce((a, k) => a + new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)), 0).getDate(), 0);
  m.usualPerDay = usualDays ? usual.months.reduce((a, k) => a + (m.dayToDayTotals[k] || 0), 0) / usualDays : null;
  // v1.1.141: the highest days, each with what weighed most that day (an email has no hover to tell)
  m.topDays = m.byDayToDay.map((v, d) => ({ day: d, amount: v })).filter(x => x.day > 0 && x.amount > 0)
    .sort((a, b) => b.amount - a.amount || a.day - b.day).slice(0, MONTHLY_TOP_DAYS).map(x => {
      const top = storeList(m.dayMerchants[x.day] || {})[0] || { merchant: '', total: 0 };
      return { day: x.day, amount: x.amount, merchant: top.merchant, merchantAmount: top.total };
    });

  m.categories = Object.keys(m.byCategory).map(c => ({
    cat: c, amount: m.byCategory[c], share: m.spent > 0 ? m.byCategory[c] / m.spent : 0,
    prev: m.prevByCategory[c] || 0, usual: usual.byCategory[c] || 0,
    fixed: isFixedCategory(c)
  })).sort((a, b) => b.amount - a.amount);
  m.topMerchants = storeList(m.merchants).slice(0, 8);
  // v1.1.200: by store, not by the text of its name: banks write it another way each month (capitals, the country, a code), and one paid
  // every month was "new this month" each time
  const before = Object.keys(m.prevSubs);
  m.subscriptions = storeList(m.subs).map(x => Object.assign({ recurring: before.some(k => sameStore(k, x.key)) }, x));
  m.subscriptionsTotal = m.subscriptions.reduce((a, x) => a + x.total, 0);
  m.banks = Object.keys(m.byBank).map(b => ({ bank: b, amount: m.byBank[b] })).sort((a, b) => b.amount - a.amount);
  // v1.1.104: each purchase against the best of your cards that day — its program's rules and the day's promotions
  const missed = missedCashback(monthRows, opts.cards || [], opts.promotions || []);
  m.missed = { total: missed.total };
  m.cashbackEarned = missed.earned;   // v1.1.141
  m.hasCards = (opts.cards || []).length > 0;
  m.missedList = missed.list;
  m.recurring = recurringCharges(recentRows, monthKey);
  // v1.1.106: the promotions of your cards in the month that starts (the email goes out on its 1st), to plan with
  const nextStart = rewardsDayKey(new Date(month.getFullYear(), month.getMonth() + 1, 1, 12));
  m.monthPromotions = periodPromotions(opts.promotions || [], nextStart, promoMonthEnd(nextStart), opts.cards || []);
  m.nextMonth = new Date(month.getFullYear(), month.getMonth() + 1, 1, 12);
  m.noPromotions = banksWithoutPromotions(opts.sharedBanks || {}, opts.promotions || [], nextStart, opts.cards || []);   // v1.1.200

  // year to date (same year, up to this month)
  const year = String(month.getFullYear());
  const ytdKeys = Object.keys(m.monthTotals).filter(k => k.slice(0, 4) === year && k <= monthKey && m.monthTotals[k] > 0);
  m.ytdTotal = ytdKeys.reduce((a, k) => a + m.monthTotals[k], 0);
  m.ytdMonths = ytdKeys.length;
  m.ytdAverage = m.ytdMonths ? m.ytdTotal / m.ytdMonths : 0;
  m.ytdSavingsRate = m.netIncomeDop > 0 && m.ytdMonths ? 1 - m.ytdTotal / (m.netIncomeDop * m.ytdMonths) : null;

  m.recommendations = monthlyRecommendations(m);
  m.investments = opts.investments || null;   // v1.1.32
  m.lastRun = opts.lastRun || null;
  m.now = opts.now || ref;
  return m;
}

/** Fixed rules → [{tone, text}]. */
function monthlyRecommendations(m) {
  const out = [];
  const name = SUMMARY_MONTHS_FULL[m.month.getMonth()];
  const prevName = SUMMARY_MONTHS_FULL[m.prevMonth.getMonth()];
  if (m.savingsRate !== null) {
    if (m.savingsRate < 0) out.push({ tone: 'bad', text: 'You spent ' + summaryMoney(-m.leftOver) + ' more than your net income in ' + name + '.' });
    else if (m.savingsRate < 0.1) out.push({ tone: 'warn', text: 'Only ' + summaryPct(m.savingsRate) + ' of your net income was left over (' + summaryMoney(m.leftOver) + ').' });
    else out.push({ tone: 'good', text: 'You kept ' + summaryPct(m.savingsRate) + ' of your net income — ' + summaryMoney(m.leftOver) + '.' });
  }
  if (m.vsPrev !== null && m.vsPrev > 0.15) {
    const driver = m.categories.map(c => ({ cat: c.cat, diff: c.amount - c.prev })).sort((a, b) => b.diff - a.diff)[0];
    out.push({ tone: 'warn', text: 'Spending was up ' + summaryPct(m.vsPrev) + ' vs. ' + prevName +
      (driver && driver.diff > 0 ? ', mostly ' + driver.cat + ' (+' + summaryMoney(driver.diff) + ')' : '') + '.' });
  } else if (m.vsPrev !== null && m.vsPrev < -0.1) {
    out.push({ tone: 'good', text: 'Spending was down ' + summaryPct(m.vsPrev) + ' vs. ' + prevName + '.' });
  }
  m.categories.filter(c => !c.fixed && c.usual > 0 && c.amount > c.usual * 1.15 && c.amount - c.usual > 1000)
    .sort((a, b) => (b.amount - b.usual) - (a.amount - a.usual)).slice(0, 2)
    // v1.1.143: at 2× the usual or more, the usual amount says it ("9000% above" said little)
    .forEach(c => out.push({ tone: 'warn', text: c.cat + ': ' + summaryMoney(c.amount) + (c.amount >= c.usual * MONTHLY_WAS_RATIO
      ? ', usually ' + summaryMoney(c.usual) + ' a month.' : ', ' + summaryPct(c.amount / c.usual - 1) + ' above your usual month (' + summaryMoney(c.usual) + ').') }));
  if (m.subscriptions.length) {
    out.push({ tone: 'info', text: summaryCount(m.subscriptions.length, 'subscription') + (m.subscriptions.length === 1 ? ' costs ' : ' cost ') + summaryMoney(m.subscriptionsTotal) +
      ' this month — about ' + summaryMoney(m.subscriptionsTotal * 12) + ' a year. Worth a quick check that you still use them all.' });
  }
  if (m.missed.total >= 50) {
    const top = m.missedList[0];
    out.push({ tone: 'info', text: 'About ' + summaryMoney(m.missed.total) + ' more cashback with the best of your cards in each purchase — ' +
      'the biggest: ' + top.label + ' (' + summaryMoney(top.spent) + ' on ' + top.paidWith + '), ' + summaryMoney(top.cashback) + ' more ' + missedHow(top) + '.' });
  }
  // v1.1.104: a repeating charge that is new or changed price
  const changed = (m.recurring || []).filter(x => x.change || x.isNew);
  if (changed.length) {
    out.push({ tone: 'warn', text: changed.slice(0, 3).map(x => x.merchant + (x.isNew ? ': new, ' + summaryMoney(x.amount) + ' a month' :
      ': ' + summaryMoney(x.previous) + ' → ' + summaryMoney(x.amount))).join('; ') + '. Check that each is still worth it.' });
  }
  if (m.openCount) {
    out.push({ tone: 'note', text: summaryCount(m.openCount, 'transfer') + (m.openCount === 1 ? ' has' : ' have') + ' no category (' + summaryMoney(m.openTotal) +
      ') — counted in the total; add a Custom Rule to say what ' + (m.openCount === 1 ? 'it is' : 'they are') + ', or "Exclude" for your own accounts.' });
  }
  if (m.placeholders || m.unmatchedReversals) {
    out.push({ tone: 'note', text: 'Data to check: ' + [m.placeholders ? summaryCount(m.placeholders, 'row') + ' with an unreadable merchant' : '',
      m.unmatchedReversals ? summaryCount(m.unmatchedReversals, 'reversal') + ' without their original purchase' : ''].filter(Boolean).join(' and ') + '.' });
  }
  return out;
}

/**
 * Month calendar (Mon–Sun rows) coloured by the day's spending. v1.1.141 (requested, screenshot: one big day left every
 * other day in the lightest shade): the darkest shade starts at the 90th percentile of the days with spending, so one
 * day can't flatten the rest. Pure.
 */
function calendarHeatTop(byDay) {
  const v = byDay.slice(1).filter(x => x > 0).sort((a, b) => a - b);
  if (!v.length) return 1;
  return v[Math.min(v.length - 1, Math.floor((v.length - 1) * MONTHLY_HEAT_PERCENTILE))] || 1;
}
function ekCalendar(month, byDay) {
  const days = byDay.length - 1;
  const max = calendarHeatTop(byDay);
  const level = v => v <= 0 ? 0 : Math.min(5, 1 + Math.floor(Math.min(1, v / max) * 4.999));
  const first = (new Date(month.getFullYear(), month.getMonth(), 1, 12).getDay() + 6) % 7;   // Monday = 0
  let html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:4px">' +
    '<tr>' + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d =>
      '<td width="14%" align="center" style="font-size:10px;color:' + EK.faint + '">' + d + '</td>').join('') + '</tr><tr>';
  let col = 0;
  for (let i = 0; i < first; i++, col++) html += '<td></td>';
  for (let d = 1; d <= days; d++, col++) {
    if (col && col % 7 === 0) html += '</tr><tr>';
    const lv = level(byDay[d]);
    html += '<td width="14%" align="center" style="height:34px;border-radius:6px;background:' + EK.heat[lv] + ';font-size:11px;color:' +
      (lv >= 4 ? '#FFFFFF' : EK.muted) + '">' + d + '</td>';
  }
  while (col % 7) { html += '<td></td>'; col++; }
  html += '</tr></table><div style="font-size:11px;color:' + EK.faint + ';padding:4px 4px 0">Less ' +
    EK.heat.map(c => '<span style="display:inline-block;width:12px;height:10px;border-radius:3px;background:' + c +
      ';vertical-align:middle"></span>').join('&nbsp;') + ' More</div>';
  return html;
}

/** Subject, HTML and plain-text bodies of the monthly email. Pure — see tests/. */
function buildMonthlySummaryEmail(m, opts) {
  opts = opts || {};
  const links = opts.links || { dashboard: opts.sheetUrl };
  const name = SUMMARY_MONTHS_FULL[m.month.getMonth()] + ' ' + m.month.getFullYear();
  const prevName = SUMMARY_MONTHS_FULL[m.prevMonth.getMonth()];
  const subject = name + ': ' + summaryMoney(m.spent) + ' spent' +
    (m.savingsRate !== null ? ' · ' + summaryPct(m.savingsRate) + (m.savingsRate < 0 ? ' over income' : ' left over')
      : (m.vsPrev !== null ? ' (' + summarySignedPct(m.vsPrev) + ' vs. ' + prevName + ')' : ''));
  const rows = [], T = [];

  // hero
  const chips = [];
  if (m.vsPrev !== null) chips.push(ekChip(summarySignedPct(m.vsPrev) + ' vs. ' + prevName, m.vsPrev > 0.15 ? 'warn' : m.vsPrev < -0.05 ? 'good' : 'info'));
  // v1.1.141: the share of net income is in the tiles and the bar below (it was said three times)
  rows.push('<tr><td style="padding:24px 28px 0"><div style="font-size:13px;color:' + EK.muted + '">Spent in ' +
    SUMMARY_MONTHS_FULL[m.month.getMonth()] + ' · ' + summaryCount(m.purchases, 'purchase') + '</div>' +
    '<div style="font-size:40px;font-weight:800;color:' + EK.navy + ';line-height:1.15;margin:4px 0 10px">' + summaryMoney(m.spent) +
    '</div>' + chips.join('&nbsp; ') + '</td></tr>');
  T.push(name + ': ' + summaryMoney(m.spent) + ' spent · ' + summaryCount(m.purchases, 'purchase'));

  // KPIs + income used
  const tiles = [
    { label: 'Left over', value: m.leftOver !== null ? summaryMoneyShort(m.leftOver) : '—',
      sub: m.savingsRate !== null ? summaryShare(m.savingsRate) + ' of net income' : 'set income in the wizard',
      tone: m.savingsRate === null ? null : m.savingsRate < 0 ? 'bad' : m.savingsRate < 0.1 ? 'warn' : 'good' },
    // v1.1.141: the cashback the cards used earned (was "vs. <month>", already in the chip above)
    { label: 'Cashback', value: m.hasCards ? summaryMoneyShort(m.cashbackEarned) : '—',
      sub: !m.hasCards ? 'set your cards in the wizard' : m.missed.total >= 50 ? '≈ ' + summaryMoneyShort(m.missed.total) + ' missed' : 'best card each time',
      tone: m.hasCards && m.cashbackEarned > 0 ? 'good' : null },   // v1.1.142: what was earned is good news; the missed part is the line under it
    { label: 'Usual month', value: m.usualTotal ? summaryMoneyShort(m.usualTotal) : '—',
      sub: m.usualMonths ? 'avg. of ' + summaryCount(m.usualMonths, 'month') : m.usualPerYear ? NO_USUAL_YET : 'no history yet' }
  ];
  let inner = ekKpis(tiles);
  if (m.incomeUsed !== null) {
    inner += '<div style="height:14px;font-size:0">&nbsp;</div>' + ekBar('Net income used', m.incomeUsed,
      m.incomeUsed > 1 ? ekTone('bad').fg : m.incomeUsed > 0.9 ? ekTone('warn').fg : ekTone('good').fg, summaryPct(m.incomeUsed),
      summaryEscape(summaryMoney(m.spent) + ' of ' + summaryMoney(m.netIncomeDop)));
  }
  const fixedShare = m.fixed + m.variable > 0 ? m.fixed / (m.fixed + m.variable) : 0;   // v1.1.175: transfers without a category are neither
  inner += '<div style="font-size:13px;color:' + EK.text + ';margin:4px 0 6px">Fixed vs. variable</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:999px;overflow:hidden"><tr>' +
    (m.fixed > 0 ? '<td width="' + Math.max(1, Math.round(fixedShare * 100)) + '%" style="background:' + EK.navy + ';height:10px;font-size:0">&nbsp;</td>' : '') +
    (m.variable > 0 ? '<td style="background:#7FA6E8;height:10px;font-size:0">&nbsp;</td>' : '') + '</tr></table>' +
    '<div style="font-size:12px;color:' + EK.muted + ';padding-top:5px"><span style="color:' + EK.navy + '">■</span> Fixed ' +
    summaryEscape(summaryMoney(m.fixed)) + ' (' + summaryPct(fixedShare) + ') &nbsp; <span style="color:#7FA6E8">■</span> Variable ' +
    summaryEscape(summaryMoney(m.variable)) + '</div>';
  rows.push(ekSection('The month in numbers', inner));
  if (m.leftOver !== null) T.push('Left over: ' + summaryMoney(m.leftOver) + ' (' + summaryShare(m.savingsRate) + ' of net income)');
  if (m.vsPrev !== null) T.push('vs. ' + prevName + ': ' + summarySignedPct(m.vsPrev));
  if (m.hasCards) T.push('Cashback: ' + summaryMoney(m.cashbackEarned) + (m.missed.total >= 50 ? ' (≈ ' + summaryMoney(m.missed.total) + ' missed)' : ''));

  // v1.1.141: the calendar, then the day-to-day pace against the usual and the highest days (what weighed most in each)
  const monthShort = SUMMARY_MONTHS_FULL[m.month.getMonth()].slice(0, 3);
  const pace = summaryMoney(m.perDay) + ' a day' + (m.usualPerDay ? ' · usual ' + summaryMoney(m.usualPerDay) +
    ' (' + summarySignedPct(m.perDay / m.usualPerDay - 1) + ')' : '');
  const dayLine = x => monthShort + ' ' + x.day + ': ' + summaryMoney(x.amount) +
    (x.merchant ? ' — ' + x.merchant + (x.merchantAmount < x.amount - 0.5 ? ' ' + summaryMoney(x.merchantAmount) : '') : '');
  const paceTone = m.usualPerDay && m.perDay > m.usualPerDay * 1.15 ? ekTone('warn').fg : EK.text;
  rows.push(ekSection('Day by day · day-to-day spending', '<div style="font-size:12px;color:' + EK.muted + ';margin:-4px 0 6px">What you bought: bills and transfers are not here.</div>' +
    ekCalendar(m.month, m.byDayToDay) +
    (m.perDay > 0 ? '<div style="font-size:14px;color:' + paceTone + ';padding:10px 4px 0"><b>' + summaryEscape(pace) + '</b></div>' : '') +
    (m.topDays.length ? '<div style="font-size:13px;color:' + EK.muted + ';padding:4px 4px 0;line-height:1.5">Highest days:<br>' +
      m.topDays.map(x => summaryEscape(dayLine(x))).join('<br>') + '</div>' : '')));
  if (m.perDay > 0) T.push('', 'Day-to-day: ' + pace);
  if (m.topDays.length) T.push('Highest days:', ...m.topDays.map(x => '  • ' + dayLine(x)));

  // categories
  const maxCat = Math.max.apply(null, m.categories.map(c => c.amount).concat([1]));
  rows.push(ekSection('Categories', m.categories.map(c => {
    const parts = [summaryPct(c.share) + ' of the month'];
    if (c.prev > 0) {
      const d = c.amount / c.prev - 1;
      const col = d > 0.15 ? ekTone('warn').fg : d < -0.1 ? ekTone('good').fg : EK.muted;
      // v1.1.141: a big change reads better as the amount before ("+900%" said little)
      const big = c.amount >= c.prev * MONTHLY_WAS_RATIO || c.amount * MONTHLY_WAS_RATIO <= c.prev;
      parts.push('<span style="color:' + col + '">' + (big ? 'was ' + summaryEscape(summaryMoney(c.prev)) + ' in ' + summaryEscape(prevName)
        : summarySignedPct(d) + ' vs. ' + summaryEscape(prevName)) + '</span>');
    } else if (!c.fixed) {
      parts.push('new vs. ' + summaryEscape(prevName));
    }
    return ekBar(c.cat, c.amount / maxCat, c.fixed ? EK.navy : EK.accent, summaryMoney(c.amount), parts.join(' · '));
  }).join('')));
  if (m.categories.length) T.push('', 'Categories:');   // v1.1.141: they followed the highest days without a heading
  m.categories.forEach(c => T.push('  • ' + c.cat + ': ' + summaryMoney(c.amount)));

  if (m.topMerchants.length) {
    rows.push(ekSection('Top merchants', ekList(m.topMerchants.map(g => ({
      title: g.merchant, meta: g.count + (g.count === 1 ? ' payment' : ' payments'), right: summaryMoney(g.total) })))));
  }
  if (m.subscriptions.length) {
    rows.push(ekSection('Subscriptions', ekList(m.subscriptions.map(x => ({
      title: x.merchant, meta: (x.count > 1 ? x.count + ' charges · ' : '') + (x.recurring ? 'also last month' : 'new this month'), right: summaryMoney(x.total) }))) +
      '<div style="font-size:12px;color:' + EK.muted + ';padding-top:6px">≈ ' + summaryEscape(summaryMoney(m.subscriptionsTotal * 12)) +
      ' a year at this rate.</div>'));
    T.push('', 'Subscriptions: ' + summaryMoney(m.subscriptionsTotal) + ' (' + m.subscriptions.map(x => x.merchant).join(', ') + ')');
  }

  // v1.1.106: the promotions of your cards in the month that starts; v1.1.140 (requested): grouped by card and rate like
  // the daily summary (groupPromotions) — one box per rate, a line per merchant in bold with its days or dates and terms
  if ((m.monthPromotions || []).length) {
    const groups = groupPromotions(m.monthPromotions.map(w => ({ card: w.card, promo: w.promo, days: w.when, dated: true })));
    const title = 'Promotions in ' + SUMMARY_MONTHS_FULL[m.nextMonth.getMonth()];
    rows.push(ekSection(title, ekPromotionGroups(groups)));
    T.push('', title + ':', ...promotionGroupsText(groups));
  } else if ((m.noPromotions || []).length) {   // v1.1.200: the section was missing, without a word
    const title = 'Promotions in ' + SUMMARY_MONTHS_FULL[m.nextMonth.getMonth()];
    const text = 'None yet in the shared list for ' + m.noPromotions.join(', ') + ': the banks publish them in the first days of the month, and the daily summary says when they are in.';
    rows.push(ekSection(title, ekNotes([{ tone: 'info', text: text }])));
    T.push('', title + ':', '  • ' + text);
  }

  // v1.1.104: charges that repeat every month (any category), new ones and price changes marked
  if ((m.recurring || []).length) {
    const yearly = m.recurring.reduce((a, x) => a + x.amount, 0) * 12;
    rows.push(ekSection('Recurring charges', ekList(m.recurring.slice(0, 10).map(x => ({ title: x.merchant,
      meta: x.isNew ? 'new since last month' : x.change ? 'was ' + summaryMoney(x.previous) : 'every month',
      right: summaryMoney(x.amount), rightTone: x.isNew || x.change > 0 ? 'bad' : null }))) +
      '<div style="font-size:12px;color:' + EK.muted + ';padding-top:6px">≈ ' + summaryEscape(summaryMoney(yearly)) + ' a year.</div>'));
    T.push('', 'Recurring charges: ' + m.recurring.map(x => x.merchant + ' ' + summaryMoney(x.amount) + (x.isNew ? ' (new)' : x.change ? ' (was ' +
      summaryMoney(x.previous) + ')' : '')).join(', '));
  }

  // banks + cashback left on the table
  if (m.banks.length) {
    const maxBank = Math.max.apply(null, m.banks.map(b => b.amount).concat([1]));
    let bankHtml = m.banks.map(b => ekBar(b.bank, b.amount / maxBank, '#7FA6E8', summaryMoney(b.amount))).join('');
    if (m.missedList.length) {
      bankHtml += '<div style="height:6px;font-size:0">&nbsp;</div>' + ekNotes(m.missedList.slice(0, 3).map(e => ({ tone: 'info',
        text: e.label + ' paid with ' + e.paidWith + ' (' + summaryMoney(e.spent) + '): about ' + summaryMoney(e.cashback) +
          ' more ' + missedHow(e) + '.' })));
    }
    rows.push(ekSection('By bank', bankHtml));
  }

  // transfers + year to date
  rows.push(ekSection('Transfers', '<div style="font-size:14px;color:' + EK.text + '">' + summaryCount(m.transfersCount, 'transfer') + ' out · ' +
    summaryEscape(summaryMoney(m.transfersOut)) + (m.openCount ? ' · <span style="color:' + ekTone('warn').fg + '">' + m.openCount +
      ' without a category (' + summaryEscape(summaryMoney(m.openTotal)) + ')</span>' : '') + '</div>'));
  rows.push(ekSection(m.month.getFullYear() + ' so far', ekKpis([
    { label: 'Spent', value: summaryMoneyShort(m.ytdTotal), sub: summaryCount(m.ytdMonths, 'month') },
    { label: 'Per month', value: summaryMoneyShort(m.ytdAverage), sub: 'average' },
    { label: 'Kept', value: m.ytdSavingsRate !== null ? summaryShare(m.ytdSavingsRate) : '—', sub: 'of net income',
      tone: m.ytdSavingsRate === null ? null : m.ytdSavingsRate < 0 ? 'bad' : m.ytdSavingsRate < 0.1 ? 'warn' : 'good' }
  ])));
  T.push('', m.month.getFullYear() + ' so far: ' + summaryMoney(m.ytdTotal) + ' in ' + summaryCount(m.ytdMonths, 'month'));

  // investments (v1.1.32)
  if (m.investments && m.investments.none) {   // v1.1.49: the history starts after this month
    rows.push(ekSection('Investments', '<div style="font-size:13px;color:' + EK.muted + '">Your investment history starts on ' +
      summaryEscape(m.investments.firstDay) + ' — this section fills in from that month\'s summary, sent on ' +
      summaryEscape(m.investments.firstReport) + '.</div>'));
    T.push('', 'Investments: history starts on ' + m.investments.firstDay + ' — first monthly figures on ' + m.investments.firstReport);
  } else if (m.investments) {
    const iv = m.investments;
    let inner = ekKpis([
      { label: 'Value at month end', value: summaryUsdTile(iv.endValue), sub: iv.partial ? 'tracking began this month'
        : iv.added && iv.added.length ? 'added this month: ' + iv.added.join(', ') : 'from ' + summaryUsdTile(iv.startValue) },
      { label: 'Gain in ' + SUMMARY_MONTHS[m.month.getMonth()], value: summaryUsdTile(iv.gain, true),
        sub: (iv.gainPct !== null ? summarySignedPctFine(iv.gainPct) + ' · ' : '') + 'deposits left out', tone: iv.gain > 0 ? 'good' : iv.gain < 0 ? 'bad' : null },
      { label: 'Deposited', value: summaryUsdTile(iv.deposits), sub: 'dividends ' + summaryUsd(iv.dividends) + ' · fees ' + summaryUsd(iv.fees) }
    ]);
    if (iv.allocation.length) {
      inner += '<div style="height:12px;font-size:0">&nbsp;</div>' + iv.allocation.map(a =>
        ekBar(a.account, a.share, '#0F766E', summaryUsd(a.value), summaryEscape(summaryPct(a.share) + ' of the portfolio'))).join('');
    }
    if (iv.returns && iv.returns.periodReturn !== null) {
      inner += '<div style="font-size:12px;color:' + EK.muted + '">Since tracking began (' + summaryEscape(summaryKeyDate(iv.returns.start)) + '): ' +
        summaryEscape(summarySignedPctFine(iv.returns.periodReturn) + ' · ' + summarySignedUsd(iv.returns.gain)) +
        (iv.returns.annualized !== null ? ' · ' + summaryEscape(summarySignedPctFine(iv.returns.annualized)) + ' a year' : '') + '</div>';
    }
    rows.push(ekSection('Investments', inner));
    T.push('', 'Investments: ' + summaryUsd(iv.endValue) + ' at month end · gain ' + summarySignedUsd(iv.gain));
  }

  const recs = m.recommendations.length ? m.recommendations : [{ tone: 'good', text: 'Nothing to flag.' }];
  rows.push(ekSection('Recommendations', ekNotes(recs)));
  T.push('', 'Recommendations:', ...recs.map(r => '  • ' + r.text));

  const health = summaryDataHealth(m.lastRun, m.now || new Date());
  rows.push('<tr><td style="padding:20px 28px 0"><div style="font-size:12px;color:' + ekTone(health.tone).fg + ';background:' +
    ekTone(health.tone).bg + ';border-radius:8px;padding:9px 12px">' + summaryEscape(health.text) + '</div></td></tr>');

  const sheetName = opts.sheetName || 'the spreadsheet';
  const buttons = ekButtons([
    { text: 'Open ' + sheetName + ' →', url: links.dashboard, primary: true },
    { text: 'Transactions', url: links.transactions },
    { text: 'Custom Rules', url: m.openCount ? links.rules : null }
  ]);
  if (links.dashboard) T.push('', 'Open ' + sheetName + ': ' + links.dashboard);
  const preheader = summaryMoney(m.spent) + ' spent' + (m.leftOver !== null ? ' · ' + summaryMoney(m.leftOver) + ' left over' : '') +
    (m.vsPrev !== null ? ' · ' + summarySignedPct(m.vsPrev) + ' vs. ' + prevName : '');
  const html = ekShell({
    eyebrow: 'Monthly summary', title: name,
    subtitle: '1–' + m.daysInMonth + ' ' + SUMMARY_MONTHS[m.month.getMonth()] + ' · amounts in DOP-equivalent',
    preheader: preheader, body: rows.join(''), buttons: buttons,
    footer: 'Financial Tracker · amounts converted at the Dashboard\'s exchange rates. ' +
      'Turn this email off in 📊 Tracker › Setup Wizard.'
  });
  return { subject: stripAstral(subject), html: toAsciiHtml(html), text: stripAstral(T.join('\n')), preheader: preheader };
}

/** Builds and sends the monthly email for the month before `now`. Returns { to, subject }. */
function deliverMonthlySummary(now) {
  refreshAutoDeductions();
  const config = getConfig();
  if (!config) throw new Error('Setup not completed.');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(TRANSACTIONS_SHEET);
  const values = sheet ? sheet.getDataRange().getValues() : [[]];
  const rates = readDashboardRates(ss);
  const ref = now || new Date();
  let investments = null;   // v1.1.32
  try {
    investments = investmentsReportData('monthly', { rates: rates, month: new Date(ref.getFullYear(), ref.getMonth() - 1, 1, 12) });
  } catch (error) { Logger.log('Investments brief: ' + error); }
  const summary = computeMonthlySummary(values, {
    today: ref, rates: rates, netIncomeDop: computeNetIncomeDop(config, rates),
    cards: readDashboardCards(ss), lastRun: readLastRun(), now: ref, investments: investments,
    promotions: (() => { try { return allPromotions(ss); } catch (error) { Logger.log('Promotions: ' + error); return []; } })(),   // v1.1.104
    sharedBanks: fetchSharedList().banks,   // v1.1.200 (the list is fetched once)
    usualPerYear: config.usualPerYear   // v1.1.201
  });
  const mail = buildMonthlySummaryEmail(summary, { sheetName: ss.getName(), links: summaryLinks(ss) });
  const to = config.notifyEmail || config.email;
  GmailApp.sendEmail(to, mail.subject, mail.text, { htmlBody: mail.html, name: 'Financial Tracker' });
  Logger.log('🗓️ Monthly summary sent to ' + to + ' — ' + mail.subject);
  return { to: to, subject: mail.subject };
}

/** Trigger handler (1st of each month, at the hour chosen in the Setup Wizard). */
function sendMonthlySummary() {
  try {
    const config = getConfig();
    if (!config || !config.notifyMonthly) {
      Logger.log('Monthly summary is turned off — nothing sent.');
      return;
    }
    deliverMonthlySummary();
  } catch (error) {
    Logger.log('❌ Monthly summary failed: ' + error);
  }
}

/** Menu "🗓️ Send Monthly Summary Now" — last complete month, even when the monthly email is off. */
function sendMonthlySummaryNow() {
  const config = requireConfig();
  if (!config) return;
  try {
    const sent = deliverMonthlySummary();
    safeAlert('🗓️ Sent to ' + sent.to + '\n' + sent.subject);
  } catch (error) {
    safeAlert('❌ Could not send the summary: ' + error);
  }
}
