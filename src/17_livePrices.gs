/**
 * LIVE PRICES — v1.1.196
 *
 * Reported: Holdings' prices stood still. Read three times in ten minutes with the market open, not one of them had moved, and all of
 * them said "✓ live". Sheets doesn't ask Google for a price again by itself while nothing changes. And a refresh brought prices five
 * minutes old, when a formula in a new sheet gets them seconds to three minutes old. Crypto only moved with a run.
 *
 * So every LIVE_PRICES_MINUTES a trigger writes the crypto from Coinbase and asks for the stocks and ETFs again, each time with other
 * capitals ("nVDA", "Price"), another formula for Sheets. That alone brings no newer price: in the real sheet, Google repeated its answer
 * for over 10 minutes, and the prices ran up to some 20 behind. The formulas stay in Holdings: without the trigger all works as before. Next to each price, the time of its last trade in place of "✓ live", which said nothing of its age.
 */
const LIVE_PRICES_HANDLER = 'updateLivePrices';
const LIVE_PRICES_MINUTES = 5;          // ClockTriggerBuilder.everyMinutes takes 1, 5, 10, 15 or 30
const LIVE_PRICES_PROPERTY = 'LIVE_PRICES';             // { ask: the spelling of the last request, zones: { TICKER: index in QUOTE_ZONES } }
const LIVE_PRICES_BUSY_PROPERTY = 'LIVE_PRICES_BUSY';   // when the turn that holds the run lock started (a run waits for it: withRunLock)
const LIVE_PRICES_BUSY_MS = 6 * 60 * 1000;   // a mark older than this is of a turn that was cut off: no execution lasts longer
const LIVE_PRICES_WAIT_MS = 2 * 60 * 1000;   // how long a run waits for a turn: 4 to 8 s, and one of 26.6 s seen (v1.1.197)
const QUOTE_SPELLINGS = 32;             // 5 letters, capital or not
// "tradetime" comes in the time of its exchange, whatever the sheet's. A US one until its trades turn out to be in the future
const QUOTE_ZONES = ['America/New_York', 'Europe/London', 'Europe/Berlin'];
const QUOTE_HOURS = { from: 3 * 60, to: 16 * 60 + 30 };   // New York time: from the opening in Europe to the closing prices in the US

function readLivePrices() {
  try { return Object.assign({ ask: -1, zones: {} }, JSON.parse(PropertiesService.getScriptProperties().getProperty(LIVE_PRICES_PROPERTY) || '{}')); }
  catch (error) { return { ask: -1, zones: {} }; }
}
function saveLivePrices(state) {
  try { PropertiesService.getScriptProperties().setProperty(LIVE_PRICES_PROPERTY, JSON.stringify(state)); }
  catch (error) { Logger.log('Could not keep the live prices\' state: ' + error); }
}
/** The spelling of the next request → 0 (as always: "NVDA", "price") the first time. */
function nextQuoteAsk() {
  const state = readLivePrices();
  state.ask = (Number(state.ask) + 1) % QUOTE_SPELLINGS || 0;
  saveLivePrices(state);
  return state.ask;
}

/** A formula with its quotes asked in spelling `n`: each of the first letters of the symbol and the attribute turned or not. Pure. */
function respellQuotes(formula, n) {
  const turn = word => word.split('').map((c, i) => (i < 5 && (n >> i) & 1 ? (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()) : c)).join('');
  return String(formula).replace(/GOOGLEFINANCE\("([^"]+)","(price|changepct|tradetime)"/gi, (all, symbol, attribute) =>
    'GOOGLEFINANCE("' + turn(symbol.toUpperCase()) + '","' + turn(attribute.toLowerCase()) + '"');
}

/** What a price formula shows until its quote loads: the figure it shows now, not this morning's. Pure. */
function withFallback(formula, shown) {
  return typeof shown === 'number' && isFinite(shown) ? String(formula).replace(/,(?:""|-?[\d.]+)\)$/, ',' + formulaNumber(shown) + ')') : formula;
}

/** Hours to add to an exchange's time to have the sheet's, on that day (summer time included). */
function quoteShift(zoneIndex, now) {
  const hours = zone => { const m = /^([+-])(\d\d)(\d\d)$/.exec(Utilities.formatDate(now, zone, 'Z')); return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) + Number(m[3]) / 60) : NaN; };
  return hours(Session.getScriptTimeZone()) - hours(QUOTE_ZONES[zoneIndex] || QUOTE_ZONES[0]) || 0;
}

/**
 * The visible source of a price (HC.source): "✓ 10:35", its last trade in the sheet's time, or "✓ Dec 29" when it wasn't today;
 * a crypto's, when it was read from Coinbase. ⚠ and the reason for anything else. `shift`: quoteShift. Pure.
 */
function priceSourceFormula(ticker, rawCell, shift) {
  const when = (day, date, time) => '"✓ "&IF(' + day + '<TODAY(),TEXT(' + date + ',"mmm d"),TEXT(' + time + ',"HH:mm"))';
  const trade = 'GOOGLEFINANCE("' + priceSymbol(ticker) + '","tradetime")' + (shift ? (shift > 0 ? '+' : '-') + Math.abs(shift) + '/24' : '');
  const read = 'DATEVALUE(MID(' + rawCell + ',12,10))';   // "Coinbase · 2026-12-30 10:41"
  const good = isCryptoPair(ticker) ? 'IF(LEFT(' + rawCell + ',8)="Coinbase",IFERROR(' + when(read, read, 'TIMEVALUE(RIGHT(' + rawCell + ',5))') + ',"✓ Coinbase")'
    : 'IF(' + rawCell + '="live",IFERROR(' + when('INT(' + trade + ')', trade, trade) + ',"✓ live")';
  // v1.1.153: "⚠ check symbol" — the whole ran under the next panel
  return '=' + good + ',IF(' + rawCell + '="","","⚠ "&SUBSTITUTE(' + rawCell + ',"last known — ","")))';
}

/** The positions as Holdings shows them now → [{ row, ticker, price, change, source, raw }], in its order; [] without any. */
function holdingPriceRows(sheet) {
  if (!sheet || sheet.getMaxColumns() < HC.returnNum || sheet.getLastRow() < HOLDINGS_POSITIONS_ROW + 2) return [];
  const values = sheet.getRange(HOLDINGS_POSITIONS_ROW, 1, sheet.getLastRow() - HOLDINGS_POSITIONS_ROW + 1, HC.returnNum).getValues();
  if (!/Positions/.test(String(values[0][HC.ticker - 1]))) return [];   // not the sheet this version draws
  const out = [];
  for (let i = 2; i < values.length; i++) {
    const v = values[i], raw = String(v[HC.sourceRaw - 1]);
    if (!raw) break;   // the cash, or the total: the positions ended
    out.push({ row: HOLDINGS_POSITIONS_ROW + i, ticker: String(v[HC.ticker - 1]), price: v[HC.price - 1], change: v[DAY_CHANGE_COL - 1],
      source: String(v[HC.source - 1]), raw: raw });
  }
  return out;
}

/**
 * The zone of each stock, from what the sheet shows: a trade still to come ("✓ 16:01" at 11:01) is of an exchange further east.
 * Changes `zones` → the tickers it changed. Kept: once that market closes, nothing tells the two apart. Pure.
 */
function learnQuoteZones(rows, zones, nowMinutes) {
  return rows.filter(r => {
    const m = r.raw === 'live' && !isCryptoPair(r.ticker) && /^✓ (\d\d):(\d\d)$/.exec(r.source), zone = Number(zones[r.ticker]) || 0;
    if (!m || Number(m[1]) * 60 + Number(m[2]) <= nowMinutes + 10 || zone >= QUOTE_ZONES.length - 1) return false;
    zones[r.ticker] = zone + 1;
    return true;
  }).map(r => r.ticker);
}
function minutesOfDay(now, zone) { const p = Utilities.formatDate(now, zone, 'HH:mm').split(':').map(Number); return p[0] * 60 + p[1]; }

/** After a refresh: the times shown in the future, put right at once (the next turn would do it too). */
function fixQuoteTimes(sheet, now) {
  const state = readLivePrices(), rows = holdingPriceRows(sheet);
  const wrong = learnQuoteZones(rows, state.zones, minutesOfDay(now, Session.getScriptTimeZone()));
  if (!wrong.length) return;
  saveLivePrices(state);
  rows.filter(r => wrong.indexOf(r.ticker) !== -1).forEach(r => sheet.getRange(r.row, HC.source).setFormula(
    respellQuotes(priceSourceFormula(r.ticker, columnLetter(HC.sourceRaw) + r.row, quoteShift(state.zones[r.ticker], now)), state.ask)));
}

/** Whether a stock's price can have changed: a weekday, from the opening in Europe to the close in New York. */
function stocksMayMove(now) {
  const at = minutesOfDay(now, QUOTE_ZONES[0]);
  return !/^(Sat|Sun)/.test(Utilities.formatDate(now, QUOTE_ZONES[0], 'EEE')) && at >= QUOTE_HOURS.from && at <= QUOTE_HOURS.to;
}

/** One turn: Holdings' crypto from Coinbase, and its stocks and ETFs asked again. Everything else there is a formula over them. */
function refreshPrices(now) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOLDINGS_SHEET), rows = holdingPriceRows(sheet);
  if (!rows.length) return;
  const cryptos = rows.filter(r => isCryptoPair(r.ticker)), stocks = rows.filter(r => !isCryptoPair(r.ticker));
  const said = [], fresh = {};
  if (cryptos.length) {
    const tickers = cryptos.map(r => r.ticker), spot = fetchCryptoPrices(tickers), daily = fetchCryptoDaily(tickers, now.getTime());
    const source = 'Coinbase · ' + Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
    cryptos.forEach(r => {
      const price = spot[r.ticker], was = Number(r.price);
      // no answer, or a jump no crypto makes in a few minutes: it stays as it is, with its time (the daily run checks it against the last known)
      if (!(price > 0) || r.raw.indexOf('check') !== -1 || (was > 0 && Math.abs(price / was - 1) > PRICE_SANITY)) return;
      const change = cryptoDayChange(price, (daily[r.ticker] || {}).prevClose);
      fresh[r.row] = { price: price, source: source, change: change === '' ? r.change : change };
    });
    said.push(Object.keys(fresh).length + ' of ' + cryptos.length + ' crypto from Coinbase');
  }
  const first = rows[0].row, n = rows.length;
  if (stocks.length && stocksMayMove(now)) {
    const state = readLivePrices();
    learnQuoteZones(rows, state.zones, minutesOfDay(now, Session.getScriptTimeZone()));
    state.ask = (Number(state.ask) + 1) % QUOTE_SPELLINGS || 0;
    saveLivePrices(state);
    const formulas = sheet.getRange(first, HC.price, n, DAY_CHANGE_COL - HC.price + 1).getFormulas();
    // a whole column in one write; a crypto, or a cell without a formula, keeps its value
    const write = (col, cell) => sheet.getRange(first, col, n, 1).setValues(rows.map((r, i) => [cell(r, formulas[i][col - HC.price] || '')]));
    const ask = (formula, shown) => (formula ? respellQuotes(withFallback(formula, shown), state.ask) : shown);
    write(HC.price, (r, f) => (fresh[r.row] ? fresh[r.row].price : ask(f, r.price)));
    write(DAY_CHANGE_COL, (r, f) => (fresh[r.row] ? fresh[r.row].change : ask(f, r.change)));
    write(HC.sourceRaw, (r, f) => (fresh[r.row] ? fresh[r.row].source : ask(f, r.raw)));
    write(HC.source, r => respellQuotes(priceSourceFormula(r.ticker, columnLetter(HC.sourceRaw) + r.row, quoteShift(state.zones[r.ticker], now)), state.ask));
    sheet.getRange(HOLDINGS_SESSION_ROW, HC.returnNum).setFormula(respellQuotes(sessionDayFormula(stocks[0].ticker), state.ask));
    // the age of the last answer, in the log: whether Google really gives a new one each time can only be seen in a real sheet
    said.push(stocks.length + ' stock(s) and ETF(s) asked again (' + stocks[0].ticker + ' was ' + stocks[0].source + ')');
  } else {
    rows.filter(r => fresh[r.row]).forEach(r => {
      sheet.getRange(r.row, HC.price).setValue(fresh[r.row].price);
      sheet.getRange(r.row, HC.sourceRaw).setValue(fresh[r.row].source);
      sheet.getRange(r.row, DAY_CHANGE_COL).setValue(fresh[r.row].change);
    });
  }
  SpreadsheetApp.flush();
  Logger.log('💹 Prices: ' + (said.join('; ') || 'the markets are closed'));
}

/** The trigger's function. Never in the way: with a run in progress it leaves the prices for the next turn. */
function updateLivePrices() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(100)) { Logger.log('💹 A run is in progress: the prices, at the next turn'); return; }
  const props = PropertiesService.getScriptProperties();
  try {
    props.setProperty(LIVE_PRICES_BUSY_PROPERTY, String(Date.now()));
    refreshPrices(new Date());
  } catch (error) {
    Logger.log('⚠️ Live prices: ' + (error && error.stack || error));   // an error here would be an email from Google every few minutes
  } finally {
    try { props.deleteProperty(LIVE_PRICES_BUSY_PROPERTY); } catch (error) { /* it expires by itself */ }
    lock.releaseLock();
  }
}

/** Whether who holds the run lock is a turn of the live prices, over in seconds: a run waits for it instead of being skipped. */
function livePricesBusy() {
  try {
    const since = Number(PropertiesService.getScriptProperties().getProperty(LIVE_PRICES_BUSY_PROPERTY));
    return since > 0 && Date.now() - since < LIVE_PRICES_BUSY_MS;
  } catch (error) { return false; }
}

function livePricesScheduled() { return ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === LIVE_PRICES_HANDLER); }
/** Schedules the live prices once there are positions: at every investments update, so a new version needs no Setup Wizard. */
function ensureLivePricesTrigger() {
  try {
    if (!holdingPriceRows(SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HOLDINGS_SHEET)).length || livePricesScheduled()) return;
    ScriptApp.newTrigger(LIVE_PRICES_HANDLER).timeBased().everyMinutes(LIVE_PRICES_MINUTES).create();
    Logger.log('✅ Live prices scheduled every ' + LIVE_PRICES_MINUTES + ' minutes');
  } catch (error) { Logger.log('⚠️ The live prices could not be scheduled: ' + error); }
}
