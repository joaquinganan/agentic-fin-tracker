'use strict';
/* v1.1.117: Holdings' positions by column name (the code's own map, HC) — the tests no longer count columns. */
function holdingRows(h, sheet) {
  const HC = h.plain(h.get('HC'));
  const values = sheet.getDataRange().getValues();
  const out = [];
  values.forEach((row, i) => {
    const o = { row: i + 1 };
    Object.keys(HC).forEach(k => { o[k] = row[HC[k] - 1]; });
    out.push(o);
  });
  return out;
}
/** The row of one ticker (the positions table and cash rows have it in HC.ticker). */
function holdingRow(h, sheet, ticker) {
  return holdingRows(h, sheet).find(o => o.ticker === ticker);
}
module.exports = { holdingRows, holdingRow };
