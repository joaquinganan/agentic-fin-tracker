/**
 * YEARLY SUMMARY EMAIL — v1.1.202 (asked: the year's spending by category, investments and savings, with charts)
 *
 * Sent on January 17 about the year that ended: the last statements of December (the pension's, a card's) arrive until the middle of
 * January, and by then Investment Years usually has them. If one is still missing, the email says which and sends what there is.
 *
 * Same rules as the monthly email and the Dashboard: spending is every purchase and transfer with a category that isn't reserved, and the
 * transfers without one, in DOP-equivalent at the Dashboard's rates. The investments and the savings are read from Investment Years
 * and Year-end Positions, not worked out again: one figure for each thing. The charts are tables (EMAIL KIT, 05_dailySummary.gs).
 *
 * Menu "🎆 Send Yearly Summary Now": the last complete year; from December 25 on, the one that is ending, so far.
 */
const YEARLY_SEND_DAY = 17;
const YEARLY_TOP_STORES = 8, YEARLY_TOP_PEOPLE = 5, YEARLY_TOP_PURCHASES = 5, YEARLY_GRID_ROWS = 12, YEARLY_SUBSCRIPTIONS = 10, YEARLY_CHANGES = 3;
const YEARLY_CHANGE_MIN = 500, YEARLY_CHANGE_SHARE = 0.15;   // what a category must move, a month, to be one that changed
const YEARLY_COMPARE_MONTHS = 3;   // months with spending the year before needs to be compared with
// the year's money, a color each: fixed and variable are the monthly email's; none of the pairs side by side is alike to a color-blind eye
const YEARLY_COLORS = { fixed: EK.navy, variable: '#7FA6E8', open: '#C3C9D4', invested: '#0B8457', saved: '#E0A030', rest: EK.track };
const FEES_CATEGORY = 'Bank fees & taxes';

/**
 * A subscription's name → the company's, to add up what each one took in the year: its first word that says something ("NUBE *Nube Fotos",
 * "Nube", "PAYPAL *NUBE" are one). Only among subscriptions: two stores can begin alike. Pure.
 */
function subscriptionCompany(name) {
  const words = storeKey(name).split(' ');
  return words.filter(w => !STORE_COMMON_WORD_RE.test(w))[0] || words[0] || String(name || '');
}

/**
 * Whom a transfer went to → { key, name }. Banesco writes the account, with the name or without it ("MB a 800000000 ANA", "IB a 800000000"): the
 * account says who it is, and is not shown. Without one, the exact name: two people can begin alike. Pure.
 */
function transferPerson(merchant) {
  const m = String(merchant).match(/\ba (\d{6,})\b[\s,]*(.*)$/), named = m && /[A-Za-z]{2}/.test(m[2]);
  return m ? { key: 'account ' + Number(m[1]), name: named ? m[2].trim() : '' } : { key: String(merchant).trim().toUpperCase(), name: String(merchant).trim() };
}

/** A store's name to read, without the phone or the code of one charge some write in it ("TELEFONO PAGO 8095550123"). Pure. */
function shownStore(name) {
  return withoutStoreCodes(name).replace(/\*(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim() || String(name || '');
}

/** Everything the yearly email needs. Pure. opts: as computeMonthlySummary()'s plus `year` and `investments` (yearlyInvestments'). */
function computeYearlySummary(values, opts) {
  const rates = opts.rates, year = opts.year, todayKey = normalizeDateForCompare(opts.today), running = todayKey <= year + '-12-31';
  const until = running ? todayKey : year + '-12-31';
  const toDop = (amount, cur) => (Number(amount) || 0) * ({ USD: rates.USD, EUR: rates.EUR, COP: rates.COP }[cur] || 1);
  const y = { year: year, running: running, until: until, netIncomeDop: Number(opts.netIncomeDop) || 0, usdRate: Number(rates.USD) || 0,
    spent: 0, fixed: 0, variable: 0, openTotal: 0, openCount: 0, purchases: 0, unclassified: 0, fees: 0, subscriptionsBack: 0,
    months: Array.from({ length: 12 }, (_, i) => ({ month: i, fixed: 0, variable: 0, open: 0, total: 0 })) };
  const byCategory = {}, before = { byCategory: {}, months: {}, total: 0 }, stores = {}, people = {}, subs = {}, credits = {}, banks = {};
  const items = [], dayTotals = {}, dayStores = {}, monthRows = Array.from({ length: 12 }, () => []);
  const splits = splitIndex(values), bought = {}, sent = {}, subscribed = {};   // a split purchase is one, as in the monthly email
  const first = (seen, id) => { if (!id) return 1; if (seen[id]) return 0; seen[id] = true; return 1; };
  let firstKey = null;
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!r[TX_COL.DATE]) continue;
    const key = normalizeDateForCompare(r[TX_COL.DATE]), of = Number(key.slice(0, 4));
    if (key > until || of < year - 1) continue;
    const type = r[TX_COL.TYPE] || 'Transaction', bank = String(r[TX_COL.BANK] || ''), amt = toDop(r[TX_COL.AMOUNT], r[TX_COL.CURRENCY]);
    if (type === 'Cashback') { if (of === year) credits[bank] = (credits[bank] || 0) + Math.abs(amt); continue; }
    const saved = canonicalCategory(r[TX_COL.CATEGORY]), open = type === 'Transfer' && saved === '', cat = open ? OPEN_TRANSFERS_LABEL : saved;
    if (!((type === 'Transaction' || type === 'Transfer' || type === 'Incoming') && isSpendingCategory(cat))) continue;
    if (firstKey === null || key < firstKey) firstKey = key;
    if (of === year - 1) {
      before.total += amt; before.byCategory[cat] = (before.byCategory[cat] || 0) + amt; before.months[key.slice(0, 7)] = (before.months[key.slice(0, 7)] || 0) + amt;
      continue;
    }
    const m = Number(key.slice(5, 7)) - 1, month = y.months[m], merchant = splitMerchant(r[TX_COL.MERCHANT]), part = splits.of(r);
    const kind = open ? 'open' : isFixedCategory(cat) ? 'fixed' : 'variable';
    y.spent += amt; month.total += amt; month[kind] += amt;
    if (kind === 'open') { y.openTotal += amt; y.openCount++; } else y[kind] += amt;
    if (cat === FALLBACK_CATEGORY) y.unclassified += amt;
    if (cat === FEES_CATEGORY) y.fees += amt;
    const c = byCategory[cat] || (byCategory[cat] = { cat: cat, amount: 0, months: new Array(12).fill(0) });
    c.amount += amt; c.months[m] += amt;
    if (type === 'Transaction') {
      storeEntry(stores, merchant, true).total += amt;
      banks[bank] = (banks[bank] || 0) + amt;
      if (amt > 0) { const one = first(bought, part.purchase); y.purchases += one; storeEntry(stores, merchant, true).count += one; }
    } else if (type === 'Transfer' && amt > 0 && cat !== FEES_CATEGORY) {   // whom you sent money to: the bank's own charge is no one
      const who = transferPerson(merchant), e = people[who.key] || (people[who.key] = { merchant: '', raw: merchant, total: 0, count: 0 });
      e.merchant = e.merchant || who.name;
      e.total += amt; e.count += first(sent, part.purchase); e.cats = e.cats || {}; e.cats[cat] = (e.cats[cat] || 0) + amt;
    }
    if (cat === SUMMARY_SUBSCRIPTIONS_CATEGORY && type === 'Incoming') y.subscriptionsBack += -amt;   // someone's share of one
    else if (cat === SUMMARY_SUBSCRIPTIONS_CATEGORY) {
      const k = subscriptionCompany(merchant), e = subs[k] || (subs[k] = { merchant: merchant, total: 0, count: 0 });
      if (merchant.length < e.merchant.length) e.merchant = merchant;
      e.total += amt; if (amt > 0) e.count += first(subscribed, part.purchase);
    }
    if (isDayToDay(type, cat) && amt > 0) {
      if (!isCashWithdrawal({ category: cat, merchant: merchant })) items.push({ day: key, merchant: merchant, bank: bank, amount: amt, purchase: part.purchase });
      dayTotals[key] = (dayTotals[key] || 0) + amt;
      storeEntry(dayStores[key] || (dayStores[key] = {}), merchant, true).total += amt;
    }
    if (!open) monthRows[m].push({ day: key, bank: bank, merchant: merchant, category: cat, amount: amt, type: type, whole: toDop(part.whole, r[TX_COL.CURRENCY]) });
  }

  // ---- the months: an average over those with spending; the one running, by the days it has had
  const nowMonth = Number(until.slice(5, 7)) - 1, daysOf = m => new Date(year, m + 1, 0).getDate();
  const ended = m => !running || m.month < nowMonth || Number(until.slice(8, 10)) === daysOf(m.month);
  const done = y.months.filter(m => m.total > 0 && ended(m));
  y.monthsCounted = done.length + y.months.filter(m => m.total > 0 && !ended(m)).reduce((n, m) => n + Number(until.slice(8, 10)) / daysOf(m.month), 0);
  y.perMonth = y.monthsCounted > 0 ? y.spent / y.monthsCounted : 0;
  const ranked = done.slice().sort((a, b) => b.total - a.total);
  y.highest = ranked.length > 1 ? ranked[0] : null; y.lowest = ranked.length > 1 ? ranked[ranked.length - 1] : null;
  // the net income is the one of the setup, for every month: what it was before a change is not kept (the monthly email does the same)
  const hasIncome = y.netIncomeDop > 0 && y.monthsCounted > 0;
  y.income = hasIncome ? y.netIncomeDop * y.monthsCounted : null;
  y.leftOver = hasIncome ? y.income - y.spent : null;
  y.savingsRate = hasIncome ? y.leftOver / y.income : null;
  y.overIncome = hasIncome ? done.filter(m => m.total > y.netIncomeDop).map(m => m.month) : [];

  // ---- against the year before or, without one, the second half against the first
  const list = Object.keys(byCategory).map(k => byCategory[k]), beforeMonths = Object.keys(before.months).filter(k => before.months[k] > 0).length;
  const compared = beforeMonths >= YEARLY_COMPARE_MONTHS;
  y.vsBefore = compared && y.perMonth > 0 ? y.perMonth / (before.total / beforeMonths) - 1 : null;
  const half = Math.floor(done.length / 2), one = done.slice(0, half), two = half ? done.slice(-half) : [];
  const span = ms => SUMMARY_MONTHS[ms[0].month] + (ms.length > 1 ? '–' + SUMMARY_MONTHS[ms[ms.length - 1].month] : '');
  y.changesTitle = compared ? year - 1 + ' → ' + year : half >= YEARLY_COMPARE_MONTHS ? span(one) + ' → ' + span(two) : '';
  const names = Object.keys(before.byCategory).filter(c => compared && !byCategory[c]).map(c => ({ cat: c, amount: 0, months: new Array(12).fill(0) }));
  const of = (c, ms) => ms.reduce((t, m) => t + c.months[m.month], 0) / ms.length;
  y.changes = !y.changesTitle ? [] : list.concat(names).filter(c => c.cat !== OPEN_TRANSFERS_LABEL).map(c => {
    const was = compared ? (before.byCategory[c.cat] || 0) / beforeMonths : of(c, one), now = compared ? c.amount / y.monthsCounted : of(c, two);
    return { cat: c.cat, was: was, now: now, diff: now - was };
  }).filter(x => Math.abs(x.diff) >= YEARLY_CHANGE_MIN && Math.abs(x.diff) >= YEARLY_CHANGE_SHARE * Math.max(x.was, x.now)).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  y.changes = [1, -1].reduce((out, sign) => out.concat(y.changes.filter(x => x.diff * sign > 0).slice(0, YEARLY_CHANGES)), []);

  // ---- categories, by group and month by month
  y.categories = list.map(c => Object.assign({ share: y.spent > 0 ? c.amount / y.spent : 0, fixed: isFixedCategory(c.cat) }, c)).sort((a, b) => b.amount - a.amount);
  const groups = {};
  y.categories.forEach(c => {
    const name = c.cat === OPEN_TRANSFERS_LABEL ? c.cat : categoryGroup(c.cat), g = groups[name] || (groups[name] = { group: name, amount: 0, categories: [] });
    g.amount += c.amount; g.categories.push(c);
  });
  y.groups = Object.keys(groups).map(k => groups[k]).sort((a, b) => b.amount - a.amount);

  // ---- who and what
  y.topStores = storeList(stores).filter(x => x.total > 0).slice(0, YEARLY_TOP_STORES);
  // the category most of that money had
  y.topPeople = Object.keys(people).map(k => people[k]).sort((a, b) => b.total - a.total).slice(0, YEARLY_TOP_PEOPLE).map(x => ({ merchant: x.merchant || x.raw, total: x.total, count: x.count, cat: Object.keys(x.cats).sort((a, b) => x.cats[b] - x.cats[a])[0] }));
  y.topPurchases = joinSplitParts(items).sort((a, b) => b.amount - a.amount).slice(0, YEARLY_TOP_PURCHASES);
  y.subscriptions = Object.keys(subs).map(k => subs[k]).filter(x => x.total > 0).sort((a, b) => b.total - a.total);
  y.subscriptionsTotal = (byCategory[SUMMARY_SUBSCRIPTIONS_CATEGORY] || { amount: 0 }).amount;   // the category's, as everywhere

  // ---- habits: the days from the first one tracked; today is not over
  const from = firstKey && firstKey > year + '-01-01' ? firstKey : year + '-01-01', lastDay = running ? addDaysKey(until, -1) : until;
  const week = Array.from({ length: 7 }, () => ({ total: 0, days: 0 })), totals = [];
  for (let d = keyToDate(from), key = from; firstKey && key <= lastDay; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12), key = normalizeDateForCompare(d)) {
    const v = dayTotals[key] || 0;
    week[d.getDay()].total += v; week[d.getDay()].days++; totals.push({ day: key, amount: v });
  }
  y.weekdays = [1, 2, 3, 4, 5, 6, 0].map(d => ({ day: d, average: week[d].days ? week[d].total / week[d].days : 0 }));   // Monday first
  y.days = totals.length;
  y.typicalDay = summaryMedian(totals.map(x => x.amount)) || 0;
  y.quietDays = totals.filter(x => x.amount === 0).length;
  const top = totals.slice().sort((a, b) => b.amount - a.amount)[0];
  y.highestDay = top && top.amount > 0 ? { day: top.day, amount: top.amount, merchant: (storeList(dayStores[top.day])[0] || { merchant: '' }).merchant } : null;

  // ---- the cards: what the banks credited, and what another card of yours would have added, month by month (minimums and caps are a month's)
  y.credits = Object.keys(credits).map(b => ({ bank: b, amount: credits[b] })).sort((a, b) => b.amount - a.amount);
  y.creditsTotal = y.credits.reduce((t, x) => t + x.amount, 0);
  y.hasCards = (opts.cards || []).length > 0;
  y.missed = y.hasCards ? monthRows.reduce((t, rows) => t + missedCashback(rows, opts.cards, opts.promotions || []).total, 0) : 0;
  y.banks = Object.keys(banks).map(b => ({ bank: b, amount: banks[b] })).filter(x => x.amount > 0).sort((a, b) => b.amount - a.amount);

  // ---- where the net income went. The pension's money never was in it: it is a deduction of the salary
  const iv = y.investments = opts.investments || null;
  const pesos = usd => Math.max(0, (usd || 0) * y.usdRate);
  y.flow = null;
  if (hasIncome) {
    const parts = [{ key: 'fixed', label: 'Fixed costs', value: y.fixed }, { key: 'variable', label: 'Variable spending', value: y.variable },
      { key: 'open', label: OPEN_TRANSFERS_LABEL, value: y.openTotal }, { key: 'invested', label: 'Invested', value: iv ? pesos(iv.putIn) : 0 },
      { key: 'saved', label: 'Moved to savings accounts', value: iv ? pesos(iv.savedIn) : 0 }];
    const rest = y.income - parts.reduce((t, p) => t + Math.max(0, p.value), 0);
    y.flow = { parts: parts.concat([{ key: 'rest', label: 'The rest', value: rest }]).filter(p => p.value >= 0.5), over: rest < -0.5 ? -rest : 0 };
  }
  y.cushion = iv && iv.savingsUsd > 0 && y.usdRate > 0 && y.perMonth > 0 ? iv.savingsUsd * y.usdRate / y.perMonth : null;
  y.recommendations = yearlyRecommendations(y);
  y.lastRun = opts.lastRun || null;
  y.now = opts.now || opts.today;
  return y;
}

/**
 * The year's investments and savings for the email, from Investment Years, Year-end Positions and Portfolio History, or null when the year
 * isn't in them. o: usdRate, kinds { accountKey: Kind }. putIn, savedIn: US$ of the net income put in, without the pension's. Pure.
 */
function yearlyInvestments(year, yearsValues, positionsValues, historyValues, o) {
  const record = readYearRecords(yearsValues)[year];
  if (!record) return null;
  const whole = yearFromRecord(year, record), rate = record.rateEnd || o.usdRate, num = v => (typeof v === 'number' ? v : null);
  const kindOf = a => String((o.kinds || {})[accountKey(a)] || '').trim().toLowerCase(), mine = yearsValues.slice(1).filter(r => Number(r[YC.year]) === year);
  const accounts = whole.accounts.map(a => ({ account: a.account, value: a.endValue, gain: a.gain, back: a.periodReturn, deposits: a.netDeposits, pension: kindOf(a.account) === 'pension' }));
  const savings = mine.filter(isSavingsRow).map(r => {
    const cur = String(r[YC.cur]).toUpperCase(), deposits = num(r[YC.deposits]);
    return { account: String(r[YC.account]).trim(), cur: cur, end: num(r[YC.end]), value: num(r[YC.endUsd]), interest: num(r[YC.gain]), from: r[YC.from] ? normalizeDateForCompare(r[YC.from]) : '',
      deposits: deposits === null || cur !== 'DOP' ? deposits : rate > 0 ? deposits / rate : null };
  });
  const both = mine.filter(isWithSavingsRow)[0], add = (list, k) => list.reduce((t, x) => t + (x[k] || 0), 0);
  // what each position held had won or lost when the year ended, since it was bought
  const held = positionsValues.slice(1).filter(r => Number(r[YP.year]) === year && !(String(r[YP.account]).trim().toUpperCase() === HISTORY_TOTAL) && num(r[YP.unrealized]) !== null)
    .map(r => ({ ticker: String(r[YP.ticker]), account: String(r[YP.account]), result: r[YP.unrealized], pct: num(r[YP.unrealizedPct]) })).sort((a, b) => b.result - a.result);
  const byMonth = {};
  historyValues.slice(1).filter(r => r[0] && r[1] === HISTORY_TOTAL).map(r => ({ day: normalizeDateForCompare(r[0]), value: invNumber(r[5]) }))
    .filter(x => Number(x.day.slice(0, 4)) === year).sort((a, b) => (a.day < b.day ? -1 : 1)).forEach(x => { byMonth[Number(x.day.slice(5, 7)) - 1] = x.value; });
  return { final: record.status === YEAR_FINAL, note: record.status === YEAR_FINAL ? '' : String(record.total[YC.notes] || ''),
    start: whole.startValue, end: whole.endValue, gain: whole.gain, back: whole.periodReturn, deposits: whole.netDeposits, dividends: whole.dividends, fees: whole.fees,
    realized: whole.sales ? whole.realized : null, accounts: accounts, savings: savings, savingsUsd: add(savings, 'value'), all: both ? num(both[YC.endUsd]) : null,
    putIn: add(accounts.filter(a => !a.pension), 'deposits'), savedIn: add(savings, 'deposits'),
    // the day their first balance is of, when none is known from the start of the year: what went in before it is not in savedIn
    savedFrom: savings.map(s => s.from).filter(Boolean).sort().filter((d, i) => !i && d > year + YEAR_TURN_TO)[0] || '',
    best: held.filter(x => x.result >= 1).slice(0, 3), worst: held.filter(x => x.result <= -1).slice(-3).reverse(),
    months: Object.keys(byMonth).map(m => ({ month: Number(m), value: byMonth[m] })) };
}

/** Fixed rules → [{tone, text}]. */
function yearlyRecommendations(y) {
  const out = [], name = m => SUMMARY_MONTHS_FULL[m];
  if (y.savingsRate !== null) {
    if (y.savingsRate < 0) out.push({ tone: 'bad', text: 'You spent ' + summaryMoney(-y.leftOver) + ' more than your net income in ' + y.year + '.' });
    else out.push({ tone: y.savingsRate < 0.1 ? 'warn' : 'good', text: 'You kept ' + summaryPct(y.savingsRate) + ' of your net income' + (y.running ? ' so far' : '') + ': ' + summaryMoney(y.leftOver) + '.' });
  }
  if (y.overIncome.length) out.push({ tone: 'warn', text: summaryCount(y.overIncome.length, 'month') + ' went over your net income: ' + y.overIncome.map(name).join(', ') + '.' });
  const top = y.categories.filter(c => !c.fixed && c.cat !== OPEN_TRANSFERS_LABEL && c.cat !== FALLBACK_CATEGORY && c.amount > 0)[0];
  if (top) out.push({ tone: 'info', text: top.cat + ' was what you spent the most on after the fixed costs: ' + summaryMoney(top.amount) + '. Spending 10% less on it would leave you ' + summaryMoney(top.amount / 10) + ' a year.' });
  if (y.subscriptions.length) out.push({ tone: 'info', text: summaryCount(y.subscriptions.length, 'subscription') + ' cost ' + summaryMoney(y.subscriptionsTotal) + ' in the year. The start of a year is a good time to cancel the ones you no longer use.' });
  if (y.missed >= 500) out.push({ tone: 'info', text: 'About ' + summaryMoney(y.missed) + ' more cashback with the best of your cards in each purchase. "Which card for what", in the Cards sheet, says which one.' });
  if (y.cushion !== null) out.push({ tone: y.cushion < 3 ? 'info' : 'good', text: 'Your savings accounts would pay for ' + y.cushion.toFixed(1) + ' months like the ones of this year.' });
  if (y.openCount || y.unclassified >= 0.5) {
    out.push({ tone: 'note', text: 'To know the year better: ' + [y.openCount ? summaryCount(y.openCount, 'transfer') + ' without a category (' + summaryMoney(y.openTotal) + ')' : '',
      y.unclassified >= 0.5 ? summaryMoney(y.unclassified) + ' in ' + FALLBACK_CATEGORY : ''].filter(Boolean).join(' and ') + '. Set their category in Transactions and send this summary again.' });
  }
  return out;
}

/** The investments and the savings in one figure, on the header's color: what everything adds up to (asked: it was a small line under them). */
function ekTogether(iv, usdRate) {
  const parts = [['Investments', iv.all - iv.savingsUsd, '#17996A'], ['Savings', iv.savingsUsd, YEARLY_COLORS.saved]], pct = v => Math.round(v / iv.all * 100);
  const bar = parts.every(p => p[1] > 0) ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;border-radius:6px;overflow:hidden;margin-top:14px"><tr>' + parts.map((p, i) =>
    '<td width="' + Math.max(1, Math.min(99, pct(p[1]))) + '%" style="background:' + p[2] + ';height:12px;font-size:0;line-height:0' + (i ? '' : ';border-right:2px solid ' + EK.navy) + '">&nbsp;</td>').join('') + '</tr></table>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px"><tr>' + parts.map((p, i) => '<td valign="top" align="' + (i ? 'right' : 'left') + '" style="font-size:13px;color:#FFFFFF;line-height:1.5">' +
      '<span style="white-space:nowrap">' + ekSwatch(p[2]) + p[0] + '</span> <span style="white-space:nowrap"><b>' + summaryEscape(summaryUsd(p[1])) + '</b> <span style="color:' + EK.heat[2] + '">' + pct(p[1]) + '%</span></span></td>').join('') + '</tr></table>' : '';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + EK.navy + ';border-radius:12px"><tr><td style="padding:18px 20px">' +
    '<div style="font-size:11px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:' + EK.heat[2] + '">Investments and savings together</div>' +
    '<div style="font-size:30px;font-weight:800;color:#FFFFFF;line-height:1.2;margin:4px 0 2px">' + summaryEscape(summaryUsd(iv.all)) + '</div>' +
    '<div style="font-size:14px;color:' + EK.heat[1] + '">&asymp; ' + summaryEscape(summaryMoney(iv.all * usdRate)) + '</div>' + bar + '</td></tr></table>';
}

/** One bar split in parts, with a white gap between them, and a line per part under it: [{label, value, color}], `whole`: what 100% is. */
function ekParts(parts, whole) {
  const sum = parts.reduce((t, p) => t + p.value, 0) || 1;
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;border-radius:6px;overflow:hidden"><tr>' + parts.map((p, i) =>
    '<td width="' + Math.max(1, Math.round(p.value / sum * 100)) + '%" style="background:' + p.color + ';height:22px;font-size:0;line-height:0' +
      (i < parts.length - 1 ? ';border-right:2px solid #FFFFFF' : '') + '">&nbsp;</td>').join('') + '</tr></table>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px">' + parts.map(p =>
      '<tr><td style="font-size:14px;color:' + EK.text + ';padding:4px 0">' + ekSwatch(p.color) + summaryEscape(p.label) + '</td><td align="right" style="font-size:14px;font-weight:600;color:' +
      EK.text + ';padding:4px 0;white-space:nowrap">' + summaryEscape(summaryMoney(p.value)) + '</td><td align="right" width="48" style="font-size:12px;color:' + EK.muted +
      ';padding:4px 0">' + summaryPct(p.value / whole) + '</td></tr>').join('') + '</table>';
}
function ekSwatch(color) {
  return '<span style="color:' + color + '">■</span>&nbsp; ';
}

/** The twelve months in columns, each one stacked: [{label, note, parts: [{value, color}] from the bottom up}]. Only the columns with a note say their amount. */
function ekMonthColumns(cols) {
  const max = Math.max.apply(null, cols.map(c => c.parts.reduce((t, p) => t + Math.max(0, p.value), 0)).concat([1]));
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed"><tr>' + cols.map(c => {
    const shown = c.parts.filter(p => p.value / max * 110 >= 1).reverse();   // drawn from the top down
    return '<td valign="bottom" align="center" style="padding:0 3px;height:130px"><div style="font-size:10px;font-weight:700;color:' + EK.navy + ';margin:0 0 3px;white-space:nowrap">' +
      summaryEscape(c.note || '') + '</div>' + (shown.length ? shown.map((p, i) => '<div style="height:' + Math.round(p.value / max * 110) + 'px;background:' + p.color +
      (i ? ';border-top:2px solid #FFFFFF' : ';border-radius:4px 4px 0 0') + ';font-size:0;line-height:0">&nbsp;</div>').join('') : '<div style="height:2px;background:' + EK.line + ';font-size:0;line-height:0">&nbsp;</div>') + '</td>';
  }).join('') + '</tr><tr>' + cols.map(c => '<td align="center" style="font-size:11px;padding:6px 0 0;color:' + EK.muted + '">' + summaryEscape(c.label) + '</td>').join('') + '</tr></table>';
}

/** A category in each row, a month in each column, darker the more it took: against that category's own highest month. */
function ekYearGrid(rows) {
  const cell = 'font-size:10px;color:' + EK.faint;
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;border-collapse:separate;border-spacing:2px"><tr><td width="32%"></td>' +
    SUMMARY_MONTHS.map(m => '<td align="center" style="' + cell + '">' + m.charAt(0) + '</td>').join('') + '<td width="14%"></td></tr>' + rows.map(r => {
      const max = Math.max.apply(null, r.months.concat([1]));
      return '<tr><td style="font-size:12px;color:' + EK.text + ';padding:2px 4px 2px 0">' + summaryEscape(r.cat) + '</td>' + r.months.map(v =>
        '<td style="background:' + EK.heat[v <= 0 ? 0 : Math.min(5, 1 + Math.floor(v / max * 4.999))] + ';border-radius:3px;font-size:0">&nbsp;</td>').join('') +
        '<td align="right" style="font-size:11px;font-weight:600;color:' + EK.text + ';white-space:nowrap">' + summaryEscape(summaryMoneyShort(r.amount).replace('RD$', '')) + '</td></tr>';
    }).join('') + '</table>';
}

/** US$ for a tile: "US$24K", "US$3.4K". Three tiles with every digit made the email wider than a phone. fine: always with its decimal. */
function summaryUsdShort(v, fine) {
  const n = Math.abs(v), short = n >= 999500 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(fine || n < 9950 ? 1 : 0) + 'K' : String(Math.round(n));
  return (v <= -0.5 ? '\u2212' : '') + 'US$' + short;
}

/** Subject, HTML and plain-text bodies of the yearly email. Pure — see tests/. */
function buildYearlySummaryEmail(y, opts) {
  opts = opts || {};
  const links = opts.links || { dashboard: opts.sheetUrl }, rows = [], T = [], so = y.running ? ' so far' : '', name = y.year + so;
  const small = t => '<div style="font-size:12px;color:' + EK.muted + ';padding-top:6px;line-height:1.5">' + summaryEscape(t) + '</div>', gap = '<div style="height:12px;font-size:0">&nbsp;</div>';
  const day = key => { const d = keyToDate(key); return SUMMARY_MONTHS[d.getMonth()] + ' ' + d.getDate(); };
  const subject = name + ': ' + summaryMoney(y.spent) + ' spent' + (y.savingsRate !== null ? ' · ' + summaryPct(y.savingsRate) + (y.savingsRate < 0 ? ' over income' : ' left over') : '');

  // hero and tiles
  rows.push('<tr><td style="padding:24px 28px 0"><div style="font-size:13px;color:' + EK.muted + '">Spent in ' + name + ' · ' + summaryCount(y.purchases, 'purchase') + '</div>' +
    '<div style="font-size:40px;font-weight:800;color:' + EK.navy + ';line-height:1.15;margin:4px 0 10px">' + summaryMoney(y.spent) + '</div>' +
    (y.vsBefore !== null ? ekChip(summarySignedPct(y.vsBefore) + ' a month vs. ' + (y.year - 1), y.vsBefore > 0.15 ? 'warn' : y.vsBefore < -0.05 ? 'good' : 'info') : '') + '</td></tr>');
  T.push(name + ': ' + summaryMoney(y.spent) + ' spent · ' + summaryCount(y.purchases, 'purchase'));
  if (y.vsBefore !== null) T.push(summarySignedPct(y.vsBefore) + ' a month vs. ' + (y.year - 1));
  const iv = y.investments;
  rows.push(ekSection('The year in numbers', ekKpis([
    { label: 'Per month', value: summaryMoneyShort(y.perMonth), sub: 'average of ' + summaryCount(Math.round(y.monthsCounted), 'month') },
    { label: 'Left over', value: y.leftOver !== null ? summaryMoneyShort(y.leftOver) : '—', sub: y.savingsRate !== null ? summaryShare(y.savingsRate) + ' of net income' : 'set income in the wizard',
      tone: y.savingsRate === null ? null : y.savingsRate < 0 ? 'bad' : y.savingsRate < 0.1 ? 'warn' : 'good' },
    iv && iv.all !== null ? { label: 'Invested + savings', value: summaryUsdShort(iv.all), sub: '≈ ' + summaryMoneyShort(iv.all * y.usdRate) }
      : { label: 'Cashback', value: summaryMoneyShort(y.creditsTotal), sub: 'credited by your banks', tone: y.creditsTotal > 0 ? 'good' : null }])));
  T.push('Per month: ' + summaryMoney(y.perMonth));
  if (y.leftOver !== null) T.push('Left over: ' + summaryMoney(y.leftOver) + ' (' + summaryShare(y.savingsRate) + ' of net income)');

  if (y.flow) {
    rows.push(ekSection('Where your net income went', ekParts(y.flow.parts.map(p => Object.assign({ color: YEARLY_COLORS[p.key] }, p)), y.income) +
      small('Net income: ' + summaryMoney(y.income) + ', the one in your setup today for every month.' + (y.flow.over ? ' All of it adds up to ' + summaryMoney(y.flow.over) + ' more: that came from money you already had.'
        : ' "The rest" stayed in your accounts or left as Exclude.' + (y.flow.parts.some(p => p.key === 'invested' || p.key === 'saved') ? ' What was left over is that, plus what you invested and saved.' : '')) +
        (iv && iv.savedFrom && y.flow.parts.some(p => p.key === 'saved') ? ' Savings count from ' + day(iv.savedFrom) + ', their first known balance.' : ''))));
    T.push('', 'Where your net income (' + summaryMoney(y.income) + ') went:', ...y.flow.parts.map(p => '  • ' + p.label + ': ' + summaryMoney(p.value) + ' (' + summaryPct(p.value / y.income) + ')'));
  }

  // month by month
  const says = m => (y.highest && (m === y.highest || m === y.lowest) ? summaryMoneyShort(m.total).replace('RD$', '') : ''), hasOpen = y.months.some(m => m.open > 0);
  const legend = [['Fixed', 'fixed'], ['Variable', 'variable']].concat(hasOpen ? [['Without a category', 'open']] : []);
  const extremes = y.highest ? 'Highest: ' + SUMMARY_MONTHS_FULL[y.highest.month] + ', ' + summaryMoney(y.highest.total) + ' · lowest: ' + SUMMARY_MONTHS_FULL[y.lowest.month] + ', ' + summaryMoney(y.lowest.total) : '';
  rows.push(ekSection('Month by month', '<div style="font-size:12px;color:' + EK.muted + ';margin:-2px 0 6px">' + legend.map(l => ekSwatch(YEARLY_COLORS[l[1]]) + l[0]).join(' &nbsp; ') + '</div>' +
    ekMonthColumns(y.months.map(m => ({ label: SUMMARY_MONTHS[m.month], note: says(m), parts: ['fixed', 'variable', 'open'].map(k => ({ value: m[k], color: YEARLY_COLORS[k] })) }))) +
    (extremes ? '<div style="font-size:13px;color:' + EK.text + ';padding-top:8px">' + summaryEscape(extremes) + '</div>' : '')));
  T.push('', 'Month by month:', ...y.months.filter(m => m.total).map(m => '  • ' + SUMMARY_MONTHS_FULL[m.month] + ': ' + summaryMoney(m.total)));

  // categories: the groups, the grid, what changed
  const maxGroup = Math.max.apply(null, y.groups.map(g => g.amount).concat([1]));
  if (y.groups.length) {
    rows.push(ekSection('Where it went', y.groups.map(g => ekBar(g.group, g.amount / maxGroup, EK.accent, summaryMoney(g.amount), summaryEscape(summaryPct(g.amount / (y.spent || 1)) + ' of the year' +
      (g.group === OPEN_TRANSFERS_LABEL ? '' : ' · ' + g.categories.map(c => c.cat + ' ' + summaryMoneyShort(c.amount)).join(' · '))))).join('')));
    T.push('', 'Categories:', ...y.categories.map(c => '  • ' + c.cat + ': ' + summaryMoney(c.amount) + ' (' + summaryPct(c.share) + ')'));
    const grid = y.categories.filter(c => c.amount > 0).slice(0, YEARLY_GRID_ROWS);
    rows.push(ekSection('Each category, month by month', ekYearGrid(grid) + small('The darker, the closer to that category\'s highest month. At the right, its total in RD$.' +
      (y.categories.length > grid.length ? ' The ' + grid.length + ' largest; all of them are in the Year tab.' : ''))));
  }
  if (y.changes.length) {
    const line = c => ({ title: c.cat, meta: summaryMoney(c.was) + ' → ' + summaryMoney(c.now) + ' a month', right: (c.diff > 0 ? '+' : '') + summaryMoney(c.diff), rightTone: c.diff > 0 ? 'warn' : 'good' });
    rows.push(ekSection('What changed · ' + y.changesTitle, ekList(y.changes.map(line))));
    T.push('', 'What changed, ' + y.changesTitle + ':', ...y.changes.map(c => '  • ' + c.cat + ': ' + line(c).meta));
  }

  // who and what
  const add = (title, list, text) => { if (!list.length) return; rows.push(ekSection(title, ekList(list) + (text ? small(text) : ''))); T.push('', title + ':', ...list.map(x => '  • ' + x.title + ': ' + x.right + (x.meta ? ' (' + x.meta + ')' : ''))); };
  add('Top stores', y.topStores.map(x => ({ title: shownStore(x.merchant), meta: summaryCount(x.count, 'purchase'), right: summaryMoney(x.total) })));
  add('Whom you sent the most money to', y.topPeople.map(x => ({ title: x.merchant, meta: summaryCount(x.count, 'transfer') + ' · ' + (x.cat === OPEN_TRANSFERS_LABEL ? 'without a category' : x.cat), right: summaryMoney(x.total) })));
  add('Biggest purchases', y.topPurchases.map(x => ({ title: shownStore(x.merchant), meta: day(x.day) + ' · ' + x.bank, right: summaryMoney(x.amount) })), 'Without bills and fixed costs.');
  const moreSubs = y.subscriptions.slice(YEARLY_SUBSCRIPTIONS);
  add('Subscriptions · ' + summaryMoney(y.subscriptionsTotal), y.subscriptions.slice(0, YEARLY_SUBSCRIPTIONS).map(x => ({ title: shownStore(x.merchant), meta: summaryCount(x.count, 'charge'), right: summaryMoney(x.total) })),
    [moreSubs.length ? 'And ' + moreSubs.length + ' more, ' + summaryMoney(moreSubs.reduce((t, x) => t + x.total, 0)) + '.' : '',
      y.subscriptionsBack >= 0.5 ? 'The total is what you paid less the ' + summaryMoney(y.subscriptionsBack) + ' others paid you back.' : ''].filter(Boolean).join(' '));

  // habits
  const peak = Math.max.apply(null, y.weekdays.map(w => w.average));
  if (peak > 0) {
    const facts = ['Typical day: ' + summaryMoney(y.typicalDay), y.quietDays + ' of ' + y.days + ' days without buying anything'].concat(y.highestDay
      ? ['Highest day: ' + day(y.highestDay.day) + ', ' + summaryMoney(y.highestDay.amount) + (y.highestDay.merchant ? ' (' + shownStore(y.highestDay.merchant) + ')' : '')] : []);
    rows.push(ekSection('Your days · day-to-day spending', '<div style="font-size:12px;color:' + EK.muted + ';margin:-4px 0 6px">What you bought on average each day of the week, in RD$, without bills or transfers.</div>' +
      ekColumns(y.weekdays.map(w => ({ label: SUMMARY_DAYS[w.day], sub: summaryMoneyShort(w.average).replace('RD$', ''), value: w.average, highlight: w.average === peak }))) +
      '<div style="font-size:13px;color:' + EK.text + ';padding-top:10px;line-height:1.6">' + facts.map(summaryEscape).join('<br>') + '</div>'));
    T.push('', 'Your days:', ...facts.map(f => '  • ' + f));
  }

  // cards and banks
  if (y.credits.length || y.banks.length) {
    const maxBank = Math.max.apply(null, y.banks.map(b => b.amount).concat([1])), back = b => (y.credits.filter(c => c.bank === b)[0] || { amount: 0 }).amount;
    const others = y.credits.filter(c => !y.banks.some(b => b.bank === c.bank));
    const lines = ['Cashback credited: ' + summaryMoney(y.creditsTotal) + (y.missed >= 50 ? ' · ≈ ' + summaryMoney(y.missed) + ' more with the best card each time' : '')]
      .concat(y.fees > 0 ? ['Bank fees and taxes you paid: ' + summaryMoney(y.fees)] : []);
    rows.push(ekSection('Cards and banks', y.banks.map(b => ekBar(b.bank, b.amount / maxBank, '#7FA6E8', summaryMoney(b.amount), back(b.bank) ? summaryEscape(summaryMoney(back(b.bank)) + ' of cashback') : '')).join('') +
      others.map(c => small(c.bank + ': ' + summaryMoney(c.amount) + ' of cashback')).join('') + '<div style="font-size:13px;color:' + EK.text + ';line-height:1.6">' + lines.map(summaryEscape).join('<br>') + '</div>'));
    T.push('', 'Purchases by bank: ' + y.banks.map(b => b.bank + ' ' + summaryMoney(b.amount)).join(', '), ...lines);
  }

  // investments and savings, as Investment Years keeps them
  if (iv) {
    const pct = v => (v === null ? '' : summarySignedPctFine(v));
    const waits = iv.note.replace(/\b(\d{4})-\d{2}-\d{2}\b/g, (d, of) => day(d) + ', ' + of);   // "2027-01-08" was cut in two lines at its hyphen
    const known = iv.end !== null;
    let inner = ekKpis([{ label: 'Value', value: known ? summaryUsdShort(iv.end) : '—', sub: iv.start !== null ? 'from ' + summaryUsdShort(iv.start) : 'a balance is missing' },
      { label: 'Gain', value: iv.gain !== null ? (iv.gain >= 0.5 ? '+' : '') + summaryUsdShort(iv.gain) : '—', sub: iv.back !== null ? pct(iv.back) + ' · deposits left out' : 'deposits left out', tone: iv.gain > 0 ? 'good' : iv.gain < 0 ? 'bad' : null },
      { label: 'Net deposits', value: summaryUsdShort(iv.deposits || 0), sub: 'dividends ' + summaryUsd(iv.dividends) }]);
    const maxAccount = Math.max.apply(null, iv.accounts.map(a => a.value || 0).concat([1]));
    inner += gap + iv.accounts.map(a => ekBar(a.account, (a.value || 0) / maxAccount, YEARLY_COLORS.invested, a.value === null ? '—' : summaryUsd(a.value),
      summaryEscape(a.gain === null ? '' : summarySignedUsd(a.gain) + ' in the year' + (a.back === null ? '' : ' · ' + pct(a.back))))).join('');
    if (iv.months.length >= 3) {
      inner += '<div style="font-size:13px;color:' + EK.text + ';margin:4px 0 6px">Value at the end of each month, in US$</div>' + ekColumns(iv.months.map((m, i) => ({ label: SUMMARY_MONTHS[m.month],
        sub: summaryUsdShort(m.value, iv.months.length <= 6).replace('US$', ''), value: m.value, highlight: i === iv.months.length - 1 })));
    }
    const held = iv.best.concat(iv.worst).map(p => ({ title: p.ticker, meta: p.account + (p.pct === null ? '' : ' · ' + summarySignedPct(p.pct) + ' since you bought it'), right: summarySignedUsd(p.result), rightTone: p.result > 0 ? 'good' : 'bad' }));
    if (held.length) inner += '<div style="font-size:13px;color:' + EK.text + ';margin:14px 0 0">What you held: the ones that won and lost the most</div>' + ekList(held);
    if (iv.realized !== null || iv.fees) inner += small([iv.realized !== null ? 'Sales: ' + summarySignedUsd(iv.realized) : '', iv.fees ? 'fees: ' + summaryUsd(iv.fees) : ''].filter(Boolean).join(' · '));
    if (iv.note) inner += gap + ekNotes([{ tone: 'note', text: 'Not final yet. ' + waits + '.' }]);
    rows.push(ekSection('Investments', inner));
    T.push('', 'Investments: ' + (known ? summaryUsd(iv.end) : 'a balance is missing') + (iv.gain !== null ? ' · gain ' + summarySignedUsd(iv.gain) + (iv.back !== null ? ' (' + pct(iv.back) + ')' : '') : '') + ' · net deposits ' + summaryUsd(iv.deposits),
      ...iv.accounts.map(a => '  • ' + a.account + ': ' + (a.value === null ? '—' : summaryUsd(a.value))));
    if (iv.note) T.push('  Not final yet. ' + waits + '.');
    if (iv.savings.length) {
      const own = (v, cur) => (cur === 'DOP' ? summaryMoney(v) : summaryUsd(v));
      const accounts = iv.savings.map(s => ({ title: s.account, meta: s.interest === null ? 'its interest is not known' : own(s.interest, s.cur) + ' of interest, after what was withheld', right: s.end === null ? '—' : own(s.end, s.cur) }));
      rows.push(ekSection('Savings accounts', ekList(accounts) + (iv.all > 0 ? gap + ekTogether(iv, y.usdRate) : '')));
      T.push('', 'Savings accounts:', ...accounts.map(x => '  • ' + x.title + ': ' + x.right + ' (' + x.meta + ')'));
      if (iv.all > 0) T.push('', 'Investments and savings together: ' + summaryUsd(iv.all) + ', about ' + summaryMoney(iv.all * y.usdRate));
    }
  }

  const recs = y.recommendations.length ? y.recommendations : [{ tone: 'good', text: 'Nothing to flag.' }];
  rows.push(ekSection('For ' + (y.year + 1), ekNotes(recs)));
  T.push('', 'For ' + (y.year + 1) + ':', ...recs.map(r => '  • ' + r.text));
  const health = summaryDataHealth(y.lastRun, y.now || new Date());
  rows.push('<tr><td style="padding:20px 28px 0"><div style="font-size:12px;color:' + ekTone(health.tone).fg + ';background:' + ekTone(health.tone).bg + ';border-radius:8px;padding:9px 12px">' + summaryEscape(health.text) + '</div></td></tr>');
  const sheetName = opts.sheetName || 'the spreadsheet';
  if (links.dashboard) T.push('', 'Open ' + sheetName + ': ' + links.dashboard);
  const preheader = summaryMoney(y.perMonth) + ' a month' + (y.leftOver !== null ? ' · ' + summaryMoney(y.leftOver) + ' left over' : '') + (iv && iv.all !== null ? ' · ' + summaryUsd(iv.all) + ' invested and saved' : '');
  const html = ekShell({ eyebrow: 'Yearly summary', title: 'Your ' + y.year + (y.running ? ', so far' : ''),
    subtitle: (y.running ? 'Through ' + day(y.until) : 'January to December') + ' · amounts in DOP-equivalent', preheader: preheader, body: rows.join(''),
    buttons: ekButtons([{ text: 'Open ' + sheetName + ' →', url: links.dashboard, primary: true }, { text: 'Transactions', url: links.transactions }]),
    footer: 'Financial Tracker · amounts converted at the Dashboard\'s exchange rates of today. Turn this email off in 📊 Tracker › Setup Wizard.' });
  return { subject: stripAstral(subject), html: toAsciiHtml(html), text: stripAstral(T.join('\n')), preheader: preheader };
}

/** The year the menu sends: the last complete one; the one running from December 25 on (Investment Years has it then), or when it is the first one. Pure. */
function yearlySummaryYear(values, now) {
  const todayKey = normalizeDateForCompare(now), year = Number(todayKey.slice(0, 4));
  if (todayKey >= year + YEAR_TURN_FROM) return year;
  return values.slice(1).some(r => r[TX_COL.DATE] && Number(normalizeDateForCompare(r[TX_COL.DATE]).slice(0, 4)) === year - 1) ? year - 1 : year;
}

/** The investments of the email, read from the sheets. */
function yearlyInvestmentsData(year, usdRate) {
  const listed = listedAccounts(), kinds = {};
  listed.forEach(a => { kinds[accountKey(a.account)] = a.kind; });
  return yearlyInvestments(year, readYearSheet(YEARS_SHEET, YEARS_HEADERS.length), readYearSheet(YEAR_POSITIONS_SHEET, YEAR_POSITIONS_HEADERS.length), readHistory(), { usdRate: usdRate, kinds: kinds });
}

/** Builds and sends the yearly email. Returns { to, subject }. */
function deliverYearlySummary(now) {
  refreshAutoDeductions();
  const config = getConfig();
  if (!config) throw new Error('Setup not completed.');
  const ss = SpreadsheetApp.getActiveSpreadsheet(), sheet = ss.getSheetByName(TRANSACTIONS_SHEET), values = sheet ? sheet.getDataRange().getValues() : [[]];
  const rates = readDashboardRates(ss), ref = now || new Date(), year = yearlySummaryYear(values, ref);
  let investments = null, promotions = [];
  try { investments = yearlyInvestmentsData(year, rates.USD); } catch (error) { Logger.log('Yearly summary, investments: ' + error); }
  try { promotions = allPromotions(ss); } catch (error) { Logger.log('Promotions: ' + error); }
  const mail = buildYearlySummaryEmail(computeYearlySummary(values, { today: ref, year: year, rates: rates, netIncomeDop: computeNetIncomeDop(config, rates),
    cards: readDashboardCards(ss), promotions: promotions, investments: investments, lastRun: readLastRun(), now: ref }), { sheetName: ss.getName(), links: summaryLinks(ss) });
  const to = config.notifyEmail || config.email;
  GmailApp.sendEmail(to, mail.subject, mail.text, { htmlBody: mail.html, name: 'Financial Tracker' });
  Logger.log('🎆 Yearly summary sent to ' + to + ' — ' + mail.subject);
  return { to: to, subject: mail.subject };
}

/**
 * Trigger handler. Apps Script has no yearly trigger: this one fires on the 17th of every month and only January's sends. An error is thrown
 * again, so Google emails it: unlike the other summaries, there is no next one in a day or a month.
 */
function sendYearlySummary() {
  const now = new Date();
  if (now.getMonth() !== 0) return;
  const config = getConfig();
  if (!config || !config.notifyYearly) { Logger.log('Yearly summary is turned off — nothing sent.'); return; }
  try { deliverYearlySummary(now); } catch (error) {
    Logger.log('❌ Yearly summary failed: ' + error);
    throw new Error('The yearly summary was not sent: ' + error + '. Send it from the 📊 Tracker menu, Send Yearly Summary Now.');
  }
}

/** Menu "🎆 Send Yearly Summary Now" — even when the yearly email is off. */
function sendYearlySummaryNow() {
  if (!requireConfig()) return;
  try {
    const sent = deliverYearlySummary();
    safeAlert('🎆 Sent to ' + sent.to + '\n' + sent.subject);
  } catch (error) {
    safeAlert('❌ Could not send the summary: ' + error);
  }
}
