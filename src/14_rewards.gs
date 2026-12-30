/**
 * CARD REWARDS IN THE SUMMARIES — v1.1.104; "Which card for what" from the same terms — v1.1.105
 *
 * What each card program pays, as rules the summaries can compute with (the Dashboard's "Which card for what" is the
 * same terms written for people): how far this calendar month is from a minimum or a cap, the card payments coming up,
 * the cashback a month left on the table, and the charges that repeat every month.
 *
 * Approximations, said where they show: the banks pay by the merchant's MCC, which alerts don't carry, so a rule
 * matches the tracker's category or the merchant's name; one tracker category can hold two of a program's (LAFISE
 * pays fast food from RD$2,000 and restaurants from RD$5,000: here "Restaurants & cafés" takes the higher minimum); and
 * purchases are told apart by bank, not by card, so a bank with two of your cards is left out of the month's progress.
 */

/**
 * Each card program's terms (CARD_PRODUCTS), the one source of v1.1.105's "Which card for what" and of the summaries'
 * computations. A rule names the kind of spending it pays (a row of SPENDING_KINDS), how a purchase is recognized
 * (categories or merchants; '*' for all; none: it only shows in the table, as when two kinds share one category), its
 * rate, the minimum spend of the calendar month below which the kind pays nothing (LAFISE 10/10), its cap per month, and
 * the words the table adds ("(shared with liquor)"). `rest`: what everything else earns (BHD Stars).
 */
const CARD_PROGRAMS = {
  LAFISE_CLASICA: { header: 'LAFISE 10/10', rules: [
    { kind: 'Restaurants', categories: ['Restaurants & cafés'], rate: 0.10, min: 5000, cap: 1000, note: 'fast food from RD$2,000' },
    { kind: 'Fast food', rate: 0.10, min: 2000, cap: 1000 },
    { kind: 'Gas stations', categories: ['Fuel & vehicle'], rate: 0.10, min: 5000, cap: 1000 },
    { kind: 'Telecommunications', categories: ['Phone & internet'], rate: 0.10, min: 3000, cap: 1000 },
    { kind: 'Taxi apps (Uber, DiDi)', categories: ['Ride apps & taxis'], rate: 0.10, min: 3000, cap: 500 },
    { kind: 'Salons & barbershops', categories: ['Personal care'], rate: 0.10, min: 1500, cap: 500 },
    { kind: 'Gyms', categories: ['Gym'], rate: 0.10, min: 1500, cap: 500 },
    { kind: 'Streaming', categories: ['Subscriptions'], rate: 0.10, min: 600, minText: 'US$10', cap: 500, note: 'US$10 minimum' },
    { kind: 'Cinema', merchants: ['CINE', 'CINEMA', 'CINEMAS'], rate: 0.10, min: 1000, cap: 500 },
    { kind: 'Couriers', categories: ['Couriers & shipping'], rate: 0.10, min: 1000, cap: 500 },
    { kind: 'Electricity, water, public services', excluded: true }
  ], notes: ['LAFISE 10/10 — all or nothing per category: below the minimum in a calendar month that category earns RD$0. ' +
    'Total cap RD$7,000/month. Credited on the next statement. Excludes cash advances, taxes & public services, fees, gambling, balance transfers.'] },
  LAFISE_VISA_GOLD: { header: 'LAFISE Visa Gold 10/10', rules: [
    { kind: 'Supermarkets', categories: ['Groceries'], rate: 0.10, min: 10000, cap: 4000 },
    { kind: 'Restaurants', categories: ['Restaurants & cafés'], rate: 0.10, min: 3000, minNote: ' (with fast food)', cap: 1000, capNote: ' (shared)' },
    { kind: 'Fast food', rate: 0.10, min: 3000, minNote: ' (with restaurants)', cap: 1000, capNote: ' (shared)' },
    { kind: 'Gas stations', categories: ['Fuel & vehicle'], rate: 0.10, min: 5000, cap: 1000 },
    { kind: 'Telecommunications', categories: ['Phone & internet'], rate: 0.10, min: 1500, cap: 500 },
    { kind: 'Amazon', merchants: ['AMAZON'], rate: 0.10, min: 6000, minText: 'US$100', cap: 1000, note: 'US$100 minimum' },
    { kind: 'Insurance', categories: ['Insurance'], rate: 0.10, min: 1500, cap: 500 },
    { kind: 'Salons & barbershops', categories: ['Personal care'], rate: 0.10, min: 500, cap: 500 },
    { kind: 'Laundries', rate: 0.10, min: 500, cap: 500 },
    { kind: 'Streaming', categories: ['Subscriptions'], rate: 0.10, min: 500, cap: 500 },
    { kind: 'Cinema', merchants: ['CINE', 'CINEMA', 'CINEMAS'], rate: 0.10, min: 1000, cap: 500 },
    { kind: 'Electricity, water, public services', excluded: true }
  ], notes: ['LAFISE Visa Gold 10/10 — all or nothing per category: below the minimum in a calendar month that category earns RD$0. ' +
    'Total cap RD$10,000/month. Amazon counts by the merchant name ("AMAZON"), not its MCC. Credited on the next statement. ' +
    'Excludes cash advances, taxes & government services, fees, gambling, balance transfers.'] },
  BANESCO_SUPERCASHBACK: { header: 'BANESCO SuperCashBack', rules: [
    { kind: 'Supermarkets', categories: ['Groceries'], rate: 0.07, cap: 5000, capNote: ' (shared with liquor)' },
    { kind: 'Liquor stores', merchants: ['LICOR', 'LICORERIA', 'LICORMART'], rate: 0.07, text: '7% (supermarket cap)' },
    { kind: 'Electricity, water, public services', categories: ['Utilities'], rate: 0.07, cap: 2000 },
    { kind: 'Fast food', rate: 0.07, cap: 500 },
    { kind: 'Salons & barbershops', categories: ['Personal care'], rate: 0.07, cap: 1000, capNote: ' (with spa)' },
    { kind: 'Spa', rate: 0.07, text: '7% (salon cap)' }
  ], notes: ['BANESCO SuperCashBack — no minimum spend; caps are per calendar month (supermarkets + liquor share one cap, salons + spa share another). ' +
    'Credited on a later statement.'] },
  BHD_MIPAIS: { header: 'BHD Visa Mi País', rest: 'Stars', rules: [
    { kind: 'Pharmacies', categories: ['Health & pharmacy'], rate: 0.05 },
    { kind: 'Restaurants', categories: ['Restaurants & cafés'], rate: 0.05 },
    { kind: 'Fast food', rate: 0.05 },
    { kind: 'Ferretería Listo', merchants: ['FERRETERIA LISTO'], rate: 0.08, text: '8% (incl. 3% off at checkout)' },
    { kind: 'Tiendas Corripio', merchants: ['CORRIPIO'], rate: 0.06, text: '6% (incl. 3% off at checkout)' }
  ], notes: ['BHD Visa Mi País — from the product page: caps, minimums and the value of BHD Stars are not stated there. ' +
    'Only purchases with the credit card count (the Visa Débito Intl earns nothing).'] },
  BHD_LIFEMILES: { header: 'BHD Visa LifeMiles', rest: 'Miles', rules: [], milesPerUsd: 1 },   // v1.1.146: 1 per US$1 outside airlines
  // v1.1.108: no base cashback — 15–20% on set days at specific merchants (its yearly program and monthly promotions,
  // in the promotions block): shown, never the pick
  BDI_VISA_CLASICA: { header: 'BDI Visa Clásica', rest: '15–20% on set days and merchants', restPick: false, rules: [],
    notes: ['BDI Visa Clásica — no base cashback: 15–20% back on set days at specific merchants (BDI Beneficios, minimum per ' +
      'purchase, caps per month). Which ones, when: the promotions block below.'] },
  // v1.1.107: miles on everything, no cashback
  POPULAR_MILEAGEPLUS: { header: 'POPULAR MileagePlus', rest: 'Miles (1 per US$1)', rules: [], milesPerUsd: 1,
    notes: ['POPULAR Mastercard MileagePlus — 1 United MileagePlus mile per US$1 (or its RD$ equivalent) on every purchase; ' +
      '2,000 miles with the first use. Miles, not cashback: the pick names a cashback card where one pays.'] },
  SCOTIABANK_AMEX_GOLD: { header: 'Scotiabank Amex Gold', rest: 'Points', rules: [] },
  QIK_MASTERCARD: { header: 'QIK Mastercard', rules: [{ kind: 'Everything else', categories: ['*'], rate: 0.01 }],
    notes: ['QIK Mastercard — 1% on every purchase, no cap, credited weekly.'] }
};
// the rows of "Which card for what", in order: [kind, MCC, the tracker's category for it]
const SPENDING_KINDS = [
  ['Supermarkets', '5411', 'Groceries'], ['Liquor stores', '5921', 'Groceries'], ['Pharmacies', '—', 'Health & pharmacy'],
  ['Electricity, water, public services', '4900, 9399', 'Utilities'], ['Restaurants', '5812', 'Restaurants & cafés'],
  ['Fast food', '5814', 'Restaurants & cafés'], ['Gas stations', '5541, 5542', 'Fuel & vehicle'],
  ['Telecommunications', '4814, 4899', 'Phone & internet'], ['Taxi apps (Uber, DiDi)', '4121', 'Ride apps & taxis'],
  ['Salons & barbershops', '7230', 'Personal care'], ['Spa', '7298', 'Personal care'], ['Gyms', '7997', 'Gym'],
  ['Streaming', '5815, 5968', 'Subscriptions'], ['Cinema', '7832, 7922', 'Leisure & going out'], ['Couriers', '4215', 'Couriers & shipping'],
  ['Amazon', 'name "AMAZON"', 'Shopping & home'], ['Insurance', '6300', 'Insurance'], ['Laundries', '7210, 7211, 7216', 'Shopping & home'],
  ['Ferretería Listo', '—', 'Shopping & home'], ['Tiendas Corripio', '—', 'Shopping & home'],
  ['Everything else', '—', 'the rest']
];
const CARD_MATRIX_MAX_CARDS = 5;   // v1.1.108: 5 (the pick then takes N:O)
// with no card set up yet, the table shows these three programs (as before v1.1.105)
const CARD_MATRIX_DEFAULT = ['LAFISE_CLASICA', 'BANESCO_SUPERCASHBACK', 'BHD_MIPAIS'];
const CARD_MATRIX_MCC_NOTE = 'All programs pay by the merchant\'s MCC, which bank emails don\'t include — the tracker\'s categories are an ' +
  'approximation. Cashback arrives as a statement credit, never by email.';
const REWARDS_PROGRESS_MAX = 4;
const CARD_DUE_PROPERTY = 'CARD_STATEMENT_DUE';
const CARD_DUE_NOTICE_DAYS = 3;

/** A card's rules: its program's; for an "other" card, one rule for everything at the rate typed; for a card with no
 *  product (an older Dashboard's card table), its rate where the daily tips use it (CARD_TIP_RULES), as before. */
function cardRules(card) {
  if (card.product && CARD_PROGRAMS[card.product]) return CARD_PROGRAMS[card.product].rules.filter(r => !r.excluded).map(r => Object.assign({ label: r.kind }, r));
  if (!(card.rate > 0)) return [];
  if (card.product) return [{ label: 'Everything else', kind: 'Everything else', categories: ['*'], rate: card.rate }];
  return CARD_TIP_RULES.filter(r => r.bank === card.bank).map(r => ({ label: r.label, test: r.test, rate: card.rate }));
}

function ruleCovers(rule, item) {
  if (isCashWithdrawal(item)) return false;   // v1.1.169
  const text = normalizeKeyword(item.merchant);
  return (rule.test && rule.test.test(text)) || (rule.merchants || []).some(m => keywordMatches(text, m)) ||
    (rule.categories || []).some(c => c === '*' ? isSpendingCategory(item.category) : c === item.category);
}

/** v1.1.169: a cash withdrawal (Código Cash, TuEfectivo, an ATM) is spending, not a card purchase: no miles, no cashback. */
function isCashWithdrawal(r) { return r.category === 'Cash' || /\(cash withdrawal\)/i.test(String(r.merchant || '')); }

/** The rule of a card that pays most for a purchase, or null. Merchant rules first (they are more specific). */
function bestCardRule(card, item) {
  const rules = cardRules(card).filter(r => ruleCovers(r, item));
  return rules.sort((a, b) => (b.merchants ? 1 : 0) - (a.merchants ? 1 : 0) || b.rate - a.rate)[0] || null;
}

/**
 * v1.1.186: what the purchases under a rule add up to on one bank's card, refunds taken off — what its minimum and its cap
 * count. One definition for the month's progress, the daily tips and the cashback (each had its own, and the last one
 * summed every bank's). Without `bank`: on any card. Pure.
 */
function ruleSpending(rows, rule, bank) {
  return rows.filter(r => r.type === 'Transaction' && (!bank || r.bank === bank) && ruleCovers(rule, r)).reduce((s, r) => s + r.amount, 0);
}
/** A rule's kind of spending in the middle of a sentence: "restaurants". */
function ruleKindText(rule) {
  return rule.label === 'Everything else' ? 'purchases like this' : rule.label.charAt(0).toLowerCase() + rule.label.slice(1);
}

const rewardsDayKey = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const rewardsDaysIn = (y, m) => new Date(y, m + 1, 0).getDate();   // m: 0-11

/**
 * The calendar month that contains `dayKey` → { start, end } ("yyyy-mm-dd"). Pure. v1.1.128: the banks compute the
 * base cashback (its minimums and caps) on the whole previous calendar month, not on the billing cycle that ends on the
 * statement day (v1.1.104 used the cycle: "RD$… more by Dec 14" for a card that closes on the 14th).
 */
function rewardsMonth(dayKey) {
  const y = Number(dayKey.slice(0, 4)), m = Number(dayKey.slice(5, 7)) - 1;
  return { start: dayKey.slice(0, 7) + '-01', end: rewardsDayKey(new Date(y, m, rewardsDaysIn(y, m), 12)) };
}

/**
 * Daily: how far this calendar month is from each rule's minimum or cap, for your cards → [{tone, text}], the nearest
 * minimum first. `rows`: [{day, bank, merchant, category, amount (DOP), type}]. Pure.
 */
function cycleProgress(rows, cards, dayKey) {
  const out = [];
  const perBank = {};
  (cards || []).forEach(c => { perBank[c.bank] = (perBank[c.bank] || 0) + 1; });
  (cards || []).filter(c => perBank[c.bank] === 1).forEach(card => {
    const cycle = rewardsMonth(dayKey);
    const month = rows.filter(r => r.day >= cycle.start && r.day <= dayKey);
    cardRules(card).filter(r => r.min || r.cap).forEach(rule => {
      const spent = ruleSpending(month, rule, card.bank);
      if (!(spent > 0)) return;
      const name = card.bank + (card.name ? ' ' + card.name : '') + ' · ' + rule.label;
      const until = promoShortDay(cycle.end);
      if (rule.min && spent < rule.min) {
        const gap = rule.min - spent, back = Math.min(rule.min * rule.rate, rule.cap || Infinity);
        out.push({ gap: gap / rule.min, tone: 'info', card: card, share: spent / rule.min,
          // v1.1.127: the Dashboard card's line (the whole sentence beside the bar was cut)
          short: rule.label + ': ' + summaryMoney(spent) + ' of ' + summaryMoney(rule.min) + ' · ' + summaryMoney(gap) + ' more by ' + until,
          text: name + ': ' + summaryMoney(spent) + ' of ' + summaryMoney(rule.min) +
          ' this month. ' + summaryMoney(gap) + ' more by ' + until + ' and it all earns ' + summaryPct(rule.rate) +
          ' (at least ' + summaryMoney(back) + ' back); below it, nothing.' + (rule.note ? ' (' + rule.note + ')' : '') });
      } else if (rule.cap && spent * rule.rate >= rule.cap) {
        out.push({ gap: 2, tone: 'warn', card: card, share: 1, short: rule.label + ': cap reached (' + summaryMoney(rule.cap) + ' back) · until ' + until,
          text: name + ': cap reached (' + summaryMoney(rule.cap) + ' back, ' + summaryMoney(spent) +
          ' spent). Until ' + until + ' another card earns more there.' });
      }
    });
  });
  return out.sort((a, b) => a.gap - b.gap).slice(0, REWARDS_PROGRESS_MAX).map(x => ({ tone: x.tone, text: x.text, short: x.short, card: x.card, share: x.share }));
}

/**
 * v1.1.129: daily — for each of yesterday's purchases, a card of yours whose program pays more than the card used
 * (its program, or a promotion of that day for it) → [{text}]. The same rules as missedCashback. A minimum of the
 * calendar month counts the month so far on any card (as the monthly does); not reached yet, the tip says how far it is.
 * Promotions only count for the card used: a promotion of another card is promotionSummary's tip.
 * v1.1.189: on the month's last day a minimum not reached no longer will be: it is not a tip, nor what the card used may earn.
 * v1.1.190: a rule whose cap the month had already reached pays nothing more: no tip to use that card, and the money back is at most
 * what is left of it. Pure.
 */
const DAILY_TIP_MIN_BACK = 10;   // RD$: less than this back is not worth a tip
function dailyCardTips(items, cards, monthRows, promotions, dayKey) {
  const ruleOf = (card, item) => {
    const rule = bestCardRule(card, item);
    if (!rule) return null;
    const spent = rule.min || rule.cap ? ruleSpending(monthRows, rule, card.bank) : 0;   // v1.1.136: that card's purchases, not every bank's
    const left = rule.cap ? rule.cap - (spent - (card.bank === item.bank ? item.amount : 0)) * rule.rate : Infinity;   // before this purchase
    return left > 0 ? { rule: rule, card: card, reached: !rule.min || spent >= rule.min, spent: spent, left: left } : null;
  };
  const promos = dayKey ? activePromotions(promotions, dayKey, cards) : [];
  const over = !!dayKey && dayKey === rewardsMonth(dayKey).end;
  const tips = [], seen = {};
  (items || []).forEach(it => {
    if (it.type !== 'Transaction' || !(it.amount > 0) || seen[it.merchant]) return;
    const used = Math.max.apply(null, [0].concat(cards.filter(c => c.bank === it.bank).map(c => {
      const r = ruleOf(c, it);
      return r && r.reached ? r.rule.rate : 0;
    })).concat(promos.filter(p => p.bank === it.bank && promoPays(p, it)).map(p => p.rate)));
    // v1.1.136 (reported: "a coffee on LAFISE: restaurants earn 5% with your BHD", under "RD$… more by Dec 31 and it all
    // earns 10%"): a purchase toward the used card's minimum not reached yet still earns its rate if the month gets
    // there — no tip unless another card pays more than that too
    const pending = Math.max.apply(null, [0].concat(cards.filter(c => c.bank === it.bank).map(c => {
      const r = ruleOf(c, it);
      return r && !r.reached && !over ? r.rule.rate : 0;
    })));
    // another bank's card (two cards of one bank can't be told apart): the best that pays now; one whose minimum the
    // month hasn't reached only when the card used earned nothing (otherwise a tip for every purchase of the kind)
    const others = cards.filter(c => c.bank !== it.bank).map(c => ruleOf(c, it)).filter(r => r && r.rule.rate > Math.max(used, pending))
      .sort((a, b) => b.rule.rate - a.rule.rate);
    const best = others.find(r => r.reached) || (used === 0 && !over ? others[0] : null);
    const back = best ? Math.min(it.amount * best.rule.rate, best.left) : 0;
    if (back < DAILY_TIP_MIN_BACK) return;
    seen[it.merchant] = true;
    const name = best.card.bank + (best.card.name ? ' ' + best.card.name : '');
    const head = it.merchant + ' (' + summaryMoney(it.amount) + ' on ' + it.bank + '): ' + ruleKindText(best.rule) + ' earn ' + summaryPct(best.rule.rate) +
      ' with your ' + name + ' card';
    tips.push({ text: best.reached ? head + ' — about ' + summaryMoney(back) + ' back.'
      : head + ' once the month reaches ' + (best.rule.minText || summaryMoney(best.rule.min)) + ' there (' + summaryMoney(best.spent) + ' so far).' });
  });
  return tips;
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
 * Monthly: the cashback a month left on the table → { total, list: [{label, paidWith, best, short, spent, cashback}] }, the
 * biggest first. For each purchase, the best of your cards that day — its program, or a promotion of the day for it
 * (a minimum per purchase must be reached) — against what the card used pays. A program's minimum per month counts as
 * reached when the month's spending under that rule (on any card) reaches it; caps are left out. Pure.
 * v1.1.141: also `earned`, what the cards used earned by the same rules (each program rule's and promotion's cap applied).
 * v1.1.186: what was EARNED needs the minimum reached on that card alone: RD$3,000 in restaurants on LAFISE and 3,000 on BHD
 * said 450, and it was BHD's 150. Then the best can be the card used itself, short of its minimum (`short`: what it had to
 * reach). With `running` (the daily, before the month ends) that can still be earned: not missed yet. A refund takes off
 * what its purchase earned.
 */
function missedCashback(rows, cards, promotions, running) {
  const sums = {};
  const reached = (card, rule, onAnyCard) => {
    if (!rule.min) return true;
    const key = [onAnyCard ? '*' : card.bank, card.bank, card.product || card.name, rule.label].join('|');
    if (!(key in sums)) sums[key] = ruleSpending(rows, rule, onAnyCard ? '' : card.bank);
    return sums[key] >= rule.min;
  };
  const out = { total: 0, list: [], earned: 0 };
  const earnedBy = {}, capOf = {};   // v1.1.141: what the cards used earned, per program rule or promotion (its cap applies)
  rows.filter(r => r.type === 'Transaction').forEach(r => {
    const promos = activePromotions(promotions || [], r.day, cards).filter(p => promoPays(p, r));
    const own = promos.filter(p => p.bank === r.bank).sort((a, b) => b.rate - a.rate)[0];
    const mine = (cards || []).filter(c => c.bank === r.bank).map(c => ({ c: c, rule: bestCardRule(c, r) })).filter(x => x.rule)
      .sort((a, b) => b.rule.rate - a.rule.rate);
    const program = mine.find(x => reached(x.c, x.rule));
    const used = Math.max(0, own ? own.rate : 0, program ? program.rule.rate : 0);
    if (used > 0) {
      const promoWins = own && own.rate >= used;
      const rule = promoWins ? null : program.rule;
      const key = promoWins ? 'P|' + (own.id || own.row) + '|' + own.bank : 'R|' + r.bank + '|' + rule.label;
      earnedBy[key] = (earnedBy[key] || 0) + r.amount * used;
      capOf[key] = promoWins ? own.cap : rule.cap;
    }
    if (!(r.amount > 0)) return;
    const floor = running && mine.length ? Math.max(used, mine[0].rule.rate) : used;
    let best = null;
    const offer = (rate, name, short) => { if (rate > floor && (!best || rate > best.rate)) best = { rate: rate, name: name, short: short || '' }; };
    (cards || []).forEach(c => {
      const rule = bestCardRule(c, r);
      if (rule && reached(c, rule, true)) offer(rule.rate, c.bank + (c.name ? ' ' + c.name : ''),
        c.bank === r.bank && rule.min ? (rule.minText || summaryMoney(rule.min)) + ' in ' + ruleKindText(rule) : '');
    });
    promos.forEach(p => offer(p.rate, p.bank + (p.cardOf && p.cardOf.name ? ' ' + p.cardOf.name : '') + ' (promotion)'));
    if (!best) return;
    const lost = r.amount * (best.rate - floor);
    out.total += lost;
    out.list.push({ label: r.merchant, paidWith: r.bank, best: best.name, short: best.short, spent: r.amount, cashback: lost });
  });
  out.list.sort((a, b) => b.cashback - a.cashback);
  out.earned = Object.keys(earnedBy).reduce((a, k) => a + Math.max(0, capOf[k] > 0 ? Math.min(earnedBy[k], capOf[k]) : earnedBy[k]), 0);
  return out;
}
/** v1.1.186: what would have earned it: "with your BHD Visa Mi País", or the card used, had it reached its minimum. */
function missedHow(e) { return e.short ? 'had your ' + e.best + ' reached ' + e.short : 'with your ' + e.best; }

/**
 * Monthly: charges that repeat every month — one a month from the same merchant, at a similar amount (±15%), in this
 * month and in at least two of the three before → [{merchant, amount, previous, change, isNew}]. Also those that started
 * last month (this month and the one before only). A price change of more than 5% (and RD$50) is noted. Pure.
 * v1.1.143 (reported: a fast-food meal and a tank of fuel, once a month at a similar amount, came out as "new" and as a
 * price change): day-to-day categories are left out — one purchase a month there is a habit, not a charge.
 * v1.1.189: the parts of a split are one charge, and day-to-day if any of them is (the pharmacy part of a supermarket
 * purchase came out as a charge, and a bill split every month did not).
 * v1.1.200: a code in the name, another one each month, hid a charge (withoutStoreCodes); and so did two subscriptions of one company: each one
 * against its own of the other months, by its amount, if there are as many.
 */
const RECURRING_SKIP_CATEGORIES = ['Groceries', 'Restaurants & cafés', 'Delivery', 'Ride apps & taxis', 'Public transport & parking',
  'Fuel & vehicle', 'Shopping & home', 'Couriers & shipping', 'Leisure & going out', 'Cash'];
function recurringCharges(rows, monthKey) {
  const shift = (key, n) => { const d = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + n, 1, 12); return rewardsDayKey(d).slice(0, 7); };
  const months = [0, -1, -2, -3].map(n => shift(monthKey, n));
  const byMerchant = {}, daily = r => RECURRING_SKIP_CATEGORIES.indexOf(r.category) !== -1;
  const paid = rows.filter(r => r.amount > 0 && (r.type === 'Transaction' || r.type === 'Transfer') && months.indexOf(r.day.slice(0, 7)) !== -1)
    .map(r => Object.assign({}, r, { purchase: r.purchase ? r.purchase + '|' + r.day.slice(0, 7) : '' }));
  const dayToDay = {};
  paid.forEach(r => { if (r.purchase && daily(r)) dayToDay[r.purchase] = true; });
  joinSplitParts(paid.filter(r => !daily(r) && !dayToDay[r.purchase])).forEach(r => {
    const key = normalizedWords(withoutStoreCodes(r.merchant)).slice(0, 3).join(' ');
    if (!key) return;
    const e = byMerchant[key] || (byMerchant[key] = { merchant: r.merchant, by: {}, plans: true });
    if (r.category !== SUMMARY_SUBSCRIPTIONS_CATEGORY) e.plans = false;
    (e.by[r.day.slice(0, 7)] = e.by[r.day.slice(0, 7)] || []).push(r.amount);
  });
  const out = [];
  Object.keys(byMerchant).forEach(k => {
    const e = byMerchant[k], n = (e.by[months[0]] || []).length;
    if (!n || (!(e.plans && n > 1) && Object.keys(e.by).some(mk => e.by[mk].length > 1))) return;
    Object.keys(e.by).forEach(mk => e.by[mk].sort((a, b) => a - b));
    for (let i = 0; i < n; i++) {
      const one = mk => ((e.by[mk] || []).length === n ? e.by[mk][i] : null);
      const now = one(months[0]), prev = one(months[1]);
      if (prev === null) return;
      const similar = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.15;
      const before = [months[2], months[3]].map(one).filter(x => x !== null);
      // established: last month like the one before (this month's may differ: a new price, up to half again)
      if (before.length && similar(prev, before[0]) && Math.abs(now - prev) <= prev * 0.5) {
        out.push({ merchant: e.merchant, amount: now, previous: prev, change: Math.abs(now - prev) > Math.max(50, prev * 0.05) ? now - prev : 0, isNew: false });
      } else if (!before.length && similar(now, prev)) {   // started last month
        out.push({ merchant: e.merchant, amount: now, previous: prev, change: 0, isNew: true });
      }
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

/**
 * v1.1.135 (requested, screenshot of the email: one box per promotion, BDI's eight in a column): the promotions grouped
 * → [{card, until, tiers: [{rate, lines: [{names, terms}]}]}]. By card (in the order given), then by rate, highest first;
 * one line per merchant or category, those with the same days, dates and terms on one line ("Liquor stores, Toy
 * stores"), ordered by their first day of the week (Monday first); the date they end goes up to the card when it is the
 * same for all ("all until Dec 31"). `entries`: [{card, promo, days?, dated?}] — `days` the text of the days ("Thu–Sun"; none
 * for today's); `dated` (v1.1.140, the monthly summary) when that text already says the dates ("Dec 11–13"): no "until". Pure.
 */
function groupPromotions(entries) {
  const out = [];
  const firstDay = p => Math.min.apply(null, (p.days && p.days.length ? p.days : [1]).map(d => (d + 6) % 7));   // Mon 0 … Sun 6
  const name = p => p.title || p.merchants.concat(p.categories).join(', ');
  (entries || []).forEach(e => {
    let g = out.find(x => x.card === e.card);
    if (!g) out.push(g = { card: e.card, entries: [] });
    g.entries.push(e);
  });
  return out.map(g => {
    const untils = g.entries.map(e => e.promo.until || '').filter((u, i, a) => a.indexOf(u) === i);
    const until = untils.length === 1 && untils[0] ? untils[0] : null;
    const rates = g.entries.map(e => e.promo.rate).filter((r, i, a) => a.indexOf(r) === i).sort((a, b) => b - a);
    return { card: g.card, until: until, tiers: rates.map(rate => {
      const lines = [];
      g.entries.filter(e => e.promo.rate === rate).sort((a, b) => firstDay(a.promo) - firstDay(b.promo)).forEach(e => {
        const p = e.promo;
        const terms = [e.days || '', !until && p.until && !e.dated ? 'until ' + promoShortDay(p.until) : '',
          p.min ? 'min ' + summaryMoney(p.min) + (p.minPer === 'purchase' ? '' : ' in all') : '', p.cap ? 'cap ' + summaryMoney(p.cap) : '']
          .filter(Boolean).join(' · ');
        const same = lines.find(l => l.terms === terms);
        if (same) same.names.push(name(p)); else lines.push({ names: [name(p)], terms: terms });
      });
      return { rate: rate, lines: lines.map(l => ({ names: l.names.join(', '), terms: l.terms })) };
    }) };
  });
}

/** v1.1.135: the grouped promotions as text, for the plain-text email → lines. Pure. */
function promotionGroupsText(groups) {
  const out = [];
  groups.forEach(g => {
    out.push('  ' + g.card + (g.until ? ' (all until ' + promoShortDay(g.until) + ')' : '') + ':');
    g.tiers.forEach(t => {
      out.push('    ' + summaryPct(t.rate) + ' back');
      t.lines.forEach(l => out.push('      • ' + l.names + (l.terms ? ' · ' + l.terms : '')));
    });
  });
  return out;
}

/* ---------- v1.1.106: promotions by month — banks publish a month's at a time ---------- */
const PROMO_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PROMO_PLURAL_DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const PUBLISHED_SEEN_PROPERTY = 'PROMOTIONS_MONTHS_SEEN';

/** The last day ("yyyy-mm-dd") of the month of `key`. */
function promoMonthEnd(key) {
  const y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7)) - 1;
  return rewardsDayKey(new Date(y, m, rewardsDaysIn(y, m), 12));
}

/**
 * When a promotion runs between two days → "Mondays", "Thu–Sun", "every day" (running all along, on some or all days
 * of the week), otherwise its dates in the window: "Dec 11–13", "Dec 1", or "Dec 23–30, some days". Pure.
 */
function promoWhen(promo, fromKey, toKey) {
  const all = (!promo.from || promo.from <= fromKey) && (!promo.until || promo.until >= toKey);
  const d = promo.days;
  if (all) {
    if (d.length === 7) return 'every day';
    if (d.length === 1) return PROMO_PLURAL_DAYS[d[0]];
    // consecutive days of the week, perhaps across the weekend (Thu, Fri, Sat, Sun)
    const order = d.slice().sort((a, b) => ((a - d[0] + 7) % 7) - ((b - d[0] + 7) % 7));
    const start = order.find(x => d.indexOf((x + 6) % 7) === -1);
    if (start !== undefined) {
      const run = [];
      for (let x = start; d.indexOf(x) !== -1 && run.length < 7; x = (x + 1) % 7) run.push(x);
      if (run.length === d.length && run.length > 2) return PROMO_DAY_NAMES[run[0]] + '–' + PROMO_DAY_NAMES[run[run.length - 1]];
    }
    return d.map(x => PROMO_DAY_NAMES[x]).join(', ');
  }
  const first = promo.from && promo.from > fromKey ? promo.from : fromKey, last = promo.until && promo.until < toKey ? promo.until : toKey;
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  const range = first === last ? promoShortDay(first) : promoShortDay(first) + '–' + (sameMonth ? Number(last.slice(8, 10)) : promoShortDay(last));
  return range + (d.length === 7 ? '' : ', ' + d.map(x => PROMO_DAY_NAMES[x]).join(', '));
}

/** The promotions of your cards running some day between `fromKey` and `toKey` → [{card, promo, when, first}], by the
 *  day each starts (in the window), then the best. */
function periodPromotions(promotions, fromKey, toKey, cards) {
  const days = [];
  for (let d = new Date(Number(fromKey.slice(0, 4)), Number(fromKey.slice(5, 7)) - 1, Number(fromKey.slice(8, 10)), 12); rewardsDayKey(d) <= toKey;
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12)) days.push(rewardsDayKey(d));
  const seen = {};
  days.forEach(k => activePromotions(promotions, k, cards).forEach(p => {
    const id = (p.id || p.row) + '|' + p.bank;
    if (!seen[id]) seen[id] = { promo: p, first: k };
  }));
  return Object.keys(seen).map(id => seen[id]).map(x => ({ card: x.promo.bank + (x.promo.cardOf && x.promo.cardOf.name ? ' ' + x.promo.cardOf.name : ''),
    promo: x.promo, first: x.first, when: promoWhen(x.promo, fromKey, toKey) }))
    .sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : b.promo.rate - a.promo.rate));
}

/**
 * The banks that published a month you haven't been told about → [{bank, month}], this month or later. `seen`: the
 * month last announced per bank. With nothing seen yet (the first time), nothing: what is already there isn't news. Pure.
 */
function newlyPublished(banks, seen, todayKey) {
  if (!seen || !Object.keys(seen).length) return [];
  return Object.keys(banks || {}).filter(b => banks[b].published >= todayKey.slice(0, 7) && banks[b].published > (seen[b] || ''))
    .map(b => ({ bank: b, month: banks[b].published }));
}
function readPublishedSeen() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(PUBLISHED_SEEN_PROPERTY) || '{}') || {}; } catch (error) { return {}; }
}
function rememberPublished(banks) {
  try {
    const seen = readPublishedSeen();
    Object.keys(banks || {}).forEach(b => { if (banks[b].published > (seen[b] || '')) seen[b] = banks[b].published; });
    PropertiesService.getScriptProperties().setProperty(PUBLISHED_SEEN_PROPERTY, JSON.stringify(seen));
  } catch (error) { Logger.log('Promotions: months seen not kept: ' + error); }
}

/** "BANESCO published its January promotions: 5 for your cards." per newly published bank → [{tone, text}]. */
function publicationNotes(published, promotions, cards) {
  return (published || []).map(x => {
    const from = x.month + '-01', count = periodPromotions((promotions || []).filter(p => p.bank === x.bank), from, promoMonthEnd(from), cards).length;
    return { tone: 'info', text: x.bank + ' published its ' + SUMMARY_MONTHS_FULL[Number(x.month.slice(5, 7)) - 1] + ' promotions: ' +
      (count ? count + ' for your cards — they are on the Dashboard.' : 'none for your cards.') };
  });
}

/** v1.1.200: the banks of your cards that the shared list covers, without one promotion in force on that day or later. Pure. */
function banksWithoutPromotions(banks, promotions, dayKey, cards) {
  return Object.keys(banks || {}).filter(b => cards.some(c => c.bank === b) && !promotions.some(p => p.bank === b && p.until >= dayKey));
}
/**
 * v1.1.200: the list is updated by a person who merges a pull request: forgotten, the promotions just stopped appearing. Said from the 6th (the
 * banks publish on the first days of the month), that day and on Mondays, of a bank that has published nothing for this month either → '' or the
 * notice. Pure.
 */
function promotionsGap(banks, promotions, todayKey, cards) {
  const day = Number(todayKey.slice(8, 10)), monday = new Date(Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7)) - 1, day, 12).getDay() === 1;
  if (day < 6 || (day > 6 && !monday)) return '';
  const without = banksWithoutPromotions(banks, promotions, todayKey, cards).filter(b => banks[b].published < todayKey.slice(0, 7));
  const read = without.map(b => banks[b].checked).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort().pop();
  return without.length ? 'No promotions in force in the shared list for ' + without.join(', ') + (read ? ' (last read ' + promoShortDay(read) + ')' : '') +
    '. If the bank has new ones, an update of the list may be waiting to be merged on GitHub.' : '';
}

/* ---------- Dashboard: the promotions of your cards, this month (and the next once published) — v1.1.104, by month v1.1.106 ---------- */
const DASH_PROMOS_NAME = 'DASH_PROMOS';
const DASH_PROMOS_ROWS = 20;

/** The rows of the Dashboard's block → [[card, promotion, %, when, terms]] from today to the end of this month, or of the
 *  next one when some bank has published it; a single row saying none, otherwise. Pure. */
function dashboardPromotionRows(promotions, todayKey, cards, banks) {
  const next = promoMonthEnd(rewardsDayKey(new Date(Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7)), 1, 12)));
  const until = Object.keys(banks || {}).some(b => banks[b].published >= next.slice(0, 7)) ? next : promoMonthEnd(todayKey);
  const found = periodPromotions(promotions, todayKey, until, cards);
  if (!found.length) return [['No promotion of your cards this month', '', '', '', '']];
  // v1.1.135: grouped like the email — by card (in the order they first come), rate (highest first), then the first
  // day of the week; the card and the rate only on the first row of their group
  const cardOrder = found.map(w => w.card).filter((c, i, a) => a.indexOf(c) === i);
  const firstDay = p => Math.min.apply(null, (p.days && p.days.length ? p.days : [1]).map(d => (d + 6) % 7));
  // v1.1.137: within a rate, the first date it runs (Dec 14 before Dec 18), then the weekday
  const sorted = found.slice().sort((a, b) => cardOrder.indexOf(a.card) - cardOrder.indexOf(b.card) || b.promo.rate - a.promo.rate ||
    (a.first < b.first ? -1 : a.first > b.first ? 1 : 0) || firstDay(a.promo) - firstDay(b.promo));
  // v1.1.137: more than the block holds — the last row says how many more, and where they are (they were dropped silently)
  const more = sorted.length > DASH_PROMOS_ROWS ? sorted.length - (DASH_PROMOS_ROWS - 1) : 0;
  const list = more ? sorted.slice(0, DASH_PROMOS_ROWS - 1) : sorted;
  return list.map((w, i) => [i && list[i - 1].card === w.card ? '' : w.card, w.promo.title || w.promo.merchants.concat(w.promo.categories).join(', '),
    i && list[i - 1].card === w.card && list[i - 1].promo.rate === w.promo.rate ? '' : w.promo.rate,
    promoWhen(w.promo, w.first.slice(0, 7) === todayKey.slice(0, 7) ? todayKey : w.first.slice(0, 7) + '-01', promoMonthEnd(w.first)),
    [w.promo.min ? 'min ' + summaryMoney(w.promo.min) + (w.promo.minPer === 'purchase' ? ' a purchase' : '') : '',
      w.promo.cap ? 'cap ' + summaryMoney(w.promo.cap) : ''].filter(Boolean).join(' · ')])
    .concat(more ? [['', '… ' + more + ' more — every one in 🏷️ Promotions', '', '', '']] : []);   // v1.1.187: not "+3 more", which Sheets takes for a formula
}

/** Writes the block's rows (the daily run and the Dashboard build). Nothing when the Dashboard has no block yet. */
function refreshDashboardPromotions(promotions, banks) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const range = ss.getRangeByName(DASH_PROMOS_NAME);
  if (!range) return 0;
  const config = getConfig();
  const cards = config && Array.isArray(config.cards) ? resolveCards(config.cards).map(c => ({ bank: c.bank, rate: c.cashback, name: c.name })) : [];
  const shared = promotions ? { banks: banks || {} } : fetchSharedList();
  const rows = dashboardPromotionRows(promotions || readPromotions(ss).promotions.concat(shared.promotions), rewardsDayKey(new Date()), cards, shared.banks);
  const sheet = range.getSheet(), first = range.getRow(), c0 = range.getColumn();
  // FHD: B card · C:F promotion · G % · H:J when · K:O terms — each value in the first cell of its merge.
  // v1.1.138: 2K / 4K, five columns side by side (the block is five wide)
  const wide = range.getNumColumns() === 5;
  const cols = wide ? [c0, c0 + 1, c0 + 2, c0 + 3, c0 + 4] : [2, 3, 7, 8, 11];
  cols.forEach((col, i) => {
    sheet.getRange(first, col, DASH_PROMOS_ROWS, 1).clearContent();
    sheet.getRange(first, col, rows.length, 1).setValues(rows.map(r => [cellText(r[i])]));
  });
  sheet.getRange(first, cols[2], DASH_PROMOS_ROWS, 1).setNumberFormat('0%');
  if (wide) {
    // its rows are "Which card for what"'s too: they can't be hidden — the empty ones are left white
    sheet.getRange(first, c0, DASH_PROMOS_ROWS, 5).setBackgrounds(Array.from({ length: DASH_PROMOS_ROWS }, (_, i) =>
      new Array(5).fill(i < rows.length && i % 2 ? DASH_THEME.stripe : '#FFFFFF')));
    return rows.length;
  }
  // v1.1.137 (reported: empty striped rows under the list): the rows without a promotion are hidden, shown again when needed
  sheet.showRows(first, DASH_PROMOS_ROWS);
  if (rows.length < DASH_PROMOS_ROWS) sheet.hideRows(first + rows.length, DASH_PROMOS_ROWS - rows.length);
  return rows.length;
}

/* ---------- Dashboard: "Which card for what", from the programs (v1.1.105) ---------- */

/** What a program pays for a kind of spending → { text, rate, min } (rate 0 and text "—" when nothing). */
function programCell(program, kind) {
  const rule = program.rules.find(r => r.kind === kind), all = program.rules.find(r => (r.categories || []).indexOf('*') !== -1);
  if (rule && rule.excluded) return { text: '— (excluded)', rate: 0 };
  const r = rule || all;   // a rule for everything pays where no other one does
  if (!r) return { text: program.rest || '—', rate: 0, rest: !!program.rest };
  if (r.text) return { text: r.text, rate: r.rate, min: r.min || 0 };
  return { text: summaryPct(r.rate) + (r.min ? ' if ≥ ' + (r.minText || summaryMoney(r.min)) + (r.minNote || '') : '') +
    (r.cap ? ' · cap ' + summaryMoney(r.cap) + (r.capNote || '') : ''), rate: r.rate, min: r.min || 0, minText: r.minText };
}

/**
 * "Which card for what" for your cards → { columns: [{label, bank}], rows: [{kind, mcc, category, cells: [text], best}],
 * notes }. One column per card of yours whose program is known (up to CARD_MATRIX_MAX_CARDS; the default three with no
 * card set up), a row per kind of spending some program pays, "Everything else" last. The pick: the highest rate; a
 * minimum per month says so, with the best card without one as the fallback. Pure.
 */
function cardMatrix(config) {
  const cards = config && Array.isArray(config.cards) ? config.cards.filter(c => c && c.product && c.product !== 'none') : [];
  // an "Other card…" with a cashback typed in the Setup Wizard: that rate on everything
  const other = c => ({ header: c.bank + ' ' + (c.name || 'card'), rules: [{ kind: 'Everything else', categories: ['*'], rate: Number(c.cashback) / 100 }] });
  const programs = cards.length ? cards.map(c => c.product === 'other' ? (Number(c.cashback) > 0 ? { p: 'other', program: other(c), bank: c.bank, name: c.name } : null)
      : CARD_PROGRAMS[c.product] ? { p: c.product, program: CARD_PROGRAMS[c.product], bank: CARD_PRODUCTS[c.product].bank, name: CARD_PRODUCTS[c.product].name } : null)
      .filter(Boolean).filter((x, i, all) => x.p === 'other' || all.findIndex(y => y.p === x.p) === i)
    : CARD_MATRIX_DEFAULT.map(p => ({ p: p, program: CARD_PROGRAMS[p], bank: CARD_PRODUCTS[p].bank, name: CARD_PRODUCTS[p].name }));
  const known = programs.slice(0, CARD_MATRIX_MAX_CARDS);
  const columns = known.map(x => ({ program: x.program, bank: x.bank,
    // two cards of one bank are named by the card
    label: known.filter(y => y.bank === x.bank).length > 1 ? x.bank + ' ' + x.name : x.bank }));
  const rows = SPENDING_KINDS.filter(k => k[0] === 'Everything else' || columns.some(c => c.program.rules.some(r => r.kind === k[0])))
    .map(([kind, mcc, category]) => {
      const cells = columns.map(c => programCell(c.program, kind));
      const paying = cells.map((x, i) => ({ x: x, c: columns[i] })).filter(o => o.x.rate > 0);
      let best;
      if (paying.length) {
        const top = paying.slice().sort((a, b) => b.x.rate - a.x.rate || (a.x.min || 0) - (b.x.min || 0))[0];
        const fallback = paying.filter(o => o !== top && !o.x.min).sort((a, b) => b.x.rate - a.x.rate)[0];
        const minText = top.x.minText || summaryMoney(top.x.min);
        best = !top.x.min ? top.c.label : fallback ? top.c.label + ' once the month reaches ' + minText + '; otherwise ' + fallback.c.label
          : top.c.label + ' (pays nothing below ' + minText + ')';
      } else {
        const rest = cells.map((x, i) => ({ x: x, c: columns[i] })).find(o => o.x.rest && columns[cells.indexOf(o.x)].program.restPick !== false);
        best = rest ? rest.c.label + ' (' + rest.x.text + ' — value not in the terms shared)' : '—';
      }
      return { kind: kind, mcc: mcc, category: category, cells: cells.map(x => x.text), best: best };
    });
  const cardsWithout = cards.filter(c => !CARD_PROGRAMS[c.product] && !(c.product === 'other' && Number(c.cashback) > 0))
    .map(c => (CARD_PRODUCTS[c.product] ? CARD_PRODUCTS[c.product].bank + ' ' + CARD_PRODUCTS[c.product].name : c.bank + ' ' + (c.name || 'card')));
  const notes = [].concat.apply([], columns.map(c => c.program.notes || []))
    .concat(programs.length > known.length ? ['Only ' + CARD_MATRIX_MAX_CARDS + ' cards fit here; the summaries count all of them.'] : [])
    .concat(cardsWithout.length ? [cardsWithout.join(', ') + ': no program in the tracker (no base cashback, or one not known) — ' +
      'its promotions are in the block below.'] : [])
    .concat([CARD_MATRIX_MCC_NOTE]);
  return { columns: columns.map(c => ({ label: c.label, header: c.program.header, bank: c.bank, promotionsOnly: c.program.restPick === false })), rows: rows, notes: notes };
}

/* ---------- Dashboard: "Your cards" — v1.1.109 ---------- */
const DASH_CARDSUM_NAME = 'DASH_CARDSUM';
const DASH_CARDSUM_ROWS = 6;

/**
 * One row per card you set up → [[card and its days, what it needs now]]: a payment due (the statement's amount, or the
 * day), how far this month is from a minimum or a cap, or its best promotion running today. Pure.
 * v1.1.146 (requested: three cards said only "—"): with nothing of that, what the card earned this month — its cashback
 * (as the summaries count it), or about how many miles at `usdRate` (a miles program). Only for one card of its bank.
 */
function dashboardCardSummary(cards, rows, dues, payments, promotions, todayKey, usdRate) {
  if (!(cards || []).length) return [['No card set up', '', 'Add your cards in 📊 Tracker › Setup Wizard.', '', '']];
  const seen = {};
  return cards.filter(c => (seen[c.bank + '|' + c.name] ? false : (seen[c.bank + '|' + c.name] = true))).slice(0, DASH_CARDSUM_ROWS).map(c => {
    const days = [c.closeDay ? 'closes ' + c.closeDay : '', c.dueDay ? 'due ' + c.dueDay : ''].filter(Boolean).join(' · ');
    const due = dueNotices([c], dues, payments, todayKey)[0];
    const progress = cycleProgress(rows, [c], todayKey)[0];
    const promo = activePromotions(promotions || [], todayKey, [c])[0];
    const now = due ? '⚠ ' + due.text.replace(/^\S+ card payment /, 'Payment ') : progress ? progress.text.replace(/^.*? · /, '')
      : promo ? 'Today: ' + summaryPct(promo.rate) + ' back · ' + describePromotion(promo) : cardMonthEarned(c, cards, rows, promotions, todayKey, usdRate) || '—';
    // v1.1.116: [name, its days, what it needs now, the month's progress toward a minimum (0–1) or '']; v1.1.127: the
    // progress as a short line, and the whole sentence (the cell's note) last
    const line = !due && progress && progress.short ? progress.short : now;
    return [c.bank + (c.name ? ' ' + c.name : ''), days, line, !due && progress && progress.share >= 0 ? Math.min(1, progress.share) : '', now];
  });
}

/** v1.1.146: "RD$… back this month" or "≈ … miles this month" for a card, from its bank's purchases; '' when nothing. */
function cardMonthEarned(card, cards, rows, promotions, todayKey, usdRate) {
  if ((cards || []).filter(c => c.bank === card.bank).length > 1) return '';   // which card was used isn't saved
  const month = todayKey.slice(0, 7);
  const mine = (rows || []).filter(r => r.bank === card.bank && r.type === 'Transaction' && !isCashWithdrawal(r) && r.day.slice(0, 7) === month && r.day <= todayKey);
  if (!mine.length) return '';
  const program = card.product ? CARD_PROGRAMS[card.product] : null;
  if (program && program.milesPerUsd) {
    const miles = usdRate > 0 ? Math.round(mine.reduce((a, r) => a + r.amount, 0) / usdRate * program.milesPerUsd) : 0;
    return miles > 0 ? '≈ ' + miles.toLocaleString('en-US') + ' miles this month' : '';
  }
  const earned = missedCashback(mine, [card], promotions || []).earned;
  return earned >= 1 ? summaryMoney(earned) + ' back this month' : '';
}

/**
 * The rows of Transactions between two days, as the cards' rules read them (amounts in DOP). v1.1.189: without the row that was
 * split, whose parts are here too: a rule or a promotion by merchant counted the purchase twice. Pure.
 */
function cardRows(values, rates, from, to) {
  const toDop = (amount, cur) => (Number(amount) || 0) * ({ USD: rates.USD, EUR: rates.EUR, COP: rates.COP }[cur] || 1);
  const splits = splitIndex(values), rows = [];
  values.forEach(r => {
    if (!r[TX_COL.DATE]) return;
    const key = normalizeDateForCompare(r[TX_COL.DATE]), category = canonicalCategory(r[TX_COL.CATEGORY]);
    if (key < from || key > to || category === SPLIT_CATEGORY) return;
    rows.push({ day: key, bank: String(r[TX_COL.BANK] || ''), merchant: String(r[TX_COL.MERCHANT] || ''), category: category,
      amount: toDop(r[TX_COL.AMOUNT], r[TX_COL.CURRENCY]), type: r[TX_COL.TYPE] || 'Transaction', whole: toDop(splits.of(r).whole, r[TX_COL.CURRENCY]) });
  });
  return rows;
}

/** Writes "Your cards" (the Dashboard build and every daily run). Nothing when the Dashboard has no block yet. */
function refreshDashboardCards() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const range = ss.getRangeByName(DASH_CARDSUM_NAME);
  if (!range) return 0;
  const cards = readDashboardCards(ss);
  const rates = readDashboardRates(ss);
  const tx = ss.getSheetByName(TRANSACTIONS_SHEET);
  const todayKey = rewardsDayKey(new Date());
  const from = rewardsDayKey(new Date(Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7)) - 1, Number(todayKey.slice(8, 10)) - 62, 12));
  const rows = cardRows(tx && tx.getLastRow() > 1 ? tx.getRange(2, 1, tx.getLastRow() - 1, TX_NUM_COLS).getValues() : [], rates, from, todayKey);
  const payments = rows.filter(r => r.type === 'Card Payment').map(r => ({ day: r.day, bank: r.bank, amount: Math.abs(r.amount) }));
  let promotions = [];
  try { promotions = allPromotions(ss); } catch (error) { promotions = []; }
  const out = dashboardCardSummary(cards, rows, readCardDues(), payments, promotions, todayKey, rates.USD);
  const sheet = range.getSheet(), first = range.getRow(), col = range.getColumn(), slots = range.getNumRows();
  // v1.1.116: two rows a card — its name and days; what it needs now and the month's progress (each value in the first
  // cell of its merge)
  [col, col + 2].forEach(c => sheet.getRange(first, c, slots, 1).clearContent().setNote(''));
  out.slice(0, Math.floor(slots / 2)).forEach((r, k) => {
    const row = first + 2 * k;
    sheet.getRange(row, col).setValue(r[0]);
    sheet.getRange(row, col + 2).setValue(r[1]);
    // v1.1.111: the whole text in the note; v1.1.127: whenever the line is shorter than it
    sheet.getRange(row + 1, col).setValue(r[2]).setNote(String(r[2]).length > 55 || (r[4] && r[4] !== r[2]) ? (r[4] || r[2]) : '');
    if (r[3] !== '') sheet.getRange(row + 1, col + 2).setFormula('=SPARKLINE({' + (+r[3]).toFixed(3) + ',' + (1 - r[3]).toFixed(3) +
      '},{"charttype","bar";"max",1;"color1","#4472C4";"color2","#DCE3EE"})');
  });
  return out.length;
}
