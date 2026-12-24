/**
 * PROMOTIONS — v1.1.101
 *
 * The banks' temporary offers (a % back at a merchant or in a category, some days of the week, until a date) from two
 * places: the shared list in the repository (data/promotions.json, PROMOTIONS_URL: BANESCO, BDI and LAFISE, read from the
 * banks' sites by a scheduled task and reviewed in a pull request before it counts — v1.1.102), and the "Promotions"
 * sheet, one row each, typed by hand. Each bank's page is read outside Apps Script: in December 2026 BANESCO's page has
 * its promotions as text, LAFISE publishes a JSON file, BDI's are a picture; Popular's and BHD's refuse automated requests.
 *
 * The daily summary reads the sheet: the promotions of your banks running today, and, for yesterday's purchases, a
 * promotion of another of your cards that would have given more back. Only your configured banks and cards count, and
 * a promotion out of its dates is left out by itself.
 */
const PROMOTIONS_SHEET = 'Promotions';
const PROMOTIONS_HEADERS = ['Bank', 'Card (empty = any)', 'Category', 'Merchant keyword', '% back', 'Days (empty = every day)',
  'From', 'Until', 'Cap (RD$)', 'Notes / link'];
const PROMO_COL = { BANK: 0, CARD: 1, CATEGORY: 2, MERCHANT: 3, RATE: 4, DAYS: 5, FROM: 6, UNTIL: 7, CAP: 8, NOTES: 9 };
const PROMO_SUMMARY_MAX = 8;
const PROMOTIONS_URL = 'https://raw.githubusercontent.com/joaquinganan/agentic-fin-tracker/main/data/promotions.json';

// days by their first letters, Spanish or English: "Lunes", "mar", "Fri", "sáb"
const PROMO_DAY_WORDS = [['DOM', 'SUN'], ['LUN', 'MON'], ['MAR', 'TUE'], ['MIE', 'WED'], ['JUE', 'THU'], ['VIE', 'FRI'], ['SAB', 'SAT']];
function promoDayNumber(word) {
  const w = String(word || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().slice(0, 3);
  return PROMO_DAY_WORDS.findIndex(pair => pair.indexOf(w) !== -1);
}

/** "Mon", "martes y jueves", "Fri-Sun", "viernes a domingo" → the days (0 = Sunday), all seven when empty; null if not read. Pure. */
function parsePromoDays(text) {
  const t = String(text || '').trim();
  if (!t) return [0, 1, 2, 3, 4, 5, 6];
  const days = [];
  const parts = t.split(/\s*(?:,|;|\/|\by\b|\band\b|&)\s*/i).filter(Boolean);
  for (const part of parts) {
    const range = part.split(/\s*(?:-|–|\ba\b|\bal\b|\bto\b)\s*/i).filter(Boolean);
    const ends = range.map(promoDayNumber);
    if (!ends.length || ends.length > 2 || ends.some(d => d === -1)) return null;
    for (let d = ends[0]; ; d = (d + 1) % 7) { if (days.indexOf(d) === -1) days.push(d); if (d === ends[ends.length - 1]) break; }
  }
  return days.sort();
}

/** A date cell (a Date, or "yyyy-mm-dd") → "yyyy-mm-dd", '' when empty, null when it isn't a date. Pure. */
function promoDay(value) {
  if (value === '' || value === null || value === undefined) return '';
  if (Object.prototype.toString.call(value) === '[object Date]') return isNaN(value) ? null : normalizeDateForCompare(value);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  return m ? m[0] : null;
}

/**
 * The sheet's values (with its header row) → { promotions, problems }. A row needs a bank, a % (15 or 0.15) and a
 * category or a merchant keyword; days and dates must be readable. A row that isn't is named in `problems`. Pure.
 */
function parsePromotionRows(values) {
  const out = { promotions: [], problems: [] };
  (values || []).slice(1).forEach((r, i) => {
    const row = i + 2, bank = String(r[PROMO_COL.BANK] || '').trim().toUpperCase();
    if (!r.some(c => String(c === null || c === undefined ? '' : c).trim())) return;
    let rate = Number(String(r[PROMO_COL.RATE]).replace('%', '').trim());
    if (rate >= 1) rate /= 100;
    const category = String(r[PROMO_COL.CATEGORY] || '').trim(), merchant = String(r[PROMO_COL.MERCHANT] || '').trim();
    const days = parsePromoDays(r[PROMO_COL.DAYS]), from = promoDay(r[PROMO_COL.FROM]), until = promoDay(r[PROMO_COL.UNTIL]);
    const problem = BANK_ORDER.indexOf(bank) === -1 ? 'the bank is not one of ' + BANK_ORDER.join(', ') :
      !(rate > 0 && rate < 1) ? 'the % back is not a number between 0 and 100' :
      !category && !merchant ? 'it needs a category or a merchant keyword' :
      category && !DEFAULT_CATEGORIES[category] ? '"' + category + '" is not a category' :
      days === null ? 'the days are not read (write them as "Mon", "martes", "Fri-Sun"…)' :
      from === null || until === null ? 'a date is not yyyy-mm-dd' : '';
    if (problem) { out.problems.push('row ' + row + ': ' + problem); return; }
    out.promotions.push({ row: row, bank: bank, cards: String(r[PROMO_COL.CARD] || '').split(/\s*,\s*/).filter(Boolean),
      categories: category ? [category] : [], merchants: merchant ? [merchant] : [], title: merchant || category,
      rate: rate, days: days, from: from, until: until, cap: Number(r[PROMO_COL.CAP]) > 0 ? Number(r[PROMO_COL.CAP]) : null,
      min: null, minPer: null, notes: String(r[PROMO_COL.NOTES] || '').trim() });
  });
  return out;
}

/**
 * v1.1.102: the shared list (data/promotions.json, version 1) → { promotions, problems }, the same promotions as the
 * sheet's. Each needs an id, one of the banks, a rate between 0 and 1, a category or merchant, and its dates. Pure.
 * v1.1.190 (reported: a courier paid with BDI on a Wednesday, its 15% day, and the tip was LAFISE's 10%): the promotion went by names of
 * couriers, and this one's isn't among them. `alsoCategories`: categories younger than some version in use, which would drop the whole
 * promotion if it found them in `categories`. From this version on, a category it doesn't know is only left out.
 */
function parsePromotionJson(text) {
  const out = { promotions: [], problems: [], banks: {} };
  let data;
  try { data = JSON.parse(text); } catch (error) { out.problems.push('the shared list is not valid JSON'); return out; }
  if (!data || data.version !== 1 || !Array.isArray(data.promotions)) { out.problems.push('the shared list is not version 1'); return out; }
  // v1.1.106: per bank, the last month whose promotions it published ("yyyy-mm") and when its site was last checked
  out.banks = {};
  Object.keys(data.banks || {}).forEach(b => {
    const x = data.banks[b] || {};
    if (BANK_ORDER.indexOf(b) !== -1 && /^\d{4}-\d{2}$/.test(String(x.published || ''))) out.banks[b] = { published: x.published, checked: String(x.checked || '') };
  });
  const day = v => (v === null || v === undefined ? '' : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : null);
  const list = v => (Array.isArray(v) ? v.map(x => String(x).trim()).filter(Boolean) : null);
  data.promotions.forEach((p, i) => {
    const id = String(p && p.id || '#' + (i + 1)), cards = list(p.cards), named = list(p.categories), merchants = list(p.merchants);
    const categories = named && named.concat(list(p.alsoCategories) || []).filter((c, k, all) => DEFAULT_CATEGORIES[c] && all.indexOf(c) === k);
    const unknown = (named || []).filter(c => !DEFAULT_CATEGORIES[c]);
    const days = Array.isArray(p.days) && p.days.length ? p.days.map(Number) : [0, 1, 2, 3, 4, 5, 6];
    const from = day(p.from), until = day(p.until);
    const problem = BANK_ORDER.indexOf(String(p.bank)) === -1 ? 'unknown bank' : !(p.rate > 0 && p.rate < 1) ? 'rate is not between 0 and 1' :
      !cards || !categories || !merchants ? 'cards, categories and merchants must be lists' :
      !categories.length && !merchants.length ? (unknown.length ? 'unknown category' : 'no category or merchant') : days.some(d => !(d >= 0 && d <= 6)) ? 'days are not 0-6' :
      from === null || until === null || !until ? 'dates are not yyyy-mm-dd (until is required)' : '';
    if (problem) { out.problems.push(id + ': ' + problem); return; }
    if (unknown.length) out.problems.push(id + ': read without ' + unknown.join(', ') + ' (unknown category)');
    out.promotions.push({ id: id, bank: p.bank, title: String(p.title || ''), cards: cards, categories: categories, merchants: merchants,
      rate: Number(p.rate), days: days, from: from, until: until, min: Number(p.min) > 0 ? Number(p.min) : null,
      minPer: p.minPer === 'purchase' ? 'purchase' : p.minPer ? 'period' : null, cap: Number(p.cap) > 0 ? Number(p.cap) : null,
      notes: String(p.notes || ''), source: String(p.source || '') });
  });
  return out;
}

const promoCardKey = name => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * The card of yours a promotion is for ({bank, name}), or null when you don't have it. No cards listed: any of the bank's.
 * A listed name matches a card whose name contains it ("Clásica" → "Visa Clásica"): BANESCO's promotions name
 * Clásica, Gold, Platinum and Black, so its Super Cashback, which they exclude, gets none.
 */
function promoCard(promo, cards) {
  const mine = (cards || []).filter(c => String(c.bank || '').toUpperCase() === promo.bank);
  if (!(promo.cards || []).length) return mine[0] || null;
  return mine.find(c => promo.cards.some(n => promoCardKey(n) && promoCardKey(c.name).indexOf(promoCardKey(n)) !== -1)) || null;
}

/** The promotions running on a day ("yyyy-mm-dd") for your cards, best first. Pure. */
function activePromotions(promotions, dayKey, cards) {
  const weekday = new Date(Number(dayKey.slice(0, 4)), Number(dayKey.slice(5, 7)) - 1, Number(dayKey.slice(8, 10)), 12).getDay();
  return (promotions || []).filter(p => (!p.from || p.from <= dayKey) && (!p.until || dayKey <= p.until) && p.days.indexOf(weekday) !== -1)
    .map(p => Object.assign({}, p, { cardOf: promoCard(p, cards) })).filter(p => p.cardOf).sort((a, b) => b.rate - a.rate);
}

/** Whether a promotion covers a purchase: its merchant keyword in the merchant, or its category. */
function promoCovers(promo, item) {
  if (isCashWithdrawal(item)) return false;   // v1.1.169
  const text = normalizeKeyword(item.merchant);
  return promo.merchants.some(m => keywordMatches(text, m)) || promo.categories.indexOf(item.category) !== -1;
}

/** Whether a promotion pays for a purchase: it covers it, and its minimum per purchase is reached (the whole of a split one, v1.1.189). */
function promoPays(promo, item) {
  return promoCovers(promo, item) && !(promo.minPer === 'purchase' && wholePurchase(item) < promo.min);
}

const PROMO_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "yyyy-mm-dd" → "Dec 12". */
function promoShortDay(key) { return PROMO_MONTHS[Number(key.slice(5, 7)) - 1] + ' ' + Number(key.slice(8, 10)); }

/** "Groceries · until Dec 31 · min RD$500 a purchase · cap RD$1,000" — what a promotion covers and its terms. The days of
 *  the week are left out (v1.1.103): the summary lists the ones running today. */
function describePromotion(p) {
  return [p.title || p.merchants.concat(p.categories).join(', '), p.until ? 'until ' + promoShortDay(p.until) : '', p.min ? 'min ' + summaryMoney(p.min) + (p.minPer === 'purchase' ? ' a purchase' : '') : '',
    p.cap ? 'cap ' + summaryMoney(p.cap) : ''].filter(Boolean).join(' · ');
}

/**
 * For the daily summary → { today: [{card, items: [text…]}], tips: [{text}] }: the promotions of your cards running today,
 * one group per card (v1.1.103; the best promotion first, and the card with the best one first), and for each of
 * yesterday's purchases, a promotion of yesterday that gives more than the card used did (its own promotions included). Pure.
 */
function promotionSummary(promotions, todayKey, dayKey, items, cards) {
  const card = p => p.bank + (p.cardOf && p.cardOf.name ? ' ' + p.cardOf.name : '');
  const today = [];
  activePromotions(promotions, todayKey, cards).slice(0, PROMO_SUMMARY_MAX).forEach(p => {
    let group = today.find(g => g.card === card(p));
    if (!group) today.push(group = { card: card(p), items: [], promos: [] });
    group.items.push(summaryPct(p.rate) + ' back · ' + describePromotion(p));
    group.promos.push(p);   // v1.1.135: for the grouped email
  });
  const yesterday = activePromotions(promotions, dayKey, cards), tips = [], seen = {};
  (items || []).forEach(it => {
    if (it.type !== 'Transaction' || !(it.amount > 0) || seen[it.merchant]) return;
    const used = Math.max.apply(null, [0].concat((cards || []).filter(c => c.bank === it.bank).map(c => c.rate || 0))
      .concat(yesterday.filter(p => p.bank === it.bank && promoPays(p, it)).map(p => p.rate)));   // v1.1.190: promoPays
    // a minimum per purchase that this one doesn't reach: no promotion (one for the whole period may still be reached)
    const best = yesterday.find(p => p.rate > used && promoPays(p, it));
    if (!best) return;
    seen[it.merchant] = true;
    const back = Math.min(it.amount * best.rate, best.cap || Infinity);
    tips.push({ text: it.merchant + ' (' + summaryMoney(it.amount) + ' on ' + it.bank + '): a promotion gave ' + summaryPct(best.rate) +
      ' back with your ' + card(best) + ' that day — about ' + summaryMoney(back) + '.' });
  });
  return { today: today, tips: tips };
}

/** The sheet's promotions ({ promotions, problems }), or none when there is no sheet. */
function readPromotions(ss) {
  const sheet = ss.getSheetByName(PROMOTIONS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return { promotions: [], problems: [] };
  return parsePromotionRows(sheet.getDataRange().getValues());
}

/** v1.1.102: the shared list, fetched (one request); an empty list when it can't be read — the summary goes on without it. */
function fetchSharedPromotions() {
  return fetchSharedList().promotions;
}

/** v1.1.106: the shared list → { promotions, banks } (banks: the month each bank last published), fetched once per
 *  execution — the daily summary reads it for today's promotions and for a month newly published. */
let sharedListCache = null;
function fetchSharedList() {
  if (sharedListCache) return sharedListCache;
  const none = { promotions: [], banks: {} };
  try {
    const response = UrlFetchApp.fetch(PROMOTIONS_URL, { muteHttpExceptions: true });
    if (response.getResponseCode() !== 200) { Logger.log('Promotions: the shared list answered ' + response.getResponseCode()); return none; }
    const parsed = parsePromotionJson(response.getContentText());
    if (parsed.problems.length) Logger.log('Promotions: ' + parsed.problems.length + ' problem(s) in the shared list: ' + parsed.problems.slice(0, 5).join('; '));
    sharedListCache = { promotions: parsed.promotions, banks: parsed.banks };
    return sharedListCache;
  } catch (error) {
    Logger.log('Promotions: the shared list could not be fetched (' + String(error).replace(/https?:\S+/g, '') + ')');
    return none;
  }
}

/** Both sources: the sheet's rows and the shared list. */
function allPromotions(ss) {
  return readPromotions(ss).promotions.concat(fetchSharedPromotions());
}

/** 📊 Tracker › 🏷️ Promotions: opens the sheet, made with its header, lists and formats the first time. */
function openPromotions() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(PROMOTIONS_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(PROMOTIONS_SHEET);
    const width = PROMOTIONS_HEADERS.length;
    sheet.getRange(1, 1, 1, width).setValues([PROMOTIONS_HEADERS]).setFontWeight('bold').setBackground('#1F3864').setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
    const rows = 200, list = (col, values) => sheet.getRange(2, col, rows, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(values, true).setAllowInvalid(false).build());
    list(PROMO_COL.BANK + 1, BANK_ORDER);
    list(PROMO_COL.CATEGORY + 1, Object.keys(DEFAULT_CATEGORIES).filter(isSpendingCategory));
    sheet.getRange(2, PROMO_COL.FROM + 1, rows, 2).setNumberFormat('yyyy-mm-dd');
    sheet.getRange(2, PROMO_COL.RATE + 1, rows, 1).setNumberFormat('0"%"');
    [110, 150, 170, 170, 70, 170, 95, 95, 90, 360].forEach((w, i) => sheet.setColumnWidth(i + 1, w));
    sheet.getRange(1, 1).setNote('One promotion per row: a % back at a merchant (its name as the bank writes it) or in a category, ' +
      'on some days, between two dates. Only your banks and cards (Setup Wizard) count. The daily summary lists the ones running ' +
      'today and says when a purchase would have earned more with another of your cards.');
    ensureSheetOrder();
  }
  ss.setActiveSheet(sheet);
  const problems = parsePromotionRows(sheet.getDataRange().getValues()).problems;
  if (problems.length) safeAlert('🏷️ Some promotions are not read:\n\n' + problems.slice(0, 10).join('\n'));
  return sheet;
}
