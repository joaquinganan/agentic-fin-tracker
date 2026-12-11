# Updating `data/promotions.json` (scheduled task)

Instructions for the scheduled Claude task that keeps the shared list of bank promotions current. The tracker
downloads `data/promotions.json` from `main` once a day (`PROMOTIONS_URL`, `src/13_promotions.gs`), so **nothing
reaches anyone until a person merges the pull request**.

## Rules
- Only public facts from each bank's own site. Nothing about any user: no names, cards, amounts or purchases.
- Never push to `main`. Work on a branch `promotions/<yyyy-mm-dd>` and open one pull request, titled
  `Promociones: <yyyy-mm-dd>` (texts in Spanish), whose description has: a summary per bank, what to check with care
  (everything read from BDI's picture, anything not confirmed, any bank that failed), the steps to review and merge, and
  each promotion added, changed or removed with its source. GitHub emails the owner about it.
- A week with no changes: no pull request; one issue titled `Promociones: sin cambios (<yyyy-mm-dd>)` that says, per
  bank, that its source was read or why it failed.
- If a site fails, blocks the request or changed its layout, leave that bank's promotions as they are and say so in
  the pull request. Don't work around a block.
- Before opening the pull request: `node --test tests/v202.test.js` must pass.

## Sources
| Bank | Where | How |
|---|---|---|
| BANESCO | https://www.banesco.com.do/promociones/ | Each card (`.promotions__post`) links to its page. The current month's are the ones whose banner is under `/wp-content/uploads/<this year>/<this month>/` (older ones stay listed). Each page has *Oferta*, *Vigencia*, *Compra mínima acumulada* (minPer `period`), *Tope de devolución* and *Tarjetas acordeón* (the eligible cards → `cards`). |
| LAFISE | https://www.lafise.com/blrd/web-resources/widgets/promociones.json | The file the promotions page reads: `promos[]` with `sub_title` (merchant or category), `descuento` (%), `fecha` (text: "Del 11 al 13 de diciembre", or two ranges → two promotions), `vencimiento` (dd/mm/yyyy, the last day) and `url_reglamento` (PDF: eligible cards, minimum and cap, when readable). |
| BDI | https://www.bdi.com.do/novedades/ | The yearly "BDI Beneficios" article: its promotions are a tall picture (`/media/…/bdi-beneficios-<year>-noticia.png`). Read the picture; it changes once a year or when the article is replaced. Every Visa BDI credit card applies unless a section says *Exclusivo para Tarjetas Visa BDI <brand>* (then `cards: ["<brand>"]`). |

## Format (version 1)
```json
{ "version": 1, "updated": "yyyy-mm-dd", "promotions": [ {
  "id": "bank-short-name-yyyy-mm", "bank": "BANESCO | BDI | LAFISE", "title": "what the bank calls it",
  "cards": ["Clásica", "Gold"], "categories": ["Personal care"], "merchants": ["IKEA"],
  "rate": 0.15, "days": [1], "from": "yyyy-mm-dd", "until": "yyyy-mm-dd",
  "min": 1500, "minPer": "purchase | period", "cap": 2000, "capPer": "month | period",
  "notes": "", "source": "https://…", "checked": "yyyy-mm-dd" } ] }
```
- `cards`: the eligible cards as the bank names them; empty = every credit card of the bank. The tracker matches a
  listed name inside the card's name ("Clásica" → "Visa Clásica").
- `categories` only when the promotion covers a whole category of the tracker (`DEFAULT_CATEGORIES`,
  `src/02_categorizer.gs`): salons → *Personal care*, gas stations → *Fuel & vehicle*, supermarkets → *Groceries*.
  Otherwise `merchants`: words as they appear in a card alert (uppercase, no accents). A word of 4 letters or fewer
  matches only as a whole word; a longer one matches inside others, so avoid generic words (MARKET, EXPRESS, GROUND).
- `title`: what the promotion covers, not when ("Zara", not "Zara, Mondays"): the days are in `days`.
- `days`: 0 = Sunday … 6 = Saturday; empty = every day. `rate`: 0.15 for 15 %. Amounts in RD$ (a US$ cap: its RD$
  equivalent as the bank states it, and the US$ figure in `notes`).
- Remove promotions whose `until` is more than 7 days ago. Keep `checked` as the date each one was last confirmed.
