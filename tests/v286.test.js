'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { load, fixture } = require('./harness');
const { makeServices, fakeThread } = require('./sheets_mock');
const { evaluator } = require('./dashboard_eval');

// v1.1.186: what a full regression found (Dec 23, 2026). Every figure, name and shop is invented.
const parser = h => (subject, from, body) => h.plain(h.ctx.parseEmailMessage(h.fakeMessage({ subject, from, body, date: h.date(2026, 9, 3, 18) }), {}, h.ctx.newParseStats()));
const line = x => [x.merchant, x.amount, x.type, x.category];

/* ---------- the tests' own clock ---------- */
test('a test can set its day, for the script and for the dates it makes', () => {
  const h = load({ now: '2027-01-02' });
  assert.equal(h.ctx.normalizeDateForCompare(new (h.get('Date'))()), '2027-01-02');
  assert.equal(vm.runInContext('new Date() instanceof Date && Date.now() - new Date().getTime() < 1000', h.ctx), true);
  assert.equal(h.ctx.normalizeDateForCompare(h.date(2026, 5, 6)), '2026-05-06', 'a given date is not moved');
});

/* ---------- BHD: between my own products ---------- */
const BHD_OWN = ['Transacciones entre mis productos', 'BHD <Alertas@bhd.com.do>', fixture('bhd_transfer_self')];

test('BHD between your own products: Exclude, named by its account, with the bank\'s reference', () => {
  const h = load(), r = parser(h)(...BHD_OWN);
  assert.deepEqual(r.items.map(line), [['BHD Transfer (to account ...1111)', 91.37, 'Transfer', 'Exclude']]);
  assert.equal(r.items[0].txRef, 'BHD:M00-0000-0000-0000-0');
  // the end of the same run recategorizes it: still Exclude
  assert.equal(h.ctx.computeRecategorization(h.ctx.transactionToRow(r.items[0]), {}, []).category, 'Exclude');
});

test('BHD to someone else: the beneficiary, without Gmail\'s bold marks, and spending until it has a category', () => {
  const h = load();
  const body = BHD_OWN[2].replace('Transacciones entre mis productos', 'Transacciones a terceros').replace('*JUAN PEREZ*\nN', '*MARIA PRUEBA*\nN');
  const [x] = h.plain(h.ctx.extractBHDTransferTransactions(body));
  assert.deepEqual([x.merchant, x.amount, x.ref, x.own], ['MARIA PRUEBA', 91.37, 'M00-0000-0000-0000-0', false]);
});

test('BHD rows saved before this version are Exclude after Recategorize; a rule of yours, or a category by hand, stays', () => {
  const h = load(), COL = h.get('TX_COL');
  const row = new Array(14).fill('');
  Object.assign(row, { [COL.SUBJECT]: BHD_OWN[0], [COL.MERCHANT]: 'BHD Transfer (to account ...1111)', [COL.DESCRIPTION]: 'BHD Transfer (to account ...1111)',
    [COL.TYPE]: 'Transfer', [COL.CURRENCY]: 'DOP', [COL.AMOUNT]: 91.37 });
  assert.equal(h.ctx.computeRecategorization(row, {}, []).category, 'Exclude');
  assert.equal(h.ctx.computeRecategorization(row, { 'Loan payments': ['1111'] }, []).category, 'Loan payments');
  row[COL.CATEGORY] = 'Education'; row[COL.AUTO_CATEGORY] = h.get('AUTO_NONE');
  assert.equal(h.ctx.isManualCategory(row, 'Exclude'), true);
  row[COL.SUBJECT] = 'Transacciones a terceros';
  assert.equal(h.ctx.computeRecategorization(row, {}, []).category, '');
});

/* ---------- Dashboard: By bank ---------- */
test('By bank adds up to the TOTAL, and to the monthly email: money received counts only with a category', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const cfg = mock.ss.insertSheet('Configuration');
  [['Key', 'Value'], ['email', 'user@example.com'], ['monthlyIncome', 100000], ['incomeCurrency', 'DOP'], ['deductionMode', 'manual'],
    ['banksToTrack', JSON.stringify({ LAFISE: true, BDI: true, BHD: true })]].forEach(r => cfg.appendRow(r));
  mock.ss.insertSheet('Transactions'); h.ctx.initializeTransactionsSheet();
  mock.ss.insertSheet('Custom Rules').appendRow(['UserEmail', 'Category', 'Keyword', 'Timestamp']);
  const tx = mock.ss.getSheetByName('Transactions');
  [['LAFISE', 'Groceries', 5000, 'Transaction'], ['LAFISE', '', -2000, 'Incoming'], ['BDI', 'Restaurants & cafés', 1200, 'Transaction'],
    ['BDI', 'Restaurants & cafés', -300, 'Incoming'], ['BDI', 'Exclude', -9000, 'Incoming'], ['BDI', '', 700, 'Transfer'], ['BHD', '', -4000, 'Incoming']]
    .forEach(([bank, category, amount, type], i) => tx.appendRow(h.ctx.transactionToRow({ date: h.date(2026, 11, 5), bank, merchant: 'M' + i, amount,
      currency: 'DOP', category, description: 'M', subject: 's', timestamp: '', type, messageId: 'id' + i })));
  h.ctx.buildOrRefreshDashboard();
  const dash = mock.ss.getSheetByName('Dashboard'), ev = evaluator(mock.ss, () => new Date(2026, 10, 20, 12));
  const cells = [...dash.cells.entries()].map(([k, v]) => [...k.split(',').map(Number), v]);
  const banks = Object.fromEntries(cells.filter(([, c, v]) => c === 17 && ['LAFISE', 'BDI', 'BHD'].includes(v)).map(([r, , v]) => [v, ev.cellValue(r, 18)]));
  assert.deepEqual(banks, { LAFISE: 5000, BDI: 1600, BHD: 0 });
  assert.equal(banks.LAFISE + banks.BDI + banks.BHD, ev.cellValue(cells.find(x => x[2] === 'TOTAL spent')[0], 4));
  const m = h.ctx.computeMonthlySummary(tx.getDataRange().getValues(), { today: h.date(2026, 12, 1, 7), month: h.date(2026, 11, 1), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 0, cards: [] });
  m.banks.forEach(b => assert.equal(banks[b.bank], b.amount, b.bank));
});

/* ---------- cashback ---------- */
const LAFISE = { bank: 'LAFISE', name: 'Clásica Mastercard', product: 'LAFISE_CLASICA', rate: 0.1 }, BHD = { bank: 'BHD', name: 'Visa Mi País', product: 'BHD_MIPAIS', rate: 0.05 };
const buy = (bank, merchant, amount, category, day) => ({ day: day || '2026-11-10', bank, merchant, category: category || 'Restaurants & cafés', amount, type: 'Transaction' });
const TWO = [buy('LAFISE', 'RESTAURANTE UNO', 3000), buy('BHD', 'RESTAURANTE DOS', 3000)];   // LAFISE pays 10% from RD$5,000 in the month, BHD 5%

test('a card\'s minimum counts what was paid with it: another card\'s purchases don\'t earn on it', () => {
  const { ctx, plain } = load();
  const r = plain(ctx.missedCashback(TWO, [LAFISE, BHD], []));
  assert.equal(r.earned, 150, 'it said 450');
  assert.equal(r.total, 450, 'everything on LAFISE: 600');
  assert.equal(plain(ctx.missedCashback([buy('LAFISE', 'RESTAURANTE UNO', 5000), TWO[1]], [LAFISE, BHD], [])).earned, 650, 'reached by itself');
  const transfer = Object.assign(buy('LAFISE', 'ANA PRUEBA', 4000), { type: 'Transfer' });
  assert.equal(plain(ctx.missedCashback([TWO[0], transfer], [LAFISE], [])).earned, 0, 'nor a transfer you put in that category');
  // the same figure the Cards sheet gives, card by card
  assert.equal(ctx.cardMonthEarned(LAFISE, [LAFISE, BHD], TWO, [], '2026-11-30', 60), '');
  assert.equal(ctx.cardMonthEarned(BHD, [LAFISE, BHD], TWO, [], '2026-11-30', 60), 'RD$150 back this month');
});

test('what was missed says how: another card, or the card used short of its minimum', () => {
  const h = load();
  const values = [new Array(14).fill('h')].concat(TWO.map(o => { const r = new Array(14).fill(''); r[0] = h.date(2026, 11, 10); r[1] = o.bank; r[2] = o.merchant; r[3] = o.amount; r[4] = 'DOP'; r[5] = o.category; r[11] = o.type; return r; }));
  const m = h.ctx.computeMonthlySummary(values, { today: h.date(2026, 12, 1, 7), month: h.date(2026, 11, 1), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 0, cards: [LAFISE, BHD] });
  const all = h.ctx.buildMonthlySummaryEmail(m, {}).html.replace(/&aacute;|&#225;/g, 'á').replace(/&iacute;|&#237;/g, 'í');
  assert.match(all, /RESTAURANTE UNO paid with LAFISE \(RD\$3,000\): about RD\$300 more had your LAFISE Clásica Mastercard reached RD\$5,000 in restaurants\./);
  assert.match(all, /RESTAURANTE DOS paid with BHD \(RD\$3,000\): about RD\$150 more with your LAFISE Clásica Mastercard\./);
  assert.match(m.recommendations.map(x => x.text).join('\n'), /RESTAURANTE UNO \(RD\$3,000 on LAFISE\), RD\$300 more had your LAFISE Clásica Mastercard reached RD\$5,000 in restaurants\.$/m);
});

test('while the month runs, what the card used can still earn is not missed yet', () => {
  const h = load();
  const values = [new Array(14).fill('h')].concat(TWO.map(o => { const r = new Array(14).fill(''); r[0] = h.date(2026, 11, 10); r[1] = o.bank; r[2] = o.merchant; r[3] = o.amount; r[4] = 'DOP'; r[5] = o.category; r[11] = o.type; return r; }));
  const s = h.ctx.computeDailySummary(values, { today: h.date(2026, 11, 11, 7), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 0, cards: [LAFISE, BHD] });
  assert.equal(s.cashbackEarned, 150);
  assert.equal(s.cashbackMissed, 150, 'only the BHD one, 5% more on LAFISE; "RD$2,000 more by Nov 30" is said apart');
  assert.match(s.progress[0].text, /RD\$3,000 of RD\$5,000 this month/);
  const last = h.ctx.computeDailySummary(values, { today: h.date(2026, 12, 1, 7), rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: 0, cards: [LAFISE, BHD] });
  assert.equal(last.cashbackMissed, 450, 'the summary of the month\'s last day: nothing more to earn, as the monthly');
});

test('a refund lowers what counts toward a minimum and what was earned', () => {
  const { ctx, plain } = load();
  const rows = [buy('LAFISE', 'RESTAURANTE UNO', 5200), buy('LAFISE', 'RESTAURANTE UNO', -400), buy('BHD', 'FARMACIA EJEMPLO', 1000, 'Health & pharmacy'), buy('BHD', 'FARMACIA EJEMPLO', -1000, 'Health & pharmacy')];
  assert.match(plain(ctx.cycleProgress(rows, [LAFISE], '2026-11-30'))[0].text, /RD\$4,800 of RD\$5,000/, 'it said nothing: 5,200');
  assert.equal(plain(ctx.missedCashback(rows, [LAFISE, BHD], [])).earned, 0);
  assert.equal(plain(ctx.missedCashback([rows[3]], [BHD], [])).earned, 0, 'never below zero');
  assert.equal(ctx.cardMonthEarned(BHD, [BHD], rows, [], '2026-11-30', 60), '', 'nor in the Cards sheet');
  const other = plain(ctx.missedCashback([buy('LAFISE', 'FARMACIA EJEMPLO', 1000, 'Health & pharmacy'), buy('LAFISE', 'FARMACIA EJEMPLO', -1000, 'Health & pharmacy')], [LAFISE, BHD], []));
  assert.deepEqual(other.list.map(x => x.cashback), [50], 'a refund is never listed as missed');
  const promo = ctx.parsePromotionJson(JSON.stringify({ version: 1, promotions: [{ id: 'p', bank: 'BHD', title: 'x', cards: [], categories: [], merchants: ['TIENDA EJEMPLO'],
    rate: 0.2, days: [], from: '2026-11-01', until: '2026-11-30', min: 500, minPer: 'purchase' }] })).promotions;
  const shop = a => buy('BHD', 'TIENDA EJEMPLO', a, 'Shopping & home');
  assert.equal(plain(ctx.missedCashback([shop(1000)], [BHD], promo)).earned, 200);
  assert.equal(plain(ctx.missedCashback([shop(1000), shop(-1000)], [BHD], promo)).earned, 0, 'a promotion\'s too');
});

test('two cards of one bank with the same kind of spending: its purchases count once, each card by its own terms', () => {
  const { ctx, plain, get } = load();
  const other = { bank: 'LAFISE', name: 'Visa Gold', product: 'LAFISE_VISA_GOLD', rate: 0.1 };   // restaurants from RD$3,000 there
  assert.equal(plain(ctx.missedCashback([buy('LAFISE', 'RESTAURANTE UNO', 2000)], [LAFISE, other], [])).earned, 0, 'it added 2,000 twice and reached 3,000');
  get('CARD_PROGRAMS').TEST = { header: 'x', rules: [{ kind: 'Restaurants', categories: ['Groceries'], rate: 0.1, min: 3000 }] };
  const test = { bank: 'LAFISE', name: 'Test', product: 'TEST' };
  assert.equal(plain(ctx.missedCashback([buy('LAFISE', 'RESTAURANTE UNO', 2000), buy('LAFISE', 'SUPER EJEMPLO', 4000, 'Groceries')], [LAFISE, test], [])).earned, 400);
});

/* ---------- the monthly email's signs ---------- */
test('spending over the income is not "Kept 45%"', () => {
  const h = load();
  const row = new Array(14).fill(''); row[0] = h.date(2026, 11, 5); row[1] = 'BDI'; row[2] = 'TIENDA'; row[3] = 145000; row[4] = 'DOP'; row[5] = 'Shopping & home'; row[11] = 'Transaction';
  const mail = net => h.ctx.buildMonthlySummaryEmail(h.ctx.computeMonthlySummary([new Array(14).fill('h'), row], { today: h.date(2026, 12, 1, 7), month: h.date(2026, 11, 1),
    rates: { USD: 60, EUR: 64, COP: 0.015 }, netIncomeDop: net, cards: [] }), {});
  const tile = (html, label) => html.slice(html.indexOf('>' + label + '</div>')).replace(/<[^>]*>/g, '|').replace(/&#8722;/g, '−').replace(/\|+/g, '|').slice(0, 70);
  const over = mail(100000), under = mail(290000);
  assert.match(tile(over.html, 'Kept'), /^>?\|?Kept\|−45%\|of net income/);
  assert.match(tile(over.html, 'Left over'), /−45% of net income/);
  assert.match(over.text, /Left over: −RD\$45,000 \(−45% of net income\)/);
  assert.match(tile(under.html, 'Kept'), /Kept\|50%\|of net income/);
  assert.match(under.text, /Left over: RD\$145,000 \(50% of net income\)/);
});

/* ---------- a PDF cut short ---------- */
const PDF = fs.readFileSync(path.join(__dirname, 'fixtures', 'statements', 'banesco_savings_synthetic.pdf'));
const HEAD = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
  '3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << >> >> >>\nendobj\n';
/** What pdfToText gives for these bytes: its text, its error, or a hang (the 6-minute limit in Apps Script). */
const readPdf = (h, bytes) => {
  h.ctx.pdfBytes = Array.from(bytes);
  try { return { text: vm.runInContext('pdfToText(new Uint8Array(pdfBytes))', h.ctx, { timeout: 3000 }) }; } catch (e) { return { error: String(e.message || e) }; }
};

test('a PDF cut anywhere ends with an error or a text, never without an end', () => {
  const h = load();
  const cut = /cut short/;
  assert.match(readPdf(h, Buffer.from(HEAD + '4 0 obj\n<< /Length 5 0 R >>\nstream\nBT (hel')).error, cut, 'the length in another object: it began again from the top, forever');
  assert.match(readPdf(h, Buffer.from(HEAD + '4 0 obj\n<< /Length 40 >>\nstream\nBT (hel')).error, cut);
  assert.doesNotMatch(readPdf(h, Buffer.from(HEAD + '4 0 obj\n<< /Length 12 >>\nstream\nBT <0041 Tj \nendstream\nendobj\n')).error || '', /timed out/, 'a string without its end');
  assert.doesNotMatch(readPdf(h, Buffer.from(HEAD + '5 0 obj\n<< /ID [<0041')).error || '', /timed out/);
  for (let i = 1; i < 12; i++) {
    const r = readPdf(h, PDF.subarray(0, Math.floor(PDF.length * i / 12)));
    assert.doesNotMatch(r.error || '', /timed out/, i + '/12');
  }
  assert.match(readPdf(h, PDF).text, /Tus Finanzas/, 'whole, it is read');
});

test('a statement cut short is left unread with its reason; the other emails of the run are saved', () => {
  const mock = makeServices({ ui: true }), h = load({ services: mock.services });
  const bytes = Buffer.from(HEAD + '4 0 obj\n<< /Length 5 0 R >>\nstream\nBT (hel');
  const blob = { getContentType: () => 'application/pdf', getName: () => 'estado.pdf', getBytes: () => Array.from(bytes, b => (b > 127 ? b - 256 : b)), copyBlob: () => blob };
  const statement = Object.assign(h.fakeMessage({ subject: 'Estado de cuenta de tu Tarjeta de Crédito', from: 'QIK <no-reply-qik@qik.com.do>', body: 'x', date: h.date(2026, 9, 3), id: 'st' }), { getAttachments: () => [blob] });
  const alert = h.fakeMessage({ subject: 'Alerta de Consumo Banesco RD', from: 'notificaciones@banesco.com.do', body: fixture('banesco_consumo_hola_plaza'), date: h.date(2026, 9, 3), id: 'al' });
  h.ctx.threads = [fakeThread('a', [statement]), fakeThread('b', [alert])];
  const r = vm.runInContext('extractTransactionsFromThreads(threads, {})', h.ctx, { timeout: 3000 });   // it never came back
  assert.equal(r.transactions.length, 1);
  assert.match(r.stats.unrecognized[0].reason, /cut short/);
  assert.match(h.logs.join('\n'), /QIK statement not read \(.*cut short/);
});

/* ---------- a shop with an advertising name ---------- */
const BAN = ['Alerta de Consumo Banesco RD', 'notificaciones@banesco.com.do'], banesco = (shop, status) => fixture('banesco_consumo_hola_plaza')
  .replace('HOLA PLAZA LAS AMERICAS', shop).replace(/su estado es \w+/, 'su estado es ' + (status || 'aprobada'));
const POP = ['Notificación de Consumo', 'notificaciones@popularenlinea.com'], popular = (shop, status) => fixture('popular_consumo_wrapped')
  .replace('PedidosYa*Pizza Ejemplo Sa', shop).replace('Aprobada', status || 'Aprobada');

test('a purchase in a shop named "OFERTAS", "PROMOCIONES" or "SORTEO" is saved, in every bank', () => {
  const h = load(), parse = parser(h);
  for (const shop of ['SUPER OFERTAS SRL', 'PROMOCIONES CARIBE', 'CASA DEL SORTEO', 'OUTLET DESCUENTO']) {
    assert.deepEqual(parse(...BAN, banesco(shop)).items.map(x => [x.merchant, x.type]), [[shop, 'Transaction']], shop);
    assert.deepEqual(parse(...POP, popular(shop)).items.map(x => [x.merchant, x.type]), [[shop, 'Transaction']], shop);
  }
  const of = (subject, from, name, was) => { const t = fixture(name); assert.ok(t.includes(was), name); return parse(subject, from, t.split(was).join('SUPER OFERTAS')); };
  assert.equal(of('BHD Notificación de Transacciones', 'Alertas@bhd.com.do', 'bhd_consumo_cacharepa', 'CACHAREPA CHURCHILL').items[0].merchant, 'SUPER OFERTAS');
  assert.equal(of('Notificacion de Consumos', 'BDIinforma@bdi.com.do', 'bdi_consumo_devolucion', 'TIENDA*EJEMPLO.COM').items[0].merchant, 'SUPER OFERTAS');
  // a strict bank's own template is enough, whatever its subject says
  const scotia = fixture('scotiabank_consumo'), shop = h.ctx.extractSCOTIABANKConsumoTransactions(scotia)[0].merchant;
  assert.equal(of('Alerta', 'alertas@scotiabank.com', 'scotiabank_consumo', shop).items[0].merchant, 'SUPER OFERTAS');
});

test('an advertisement is still filtered, amounts, dates and all; so is a reply that quotes an alert', () => {
  const h = load(), parse = parser(h);
  const none = (...mail) => { const r = parse(...mail); assert.deepEqual([r.status, r.items.length], ['filtered', 0], mail[0]); };
  none('¡Fin de año con descuentos!', POP[1], 'Promoción válida: gana RD$500.00 del 01/12/2026 al 31/12/2026 en Supermercados Ejemplo\nAplican condiciones');
  none('Usa Pagos al Instante', 'info@bancolafise.com', 'Disfruta de un descuento de RD$500.00 en tu primera transferencia ACH. Referencia: PROMO2026');
  none('Tu tarjeta te premia', BAN[1], 'Oferta: por cada consumo de RD$ 1,000.00, en SUPER EJEMPLO y su estado es aprobada, participa en el sorteo');
  none('Promociones de noviembre', 'BDI Informa <BDIinforma@bdi.com.do>', 'Descuento de RD$500.00 en TIENDA EJEMPLO hasta el 30/11/26');   // a strict bank: not in Unrecognized either
  none(BAN[0], BAN[1], 'Conoce nuestras promociones: RD$ 500.00 de descuento');
  none('RE: ' + BAN[0], 'Servicio <servicio@banesco.com.do>', 'Hemos recibido su reclamo.\n' + banesco('SUPER OFERTAS SRL'));
});

/* ---------- a row's status ---------- */
test('BANESCO and POPULAR: denied is a decline; reversed, voided or pending goes to Unrecognized, never saved as a purchase', () => {
  const h = load(), parse = parser(h);
  for (const [mail, body] of [[BAN, s => banesco('TIENDA EJEMPLO', s)], [POP, s => popular('TIENDA EJEMPLO', s)]]) {
    assert.deepEqual(parse(...mail, body('Aprobada')).items.map(x => x.amount > 0), [true]);
    for (const s of ['Rechazada', 'Declinada', 'Denegada']) assert.deepEqual([parse(...mail, body(s)).status, parse(...mail, body(s)).items.length], ['filtered', 0], mail[1] + ' ' + s);
    for (const s of ['Reversada', 'Anulada', 'Pendiente']) {
      const r = parse(...mail, body(s));
      assert.deepEqual([r.status, r.items.length], ['failed', 0], mail[1] + ' ' + s);
      assert.match(r.reason, new RegExp('"' + s + '".*\\.eml'));
    }
  }
  // a Código Cash has no shop: its status is read where the shop would be
  const cash = s => parse('Retiro con Código Cash', POP[1], 'Monto\tMoneda\tFecha\tEstatus\nRD$2,000.00\tPeso dominicano\t15/03/2026\t' + s + '\t\nGracias por preferirnos');
  assert.equal(cash('Aprobada').items[0].amount, 2000);
  assert.equal(cash('Reversada').status, 'failed');
});
