/**
 * CARD REWARDS IN THE SUMMARIES — v1.1.104
 *
 * What each card program pays, as rules the summaries can compute with (the Dashboard's "Which card for what" is the
 * same terms written for people): how far this billing cycle is from a minimum or a cap, the card payments coming up,
 * the cashback a month left on the table, and the charges that repeat every month.
 *
 * Approximations, said where they show: the banks pay by the merchant's MCC, which alerts don't carry, so a rule
 * matches the tracker's category or the merchant's name; one tracker category can hold two of a program's (LAFISE
 * pays fast food from RD$2,000 and restaurants from RD$5,000: here "Restaurants & cafés" takes the higher minimum); and
 * purchases are told apart by bank, not by card, so a bank with two of your cards is left out of the cycle's progress.
 */

/** Program rules by card product (CARD_PRODUCTS). A rule: categories or merchants (or all: '*'), rate, and the
 *  minimum spend of the billing cycle below which that rule pays nothing (LAFISE 10/10), and its cap per cycle. */
const CARD_PROGRAM_RULES = {
  LAFISE_CLASICA: [
    { label: 'Restaurants & cafés', categories: ['Restaurants & cafés'], rate: 0.10, min: 5000, cap: 1000, note: 'fast food from RD$2,000' },
    { label: 'Fuel & vehicle', categories: ['Fuel & vehicle'], rate: 0.10, min: 5000, cap: 1000 },
    { label: 'Phone & internet', categories: ['Phone & internet'], rate: 0.10, min: 3000, cap: 1000 },
    { label: 'Ride apps & taxis', categories: ['Ride apps & taxis'], rate: 0.10, min: 3000, cap: 500 },
    { label: 'Personal care', categories: ['Personal care'], rate: 0.10, min: 1500, cap: 500 },
    { label: 'Gym', categories: ['Gym'], rate: 0.10, min: 1500, cap: 500 },
    { label: 'Subscriptions', categories: ['Subscriptions'], rate: 0.10, min: 600, cap: 500, note: 'US$10 minimum' },
    { label: 'Cinema', merchants: ['CINE', 'CINEMA', 'CINEMAS'], rate: 0.10, min: 1000, cap: 500 }
  ],
  LAFISE_VISA_GOLD: [
    { label: 'Groceries', categories: ['Groceries'], rate: 0.10, min: 10000, cap: 4000 },
    { label: 'Restaurants & cafés', categories: ['Restaurants & cafés'], rate: 0.10, min: 3000, cap: 1000 },
    { label: 'Fuel & vehicle', categories: ['Fuel & vehicle'], rate: 0.10, min: 5000, cap: 1000 },
    { label: 'Phone & internet', categories: ['Phone & internet'], rate: 0.10, min: 1500, cap: 500 },
    { label: 'Amazon', merchants: ['AMAZON'], rate: 0.10, min: 6000, cap: 1000, note: 'US$100 minimum' },
    { label: 'Insurance', categories: ['Insurance'], rate: 0.10, min: 1500, cap: 500 },
    { label: 'Personal care', categories: ['Personal care'], rate: 0.10, min: 500, cap: 500 },
    { label: 'Subscriptions', categories: ['Subscriptions'], rate: 0.10, min: 500, cap: 500 },
    { label: 'Cinema', merchants: ['CINE', 'CINEMA', 'CINEMAS'], rate: 0.10, min: 1000, cap: 500 }
  ],
  BANESCO_SUPERCASHBACK: [
    { label: 'Groceries', categories: ['Groceries'], rate: 0.07, cap: 5000 },
    { label: 'Utilities', categories: ['Utilities'], rate: 0.07, cap: 2000 },
    { label: 'Personal care', categories: ['Personal care'], rate: 0.07, cap: 1000 }
  ],
  BHD_MIPAIS: [
    { label: 'Ferretería Listo', merchants: ['FERRETERIA LISTO'], rate: 0.08 },
    { label: 'Tiendas Corripio', merchants: ['CORRIPIO'], rate: 0.06 },
    { label: 'Health & pharmacy', categories: ['Health & pharmacy'], rate: 0.05 },
    { label: 'Restaurants & cafés', categories: ['Restaurants & cafés'], rate: 0.05 }
  ],
  QIK_MASTERCARD: [{ label: 'Everything', categories: ['*'], rate: 0.01 }]
};
const REWARDS_PROGRESS_MAX = 4;
const CARD_DUE_PROPERTY = 'CARD_STATEMENT_DUE';
const CARD_DUE_NOTICE_DAYS = 3;

/** A card's rules: its program's; for an "other" card, one rule for everything at the rate typed; for a card with no
 *  product (an older Dashboard's card table), its rate where the daily tips use it (CARD_TIP_RULES), as before. */
function cardRules(card) {
  if (card.product && CARD_PROGRAM_RULES[card.product]) return CARD_PROGRAM_RULES[card.product];
  if (!(card.rate > 0)) return [];
  if (card.product) return [{ label: 'Everything', categories: ['*'], rate: card.rate }];
  return CARD_TIP_RULES.filter(r => r.bank === card.bank).map(r => ({ label: r.label, test: r.test, rate: card.rate }));
}

function ruleCovers(rule, item) {
  const text = normalizeKeyword(item.merchant);
  return (rule.test && rule.test.test(text)) || (rule.merchants || []).some(m => keywordMatches(text, m)) ||
    (rule.categories || []).some(c => c === '*' ? isSpendingCategory(item.category) : c === item.category);
}

/** The rule of a card that pays most for a purchase, or null. Merchant rules first (they are more specific). */
function bestCardRule(card, item) {
  const rules = cardRules(card).filter(r => ruleCovers(r, item));
  return rules.sort((a, b) => (b.merchants ? 1 : 0) - (a.merchants ? 1 : 0) || b.rate - a.rate)[0] || null;
}

const rewardsDayKey = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const rewardsDaysIn = (y, m) => new Date(y, m + 1, 0).getDate();   // m: 0-11

/** The billing cycle that contains `dayKey` for a card that closes on `closeDay` → { start, end } ("yyyy-mm-dd"). Pure. */
function billingCycle(dayKey, closeDay) {
  const y = Number(dayKey.slice(0, 4)), m = Number(dayKey.slice(5, 7)) - 1, d = Number(dayKey.slice(8, 10));
  const closeIn = (yy, mm) => new Date(yy, mm, Math.min(closeDay, rewardsDaysIn(yy, mm)), 12);
  const thisClose = closeIn(y, m);
  const end = d <= thisClose.getDate() ? thisClose : closeIn(y, m + 1);
  const prev = closeIn(end.getFullYear(), end.getMonth() - 1);
  return { start: rewardsDayKey(new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + 1, 12)), end: rewardsDayKey(end) };
}

/**
 * Daily: how far this cycle is from each rule's minimum or cap, for your cards with a statement day → [{tone, text}],
 * the nearest minimum first. `rows`: [{day, bank, merchant, category, amount (DOP), type}]. Pure.
 */
function cycleProgress(rows, cards, dayKey) {
  const out = [];
  const perBank = {};
  (cards || []).forEach(c => { perBank[c.bank] = (perBank[c.bank] || 0) + 1; });
  (cards || []).filter(c => c.closeDay && perBank[c.bank] === 1).forEach(card => {
    const cycle = billingCycle(dayKey, card.closeDay);
    const mine = rows.filter(r => r.type === 'Transaction' && r.amount > 0 && r.bank === card.bank && r.day >= cycle.start && r.day <= dayKey);
    cardRules(card).filter(r => r.min || r.cap).forEach(rule => {
      const spent = mine.filter(r => ruleCovers(rule, r)).reduce((s, r) => s + r.amount, 0);
      if (!(spent > 0)) return;
      const name = card.bank + (card.name ? ' ' + card.name : '') + ' · ' + rule.label;
      const until = promoShortDay(cycle.end);
      if (rule.min && spent < rule.min) {
        const gap = rule.min - spent, back = Math.min(rule.min * rule.rate, rule.cap || Infinity);
        out.push({ gap: gap / rule.min, tone: 'info', text: name + ': ' + summaryMoney(spent) + ' of ' + summaryMoney(rule.min) +
          ' this cycle. ' + summaryMoney(gap) + ' more by ' + until + ' and it all earns ' + summaryPct(rule.rate) +
          ' (at least ' + summaryMoney(back) + ' back); below it, nothing.' + (rule.note ? ' (' + rule.note + ')' : '') });
      } else if (rule.cap && spent * rule.rate >= rule.cap) {
        out.push({ gap: 2, tone: 'warn', text: name + ': cap reached (' + summaryMoney(rule.cap) + ' back, ' + summaryMoney(spent) +
          ' spent). Until ' + until + ' another card earns more there.' });
      }
    });
  });
  return out.sort((a, b) => a.gap - b.gap).slice(0, REWARDS_PROGRESS_MAX).map(x => ({ tone: x.tone, text: x.text }));
}

/** The statements' due dates and balances ({bank: {cut, due, closing, minimum}}), kept when a statement is read. */
function readCardDues() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(CARD_DUE_PROPERTY) || '{}') || {}; } catch (error) { return {}; }
}
function rememberCardDue(bank, due) {
  if (!due || !due.due) return;
  try {
    const all = readCardDues();
    if (all[bank] && all[bank].cut > due.cut) return;   // an older statement read again keeps the newer one
    all[bank] = due;
    PropertiesService.getScriptProperties().setProperty(CARD_DUE_PROPERTY, JSON.stringify(all));
  } catch (error) { Logger.log('Card due date not kept: ' + error); }
}

/**
 * Daily: card payments due in the next CARD_DUE_NOTICE_DAYS days → [{tone, text}]. From the statement when one was read
 * (its balance and minimum; nothing once card payments since its cut cover the balance), otherwise from the payment day
 * in the Setup Wizard (nothing when the card was paid in the last 20 days). `payments`: [{day, bank, amount}]. Pure.
 */
function dueNotices(cards, dues, payments, todayKey) {
  const out = [], seen = {};
  const dayNum = k => Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10))) / 86400000;
  const when = left => left === 0 ? 'today' : left === 1 ? 'tomorrow' : 'in ' + left + ' days';
  (cards || []).forEach(card => {
    if (seen[card.bank]) return;
    seen[card.bank] = true;
    const paidSince = from => (payments || []).filter(p => p.bank === card.bank && p.day >= from).reduce((s, p) => s + p.amount, 0);
    const st = (dues || {})[card.bank];
    if (st && st.due >= todayKey) {
      const left = dayNum(st.due) - dayNum(todayKey);
      if (left > CARD_DUE_NOTICE_DAYS || !(st.closing > 0) || paidSince(st.cut) >= st.closing - 0.01) return;
      out.push({ tone: left <= 1 ? 'warn' : 'info', text: card.bank + ' card payment due ' + when(left) + ' (' + promoShortDay(st.due) +
        '): ' + summaryMoney(st.closing) + (st.minimum ? ' (minimum ' + summaryMoney(st.minimum) + ')' : '') + ', from the statement of ' +
        promoShortDay(st.cut) + '.' });
      return;
    }
    if (!card.dueDay) return;
    const y = Number(todayKey.slice(0, 4)), m = Number(todayKey.slice(5, 7)) - 1, d = Number(todayKey.slice(8, 10));
    const dueThis = Math.min(card.dueDay, rewardsDaysIn(y, m));
    const due = d <= dueThis ? new Date(y, m, dueThis, 12) : new Date(y, m + 1, Math.min(card.dueDay, rewardsDaysIn(y, m + 1)), 12);
    const dueKey = rewardsDayKey(due), left = dayNum(dueKey) - dayNum(todayKey);
    const recent = rewardsDayKey(new Date(y, m, d - 20, 12));
    if (left > CARD_DUE_NOTICE_DAYS || paidSince(recent) > 0) return;
    out.push({ tone: left <= 1 ? 'warn' : 'info', text: card.bank + ' card payment due ' + when(left) + ' (' + promoShortDay(dueKey) +
      ', the day in the Setup Wizard).' });
  });
  return out;
}

/**
 * Monthly: the cashback a month left on the table → { total, list: [{label, paidWith, best, spent, cashback}] }, the
 * biggest first. For each purchase, the best of your cards that day — its program, or a promotion of the day for it
 * (a minimum per purchase must be reached) — against what the card used pays. A program's minimum per cycle counts as
 * reached when the month's spending under that rule (on any card) reaches it; caps are left out. Pure.
 */
function missedCashback(rows, cards, promotions) {
  const spentUnder = {};
  rows.forEach(r => (cards || []).forEach(c => cardRules(c).forEach(rule => {
    if (rule.min && ruleCovers(rule, r)) spentUnder[c.bank + '|' + rule.label] = (spentUnder[c.bank + '|' + rule.label] || 0) + r.amount;
  })));
  const pays = (card, item) => {
    const rule = bestCardRule(card, item);
    return rule && (!rule.min || (spentUnder[card.bank + '|' + rule.label] || 0) >= rule.min) ? rule.rate : 0;
  };
  const out = { total: 0, list: [] };
  rows.filter(r => r.type === 'Transaction' && r.amount > 0).forEach(r => {
    const promos = activePromotions(promotions || [], r.day, cards).filter(p => promoCovers(p, r) && !(p.minPer === 'purchase' && r.amount < p.min));
    const used = Math.max.apply(null, [0].concat((cards || []).filter(c => c.bank === r.bank).map(c => pays(c, r)))
      .concat(promos.filter(p => p.bank === r.bank).map(p => p.rate)));
    let best = null;
    (cards || []).forEach(c => { const rate = pays(c, r); if (rate > used && (!best || rate > best.rate)) best = { rate: rate, name: c.bank + (c.name ? ' ' + c.name : '') }; });
    promos.forEach(p => { if (p.rate > used && (!best || p.rate > best.rate)) best = { rate: p.rate, name: p.bank + (p.cardOf && p.cardOf.name ? ' ' + p.cardOf.name : '') + ' (promotion)' }; });
    if (!best) return;
    const lost = r.amount * (best.rate - used);
    out.total += lost;
    out.list.push({ label: r.merchant, paidWith: r.bank, best: best.name, spent: r.amount, cashback: lost });
  });
  out.list.sort((a, b) => b.cashback - a.cashback);
  return out;
}

/**
 * Monthly: charges that repeat every month — one a month from the same merchant, at a similar amount (±15%), in this
 * month and in at least two of the three before → [{merchant, amount, previous, change, isNew}]. Also those that started
 * last month (this month and the one before only). A price change of more than 5% (and RD$50) is noted. Pure.
 */
function recurringCharges(rows, monthKey) {
  const shift = (key, n) => { const d = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + n, 1, 12); return rewardsDayKey(d).slice(0, 7); };
  const months = [0, -1, -2, -3].map(n => shift(monthKey, n));
  const byMerchant = {};
  rows.filter(r => r.amount > 0 && (r.type === 'Transaction' || r.type === 'Transfer') && months.indexOf(r.day.slice(0, 7)) !== -1).forEach(r => {
    const key = normalizedWords(r.merchant).slice(0, 3).join(' ');
    if (!key) return;
    const e = byMerchant[key] || (byMerchant[key] = { merchant: r.merchant, by: {} });
    (e.by[r.day.slice(0, 7)] = e.by[r.day.slice(0, 7)] || []).push(r.amount);
  });
  const out = [];
  Object.keys(byMerchant).forEach(k => {
    const e = byMerchant[k], one = mk => (e.by[mk] || []).length === 1 ? e.by[mk][0] : null;
    const now = one(months[0]), prev = one(months[1]);
    if (now === null || prev === null || Object.keys(e.by).some(mk => e.by[mk].length > 1)) return;
    const similar = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.15;
    const before = [months[2], months[3]].map(one).filter(x => x !== null);
    // established: last month like the one before (this month's may differ: a new price, up to half again)
    if (before.length && similar(prev, before[0]) && Math.abs(now - prev) <= prev * 0.5) {
      out.push({ merchant: e.merchant, amount: now, previous: prev, change: Math.abs(now - prev) > Math.max(50, prev * 0.05) ? now - prev : 0, isNew: false });
    } else if (!before.length && similar(now, prev)) {   // started last month
      out.push({ merchant: e.merchant, amount: now, previous: prev, change: 0, isNew: true });
    }
  });
  return out.sort((a, b) => b.amount - a.amount);
}

/** The promotions of your cards running on some day of the 7 from `startKey` → [{card, promo, days: "Thu–Sun"|"every day"}]. */
function weekPromotions(promotions, startKey, cards) {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const start = new Date(Number(startKey.slice(0, 4)), Number(startKey.slice(5, 7)) - 1, Number(startKey.slice(8, 10)), 12);
  const seen = {};
  for (let i = 0; i < 7; i++) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12);
    activePromotions(promotions, rewardsDayKey(day), cards).forEach(p => {
      const key = (p.id || p.row) + '|' + p.bank;
      (seen[key] = seen[key] || { promo: p, days: [] }).days.push(day.getDay());
    });
  }
  return Object.keys(seen).map(k => seen[k]).map(x => ({
    card: x.promo.bank + (x.promo.cardOf && x.promo.cardOf.name ? ' ' + x.promo.cardOf.name : ''), promo: x.promo,
    days: x.days.length === 7 ? 'every day' : x.days.length > 2 && x.days.every((d, i) => i === 0 || d === (x.days[i - 1] + 1) % 7)
      ? names[x.days[0]] + '–' + names[x.days[x.days.length - 1]] : x.days.map(d => names[d]).join(', ')
  })).sort((a, b) => b.promo.rate - a.promo.rate);
}

/* ---------- Dashboard: "Promotions this week" ---------- */
const DASH_PROMOS_NAME = 'DASH_PROMOS';
const DASH_PROMOS_ROWS = 10;

/** The rows of the Dashboard's block → [[card, promotion, %, days, until, terms]]; a single row saying none, otherwise. */
function dashboardPromotionRows(promotions, todayKey, cards) {
  const week = weekPromotions(promotions, todayKey, cards).slice(0, DASH_PROMOS_ROWS);
  if (!week.length) return [['No promotion of your cards this week', '', '', '', '', '']];
  return week.map(w => [w.card, w.promo.title || w.promo.merchants.concat(w.promo.categories).join(', '), w.promo.rate, w.days,
    w.promo.until ? promoShortDay(w.promo.until) : '', [w.promo.min ? 'min ' + summaryMoney(w.promo.min) + (w.promo.minPer === 'purchase' ? ' a purchase' : '') : '',
      w.promo.cap ? 'cap ' + summaryMoney(w.promo.cap) : ''].filter(Boolean).join(' · ')]);
}

/** Writes the block's rows (the daily run and the Dashboard build). Nothing when the Dashboard has no block yet. */
function refreshDashboardPromotions(promotions) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const range = ss.getRangeByName(DASH_PROMOS_NAME);
  if (!range) return 0;
  const config = getConfig();
  const cards = config && Array.isArray(config.cards) ? resolveCards(config.cards).map(c => ({ bank: c.bank, rate: c.cashback, name: c.name })) : [];
  const rows = dashboardPromotionRows(promotions || allPromotions(ss), rewardsDayKey(new Date()), cards);
  const sheet = range.getSheet(), first = range.getRow();
  // B card · C:F promotion · G % · H:I days · J until · K:O terms — each value in the first cell of its merge
  [2, 3, 7, 8, 10, 11].forEach((col, i) => {
    sheet.getRange(first, col, DASH_PROMOS_ROWS, 1).clearContent();
    sheet.getRange(first, col, rows.length, 1).setValues(rows.map(r => [r[i]]));
  });
  sheet.getRange(first, 7, DASH_PROMOS_ROWS, 1).setNumberFormat('0%');
  return rows.length;
}
