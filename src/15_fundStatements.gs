/**
 * PENSION AND FUND STATEMENTS — v1.1.108
 *
 * Their balances used to be typed with ➕ Add Balance or Deposit. Both arrive by email as PDFs locked with the cédula
 * (the password saved in the Setup Wizard, v1.1.97), and are read with the broker emails:
 *  - AFP Popular, "Notificación de Balance" (monthly): the balance of the pension account at the month's end → a
 *    Valuation; and what the contributions to date grew since the previous statement → a Deposit, so Holdings doesn't
 *    count your own contributions as return. The six-monthly "Estado de Cuenta periodo …" repeats it: skipped.
 *  - BHD Fondos, "ESTADO DE CUENTA - FONDO DE INVERSIÓN" (monthly): units × the unit's value at the cut → a Valuation;
 *    the month's contributions and redemptions → a Deposit and a Withdrawal. Its other PDF (the fund's fact sheet) is
 *    not read.
 * The account is the one already in Investment Accounts for it (a Pension account with "AFP" in its name, a Fund
 * account with the fund's name), or a new one named after the statement.
 */
const FUND_STATEMENT_PATTERNS = {
  'AFP POPULAR': { searchQuery: 'from:estadodecuenta@afppopular.com.do', sender: 'afppopular.com.do', parse: parseAfpPopularMessage },
  'BHD FONDOS': { searchQuery: 'from:notificacionesbhdfondos@bhd.com.do', sender: 'notificacionesbhdfondos@bhd.com.do', parse: parseBhdFondosMessage }
};
const SPANISH_MONTH_NAMES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9,
  octubre: 10, noviembre: 11, diciembre: 12 };
const statementAmount = s => Number(String(s).replace(/[$,\s]/g, '')) || 0;

/**
 * AFP Popular balance (text of its PDF) → { day, balance, contributions } or { problem }. Pure.
 *   "BALANCE AL 30/11/2026 600,000.00 100.00%" and "Total Aportes Acumulados 400,500.00 66.75%" (invented figures)
 */
function parseAfpBalance(text) {
  const flat = String(text || '').replace(/\s+/g, ' ');
  const bal = flat.match(/BALANCE AL (\d{2})\/(\d{2})\/(\d{4}) ([\d,]+\.\d{2})/i);
  const contrib = flat.match(/Total Aportes Acumulados ([\d,]+\.\d{2})/i);
  if (!bal || !contrib) return { problem: 'the balance or the contributions to date were not found' };
  return { day: bal[3] + '-' + bal[2] + '-' + bal[1], balance: statementAmount(bal[4]), contributions: statementAmount(contrib[1]) };
}

/**
 * BHD Fondos statement (text of its PDF) → { fund, day, units, unitValue, balance, contributions, redemptions } or
 * { problem }. The units times the unit's value must give the final balance (to the peso), or nothing is taken. Pure.
 */
function parseBhdFundStatement(text) {
  const flat = String(text || '').replace(/\s+/g, ' ');
  const fund = (flat.match(/ESTADO DE CUENTA FONDO .*? - (.+?) R\.N\.C/i) || [])[1];
  const period = flat.match(/hasta (\d{1,2}) ([A-Za-zé]+) (\d{4})/i);
  const unitValue = flat.match(/Valor Cuota al Corte: \$ ?([\d,]+\.\d+)/i);
  const final = flat.match(/Saldo Final (-?[\d,]+\.\d+) \$ ?([\d,]+\.\d{2})/i);
  const aportes = flat.match(/Aportes (-?[\d,]+\.\d+) \$ ?([\d,]*\.\d{2})/i), rescates = flat.match(/Rescates (-?[\d,]+\.\d+) \$ ?([\d,]*\.\d{2})/i);
  const month = period ? SPANISH_MONTH_NAMES[period[2].toLowerCase()] : 0;
  if (!fund || !month || !unitValue || !final) return { problem: 'the fund, the period, the unit value or the final balance were not found' };
  const units = statementAmount(final[1]), value = statementAmount(unitValue[1]), balance = statementAmount(final[2]);
  if (Math.abs(units * value - balance) > 1) {
    return { problem: 'units × unit value (' + (units * value).toFixed(2) + ') is not the final balance (' + balance.toFixed(2) + ')' };
  }
  return { fund: fund.trim().replace(/\s+/g, ' '), day: period[3] + '-' + String(month).padStart(2, '0') + '-' + period[1].padStart(2, '0'),
    units: units, unitValue: value, balance: balance,
    contributions: aportes ? statementAmount(aportes[2]) : 0, redemptions: rescates ? statementAmount(rescates[2]) : 0 };
}

/** "BHD LIQUIDEZ" → "BHD Liquidez". */
function fundAccountName(fund) {
  return String(fund).split(' ').map(w => /^[A-Z]{2,4}$/.test(w) && w !== 'DE' ? w : w.charAt(0) + w.slice(1).toLowerCase()).join(' ');
}

/** v1.1.115: a fund statement's account — the Fund account with the fund's word, else the only Fund account of the issuer
 * (its first word), else the fund's own name. Pure. */
function fundStatementAccount(accounts, fund) {
  const words = String(fund).split(' ');
  const byWord = statementAccount(accounts, 'Fund', words[words.length - 1], '');
  if (byWord) return byWord;
  const issuer = normalizeKeyword(words[0]);
  const same = (accounts || []).filter(a => a.kind === 'Fund' && normalizeKeyword(a.account).indexOf(issuer) !== -1);
  return same.length === 1 ? same[0].account : fundAccountName(fund);
}

/** The account for a statement: one of Investment Accounts of that kind whose name has the word, or the default name. */
function statementAccount(accounts, kind, word, fallback) {
  const k = normalizeKeyword(word);
  const found = (accounts || []).find(a => a.kind === kind && normalizeKeyword(a.account).indexOf(k) !== -1);
  return found ? found.account : fallback;
}

function noonOf(day) { const p = day.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); }

/** The locked PDF of a statement email, as text (with the saved password), or throws. */
function statementAttachmentText(message, nameTest) {
  const pdf = (message.getAttachments() || []).find(a => /\.pdf$/i.test(a.getName() || '') && (!nameTest || nameTest.test(a.getName() || '')));
  if (!pdf) throw new Error('no PDF attached');
  return statementPdfText(pdf.copyBlob());
}

/** AFP Popular email → { kind: 'events', events } (a Valuation; its contributions are turned into a Deposit later). */
function parseAfpPopularMessage(message, accounts) {
  const subject = String(message.getSubject() || '');
  if (!/Notificaci[oó]n de Balance/i.test(subject)) return { kind: 'skipped' };   // the six-monthly statement repeats it
  const r = parseAfpBalance(statementAttachmentText(message));
  if (r.problem) return { kind: 'unparsed', reason: r.problem };
  const account = statementAccount(accounts, 'Pension', 'AFP', 'AFP Popular');
  return { kind: 'events', events: [{ date: noonOf(r.day), account: account, type: 'Valuation', amount: r.balance, currency: 'DOP',
    source: 'statement', notes: 'AFP Popular statement · contributions to date ' + r.contributions.toFixed(2), id: 'afp:' + r.day,
    contributions: r.contributions, day: r.day }] };
}

/** BHD Fondos email → { kind: 'events', events } (a Valuation, and the month's contributions and redemptions). */
function parseBhdFondosMessage(message, accounts) {
  const r = parseBhdFundStatement(statementAttachmentText(message, /^Extracto/i));
  if (r.problem) return { kind: 'unparsed', reason: r.problem };
  // v1.1.115 (reported: "BHD Liquidez" next to the user's own "BHD Liquidity Fund", counted twice): an account named in
  // another language has not the fund's word — then the only Fund account with the issuer's name (BHD) is it
  const name = fundAccountName(r.fund), account = fundStatementAccount(accounts, r.fund);
  const key = 'bhdfondos:' + normalizedWords(r.fund).join('-').toLowerCase() + ':' + r.day;
  const base = { date: noonOf(r.day), account: account, currency: 'DOP', source: 'statement' };
  const events = [Object.assign({ type: 'Valuation', qty: r.units, price: r.unitValue, amount: '', notes: name + ' statement', id: key }, base)];
  if (r.contributions > 0) events.push(Object.assign({ type: 'Deposit', amount: r.contributions, notes: name + ' · contributions of the month', id: key + ':in' }, base));
  if (r.redemptions > 0) events.push(Object.assign({ type: 'Withdrawal', amount: r.redemptions, notes: name + ' · redemptions of the month', id: key + ':out' }, base));
  return { kind: 'events', events: events };
}

/**
 * The AFP Deposits: for each AFP Valuation, what the contributions to date grew since the account's previous AFP
 * statement (in the ledger, or among these events). The first statement read has none: it is where the account starts.
 * Pure: `events` from the parsers, `ledgerValues` the Investment Ledger.
 */
function afpContributionDeposits(events, ledgerValues) {
  const known = (ledgerValues || []).slice(1).filter(r => /^afp:/.test(String(r[LG.ID] || '')))
    .map(r => ({ day: String(r[LG.ID]).slice(4), account: String(r[LG.ACCOUNT]).trim(),
      contributions: Number((String(r[LG.NOTES] || '').match(/contributions to date ([\d.]+)/) || [])[1]) }))
    .filter(x => x.contributions > 0);
  const afp = events.filter(e => /^afp:/.test(e.id || '') && e.type === 'Valuation').sort((a, b) => (a.day < b.day ? -1 : 1));
  const out = [];
  afp.forEach(e => {
    const before = known.concat(out.map(x => x.ref)).filter(x => x.account === e.account && x.day < e.day).sort((a, b) => (a.day < b.day ? 1 : -1))[0];
    const grown = before ? +(e.contributions - before.contributions).toFixed(2) : 0;
    if (grown > 0) out.push({ ref: { day: e.day, account: e.account, contributions: e.contributions },
      event: { date: e.date, account: e.account, type: 'Deposit', amount: grown, currency: 'DOP', source: 'statement',
        notes: 'AFP contributions since the statement of ' + before.day, id: e.id + ':in' } });
    else out.push({ ref: { day: e.day, account: e.account, contributions: e.contributions }, event: null });
  });
  return out.map(x => x.event).filter(Boolean);
}

/** v1.1.167: a pension or fund statement → its entries for noteStatements (03_gmailMonitor.gs), one per balance. Pure. */
function fundStatementNotes(message, events) {
  return events.filter(e => e.type === 'Valuation').map(e => ({ id: message.getId(), name: e.account, kind: 'fund', arrived: new Date(message.getDate().getTime()).toISOString(),
    cut: normalizeDateForCompare(e.date), balance: Number(e.amount) || Math.round(e.qty * e.price * 100) / 100, currency: e.currency }));
}

/** The pension and fund statement emails in a date range → like captureBrokerEmails' result. */
function captureFundStatements(range, skipIds, accounts) {
  const out = { events: [], parsed: 0, skipped: 0, unparsed: 0, queries: [], threads: [], failedThreadIds: new Set(), unrecognized: [], readIds: [], statements: [] };
  Object.keys(FUND_STATEMENT_PATTERNS).forEach(name => {
    const p = FUND_STATEMENT_PATTERNS[name];
    const query = p.searchQuery + ' after:' + toEpochSeconds(range.start) + ' before:' + toEpochSeconds(range.endExclusive);
    out.queries.push(query);   // v1.1.173: to mark only the threads not marked yet
    gmailSearchAll(query, MAX_THREADS_PER_RUN).threads.forEach(thread => {
      thread.getMessages().forEach(message => {
        if (String(message.getFrom()).toLowerCase().indexOf(p.sender) === -1) return;
        const when = message.getDate();
        if (when < range.start || when >= range.endExclusive) return;
        let result;
        try { result = p.parse(message, accounts); } catch (error) { result = { kind: 'unparsed', reason: String(error && error.message || error) }; }
        if (result.kind === 'events') {
          // the ones already in the ledger (an earlier run) are left out
          out.events.push.apply(out.events, result.events.filter(e => !skipIds.has(e.id))); out.parsed++; out.readIds.push(message.getId());
          fundStatementNotes(message, result.events).forEach(x => out.statements.push(x));   // v1.1.167
        } else if (result.kind === 'skipped') { out.skipped++; out.readIds.push(message.getId()); }
        else {
          out.unparsed++;
          out.failedThreadIds.add(thread.getId());
          out.unrecognized.push({ id: message.getId(), date: when, bank: name, subject: message.getSubject() || '',
            reason: 'Statement not read: ' + result.reason, snippet: String(message.getSubject() || '') });
          Logger.log('⚠️ ' + name + ' statement not read (' + result.reason + '): "' + message.getSubject() + '" ' + when);
        }
      });
      out.threads.push(thread);
    });
  });
  return out;
}
