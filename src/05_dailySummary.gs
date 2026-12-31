/**
 * DAILY SUMMARY EMAIL — v1.1.24
 *
 * A short email about the previous day, sent by its own daily trigger at the
 * hour chosen in the Setup Wizard, from the user's own Gmail account, with a
 * link to the spreadsheet. Each section can be turned on or off in the wizard.
 *
 * Numbers follow the Dashboard's rules exactly: spending = Transaction and
 * Transfer rows that have a category other than "Exclude" or Investments & savings (Card Payment and
 * Cashback never count; reversals are negative rows and subtract), converted
 * to DOP-equivalent at the Dashboard's exchange rates. Transfers without a
 * category are listed on their own. Recommendations are fixed rules — no
 * guessing — and card tips only mention banks that have a cashback rate in the
 * Dashboard's credit-card table.
 *
 * Menu "📬 Send Daily Summary Now" sends the same email immediately (for a
 * test, or when the trigger is off).
 */
const SUMMARY_SECTIONS_DEFAULT = { totals: true, vsAverage: true, transfers: true, recommendations: true, cashback: true,
  investments: true };   // v1.1.32
const SUMMARY_MIN_HISTORY_DAYS = 7;
// v1.1.26: bills and fixed costs are left out of "day-to-day" comparisons — a rent
// or electricity payment would otherwise make any day look like an alarming spike.
// v1.1.70: the fixed categories of DEFAULT_CATEGORIES (02_categorizer.gs) — one list with the Dashboard's, which had
// drifted from this one (Electricity was a bill here but variable there)
function isBillCategory(cat) { return isFixedCategory(cat) || cat === OPEN_TRANSFERS_LABEL; }   // v1.1.175: those count once too
// v1.1.202 (reported: money sent to someone made the day "one of your highest"): day-to-day spending is what you buy. A transfer, sent or
// received, counts in the totals and in its category, but once: not in the typical day, the calendar, nor times the days left of the month.
// The Dashboard's pace follows the same rule (Year!W, buildYearSheet): change both
function isDayToDay(type, cat) { return (type || 'Transaction') === 'Transaction' && !isBillCategory(cat); }
const SUMMARY_ABOVE_USUAL = 1.05;   // v1.1.26: only flag a category once it's 5%+ over its usual month
// v1.1.148 (reported: one RD$250 parking, "above your usual month (RD$83)"): and by at least this many RD$
const SUMMARY_ABOVE_USUAL_MIN = 500;
function isAboveUsual(mtd, usual) {
  return usual > 0 && mtd > usual * SUMMARY_ABOVE_USUAL && mtd - usual >= SUMMARY_ABOVE_USUAL_MIN;
}
// v1.1.64: yesterday is compared with a "typical day" — the median of the day-to-day totals of the last 60 days (days
// with nothing spent count as RD$0) — instead of the 30-day average, which one tank of fuel or one big purchase turned
// into "+730%". A day is flagged only when it ranks among the highest of those days (above the 90th percentile), and
// a purchase of several typical days is named apart so the rest of the day is compared on its own.
const SUMMARY_TYPICAL_WINDOW_DAYS = 60;
const SUMMARY_HIGH_DAY_PERCENTILE = 0.9;
const SUMMARY_SPORADIC_MULTIPLE = 3;

// Kinds of purchase with an unambiguous best card (see "Which card for what").
const CARD_TIP_RULES = [
  { label: 'Pharmacies', bank: 'BHD', test: /\b(FARMACIAS?|FCIA|FARMA\w*|FARM|MEDICAR|HIDALGOS)\b/ },
  { label: 'Supermarkets', bank: 'BANESCO', test: /\b(SM|SUPERMERCADOS?|SUPER|JUMBO|BRAVO|POLA|PLAZA LAMA|NACIONAL)\b/ },
  { label: 'Electricity and water', bank: 'BANESCO', test: /\b(EDESUR|EDENORTE|EDEESTE|CAASD)\b/ }
];

const SUMMARY_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SUMMARY_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function summaryMoney(n) {
  const v = Math.round(Math.abs(Number(n) || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (n < 0 ? '−' : '') + 'RD$' + v;
}
function summaryPct(x) { return Math.round(Math.abs(x) * 100) + '%'; }
/** v1.1.186: a share that can be negative (what is left of the income): "−45%"; summaryPct() gives "45%". */
function summaryShare(x) { return (Math.round(x * 100) < 0 ? '−' : '') + summaryPct(x); }
function summaryEscape(t) {
  return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
/**
 * v1.1.25: GmailApp.sendEmail() breaks characters outside Unicode's Basic
 * Multilingual Plane — every emoji arrived as six "�" (its surrogate pair
 * encoded as two separate 3-byte sequences), while BMP characters such as
 * — → − came through fine. So the HTML body is sent as pure ASCII (each
 * non-ASCII character as a numeric entity, which every client decodes), and
 * the subject and plain-text body, where entities don't exist, carry no
 * emoji at all.
 */
function toAsciiHtml(html) {
  let out = '';
  for (const ch of String(html)) {            // for…of walks code points, keeping surrogate pairs together
    const cp = ch.codePointAt(0);
    out += cp < 128 ? ch : '&#' + cp + ';';
  }
  return out;
}
function stripAstral(text) {
  return String(text).replace(/[\u{10000}-\u{10FFFF}]\uFE0F?[ ]?/gu, '');
}

/** v1.1.64: median of a list of numbers (the mean of the middle two for an even count); null when empty. */
function summaryMedian(list) {
  if (!list.length) return null;
  const a = list.slice().sort((x, y) => x - y), mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}
/** v1.1.64: nearest-rank percentile (p in 0..1) — always a value that occurred; null when empty. */
function summaryPercentile(list, p) {
  if (!list.length) return null;
  const a = list.slice().sort((x, y) => x - y);
  return a[Math.min(a.length, Math.max(1, Math.ceil(p * a.length))) - 1];
}

function keyToDate(key) {
  const m = String(key).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : null;
}

/** Net monthly income in DOP-equivalent — same arithmetic as the Dashboard's income box. */
function computeNetIncomeDop(config, rates) {
  const d = config.deductions || {};
  const gross = Number(config.monthlyIncome) || 0;
  const salary = config.incomeCurrency === 'DOP'
    ? gross - (d.ARS || 0) - (d.AFP || 0) - (d.ISR || 0)
    : (gross - (d.ARS || 0) - (d.AFP || 0) - gross * (d.taxRate || 0) / 100) * rates.USD;
  // v1.1.27: other income is added in full, in its own currency
  // v1.1.59: every other income line in, every other deduction line out, each at its currency's rate. A config object
  // from before (a single otherIncome) still counts it.
  const incomes = Array.isArray(config.otherIncomes) ? config.otherIncomes
    : (Number(config.otherIncome) > 0 ? [{ amount: Number(config.otherIncome), currency: config.otherIncomeCurrency === 'USD' ? 'USD' : 'DOP' }] : []);
  return salary + moneyLinesDop(incomes, rates) - moneyLinesDop(config.otherDeductions || [], rates);
}

/**
 * v1.1.191 (the Dashboard and the emails had two usual months): each category's, as the Year tab's *Usual month* computes it: the average
 * of the year's other months that have ended — with fewer than three, the last ones of the year before complete them —, over those with any
 * spending; a fixed category with about the same amount in the three months before `monthKey` has that amount.
 * v1.1.201: `perYear` (usualPerYear, a tick of the Setup Wizard) — it starts over each January: nothing of the year before, so none in January.
 * `byMonth`: { "yyyy-mm": { category: DOP } }; `runningKey`: the month of today → { byCategory, total, months (the ones averaged) }. Pure.
 */
function usualMonth(byMonth, monthKey, runningKey, perYear) {
  const year = Number(monthKey.slice(0, 4)), month = Number(monthKey.slice(5, 7));
  const keyOf = (y, m) => y + '-' + String(m).padStart(2, '0');
  const of = (key, cat) => (byMonth[key] || {})[cat] || 0;
  const spent = key => Object.keys(byMonth[key] || {}).reduce((sum, c) => sum + byMonth[key][c], 0) > 0;
  const own = Object.keys(byMonth).filter(k => Number(k.slice(0, 4)) === year && k !== monthKey && k < runningKey);
  const others = own.filter(spent).length;
  const keys = own.concat([12, 11, 10].filter((_, i) => !perYear && others <= 2 - i).map(m => keyOf(year - 1, m))), months = keys.filter(spent).sort();
  const three = [1, 2, 3].map(k => (month > k ? keyOf(year, month - k) : keyOf(year - 1, month - k + 12)));
  const out = { byCategory: {}, total: 0, months: months }, cats = {};
  keys.concat(three).forEach(k => Object.keys(byMonth[k] || {}).forEach(c => { cats[c] = true; }));
  Object.keys(cats).forEach(c => {
    const last = three.map(k => of(k, c)), mean = last.reduce((sum, v) => sum + v, 0) / 3;
    const same = isFixedCategory(c) && (!perYear || month > 3) && last.every(v => v > 0 && v >= (1 - USUAL_FIXED_MARGIN) * mean && v <= (1 + USUAL_FIXED_MARGIN) * mean);
    out.byCategory[c] = same ? mean : months.length ? keys.reduce((sum, k) => sum + of(k, c), 0) / months.length : 0;
    out.total += out.byCategory[c];
  });
  return out;
}

const SUMMARY_PACE_FROM_DAY = 5;   // before it, one purchase decides the month's pace (the Dashboard too, v1.1.174)
/**
 * Everything the email needs about the day before `opts.today`. Pure (no
 * Gmail/Sheets calls) — see tests/.
 * opts: { today: Date, rates: {USD, EUR, COP}, netIncomeDop, cards: [{bank, rate}] }
 */
function computeDailySummary(values, opts) {
  const rates = opts.rates;
  const today = opts.today;
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 12);
  const dayKey = normalizeDateForCompare(day);
  const shiftKey = n => normalizeDateForCompare(new Date(day.getFullYear(), day.getMonth(), day.getDate() + n, 12));
  const monthKey = dayKey.slice(0, 7);
  const prevMonths = [1, 2, 3].map(k => normalizeDateForCompare(new Date(day.getFullYear(), day.getMonth() - k, 1, 12)).slice(0, 7));
  const toDop = (amount, cur) => (Number(amount) || 0) * ({ USD: rates.USD, EUR: rates.EUR, COP: rates.COP }[cur] || 1);

  const s = {
    day: day, dayKey: dayKey, spent: 0, spentDayToDay: 0, purchases: 0, transfers: 0, received: 0, receivedCategories: [], items: [], openTransfers: [], openTransfersTotal: 0,
    mtd: 0, mtdFixed: 0, mtdDayToDay: 0, spentTransfers: 0, mtdByCategory: {}, prevByCategory: {}, prevMonthsWithData: 0,
    mtdOpenCount: 0, mtdOpenTotal: 0, firstKey: null, prevMtd: 0, prevMonthAny: false,
    dayOfMonth: day.getDate(), daysInMonth: new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate(),
    netIncomeDop: Number(opts.netIncomeDop) || 0
  };
  const monthsSeen = {}, byMonth = {};   // byMonth: v1.1.191, for the usual month
  const windowStartKey = shiftKey(-SUMMARY_TYPICAL_WINDOW_DAYS);
  const weekStartKey = shiftKey(-6);          // v1.1.26: last 7 days incl. yesterday
  const dayTotals = {};
  const dayToDayTotals = {};                  // v1.1.64: day-to-day spending per day, for the typical day
  const rewardRows = [], rewardsFrom = shiftKey(-62);   // v1.1.104
  const credits = [];   // v1.1.149: cashback the tracker learned of since the last summary
  const creditsSince = opts.cashbackSince ? new Date(opts.cashbackSince).getTime() : NaN;
  const splits = splitIndex(values), bought = {};   // v1.1.189: a split purchase is one

  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!r[TX_COL.DATE]) continue;
    const key = normalizeDateForCompare(r[TX_COL.DATE]);
    const type = r[TX_COL.TYPE] || 'Transaction';
    const saved = canonicalCategory(r[TX_COL.CATEGORY]);   // v1.1.144: case and spaces as the Dashboard's SUMIFS
    const open = type === 'Transfer' && saved === '', cat = open ? OPEN_TRANSFERS_LABEL : saved;   // v1.1.175: counted, as in the Dashboard
    const amt = toDop(r[TX_COL.AMOUNT], r[TX_COL.CURRENCY]);
    // v1.1.51: money received with a category reduces that category (its amount is negative)
    const spend = (type === 'Transaction' || type === 'Transfer' || type === 'Incoming') && isSpendingCategory(cat);   // v1.1.70
    const month = key.slice(0, 7);
    const part = splits.of(r);
    const item = { merchant: String(r[TX_COL.MERCHANT] || ''), bank: String(r[TX_COL.BANK] || ''), category: cat, amount: amt, type: type,
      purchase: part.purchase, whole: toDop(part.whole, r[TX_COL.CURRENCY]) };
    // v1.1.104: the last ~2 months, for the month's progress (v1.1.128: calendar month) and the card payments
    // v1.1.189: not the row that was split: its parts are here too, and a promotion of that merchant paid twice
    if (key >= rewardsFrom && key <= dayKey && saved !== SPLIT_CATEGORY) rewardRows.push(Object.assign({ day: key }, item, { category: saved }));

    // v1.1.149: by when the row was saved, not by its date — a statement arrives days after the credit
    if (type === 'Cashback' && key >= rewardsFrom && new Date(r[TX_COL.TIMESTAMP]).getTime() >= creditsSince) {
      credits.push({ day: key, bank: item.bank, amount: Math.abs(amt), statement: /:STMT:/.test(String(r[TX_COL.TX_REF] || '')) });
    }

    if (spend && (s.firstKey === null || key < s.firstKey)) s.firstKey = key;
    // v1.1.80: money received toward a category (negative: a roommate's share, a split part) still reduces the month,
    // but it is not a purchase of its day. Reported: two rent shares dated on the 3rd turned the day's purchases into
    // "−RD$16,000 spent · No spending logged". Spent, the typical day and the last 7 days count what went out.
    const out = spend && amt > 0;
    if (key === dayKey) {
      if (spend) s.items.push(item);
      if (out) {
        s.spent += amt;
        if (!part.purchase || !bought[part.purchase]) { if (type === 'Transfer') s.transfers++; else s.purchases++; }   // v1.1.202: apart
        if (part.purchase) bought[part.purchase] = true;
        if (isDayToDay(type, cat)) s.spentDayToDay += amt;
        else if (type === 'Transfer' && !isFixedCategory(cat)) s.spentTransfers += amt;   // v1.1.202
      } else if (spend && amt < 0) {
        s.received += -amt;
        if (s.receivedCategories.indexOf(cat) === -1) s.receivedCategories.push(cat);
      }
      if (open) { s.openTransfers.push(item); s.openTransfersTotal += amt; }
    }
    if (out && isDayToDay(type, cat) && key >= windowStartKey && key < dayKey) dayToDayTotals[key] = (dayToDayTotals[key] || 0) + amt;
    if (out && key >= weekStartKey && key <= dayKey) dayTotals[key] = (dayTotals[key] || 0) + amt;
    if (month === monthKey && key <= dayKey) {
      if (spend) {
        s.mtd += amt; s.mtdByCategory[cat] = (s.mtdByCategory[cat] || 0) + amt;
        if (isBillCategory(cat)) s.mtdFixed += amt;
        if (isDayToDay(type, cat)) s.mtdDayToDay += amt;
      }
      if (open) { s.mtdOpenCount++; s.mtdOpenTotal += amt; }
    }
    // v1.1.145: the month before up to the same day (the 13th: its 1st–13th), for "This month"
    if (spend && month === prevMonths[0]) {
      s.prevMonthAny = true;
      if (Number(key.slice(8, 10)) <= s.dayOfMonth) s.prevMtd += amt;
    }
    if (spend) { const sums = byMonth[month] || (byMonth[month] = {}); sums[cat] = (sums[cat] || 0) + amt; }
    if (spend && prevMonths.indexOf(month) !== -1) {
      s.prevByCategory[cat] = (s.prevByCategory[cat] || 0) + amt;
      monthsSeen[month] = true;
    }
  }

  // v1.1.64: typical day over the 60 days before yesterday — or fewer, if tracking started later. Every day counts,
  // RD$0 included. Day-to-day spending only (bills and fixed costs excluded on both sides, as since v1.1.26).
  const windowStart = s.firstKey && s.firstKey > windowStartKey ? s.firstKey : windowStartKey;
  s.historyDays = Math.max(0, Math.round((day - keyToDate(windowStart)) / 86400000));
  const history = [];
  for (let n = 1; n <= s.historyDays; n++) history.push(dayToDayTotals[shiftKey(-n)] || 0);
  const enough = s.historyDays >= SUMMARY_MIN_HISTORY_DAYS;
  s.typicalDay = enough ? summaryMedian(history) : null;
  s.highDayThreshold = enough ? summaryPercentile(history, SUMMARY_HIGH_DAY_PERCENTILE) : null;
  const comparable = s.typicalDay !== null && s.typicalDay > 0;
  // A threshold of RD$0 (most days with nothing spent) would make every purchase "high": no warning then.
  s.highDay = comparable && s.highDayThreshold > 0 && s.spentDayToDay > s.highDayThreshold;
  s.vsTypical = comparable && s.spentDayToDay > 0 ? s.spentDayToDay / s.typicalDay - 1 : null;
  // Purchases of several typical days at once (fuel, an appliance): named apart, the rest compared on its own
  s.sporadic = comparable ? joinSplitParts(s.items.filter(it => isDayToDay(it.type, it.category))).filter(it => it.amount >= s.typicalDay * SUMMARY_SPORADIC_MULTIPLE)
    .sort((a, b) => b.amount - a.amount).map(it => ({ merchant: it.merchant, amount: it.amount })) : [];
  s.restDayToDay = s.spentDayToDay - s.sporadic.reduce((sum, it) => sum + it.amount, 0);
  s.vsTypicalRest = comparable ? s.restDayToDay / s.typicalDay - 1 : null;
  s.prevMonthsWithData = Object.keys(monthsSeen).length;
  s.usualByCategory = usualMonth(byMonth, monthKey, normalizeDateForCompare(today).slice(0, 7), opts.usualPerYear).byCategory;   // v1.1.191: the Dashboard's
  // v1.1.65: bills and fixed costs are paid once a month, mostly at its start: they count once, not times the days
  // left (a rent paid on day 1 made day 5 project the month at 6.2 rents). Bills of a usual month not paid yet are
  // added, so the pace is not low before rent day. Only day-to-day spending is extrapolated. What a bill still to come costs is
  // what it cost lately: the average of the three months before, here and in the Dashboard (Year!W), not the usual month.
  // v1.1.189: the email of the 1st is about the month's last day: it is over, and no bill is still to come
  s.monthOver = s.dayOfMonth === s.daysInMonth;
  s.monthName = SUMMARY_MONTHS_FULL[day.getMonth()];
  s.pendingFixed = s.monthOver ? 0 : fixedCategoryNames()
    .reduce((sum, c) => sum + Math.max(0, (s.prevByCategory[c] || 0) / (s.prevMonthsWithData || 1) - (s.mtdByCategory[c] || 0)), 0);
  s.projected = s.dayOfMonth ? s.mtd - s.mtdDayToDay + s.pendingFixed + s.mtdDayToDay / s.dayOfMonth * s.daysInMonth : 0;   // v1.1.202: transfers once too
  s.mtdPct = s.netIncomeDop > 0 ? s.mtd / s.netIncomeDop : null;
  s.projectedPct = s.netIncomeDop > 0 ? s.projected / s.netIncomeDop : null;
  s.items.sort((a, b) => b.amount - a.amount);
  // v1.1.26: extra material for the redesigned email
  s.elapsedPct = s.dayOfMonth / s.daysInMonth;
  s.last7 = [-6, -5, -4, -3, -2, -1, 0].map(n => {
    const date = new Date(day.getFullYear(), day.getMonth(), day.getDate() + n, 12);
    const key = normalizeDateForCompare(date);
    return { key: key, date: date, amount: dayTotals[key] || 0 };
  });
  s.mtdTop = Object.keys(s.mtdByCategory)
    .filter(c => !isBillCategory(c))
    .map(c => ({ cat: c, mtd: s.mtdByCategory[c], usual: s.usualByCategory[c] || 0 }))
    .filter(c => c.mtd > 0).sort((a, b) => b.mtd - a.mtd).slice(0, 5);
  s.mtdBills = Object.keys(s.mtdByCategory).filter(isFixedCategory)
    .reduce((sum, c) => sum + s.mtdByCategory[c], 0);
  s.lastRun = opts.lastRun || null;
  s.now = opts.now || today;
  s.investments = opts.investments || null;   // v1.1.32
  s.ibkrToken = opts.ibkrToken || null;       // v1.1.89: IBKR's token about to expire, or expired
  s.notSent = opts.notSent || null;           // v1.1.90: the previous summary wasn't sent
  s.recommendations = summaryRecommendations(s);
  s.tips = summaryCardTips(s.items, opts.cards || [], rewardRows.filter(r => r.day.slice(0, 7) === dayKey.slice(0, 7)), opts.promotions || [], dayKey);
  // v1.1.145: the month's cashback so far (as the monthly email's tile), to act on while the month runs
  s.hasCards = (opts.cards || []).length > 0;
  if (s.hasCards) {
    const back = missedCashback(rewardRows.filter(r => r.day.slice(0, 7) === dayKey.slice(0, 7)), opts.cards, opts.promotions || [], !s.monthOver);
    s.cashbackEarned = back.earned;
    s.cashbackMissed = back.total;
  }
  s.cashbackCredits = groupCashbackCredits(credits);   // v1.1.149
  s.prevMonthName = SUMMARY_MONTHS[(day.getMonth() + 11) % 12];
  s.prevSameDay = Math.min(s.dayOfMonth, new Date(day.getFullYear(), day.getMonth(), 0).getDate());   // v1.1.189: there is no Nov 31
  // v1.1.101: the Promotions sheet — today's, and a promotion yesterday's purchase missed (one tip per merchant)
  const promo = promotionSummary(opts.promotions || [], normalizeDateForCompare(today), dayKey, s.items, opts.cards || []);
  s.promotionsToday = promo.today;
  promo.tips.forEach(t => { if (!s.tips.some(x => x.text.indexOf(t.text.split(' (')[0] + ' (') === 0)) s.tips.push(t); });
  // v1.1.104: the minimums and caps (v1.1.128: of the calendar month), the card payments coming up, and on Mondays the week's promotions
  const todayKey = normalizeDateForCompare(today);
  s.progress = s.monthOver ? [] : cycleProgress(rewardRows, opts.cards || [], dayKey);   // v1.1.189: "more by Dec 31", said on Jan 1
  s.dues = dueNotices(opts.cards || [], opts.cardDues || {}, rewardRows.filter(r => r.type === 'Card Payment').map(r => ({ day: r.day, bank: r.bank,
    amount: Math.abs(r.amount) })).concat(opts.extraPayments || []), todayKey);
  s.weekPromotions = today.getDay() === 1 ? weekPromotions(opts.promotions || [], todayKey, opts.cards || []) : [];
  // v1.1.106: a bank that published a new month's promotions, said once
  s.publications = publicationNotes(newlyPublished(opts.sharedBanks || {}, opts.publishedSeen || {}, todayKey), opts.promotions || [], opts.cards || []);
  s.promotionsGap = promotionsGap(opts.sharedBanks || {}, opts.promotions || [], todayKey, opts.cards || []);   // v1.1.200
  return s;
}

/**
 * v1.1.149: [{day, bank, amount, statement}] → one line per bank [{bank, amount, text}], the largest first. A statement can
 * bring several (BANESCO credits each kind of purchase apart): their sum, and the days they were credited. Pure.
 */
function groupCashbackCredits(credits) {
  const by = {};
  credits.forEach(c => { (by[c.bank] = by[c.bank] || []).push(c); });
  return Object.keys(by).map(bank => {
    const list = by[bank], days = list.map(c => c.day).sort(), first = days[0], last = days[days.length - 1];
    const on = key => { const d = keyToDate(key); return SUMMARY_MONTHS[d.getMonth()] + ' ' + d.getDate(); };
    return { bank: bank, amount: list.reduce((sum, c) => sum + c.amount, 0),
      text: 'credited ' + on(first) + (last !== first ? ' – ' + on(last) : '') + (list.length > 1 ? ' · ' + list.length + ' credits' : '') +
        (list.some(c => c.statement) ? ' · from the card statement' : '') };
  }).sort((a, b) => b.amount - a.amount);
}

/**
 * v1.1.167 (requested): from the log of statements (noteStatements) → { received: [{title, meta, right}], late: [{tone, text, name}] }.
 * Received: read since the last summary sent, from an email of the last week (old ones read by date range are not news).
 * Late: a month and STATEMENT_LATE_DAYS after the last one arrived (they are monthly), said once per missing statement;
 * nothing from an account quiet for longer than STATEMENT_QUIET_DAYS, probably closed. opts: usdRate, minimums {account in
 * lower case: US$}. Pure.
 */
const STATEMENT_LATE_DAYS = 10, STATEMENT_QUIET_DAYS = 120, STATEMENT_NEWS_DAYS = 7;
function statementNotices(log, since, now, opts) {
  const all = Object.keys(log || {}).map(k => log[k]), at = iso => new Date(iso).getTime();
  const money = (n, cur) => (cur === 'USD' ? summaryMoney(n).replace('RD$', 'US$') : summaryMoney(n));
  const received = all.filter(x => at(x.read) >= at(since) && at(x.arrived) >= now.getTime() - STATEMENT_NEWS_DAYS * 86400000)
    .sort((a, b) => a.name < b.name ? -1 : 1).map(x => {
      const meta = x.cut ? ['cut ' + promoShortDay(x.cut)] : [];
      if (x.due) meta.push('due ' + promoShortDay(x.due));
      const min = (opts.minimums || {})[x.name.toLowerCase()] || 0, usd = x.currency === 'USD' ? x.balance : opts.usdRate > 0 ? x.balance / opts.usdRate : null;
      if (min > 0 && x.balance !== undefined && usd !== null) {
        meta.push(usd >= min - 0.5 ? 'above your minimum' : '⚠ ' + money(min - usd, 'USD') + ' under your minimum');
      }
      if (x.kind !== 'fund') {
        const review = x.review ? ', ' + x.review + (x.review === 1 ? ' needs' : ' need') + ' a category' : '';
        meta.push((x.kind === 'card' && x.purchases ? summaryCount(x.purchases, 'purchase') + ' the alerts missed' : x.added ? summaryCount(x.added, 'new movement') : 'nothing new') + review);
      }
      const amount = x.kind === 'card' ? x.closing : x.balance;
      return { title: x.name, meta: meta.join(' · '), right: amount === undefined || amount === null ? '' : money(amount, x.currency) };
    });
  const late = all.filter(x => {
    const last = new Date(x.arrived), expected = new Date(last.getFullYear(), last.getMonth() + 1, last.getDate() + STATEMENT_LATE_DAYS, 12);
    return x.lateSaid !== x.arrived && now > expected && now.getTime() - last.getTime() < STATEMENT_QUIET_DAYS * 86400000;
  }).map(x => ({ tone: 'warn', name: x.name, text: 'No statement from ' + x.name + (x.cut ? ' since the one of ' + promoShortDay(x.cut) + ', which' : ': the last one') +
    ' arrived on ' + promoShortDay(normalizeDateForCompare(new Date(x.arrived))) + '. They usually come every month: check with the bank.' }));
  return { received: received, late: late };
}
/** v1.1.167: the late statements an email that was sent already said. */
function rememberLateStatements(late) {
  if (!late.length) return;
  const log = readStatementLog();
  late.forEach(x => { if (log[x.name]) log[x.name].lateSaid = log[x.name].arrived; });
  PropertiesService.getScriptProperties().setProperty(STATEMENT_LOG_PROPERTY, JSON.stringify(log));
}

/** Fixed rules → [{icon, text}]. */
function summaryRecommendations(s) {
  const out = [];
  if (s.spent <= 0) {
    out.push({ icon: '🟢', text: 'No spending logged yesterday.' });
  } else if (s.highDay) {
    // v1.1.64: from the day's rank among the last 60 days, not from a percentage over the average
    const top = joinSplitParts(s.items.filter(it => isDayToDay(it.type, it.category))).sort((a, b) => b.amount - a.amount)[0];
    out.push({ icon: '🟠', text: 'Day-to-day spending (' + summaryMoney(s.spentDayToDay) + ') was one of your highest days in the last ' +
      s.historyDays + ' days (the top ' + summaryPct(1 - SUMMARY_HIGH_DAY_PERCENTILE) + ' start above ' + summaryMoney(s.highDayThreshold) +
      '). A typical day is ' + summaryMoney(s.typicalDay) + '.' + (s.sporadic.length ? ' It includes ' + summarySporadicText(s.sporadic) + '.'
      : ' Biggest item: ' + top.merchant + ' (' + summaryMoney(top.amount) + ').') });
  } else if (s.vsTypical !== null && s.vsTypical < -0.3) {
    out.push({ icon: '🟢', text: 'Nice — day-to-day spending was ' + summaryPct(s.vsTypical) + ' below a typical day (' +
      summaryMoney(s.typicalDay) + ').' });
  }
  if (s.monthOver && s.mtdPct !== null) {   // v1.1.189: how it ended, not a pace
    out.push({ icon: s.mtdPct > 1 ? '🔴' : s.mtdPct > 0.85 ? '🟠' : '🟢', text: s.monthName + ' ended at ' + summaryMoney(s.mtd) + ' — ' +
      summaryPct(s.mtdPct) + ' of your net income.' });
  } else if (s.projectedPct !== null && s.dayOfMonth >= SUMMARY_PACE_FROM_DAY) {
    if (s.projectedPct > 1) {
      out.push({ icon: '🔴', text: 'At this pace the month ends around ' + summaryMoney(s.projected) + ' — ' +
        summaryPct(s.projectedPct) + ' of your net income.' });
    } else if (s.projectedPct > 0.85) {
      out.push({ icon: '🟠', text: 'Month pace: about ' + summaryPct(s.projectedPct) + ' of your net income by month-end.' });
    } else {
      out.push({ icon: '🟢', text: 'On track: at this pace the month ends at about ' + summaryPct(s.projectedPct) +
        ' of your net income.' });
    }
  }
  Object.keys(s.mtdByCategory)
    .filter(c => !isBillCategory(c))
    .map(c => ({ cat: c, mtd: s.mtdByCategory[c], usual: s.usualByCategory[c] || 0 }))
    .filter(x => isAboveUsual(x.mtd, x.usual))
    .sort((a, b) => b.mtd / b.usual - a.mtd / a.usual)
    .slice(0, 2)
    .forEach(x => out.push({ icon: '🟠', text: x.cat + ': ' + summaryMoney(x.mtd) +
      (s.monthOver ? ' in ' + s.monthName + ', above' : ' so far this month, already above') + ' your usual month (' + summaryMoney(x.usual) + ').' }));
  if (s.mtdOpenCount > 0) {
    out.push({ icon: '📝', text: summaryCount(s.mtdOpenCount, 'transfer') + (s.monthOver ? ' in ' + s.monthName + ' ' : ' this month ') + (s.mtdOpenCount === 1 ? 'has' : 'have') + ' no category (' + summaryMoney(s.mtdOpenTotal) +
      ', counted in the total) — add a Custom Rule, or use "Exclude" for transfers between your own accounts.' });
  }
  return out;
}

/** v1.1.64: "SHELL, RD$2,500; FERRETERIA, RD$1,500" — the first three, then "and N more". */
function summarySporadicText(list) {
  const shown = list.slice(0, 3).map(it => it.merchant + ', ' + summaryMoney(it.amount)).join('; ');
  return shown + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '');
}

/**
 * v1.1.64: how yesterday compares with a typical day, for the hero chip, the line under it and the subject.
 * No percentage when there is too little history or the typical day is RD$0; big one-off purchases are named and the
 * rest of the day is compared on its own. Returns {chip: {text, tone}, line, subject}.
 */
function summaryTypicalView(s) {
  const typical = summaryMoney(s.typicalDay);
  if (s.spent <= 0) return { chip: { text: 'No spending logged', tone: 'good' }, line: '', subject: '' };
  // v1.1.202: what is not compared, by its name: bills, transfers or both
  const sent = s.spentTransfers || 0, fixed = s.spent - s.spentDayToDay - sent, some = n => n >= 0.005;
  if (s.spentDayToDay <= 0) {
    return { chip: { text: !some(sent) ? 'Only bills and fixed costs' : some(fixed) ? 'Only bills and transfers' : 'Only transfers', tone: 'info' }, line: '', subject: '' };
  }
  if (s.typicalDay === null) {
    return { chip: { text: 'Typical day available after ' + SUMMARY_MIN_HISTORY_DAYS + ' days of history', tone: 'note' }, line: '', subject: '' };
  }
  if (!(s.typicalDay > 0)) {
    return { chip: { text: 'Most days have no day-to-day spending — no typical day to compare with yet', tone: 'note' }, line: '', subject: '' };
  }
  const chip = s.highDay ? { text: 'One of your highest days in the last ' + s.historyDays + ' days', tone: 'warn' }
    : s.vsTypical < -0.1 ? { text: 'Below a typical day', tone: 'good' }
    : s.vsTypical > 0.1 ? { text: 'Above a typical day, not unusual', tone: 'info' }
    : { text: 'Close to a typical day', tone: 'info' };
  // v1.1.80: the subject shows the day's total, rent included, but only day-to-day spending is compared — "RD$38,000
  // spent (−50% vs. typical day)" read as if the whole day was below a typical one. With fixed costs that day, say so.
  const apart = [some(fixed) ? 'bills and fixed costs (' + summaryMoney(fixed) + ')' : '', some(sent) ? 'transfers (' + summaryMoney(sent) + ')' : ''].filter(Boolean);
  const apartNote = apart.length ? ' · ' + apart.join(' and ') + ' not compared' : '';
  if (s.sporadic.length) {
    const first = s.sporadic[0];
    return { chip: chip,
      line: 'Includes ' + summarySporadicText(s.sporadic) + ' · ' + (s.restDayToDay > 0
        ? 'the rest of the day (' + summaryMoney(s.restDayToDay) + ') ' + summarySignedPct(s.vsTypicalRest) + ' vs. a typical day (' + typical + ')'
        : 'nothing else day-to-day (a typical day is ' + typical + ')') + apartNote,
      subject: ' (incl. ' + first.merchant + ' ' + summaryMoney(first.amount) + (s.sporadic.length > 1 ? ' and ' + (s.sporadic.length - 1) + ' more' : '') + ')' };
  }
  if (apart.length) {
    return { chip: chip,
      line: 'Day-to-day ' + summaryMoney(s.spentDayToDay) + ' ' + summarySignedPct(s.vsTypical) + ' vs. a typical day (' + typical + ')' + apartNote,
      subject: ' (day-to-day ' + summaryMoney(s.spentDayToDay) + ', ' + summarySignedPct(s.vsTypical) + ' vs. typical day)' };
  }
  // v1.1.145 (requested): the comparison and its verdict in one chip (they were a chip, a line and a tile)
  const verdict = s.highDay ? 'one of your highest in ' + s.historyDays + ' days' : s.vsTypical > 0.1 ? 'not unusual' : '';
  return { chip: { text: summarySignedPct(s.vsTypical) + ' vs. a typical day (' + typical + ')' + (verdict ? ' · ' + verdict : ''), tone: chip.tone },
    line: '', subject: ' (' + summarySignedPct(s.vsTypical) + ' vs. typical day)' };
}

/**
 * Card tips for yesterday's purchases. v1.1.129: from each card's program (CARD_PROGRAMS, the same rules as the monthly
 * "cashback left on the table"), no longer only pharmacies, supermarkets and utilities (CARD_TIP_RULES, still the rules
 * of a card with no product). `monthRows`: this month's purchases so far, for the programs' minimums. Pure.
 */
function summaryCardTips(items, cards, monthRows, promotions, dayKey) {
  return dailyCardTips(items, cards || [], monthRows || items, promotions || [], dayKey || '');
}

/**
 * EMAIL KIT — v1.1.26. Small building blocks shared by the daily and the
 * monthly summary. Email clients (Gmail above all) only reliably render
 * TABLE layout with INLINE styles: no flexbox/grid, no <style> classes, no
 * scripts, no external images. Every block returns an HTML string; text
 * passed in is escaped here. The final HTML goes through toAsciiHtml().
 */
const EK = {
  font: "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
  navy: '#1F3864', accent: '#4472C4', text: '#1F2937', muted: '#6B7280', faint: '#9CA3AF',
  line: '#E5E7EB', soft: '#F5F7FB', page: '#EEF1F6', track: '#E8ECF3',
  tones: {
    good: { fg: '#2E7D32', bg: '#E8F5E9', icon: '🟢' },
    warn: { fg: '#B45309', bg: '#FFF4E5', icon: '🟠' },
    bad:  { fg: '#B91C1C', bg: '#FDECEC', icon: '🔴' },
    info: { fg: '#1D4ED8', bg: '#EAF1FE', icon: '🔵' },
    note: { fg: '#4B5563', bg: '#F3F4F6', icon: '📝' }
  },
  heat: ['#F3F4F6', '#DBE6FA', '#B4CCF3', '#7FA6E8', '#4472C4', '#1F3864']
};
const SUMMARY_DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SUMMARY_MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
                             'September', 'October', 'November', 'December'];

function ekTone(name) { return EK.tones[name] || EK.tones.note; }

function ekChip(text, tone) {
  const t = ekTone(tone);
  return '<span style="display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;' +
    'line-height:18px;background:' + t.bg + ';color:' + t.fg + '">' + summaryEscape(text) + '</span>';
}

/** A section row inside the card: small caps title + content. */
function ekSection(title, inner) {
  return '<tr><td style="padding:22px 28px 0">' +
    '<div style="font-size:11px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:' + EK.muted +
    ';margin:0 0 10px">' + summaryEscape(title) + '</div>' + inner + '</td></tr>';
}

/** Tiles in one row: [{label, value, sub, tone}] */
function ekKpis(tiles) {
  const w = Math.floor(100 / tiles.length);
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;' +
    'border-spacing:0"><tr>' + tiles.map((t, i) =>
      '<td width="' + w + '%" valign="top" style="padding:0 ' + (i < tiles.length - 1 ? '8px' : '0') + ' 0 0">' +
      '<div style="background:' + EK.soft + ';border-radius:10px;padding:12px 12px 11px">' +
      '<div style="font-size:11px;color:' + EK.muted + ';text-transform:uppercase;letter-spacing:.5px">' + summaryEscape(t.label) + '</div>' +
      '<div style="font-size:19px;font-weight:700;color:' + (t.tone ? ekTone(t.tone).fg : EK.navy) + ';margin:4px 0 2px;' +
      'white-space:nowrap">' + summaryEscape(t.value) + '</div>' +
      '<div style="font-size:12px;color:' + EK.muted + '">' + summaryEscape(t.sub || '') + '</div></div></td>').join('') +
    '</tr></table>';
}

/** Labelled horizontal bar: fraction 0..1 (clamped), colour, right-hand text. */
function ekBar(label, fraction, color, right, sub) {
  const pct = Math.max(0, Math.min(1, Number(fraction) || 0));
  const fill = pct > 0 ? '<div style="width:' + Math.max(2, Math.round(pct * 100)) + '%;height:8px;background:' + color +
    ';border-radius:999px;font-size:0;line-height:0">&nbsp;</div>' : '';
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px">' +
    '<tr><td style="font-size:14px;color:' + EK.text + ';padding:0 0 5px">' + summaryEscape(label) + '</td>' +
    '<td align="right" style="font-size:14px;font-weight:600;color:' + EK.text + ';padding:0 0 5px;white-space:nowrap">' +
    summaryEscape(right) + '</td></tr>' +
    '<tr><td colspan="2" style="background:' + EK.track + ';border-radius:999px;height:8px;font-size:0;line-height:0">' +
    fill + '</td></tr>' + (sub ? '<tr><td colspan="2" style="font-size:12px;color:' + EK.muted + ';padding:4px 0 0">' + sub +
    '</td></tr>' : '') + '</table>';
}

/** Vertical mini columns: [{label, sub, value, highlight}] — max height 70 px. */
function ekColumns(cols) {
  const max = Math.max.apply(null, cols.map(c => c.value).concat([1]));
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' + cols.map(c => {
    const h = c.value > 0 ? Math.max(4, Math.round(c.value / max * 70)) : 2;
    const color = c.highlight ? EK.accent : (c.value > 0 ? '#B4CCF3' : EK.line);
    return '<td valign="bottom" align="center" style="padding:0 3px;height:92px">' +
      '<div style="font-size:10px;color:' + (c.highlight ? EK.navy : EK.faint) + ';font-weight:' + (c.highlight ? 700 : 400) +
      ';margin:0 0 3px;white-space:nowrap">' + summaryEscape(c.sub) + '</div>' +
      '<div style="height:' + h + 'px;background:' + color + ';border-radius:5px 5px 2px 2px;font-size:0;line-height:0">&nbsp;</div></td>';
  }).join('') + '</tr><tr>' + cols.map(c =>
    '<td align="center" style="font-size:11px;padding:6px 0 0;color:' + (c.highlight ? EK.navy : EK.muted) +
    ';font-weight:' + (c.highlight ? 700 : 400) + '">' + summaryEscape(c.label) + '</td>').join('') + '</tr></table>';
}

/** List rows: [{title, meta, right, rightTone}] */
function ekList(rows) {
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + rows.map((r, i) =>
    '<tr><td style="padding:9px 0;' + (i ? 'border-top:1px solid ' + EK.line + ';' : '') + '">' +
    '<div style="font-size:14px;font-weight:600;color:' + EK.text + '">' + summaryEscape(r.title) + '</div>' +
    (r.meta ? '<div style="font-size:12px;color:' + EK.muted + ';margin-top:2px">' + summaryEscape(r.meta) + '</div>' : '') +
    '</td><td align="right" valign="top" style="padding:9px 0 9px 12px;white-space:nowrap;font-size:14px;font-weight:700;color:' +
    (r.rightTone ? ekTone(r.rightTone).fg : EK.text) + ';' + (i ? 'border-top:1px solid ' + EK.line + ';' : '') + '">' +
    summaryEscape(r.right) + '</td></tr>').join('') + '</table>';
}

/**
 * v1.1.135: grouped promotions (groupPromotions) — per card its name (and the date they all end), then one box per rate
 * ("20% back") with a line per merchant: its name in bold, its days and terms in grey.
 */
function ekPromotionGroups(groups) {
  const t = ekTone('good');
  return groups.map(g => '<div style="font-size:13px;font-weight:700;color:' + EK.navy + ';margin:4px 0 6px">💳 ' + summaryEscape(g.card) +
    (g.until ? '<span style="font-weight:400;color:' + EK.muted + '"> &middot; all until ' + summaryEscape(promoShortDay(g.until)) + '</span>' : '') + '</div>' +
    g.tiers.map(tier => '<div style="border-left:4px solid ' + t.fg + ';background:' + t.bg + ';padding:8px 12px;border-radius:6px;margin:0 0 8px">' +
      '<div style="font-size:14px;font-weight:700;color:' + t.fg + ';margin:0 0 4px">' + t.icon + '&nbsp; ' + summaryEscape(summaryPct(tier.rate)) + ' back</div>' +
      tier.lines.map(l => '<div style="font-size:14px;line-height:1.45;color:' + EK.text + ';padding:1px 0 1px 22px"><b>' + summaryEscape(l.names) + '</b>' +
        (l.terms ? '<span style="color:' + EK.muted + ';font-size:13px"> &middot; ' + summaryEscape(l.terms) + '</span>' : '') + '</div>').join('') +
      '</div>').join('')).join('');
}

/** Coloured note cards: [{tone, text}] */
function ekNotes(notes) {
  return notes.map(n => {
    const t = ekTone(n.tone);
    return '<div style="border-left:4px solid ' + t.fg + ';background:' + t.bg + ';padding:10px 12px;border-radius:6px;' +
      'margin:0 0 8px;font-size:14px;line-height:1.45;color:' + EK.text + '">' + t.icon + '&nbsp; ' + summaryEscape(n.text) + '</div>';
  }).join('');
}

/** Buttons: [{text, url, primary}] (entries without a url are skipped). */
function ekButtons(buttons) {
  return buttons.filter(b => b.url).map(b =>
    '<a href="' + summaryEscape(b.url) + '" style="display:inline-block;margin:0 8px 8px 0;padding:11px 16px;border-radius:8px;' +
    'font-size:14px;font-weight:600;text-decoration:none;' + (b.primary
      ? 'background:' + EK.accent + ';color:#FFFFFF;border:1px solid ' + EK.accent
      : 'background:#FFFFFF;color:' + EK.accent + ';border:1px solid #C7D5EE') + '">' + summaryEscape(b.text) + '</a>').join('');
}

/** The whole email: hidden preheader, header band, content rows, footer. */
function ekShell(o) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light only"><title>' + summaryEscape(o.title) + '</title></head>' +
    '<body style="margin:0;padding:0;background:' + EK.page + '">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:' + EK.page + '">' + summaryEscape(o.preheader || '') +
    '&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + EK.page + '"><tr>' +
    '<td align="center" style="padding:24px 10px">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF;' +
    'border-radius:14px;overflow:hidden;font-family:' + EK.font + ';color:' + EK.text + '">' +
    '<tr><td style="background:' + EK.navy + ';padding:22px 28px 20px">' +
    '<div style="font-size:12px;color:#B4CCF3;letter-spacing:.6px;text-transform:uppercase">' + summaryEscape(o.eyebrow) + '</div>' +
    '<div style="font-size:22px;font-weight:700;color:#FFFFFF;margin-top:4px">' + summaryEscape(o.title) + '</div>' +
    (o.subtitle ? '<div style="font-size:13px;color:#C9D6EE;margin-top:3px">' + summaryEscape(o.subtitle) + '</div>' : '') +
    '</td></tr>' + o.body +
    '<tr><td style="padding:22px 28px 26px">' + (o.buttons || '') + '</td></tr></table>' +
    '<div style="max-width:600px;font-family:' + EK.font + ';font-size:11px;line-height:1.5;color:' + EK.faint +
    ';padding:14px 12px 0">' + (o.footer || '') + '</div></td></tr></table></body></html>';
}

function summaryLongDate(d) {
  return SUMMARY_DAYS_FULL[d.getDay()] + ' ' + d.getDate() + ' ' + SUMMARY_MONTHS_FULL[d.getMonth()] + ' ' + d.getFullYear();
}
/** v1.1.74: "20 → 21 Oct" for the change of the day of `dayKey` (the end of the day before → its end). */
function summaryDayChangeLabel(dayKey) {
  const to = keyToDate(dayKey), from = keyToDate(addDaysKey(dayKey, -1));
  return from.getDate() + (from.getMonth() === to.getMonth() ? '' : ' ' + SUMMARY_MONTHS[from.getMonth()]) +
    ' → ' + to.getDate() + ' ' + SUMMARY_MONTHS[to.getMonth()];
}
/** v1.1.141: "1 purchase", "94 purchases". */
function summaryCount(n, word, plural) { return n + ' ' + (n === 1 ? word : plural || word + 's'); }
/** v1.1.143: "2025-06-30" → "Jun 30, 2025" (any other text as it is). */
function summaryKeyDate(key) {
  const k = String(key || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(k) ? SUMMARY_MONTHS[Number(k.slice(5, 7)) - 1] + ' ' + Number(k.slice(8, 10)) + ', ' + k.slice(0, 4) : k;
}
function summaryShortDate(d) {
  return SUMMARY_DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + SUMMARY_MONTHS[d.getMonth()];
}
function summaryTime(d) {
  const h = d.getHours(), m = d.getMinutes();
  return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' AM' : ' PM');
}
/** Compact money for small spaces: RD$1.2K, RD$45K, RD$1.3M. */
function summaryMoneyShort(n) {
  const a = Math.abs(Number(n) || 0);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e6) return sign + 'RD$' + (a / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (a >= 1e4) return sign + 'RD$' + Math.round(a / 1e3) + 'K';
  if (a >= 1e3) return sign + 'RD$' + (a / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return sign + 'RD$' + Math.round(a);
}
/** v1.1.32: US$ amounts for the investments section. */
function summaryUsd(n) {
  const v = Number(n) || 0;
  return (v < 0 ? '−' : '') + 'US$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function summarySignedUsd(n) { return (n > 0 ? '+' : '') + summaryUsd(n); }
/** v1.1.202: in a tile, no cents from US$10 up: with them, the three of Investments were wider than a phone. The text version has them. */
function summaryUsdTile(n, signed) {
  const v = Number(n) || 0, whole = Math.round(Math.abs(v) * 100) >= 1000;
  return (v < 0 ? '−' : signed && v > 0 ? '+' : '') + (whole ? 'US$' + Math.round(Math.abs(v)).toLocaleString('en-US') : summaryUsd(Math.abs(v)));
}
/** Investment moves are mostly under 1% a day: two decimals (spending percentages stay whole numbers). */
function summarySignedPctFine(x) { const v = Number(x) || 0; return (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(2) + '%'; }

function summarySignedPct(x) {
  if (Math.round(Math.abs(x) * 100) === 0) return '±0%';   // v1.1.26: no "−0%"
  return (x >= 0 ? '+' : '−') + summaryPct(x);
}

/**
 * v1.1.26: one line about the morning update (written by runGmailMonitorCore()
 * into Script Properties) — so the email says when the data is stale or when
 * an email couldn't be read. Returns {tone, text}.
 */
function summaryDataHealth(lastRun, now) {
  if (!lastRun || !lastRun.at) {
    return { tone: 'note', text: 'Update status appears here after the next automatic morning update.' };
  }
  const at = new Date(lastRun.at);
  const hours = (now - at) / 3600000;
  const sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  const when = (hours < 24 && sameDay ? 'today' : summaryShortDate(at)) + ' at ' + summaryTime(at);
  // v1.1.76: a run Apps Script stopped at its 6-minute limit (recorded as unfinished before its last steps)
  if (lastRun.unfinished) {
    if (hours * 60 < SUMMARY_RUN_LIMIT_MINUTES) {
      return { tone: 'note', text: 'An update started ' + when + ' is still running — numbers may change.' };
    }
    return { tone: 'warn', text: 'The update ' + when + ' did not finish: Apps Script stopped it at its 6-minute limit' +
      (lastRun.step ? ' during "' + lastRun.step + '"' : '') + ' · ' + summaryCount(lastRun.saved || 0, 'new transaction') + ' saved; ' +
      'what comes after that step (investments, the Dashboard) may be out of date. The next run finishes it, or run Monitor Gmail Now.' };
  }
  // v1.1.76: the summary is sent after the 6 AM update. Reported: the morning update died at the time limit and the
  // email showed the previous morning's "Data updated Sun 25 Oct at 6:39 AM" in green — only 25 hours, under 26.
  if (hours > 26 || (!sameDay && now.getHours() >= SUMMARY_MORNING_RUN_DONE_HOUR)) {
    return { tone: 'warn', text: 'No automatic update ' + (hours > 26 ? 'since ' : 'this morning — the last one was ') + when +
      ' — numbers may be incomplete. Check Extensions › Apps Script › Executions.' };
  }
  // v1.1.143: real plurals (was "1 new transaction(s) · 1 email(s)")
  let text = 'Data updated ' + when + ' · ' + summaryCount(lastRun.saved || 0, 'new transaction');
  if (lastRun.unparsed) text += ' · ' + summaryCount(lastRun.unparsed, 'email') + ' couldn\'t be read (left unread in Gmail)';
  if (lastRun.errors) text += ' · ' + summaryCount(lastRun.errors, 'error') + ' in the log';
  if (lastRun.unrecognized) text += ' · ' + summaryCount(lastRun.unrecognized, 'email') + ' in Unrecognized';   // v1.1.35
  const deferred = lastRun.deferred || [];
  if (deferred.length) text += ' · left for the next run (time limit): ' + deferred.join(', ');   // v1.1.76
  return { tone: lastRun.unparsed || lastRun.errors || lastRun.unrecognized || deferred.length ? 'warn' : 'good', text: text };
}
// v1.1.76: the daily update's trigger runs at 6 AM (createTrigger(), within the hour); by 7 it has started and, with
// Apps Script's limit, finished
const SUMMARY_MORNING_RUN_DONE_HOUR = 7;
const SUMMARY_RUN_LIMIT_MINUTES = 6;

/** Subject, HTML and plain-text bodies of the daily email. Pure — see tests/. */
function buildDailySummaryEmail(s, opts) {
  opts = opts || {};
  const sec = Object.assign({}, SUMMARY_SECTIONS_DEFAULT, opts.sections || {});
  const links = opts.links || { dashboard: opts.sheetUrl };
  const d = s.day;
  const view = summaryTypicalView(s);   // v1.1.64
  const subject = summaryShortDate(d) + ' ' + d.getFullYear() + ': ' + summaryMoney(s.spent) + ' spent' + view.subject;
  const rows = [], T = [];
  // v1.1.202: a transfer is not a purchase ("5 purchases" were 2 and 3 transfers)
  const count = [s.purchases || !s.transfers ? summaryCount(s.purchases, 'purchase') : '', s.transfers ? summaryCount(s.transfers, 'transfer') : ''].filter(x => x).join(' · ');

  // ---- hero
  if (sec.totals) {
    // v1.1.80: money received toward a category that day, apart from what was spent
    const receivedText = s.received > 0 ? summaryMoney(s.received) + ' received toward ' + s.receivedCategories.join(', ') : '';
    const chip = ekChip(view.chip.text, view.chip.tone) + (view.line ? '<div style="font-size:13px;color:' + EK.muted +
      ';margin-top:8px">' + summaryEscape(view.line) + '</div>' : '') + (receivedText ? '<div style="font-size:13px;color:' +
      EK.muted + ';margin-top:6px">' + summaryEscape(receivedText) + ' (counted in the month, not as spending of the day)</div>' : '');
    rows.push('<tr><td style="padding:24px 28px 0">' +
      '<div style="font-size:13px;color:' + EK.muted + '">Spent yesterday · ' + count + '</div>' +
      '<div style="font-size:40px;font-weight:800;color:' + EK.navy + ';line-height:1.15;margin:4px 0 10px">' +
      summaryMoney(s.spent) + '</div>' + chip + '</td></tr>');
    T.push('Yesterday (' + summaryLongDate(d) + '): ' + summaryMoney(s.spent) + ' · ' + count +
      (s.typicalDay !== null && view.chip.text.indexOf('typical day (') === -1 ? ' · typical day ' + summaryMoney(s.typicalDay) : '') + ' · ' + view.chip.text);
    if (view.line) T.push(view.line);
    if (receivedText) T.push('Received toward your spending yesterday: ' + summaryMoney(s.received) + ' (' + s.receivedCategories.join(', ') + ')');
  }

  // ---- v1.1.104: card payments due in the next days (always: missing one costs interest)
  if ((s.dues || []).length) {
    rows.push(ekSection('Card payments due', ekNotes(s.dues)));
    T.push('', 'Card payments due:', ...s.dues.map(x => '  • ' + x.text));
  }

  // ---- v1.1.167: the statements that arrived, and the ones that didn't
  const st = s.statements || { received: [], late: [] };
  if (st.received.length || st.late.length) {
    rows.push(ekSection(st.received.length ? 'Statements received' : 'Statements', (st.received.length ? ekList(st.received) : '') +
      (st.late.length ? (st.received.length ? '<div style="height:8px"></div>' : '') + ekNotes(st.late) : '')));
    if (st.received.length) T.push('', 'Statements received:', ...st.received.map(x => '  • ' + x.title + (x.right ? ' — ' + x.right : '') + ' — ' + x.meta));
    if (st.late.length) T.push('', ...st.late.map(x => '⚠ ' + x.text));
  }

  // ---- month KPIs + pace
  if (sec.vsAverage) {
    // v1.1.145: against the month before at the same day (the share of net income is in the bar below)
    const prevSame = s.prevMonthName + ' 1–' + (s.prevSameDay || s.dayOfMonth);
    const tiles = [{ label: s.monthOver ? 'Spent' : 'This month', value: summaryMoneyShort(s.mtd),
      sub: s.prevMonthAny ? prevSame + ': ' + summaryMoneyShort(s.prevMtd) : s.mtdPct !== null ? summaryPct(s.mtdPct) + ' of net income' : 'day ' + s.dayOfMonth + ' of ' + s.daysInMonth }];
    // v1.1.189: the month over, what was left of the net income (nothing without one) instead of a pace
    if (s.monthOver) {
      if (s.mtdPct !== null) tiles.push({ label: s.mtdPct > 1 ? 'Over your net income' : 'Left of net income', value: summaryMoneyShort(Math.abs(s.netIncomeDop - s.mtd)),
        sub: summaryPct(s.mtdPct) + ' used', tone: s.mtdPct > 1 ? 'bad' : s.mtdPct > 0.85 ? 'warn' : 'good' });
    } else tiles.push({ label: 'Month-end pace', value: s.dayOfMonth >= SUMMARY_PACE_FROM_DAY ? summaryMoneyShort(s.projected) : '—',
      sub: s.dayOfMonth < SUMMARY_PACE_FROM_DAY ? 'from day ' + SUMMARY_PACE_FROM_DAY : (s.projectedPct !== null ? summaryPct(s.projectedPct) + ' of net income' : 'projected'),
      tone: s.projectedPct !== null && s.dayOfMonth >= SUMMARY_PACE_FROM_DAY ? (s.projectedPct > 1 ? 'bad' : s.projectedPct > 0.85 ? 'warn' : null) : null });
    // v1.1.145: the month's cashback so far (the typical day is in the chip above); without cards, the typical day as before
    if (s.hasCards) {
      tiles.push({ label: 'Cashback (est.)', value: summaryMoneyShort(s.cashbackEarned),
        sub: s.cashbackMissed >= 50 ? '≈ ' + summaryMoneyShort(s.cashbackMissed) + ' missed' : s.monthOver ? 'in ' + s.monthName : 'this month so far', tone: s.cashbackEarned > 0 ? 'good' : null });
    } else {
      tiles.push({ label: 'Typical day', value: s.typicalDay !== null ? summaryMoneyShort(s.typicalDay) : '—',
        sub: s.typicalDay !== null ? 'median of ' + s.historyDays + ' days' : 'not enough history yet' });
    }
    let inner = ekKpis(tiles);
    if (s.mtdPct !== null) {
      const used = s.mtdPct, elapsed = s.elapsedPct;
      const color = used > 1 ? ekTone('bad').fg : used > elapsed + 0.05 ? ekTone('warn').fg : ekTone('good').fg;
      inner += '<div style="height:14px;font-size:0">&nbsp;</div>' +
        ekBar('Net income used', used, color, summaryPct(used)) +
        (s.monthOver ? '' : ekBar('Month elapsed', elapsed, '#C7D5EE', summaryPct(elapsed)));
    }
    rows.push(ekSection(s.monthOver ? s.monthName : 'This month', inner));
    T.push('', (s.monthOver ? s.monthName : 'This month so far') + ': ' + summaryMoney(s.mtd) + (s.mtdPct !== null ? ' (' + summaryPct(s.mtdPct) + ' of net income)' : '') +
      (s.prevMonthAny ? ' · ' + prevSame + ': ' + summaryMoney(s.prevMtd) : ''));
    if (s.hasCards) T.push('Cashback ' + (s.monthOver ? 'in ' + s.monthName : 'this month') + ' (estimated): ' + summaryMoney(s.cashbackEarned) + (s.cashbackMissed >= 50 ? ' (≈ ' + summaryMoney(s.cashbackMissed) + ' missed)' : ''));
    if (s.dayOfMonth >= SUMMARY_PACE_FROM_DAY && !s.monthOver) T.push('At this pace: ' + summaryMoney(s.projected) + (s.projectedPct !== null ? ' (' + summaryPct(s.projectedPct) + ' of net income)' : '') + ' by month-end');
    if (s.typicalDay === null) T.push('Typical day: not enough history yet (needs ' + SUMMARY_MIN_HISTORY_DAYS + ' days).');
  }

  // ---- v1.1.149: what a bank actually credited (the tile above is an estimate from your purchases)
  if (sec.cashback && (s.cashbackCredits || []).length) {
    rows.push(ekSection('Cashback credited', ekList(s.cashbackCredits.map(c => ({ title: c.bank, meta: c.text, right: summaryMoney(c.amount), rightTone: 'good' })))));
    T.push('', 'Cashback credited:', ...s.cashbackCredits.map(c => '  • ' + c.bank + ' — ' + summaryMoney(c.amount) + ' — ' + c.text));
  }

  // ---- last 7 days + purchases
  if (sec.totals) {
    if (s.last7.some(x => x.amount > 0)) rows.push(ekSection('Last 7 days', ekColumns(s.last7.map((x, i) => ({
      label: SUMMARY_DAYS[x.date.getDay()], sub: x.amount ? summaryMoneyShort(x.amount) : '·',
      value: Math.max(0, x.amount), highlight: i === s.last7.length - 1 })))));
    if (s.items.length) {
      const shown = s.items.slice(0, 6);
      let inner = ekList(shown.map(it => ({ title: it.merchant, meta: it.bank + ' · ' + it.category,
        right: summaryMoney(it.amount), rightTone: it.amount < 0 ? 'good' : null })));
      if (s.items.length > shown.length) {
        inner += '<div style="font-size:12px;color:' + EK.muted + ';padding-top:6px">+ ' + (s.items.length - shown.length) + ' more in Transactions</div>';
      }
      rows.push(ekSection('Yesterday\'s ' + (!s.transfers ? 'purchases' : s.purchases ? 'purchases and transfers' : 'transfers'), inner));
      shown.forEach(it => T.push('  • ' + it.merchant + ' — ' + it.bank + ' — ' + summaryMoney(it.amount)));
    }
  }

  // ---- categories this month vs usual
  if (sec.vsAverage && s.mtdTop.length) {
    const max = Math.max.apply(null, s.mtdTop.map(c => Math.max(c.mtd, c.usual || 0)).concat([1]));
    rows.push(ekSection(s.monthOver ? 'Where ' + s.monthName + ' went' : 'Where this month is going', s.mtdTop.map(c => {
      const over = isAboveUsual(c.mtd, c.usual);
      const sub = c.usual > 0 ? (over ? '<span style="color:' + ekTone('warn').fg + '">above usual ' +
        summaryEscape(summaryMoneyShort(c.usual)) + '</span>' : 'usual ' + summaryEscape(summaryMoneyShort(c.usual))) : '';
      return ekBar(c.cat, c.mtd / max, over ? ekTone('warn').fg : EK.accent, summaryMoney(c.mtd), sub);
    }).join('') + (s.mtdBills > 0 ? '<div style="font-size:12px;color:' + EK.muted + '">Plus bills and fixed costs: ' +
      summaryEscape(summaryMoney(s.mtdBills)) + ' (rent, gym, phone, subscriptions, electricity).</div>' : '')));
  }

  // ---- transfers to review
  if (sec.transfers && (s.openTransfers.length || s.mtdOpenCount)) {   // v1.1.104: nothing to review, no section
    let inner;
    if (s.openTransfers.length) {
      inner = ekList(s.openTransfers.map(t => ({ title: t.merchant, meta: t.bank + ' · no category', right: summaryMoney(t.amount) })));
    } else {
      inner = '<div style="font-size:14px;color:' + EK.muted + '">None yesterday.' +
        (s.mtdOpenCount ? ' ' + s.mtdOpenCount + ' still open ' + (s.monthOver ? 'in ' + s.monthName : 'this month') + ' (' + summaryMoney(s.mtdOpenTotal) + ').' : '') + '</div>';
    }
    rows.push(ekSection('Transfers to review', inner));
    T.push('', 'Transfers to review: ' + (s.openTransfers.length
      ? s.openTransfers.map(t => t.merchant + ' ' + summaryMoney(t.amount)).join(', ') : 'none yesterday'));
  }

  // ---- recommendations + tips
  if (sec.recommendations) {
    const tone = { '🟢': 'good', '🟠': 'warn', '🔴': 'bad', '📝': 'note' };
    const recs = s.recommendations.length ? s.recommendations : [{ icon: '🟢', text: 'Nothing to flag.' }];
    rows.push(ekSection('Recommendations', ekNotes(recs.map(r => ({ tone: tone[r.icon] || 'info', text: r.text })))));
    T.push('', 'Recommendations:', ...recs.map(r => '  • ' + r.text));
  }
  if (sec.cashback) {
    if ((s.publications || []).length) {   // v1.1.106
      rows.push(ekSection('New promotions published', ekNotes(s.publications)));
      T.push('', 'New promotions published:', ...s.publications.map(x => '  • ' + x.text));
    }
    if (s.promotionsGap) {   // v1.1.200
      rows.push(ekSection('Promotions', ekNotes([{ tone: 'note', text: s.promotionsGap }])));
      T.push('', 'Promotions:', '  • ' + s.promotionsGap);
    }
    // v1.1.104: on Mondays, the week's promotions (with their days) in place of today's
    if ((s.weekPromotions || []).length) {
      // v1.1.135: grouped by card and rate, a line per merchant (was a box per promotion)
      const groups = groupPromotions(s.weekPromotions.slice(0, PROMO_SUMMARY_MAX * 2));
      s.promotionsToday = [];
      rows.push(ekSection('Promotions this week', ekPromotionGroups(groups)));
      T.push('', 'Promotions this week:', ...promotionGroupsText(groups));
    }
    if ((s.promotionsToday || []).length) {   // v1.1.101; v1.1.103: one group per card; v1.1.135: grouped by rate too
      const has = g => g.promos && g.promos.length;
      const groups = groupPromotions([].concat.apply([], s.promotionsToday.filter(has).map(g => g.promos.map(p => ({ card: g.card, promo: p })))));
      const plain = s.promotionsToday.filter(g => !has(g));   // a group given as text only: as before
      rows.push(ekSection('Promotions today', ekPromotionGroups(groups) + plain.map(g => '<div style="font-size:13px;font-weight:700;color:' + EK.navy +
        ';margin:4px 0 6px">💳 ' + summaryEscape(g.card) + '</div>' + ekNotes(g.items.map(t => ({ tone: 'good', text: t })))).join('')));
      T.push('', 'Promotions today:', ...promotionGroupsText(groups));
      plain.forEach(g => T.push('  ' + g.card + ':', ...g.items.map(t => '    • ' + t)));
    }
    if ((s.progress || []).length) {   // v1.1.104: this month's minimums and caps (v1.1.128: calendar month, not cycle)
      rows.push(ekSection('Card rewards this month', ekNotes(s.progress)));
      T.push('', 'Card rewards this month:', ...s.progress.map(x => '  • ' + x.text));
    }
    if (s.tips.length) {   // v1.1.104: no tips, no section
      rows.push(ekSection('Card & cashback tips', ekNotes(s.tips.map(t => ({ tone: 'info', text: t.text })))));
      T.push('', 'Card tips:', ...s.tips.map(t => '  • ' + t.text));
    }
  }

  // ---- investments (v1.1.32)
  if (sec.investments && s.investments) {
    const iv = s.investments;
    // v1.1.74: the snapshot of a day holds the end of the day before, so on the 22nd the change is the end of the 20th
    // against the end of the 21st — named "20 → 21 Oct", not "Since Wed 21 Oct" (read as "from the 21st to today")
    const since = iv.prevDay ? summaryDayChangeLabel(iv.prevDay) : null;
    let inner = ekKpis([
      { label: 'Portfolio', value: summaryUsdTile(iv.total), sub: iv.totalDop ? summaryMoney(iv.totalDop) : '' },
      { label: since || 'Change', value: iv.change === null ? '—' : summaryUsdTile(iv.change, true),
        sub: iv.change === null ? (iv.missingDay ? 'no update on ' + summaryShortDate(keyToDate(iv.missingDay)) : 'first day recorded') :
          summarySignedPctFine(iv.changePct || 0) + (iv.deposits ? ' · deposits left out' : '') +
          (iv.added && iv.added.length ? ' · new account(s) not counted' : ''),
        tone: iv.change > 0 ? 'good' : iv.change < 0 ? 'bad' : null },
      { label: 'Since tracking began', value: iv.returns && iv.returns.periodReturn !== null ? summarySignedPctFine(iv.returns.periodReturn) : '—',
        sub: iv.returns ? summaryUsdTile(iv.returns.gain, true) : '' }
    ]);
    // v1.1.202: a balance in pesos moves in dollars with the rate alone, and an update later in the day changes that part again
    const by = iv.byRate && Math.abs(iv.byRate.amount) >= 1 ? iv.byRate : null, last = by ? by.accounts.length - 1 : 0;
    const rateLine = by ? 'Of that change, ' + summarySignedUsd(by.amount) + ' is only the exchange rate: ' +
      (last ? by.accounts.slice(0, last).join(', ') + ' and ' + by.accounts[last] + ' are' : by.accounts[0] + ' is') + ' in pesos (RD$' + by.from.toFixed(2) + ' → RD$' +
      by.to.toFixed(2) + ' per US$). Everything else: ' + summarySignedUsd(iv.change - by.amount) + '.' : '';
    if (rateLine) inner += '<div style="font-size:12px;color:' + EK.muted + ';margin-top:8px;line-height:1.5">' + summaryEscape(rateLine) + '</div>';
    if (iv.movers.length) {
      inner += '<div style="height:10px;font-size:0">&nbsp;</div>' + ekList(iv.movers.map(m => ({
        title: m.ticker, meta: m.account + (m.session ? ' · last session' : ' · ' + since),   // v1.1.56; a price move needs the day before (v1.1.74)
        right: summarySignedPctFine(m.change), rightTone: m.change >= 0 ? 'good' : 'bad' })));
    }
    if (iv.stale) {   // v1.1.56
      inner += '<div style="font-size:12px;color:' + EK.muted + ';margin-top:8px">' + iv.stale +
        ' position(s) had no live price at the update — valued at their last known price.</div>';
    }
    // v1.1.75: no market session that day (a weekend, a holiday): the stocks are said not to move
    const stocksNote = iv.stocksClosed ? 'stocks unchanged (no market session).' : 'stocks at their last close.';
    if (iv.cryptoAt && (iv.cryptoAt.repriced || iv.cryptoAt.missing)) {   // v1.1.73
      const end = keyToDate(iv.day);
      const dayBefore = summaryShortDate(new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1, 12));
      inner += '<div style="font-size:12px;color:' + EK.muted + ';margin-top:8px">' +
        (iv.cryptoAt.repriced ? 'Crypto at its 12:00 AM price (end of ' + dayBefore + '), ' + stocksNote : '') +
        (iv.cryptoAt.missing ? (iv.cryptoAt.repriced ? ' ' : '') + iv.cryptoAt.missing +
          ' crypto position(s) without a 12:00 AM price — valued at the update\'s price.' : '') +
        (iv.stocksClosed && !iv.cryptoAt.repriced ? ' Stocks unchanged (no market session).' : '') + '</div>';
    } else if (iv.stocksClosed) {
      inner += '<div style="font-size:12px;color:' + EK.muted + ';margin-top:8px">Stocks unchanged (no market session).</div>';
    }
    // v1.1.81: a change like 1/n with no Split row in the ledger — left out of the change and the moves, and said
    const splitLines = (iv.possibleSplits || []).map(p => p.ticker + ' (' + p.account + '): ' + summarySignedPctFine(p.change) +
      ' looks like a ' + splitRatioLabel(p.ratio) + ' split, not a market move — left out of the change. Add a Split row to the ' +
      'Investment Ledger (Quantity ' + +p.ratio.toFixed(6) + ', dated the split day).');
    if (splitLines.length) {
      inner += '<div style="font-size:12px;color:' + ekTone('warn').fg + ';background:' + ekTone('warn').bg +
        ';border-radius:8px;padding:9px 12px;margin-top:8px">' + splitLines.map(summaryEscape).join('<br>') + '</div>';
    }
    rows.push(ekSection('Investments', inner));
    T.push('', 'Investments: ' + summaryUsd(iv.total) + (iv.change !== null ? ' (' + summarySignedUsd(iv.change) + ', ' + since + ')' : ''));
    if (rateLine) T.push('  ' + rateLine);
    splitLines.forEach(l => T.push('  ⚠️ ' + l));
  }

  // ---- v1.1.89: IBKR's token (always, whatever sections are on: once it expires, investments stop updating)
  if (s.ibkrToken) {
    const tone = ekTone(s.ibkrToken.tone === 'error' ? 'bad' : 'warn');
    rows.push('<tr><td style="padding:20px 28px 0"><div style="font-size:12px;color:' + tone.fg + ';background:' + tone.bg +
      ';border-radius:8px;padding:9px 12px">' + summaryEscape(s.ibkrToken.text) + '</div></td></tr>');
    T.push('', s.ibkrToken.text);
  }

  // ---- v1.1.90: the previous summary wasn't sent (always, whatever sections are on)
  if (s.notSent) {
    rows.push('<tr><td style="padding:20px 28px 0"><div style="font-size:12px;color:' + ekTone('warn').fg + ';background:' +
      ekTone('warn').bg + ';border-radius:8px;padding:9px 12px">' + summaryEscape(s.notSent.text) + '</div></td></tr>');
    T.push('', s.notSent.text);
  }

  // ---- data health (always)
  const health = summaryDataHealth(s.lastRun, s.now || new Date());
  rows.push('<tr><td style="padding:20px 28px 0"><div style="font-size:12px;color:' + ekTone(health.tone).fg + ';background:' +
    ekTone(health.tone).bg + ';border-radius:8px;padding:9px 12px">' + summaryEscape(health.text) + '</div></td></tr>');
  T.push('', health.text);

  const name = opts.sheetName || 'the spreadsheet';
  const buttons = ekButtons([
    { text: 'Open ' + name + ' →', url: links.dashboard, primary: true },
    { text: 'Transactions', url: links.transactions },
    { text: 'Custom Rules', url: sec.transfers && s.mtdOpenCount ? links.rules : null }
  ]);
  if (links.dashboard) T.push('', 'Open ' + name + ': ' + links.dashboard);

  const preheader = summaryMoney(s.spent) + ' yesterday' + (s.mtdPct !== null
    ? ' · ' + summaryPct(s.mtdPct) + (s.monthOver ? ' of ' + s.monthName + '\'s net income used'
      : ' of net income used with ' + summaryPct(s.elapsedPct) + ' of the month gone') : '');
  const html = ekShell({
    eyebrow: 'Daily summary', title: summaryLongDate(d), subtitle: 'Amounts in DOP-equivalent',
    preheader: preheader, body: rows.join(''), buttons: buttons,
    footer: 'Financial Tracker · amounts converted at the Dashboard\'s exchange rates. ' +
      'Change what this email includes, or turn it off, in 📊 Tracker › Setup Wizard.'
  });
  return { subject: stripAstral(subject), html: toAsciiHtml(html), text: stripAstral(T.join('\n')), preheader: preheader };
}

/** Exchange rates as set on the Dashboard (defaults before the Dashboard exists). */
function readDashboardRates(ss) {
  const get = (name, key) => {
    const r = ss.getRangeByName(name);
    const v = r ? Number(r.getValue()) : 0;
    return v > 0 ? v : DASH_DEFAULT_RATES[key];
  };
  return { USD: get('RATE_USD', 'usd'), EUR: get('RATE_EUR', 'eur'), COP: get('RATE_COP', 'cop') };
}

/**
 * The user's cards: [{bank, rate, name}]. v1.1.27: from the Setup Wizard
 * (Configuration "cards" + the card catalogue); before the wizard has cards, from
 * an older Dashboard's card table.
 */
function readDashboardCards(ss) {
  const config = getConfig();
  if (config && Array.isArray(config.cards)) {
    return resolveCards(config.cards).map(c => ({ bank: c.bank, rate: c.cashback, name: c.name, product: c.product,   // v1.1.104
      closeDay: c.closeDay, dueDay: c.dueDay }));
  }
  const r = ss.getRangeByName('DASH_CARDS');
  if (!r) return [];
  return r.getValues()
    .map(row => ({ bank: String(row[0] || '').trim().toUpperCase(), rate: Number(row[1]) || 0 }))
    .filter(c => c.bank);
}

/** v1.1.26: deep links to the sheets the emails point at (missing sheets are left out). */
function summaryLinks(ss) {
  const url = ss.getUrl();
  const gid = name => { const sh = ss.getSheetByName(name); return sh ? url + '#gid=' + sh.getSheetId() : null; };
  return { dashboard: gid('Dashboard') || url, transactions: gid(TRANSACTIONS_SHEET), transfers: gid('Bank Transfers'),
           rules: gid(CUSTOM_RULES_SHEET) };
}

/** v1.1.26: outcome of the last monitor run, saved by runGmailMonitorCore(). */
const LAST_RUN_PROPERTY = 'FT_LAST_RUN';
function recordLastRun(info) {
  try {
    PropertiesService.getScriptProperties().setProperty(LAST_RUN_PROPERTY, JSON.stringify(info));
  } catch (error) {
    Logger.log('Could not record the run status: ' + error);
  }
}
function readLastRun() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(LAST_RUN_PROPERTY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

/**
 * v1.1.90: the progress of the daily summary. Reported: the 7:47 AM summary of Nov 20 was stopped at Apps Script's
 * 6-minute limit (no email; sent by hand the same morning it took 24 s), and its log held nothing but the error — the
 * summary logged nothing before sending. Now each step is recorded before it starts (a cut-off runs no catch) and timed
 * in the log ("⏱ summary › investments: crypto prices: 3 s"); the next summary and 📘 Start here say when one wasn't sent.
 */
const SUMMARY_RUN_PROPERTY = 'FT_SUMMARY_RUN';
function recordSummaryRun(info) {
  try {
    PropertiesService.getScriptProperties().setProperty(SUMMARY_RUN_PROPERTY, JSON.stringify(info));
  } catch (error) {
    Logger.log('Could not record the summary status: ' + error);
  }
}
function readSummaryRun() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(SUMMARY_RUN_PROPERTY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}
/** {tone, title, text} when the last summary wasn't sent (it failed, or was cut off at the limit); otherwise null. Pure. */
function summaryNotSentNotice(prev, now) {
  if (!prev || !prev.started || prev.sent) return null;
  const at = new Date(prev.started);
  if (isNaN(at.getTime())) return null;
  const minutes = (now - at) / 60000;
  if (!prev.error && minutes < SUMMARY_RUN_LIMIT_MINUTES) return null;   // still being sent
  const when = summaryShortDate(at) + ' at ' + summaryTime(at);
  const why = prev.error ? 'it failed' + (prev.step ? ' during "' + prev.step + '"' : '') + ': ' + prev.error
    : 'Apps Script stopped it at its 6-minute limit' + (prev.step ? ' during "' + prev.step + '"' : '');
  return { tone: 'warn', title: 'The daily summary of ' + when + ' was not sent',
    text: 'The daily summary of ' + when + ' was not sent: ' + why + '. If it happens again, send the Executions log ' +
      '(Extensions › Apps Script › Executions): its "⏱ summary" lines say which step took the time.' };
}

/**
 * v1.1.149: when the last summary that WAS sent started — what was saved after it is news. Its start, not its end: a row
 * saved while it was being built was not in it. A failed or cut-off summary carries the one before it (lastSent).
 * v1.1.151: only a summary that could say it counts (`cashback` in its record, v1.1.151 on): after one from an older
 * version, or with none, the last week — the cashback read before that older summary was never announced. Pure.
 */
const CASHBACK_FIRST_DAYS = 7;
function lastSummarySentAt(prev, now) {
  const at = prev && prev.cashback && (prev.sent ? prev.started : prev.lastSent);
  return at && !isNaN(new Date(at).getTime()) ? at : new Date(now.getTime() - CASHBACK_FIRST_DAYS * 86400000).toISOString();
}

/** Builds and sends the email. Returns { to, subject }. */
function deliverDailySummary(now) {
  const previous = readSummaryRun();   // v1.1.90: read before this one replaces it
  const run = { started: new Date().toISOString(), step: '', cashback: true, lastSent: lastSummarySentAt(previous, new Date()) };   // v1.1.149: lastSent
  const lap = lapTimer('summary');
  const step = name => { run.step = name; recordSummaryRun(run); };
  try {
    step('settings');
    refreshAutoDeductions();
    const config = getConfig();
    if (!config) throw new Error('Setup not completed.');
    lap('settings');
    step('transactions');
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(TRANSACTIONS_SHEET);
    const values = sheet ? sheet.getDataRange().getValues() : [[]];
    const rates = readDashboardRates(ss);
    lap('transactions');
    step('investments');
    let investments = null;   // v1.1.32
    try {
      investments = investmentsReportData('daily', { rates: rates, step: name => { lap(run.step); step(name); } });
    } catch (error) { Logger.log('Investments brief: ' + error); }
    lap(run.step);
    step('build');
    const summary = computeDailySummary(values, {
      today: now || new Date(), rates: rates, netIncomeDop: computeNetIncomeDop(config, rates), cards: readDashboardCards(ss),
      lastRun: readLastRun(), now: now || new Date(), investments: investments,
      promotions: (() => { try { return allPromotions(ss); } catch (error) { Logger.log('Promotions: ' + error); return []; } })(),   // v1.1.101-102
      sharedBanks: fetchSharedList().banks, publishedSeen: readPublishedSeen(),   // v1.1.106 (the list is fetched once)
      cardDues: readCardDues(),   // v1.1.104
      cashbackSince: run.lastSent,   // v1.1.149
      usualPerYear: config.usualPerYear,   // v1.1.201
      ibkrToken: ibkrTokenWarning(now || new Date()),   // v1.1.89
      notSent: summaryNotSentNotice(previous, now || new Date())   // v1.1.90
    });
    try {   // v1.1.167
      const minimums = {};
      savingsAccounts().forEach(a => { minimums[a.account.toLowerCase()] = a.minimum; });
      summary.statements = statementNotices(readStatementLog(), run.lastSent, now || new Date(), { usdRate: rates.USD, minimums: minimums });
    } catch (error) { Logger.log('Statements: ' + error); }
    const mail = buildDailySummaryEmail(summary, {
      sections: config.notifySections, sheetName: ss.getName(), links: summaryLinks(ss)
    });
    lap('build');
    step('send');
    const to = config.notifyEmail || config.email;
    GmailApp.sendEmail(to, mail.subject, mail.text, { htmlBody: mail.html, name: 'Financial Tracker' });
    lap('send');
    recordSummaryRun({ started: run.started, sent: new Date().toISOString(), cashback: true });
    rememberPublished(fetchSharedList().banks);   // v1.1.106: announced once — and the first time, only noted
    if (summary.statements) rememberLateStatements(summary.statements.late);   // v1.1.167
    Logger.log('📬 Daily summary sent to ' + to + ' — ' + mail.subject);
    return { to: to, subject: mail.subject };
  } catch (error) {
    run.error = String(error && error.message || error);
    recordSummaryRun(run);
    throw error;
  }
}

/** Trigger handler (daily, at the hour chosen in the Setup Wizard). */
function sendDailySummary() {
  try {
    const config = getConfig();
    if (!config || !config.notifyEnabled) {
      Logger.log('Daily summary is turned off — nothing sent.');
      return;
    }
    deliverDailySummary();
  } catch (error) {
    Logger.log('❌ Daily summary failed: ' + error);
  }
}

/** Menu "📬 Send Daily Summary Now" — works even when the daily email is turned off. */
function sendDailySummaryNow() {
  const config = requireConfig();
  if (!config) return;
  try {
    const sent = deliverDailySummary();
    safeAlert('📬 Sent to ' + sent.to + '\n' + sent.subject);
  } catch (error) {
    safeAlert('❌ Could not send the summary: ' + error);
  }
}
