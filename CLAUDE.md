# Agentic Finance Tracker — contexto para trabajar en el proyecto con Claude

> **Este archivo es el contexto compartido del proyecto.** Claude Code lo carga automáticamente al abrir el
> repositorio; en una conversación de Claude, adjúntalo (o agrégalo al conocimiento de un Proyecto) y pide que lo lea
> antes de cualquier cambio. Está al día con la **v1.1.202** (31 de diciembre de 2026). **Se actualiza en cada versión,
> junto con el CHANGELOG** (ver sección 10). El código, el historial de cada cambio y las guías de uso están en el
> repositorio; este archivo cubre lo que **no** está ahí: las reglas de trabajo, las trampas conocidas y los pendientes.
> Las preferencias personales de cada uno (rutas locales, forma de trabajar) van en `CLAUDE.local.md`, que no se sube.

**Repositorio:** https://github.com/joaquinganan/agentic-fin-tracker

| Documento del repo | Para qué |
|---|---|
| `docs/GUIA.md` | Guía de uso en español (instalación, Setup Wizard, día a día, inversiones, problemas comunes). |
| `docs/USER_GUIDE.md` | La misma guía en inglés. |
| `CHANGELOG.md` | **Fuente de verdad del historial**: qué cambió en cada versión y por qué. Léelo antes de tocar algo relacionado. |
| `tests/README.md` | Qué cubre cada archivo de pruebas. |

---

## 1. Qué es

Un sistema en **Google Apps Script** pegado a una hoja de Google Sheets. Lee las alertas bancarias de Gmail (bancos
dominicanos), registra cada consumo y transferencia en la hoja **Transactions**, categoriza, arma un **Dashboard**, y
envía un resumen diario, otro mensual y otro anual por correo. También lleva inversiones (órdenes y dividendos de HAPI desde sus
correos, fondos y pensión por saldo), lee estados de cuenta en PDF (Banesco —ahorros y tarjeta—, QIK, LAFISE, y con contraseña BDI —tarjeta y cuentas—, la tarjeta de BHD y la cuenta de Popular) y tiene un panel **📘 Start here** que
verifica la configuración. Es de un solo usuario por hoja: cada persona instala su propia copia en su cuenta de Google.

## 2. Estado actual (v1.1.202)

- **1171 pruebas** en Node (sin dependencias), que corren dos veces: sobre `src/` y sobre el archivo único `dist/`.
- **CI** (GitHub Actions, Node 22 y 24): pruebas, verificación de que `dist/` corresponde a `src/`, y pruebas sobre `dist/`.

| Archivo (`src/`) | Responsabilidad |
|---|---|
| `01_main.gs` | Menú, corridas (diaria y por rango de fechas), Setup Wizard, configuración, disparadores. |
| `02_categorizer.gs` | Categorías (26 en 8 grupos, cuál es fija), orden de las palabras clave (`CATEGORY_MATCH_ORDER`), categorías automáticas de transferencias, nombres viejos (`LEGACY_CATEGORIES`), paleta de colores. |
| `03_gmailMonitor.gs` | Búsqueda en Gmail, `BANK_PATTERNS` (un bloque por banco), extractores por formato, filtros (promociones, no transaccionales, rechazados), lectura de estados de cuenta. |
| `04_sheetsWriter.gs` | Guardado en Transactions, recategorización, hojas derivadas (Bank Transfers, Incoming Transfers, Raw_<BANCO>), Dashboard, estilos, Unrecognized, catálogo de tarjetas (`CARD_PRODUCTS`). |
| `05_dailySummary.gs` / `06_monthlySummary.gs` | Correos de resumen diario y mensual (el mensual, v1.1.141: calendario con tonos desde el percentil 90, ritmo del día a día y días más altos, cashback del mes). |
| `07_investments.gs` | Ledger, Holdings, Portfolio History, rendimiento, HAPI, formularios de saldos y de posiciones. |
| `08_startHere.gs` | Panel 📘 Start here (lista de pasos que se verifica sola = health check). |
| `09_pdfText.gs` | Lector de PDF en JavaScript puro (inflate, ASCII85, fuentes, posiciones de texto). Sin Drive API. |
| `10_ibkr.gs` | Interactive Brokers: conexión al Flex Web Service (🔗 Connect IBKR), lector del XML de Flex, reporte → Investment Ledger y comparación con IBKR. |
| `11_split.gs` | ✂️ Split Transaction: un movimiento repartido en varias categorías (la fila queda como *Split*; las partes, `split:<id>:<n>`). |
| `13_promotions.gs` | 🏷️ Promotions: la hoja de promociones, la lista compartida (`data/promotions.json`, descargada de `main`) y su uso en los resúmenes (agrupadas por tarjeta y porcentaje con `groupPromotions`, en `14_rewards.gs`: el diario desde v1.1.135, el mensual desde v1.1.140). |
| `14_rewards.gs` | Términos de cada programa de tarjeta (`CARD_PROGRAMS`), de los que salen "Which card for what" (v1.1.105) y avance del mes (mes calendario, no ciclo de corte: v1.1.128), pagos que vencen, cashback perdido, cobros recurrentes, promociones de la semana (resúmenes y Dashboard). |
| `15_fundStatements.gs` | Estados de AFP Popular (balance mensual) y BHD Fondos (cuotas × valor), en PDF con contraseña → Valuation, Deposit y Withdrawal del Investment Ledger. |
| `16_investmentYears.gs` | El registro de cada año de inversiones (v1.1.193): hojas *Investment Years* y *Year-end Positions*. |
| `17_livePrices.gs` | Los precios de Holdings cada 5 minutos, entre corridas (v1.1.196): cripto de Coinbase, acciones y ETFs pedidos otra vez a Google, y la hora de cada precio. |
| `18_yearlySummary.gs` | Correo de resumen anual (v1.1.202): el 17 de enero, sobre el año que terminó; también desde el menú. |
| `12_pdfDecrypt.gs` | PDF con contraseña: RC4 y AES en JavaScript puro, y la contraseña (cédula) en las *User Properties*. |

## 3. Instalar y actualizar

- Se instala pegando **un solo archivo**, `dist/FinancialTracker.gs`, como único archivo de código del proyecto de Apps
  Script (Extensions › Apps Script). La línea 2 dice la versión.
- Actualizar = seleccionar todo en ese archivo, pegar la versión nueva y guardar.
- `dist/` se genera con `npm run bundle` a partir de `src/`. **Nunca editar `dist/` a mano.**

## 4. Bancos y formatos soportados

| Banco | Qué lee | Remitente |
|---|---|---|
| LAFISE | Consumos (tres plantillas; "Voucher Digital por Consumo" solo HTML), pagos de tarjeta, transferencias enviadas (app "¡Transferencia exitosa!", solo HTML; "Aviso de transferencia en banco local" y, desde v1.1.148, "… entre cuentas propias", con la moneda antes del monto: los fallidos se descartan; a una cuenta propia, Exclude), recibidas (Pagos al Instante; "¡Nuevo depósito!", solo HTML), **estado de cuenta de la tarjeta en PDF** (dólares y pesos) | bancolafise.com, digital@ y bancanet@notificaciones.lafise.com, notificacioneslafisedo@lafise.com.do, PagosAlInstanteMT103@lafise.com, info@lafise.com.do (solo el estado de cuenta) |
| BANESCO | Consumos (reversada, anulada o pendiente: a Unrecognized, v1.1.186; igual en POPULAR), transferencias enviadas y recibidas (el correo no nombra al remitente; dos plantillas, la nueva desde `canalesdigitales@`), **estado de cuenta de ahorros en PDF** (créditos y débitos; el impuesto de 0.15 % en una fila por mes) y **de la tarjeta** (`cardStatement`) | notificaciones@banesco.com.do, estadodecuenta@banesco.com.do, canalesdigitales@banesco.com.do (solo asuntos con "transferencia") |
| BHD | Consumos (tabla con varias filas; "Denegada- …" es rechazada), transferencias («entre mis productos», Exclude: v1.1.186), **estado de la tarjeta en PDF** (con contraseña; "AHORRO MI PAIS" es el cashback) | Alertas@bhd.com.do, servicios@bhd.com.do (solo el estado de la tarjeta) |
| POPULAR | Consumos (el comercio puede caer en la línea siguiente: el texto se corta a ~76 columnas), Código Cash, **estado de la cuenta corriente en PDF** (con contraseña) | notificaciones@popularenlinea.com, estados@popularenlinea.com (solo "Cuenta: XXXX-…") |
| BDI | Consumos (filas APROBADA; DEVOLUCION, en negativo, v1.1.184; un estado desconocido va a Unrecognized), transferencias interbancarias enviadas (con dos avisos si el correo del beneficiario es el tuyo: los une el No. Referencia, `BDI:OUT:<n>`, v1.1.200) y recibidas, pago de tarjeta desde la cuenta, transferencia a otra cuenta BDI (a menudo un cambio de moneda), **estados de la tarjeta y de las cuentas en PDF** (con contraseña; los de las cuentas, también enviados a mano por el banco, v1.1.180: `byHand`, todos los PDF del correo, con "Fecha Hasta" como corte) | bdi.com.do |
| SCOTIABANK | Autorizaciones con tarjeta, Pagos al Instante recibidos, transferencias enviadas (a cuentas propias: a la tarjeta, pago de tarjeta; a un préstamo, gasto; a otra cuenta, Exclude) | alertas@scotiabank.com |
| QIK | Consumos con tarjeta de crédito, retiros con Código CASH, **estado de cuenta de la tarjeta en PDF** | notificaciones@qik.do, no-reply-qik@qik.com.do |
| BANRESERVAS | Transferencias enviadas (impuesto aparte) y recibidas (la app manda el mismo recibo a los dos: `holderName()` dice cuál eres, v1.1.192), retiros TuEfectivo, pagos de préstamo desde la app, depósitos en oficina | NotificacionesTuBancoApp@banreservas.com, notificaciones@banreservas.com |
| HAPI (inversiones) | Órdenes (mercado y límite), dividendos, avisos de depósito ("Deposit Completed", sin monto; "Your deposit arrived", con monto, es el depósito salvo que una transferencia bancaria a HAPI cercana ya lo cuente: los fondeos por Airtm no tienen transferencia) | hapi.trade |
| AFP Popular y BHD Fondos (inversiones) | Estados en PDF con la cédula: balance mensual de la pensión (y los aportes como Deposit) y cuotas × valor del fondo (aportes y rescates) | estadodecuenta@afppopular.com.do, notificacionesbhdfondos@bhd.com.do |
| IBKR (inversiones) | Flex Web Service, no correos (su aviso de depósito oculta el monto): depósitos, retiros, operaciones, dividendos netos, intereses y cargos al Investment Ledger, comparados con el Cash Report y Open Positions | API `ndcdyn.interactivebrokers.com` |
| Uber (recibos, no es banco) | Recibo de viaje: lo cobrado y la hora del pedido; corrige los avisos de viajes del banco (las retenciones van a Exclude) | noreply@uber.com |

En los estados de cuenta en PDF, lo que ya se guardó por su alerta o se escribió a mano en Bank Transfers / Incoming
Transfers no se guarda otra vez (banco, moneda, monto y unos días de margen).

`BANK_ORDER` (en `03_gmailMonitor.gs`) es **la única lista de bancos**: las casillas del Wizard, View Config y el
orden de pestañas salen de ella.

**Bancos estrictos** (`strict: true`: BDI, SCOTIABANK, QIK, BANRESERVAS): un correo que ningún extractor del banco
reconoce va a Unrecognized, nunca al adivinador genérico (`extractAllAmounts`). Un banco puede leer el tipo desde el
cuerpo con `detectType(subject, flatText)` cuando el asunto no lo dice (Banreservas) o es igual para enviado y recibido (BDI).

---

## 5. Cómo se entrega cada cambio

1. Cambiar `src/`, agregar o ajustar pruebas, `npm test`.
2. Subir la versión en **tres lugares**: `SCRIPT_VERSION` en `src/01_main.gs`, `package.json` y una entrada en
   `CHANGELOG.md` (en inglés, explicando el porqué). Agregar una fila en `tests/README.md` y un archivo
   `tests/v1NN.test.js` con las pruebas de esa versión.
3. `npm run bundle`, luego `npm run bundle:check` y `npm run test:bundle`.
4. Generar el **patch contra el estado actual de GitHub**: clonar el repo, copiar la versión nueva encima,
   `git add -A`, `git diff --cached --binary > archivo.patch`. Verificarlo aplicándolo en **otro clon limpio**:
   el resultado debe ser idéntico y las pruebas deben pasar.
5. Entregar al usuario: `dist/FinancialTracker.gs` (para pegar en Apps Script), el `.patch` y los comandos de git.
   Los commits van en inglés.
6. **Si GitHub está atrasado** (el usuario aplicó un patch pero no hizo push), un patch contra GitHub choca con los
   cambios locales. En ese caso conviene entregar dos patches: uno solo con la versión nueva y otro acumulado, y
   pedir `git status` para elegir.

Comandos en **Windows PowerShell 5.1** (no acepta `&&`; `Copy-Item` necesita comas entre varios orígenes):

```powershell
cd "<carpeta del repo>"
git pull
git apply "..\agentic-fin-tracker-vX.Y.Z.patch"
git add -A
git commit -m "vX.Y.Z: <resumen en inglés>"
git push
```

## 6. Reglas de trabajo (las que han evitado o detectado errores)

**Calidad**
- **Reproducir antes de corregir.** Primero una prueba que falle con el error reportado; luego la corrección.
- **Pruebas de mutación** para cada protección nueva: copiar `src/` a una carpeta temporal, romper la línea que
  protege, correr `GS_ROOT=<carpeta> node --test tests/v1NN.test.js` y confirmar que la prueba falla. Si no falla,
  la prueba no protege nada y hay que mejorarla (varias veces el fixture no ejercitaba el caso real).
- **Cuando una prueba falla, verificar quién tiene razón.** Varias veces el error estaba en la prueba (un dato mal
  calculado, una fila mal ubicada) y el código era correcto. No ajustar el código para que pase una prueba equivocada.
- **Verificar con datos reales en memoria** cuando el usuario comparte un correo o PDF: pasarlo por el lector completo
  (`parseEmailMessage`), no solo por el extractor. Así se encontró que el pie de seguridad de QIK filtraba la compra.
- **El simulador solo lleva métodos que Apps Script tiene, con su nombre exacto.** Antes de agregarle uno, verificarlo en
  la referencia de Apps Script: v1.1.131 llamó `Range.clearNotes()` (es `clearNote()`), el simulador recibió el mismo nombre
  equivocado, todas las pruebas pasaron y la corrida real falló. Una limpieza o un detalle visual va en `try/catch` con
  registro: nunca debe detener una construcción.
- **Interfaces (diálogos, Wizard, panel):** además de las pruebas, ejercitarlas en un navegador real con Playwright
  (el HTML se obtiene del mock; `google.script.run` se simula) y revisar una captura.
- **Ser honesto con lo no verificable.** Lo que solo ocurre en Apps Script real (GOOGLEFINANCE, Drive, fechas pegadas
  desde Excel) se dice como hipótesis, se protege con verificaciones y registros, y se confirma con el usuario.

**Privacidad**
- **Nada personal en el repositorio** (es público): ni nombres, ni cuentas, ni tarjetas, ni montos, ni comercios de un
  usuario real. Los fixtures conservan la estructura del correo real con **datos inventados**.
- **Escanear antes de cada patch** con `grep` de los datos reales que se hayan visto en la conversación (nombres,
  números de cuenta, montos). Ese escaneo atrapó, por ejemplo, montos reales que habían quedado en comentarios.
  En una regresión, al revés: todos los nombres, cuentas y montos de la hoja real contra todos los archivos (v1.1.200: dos transferencias
  reales llevaban tres meses en una prueba). Lo que ya se subió sigue en el historial de git.
- Nunca subir `.eml`, estados de cuenta, ni archivos `.tsv` con datos de un usuario.
- `tests/v124.test.js` acepta en el código solo remitentes de dominios de bancos; al agregar un banco, agregar su
  dominio a esa lista.

**Diseño**
- **Una prueba que fija un comportamiento viejo** ("como antes") se cambia solo a propósito, con evidencia (ejemplo:
  v1.1.63, un código de autorización "US34K7" ya no cuenta como dólares) y explicando el porqué en la prueba.
- **Nada específico de un usuario en el código.** Categorías y reglas personales van en **Custom Rules** o se
  categorizan a mano. El catálogo de tarjetas lleva solo **condiciones públicas del producto**: la tasa es el cashback
  base; puntos, millas y promociones por día o con vencimiento van en la nota. Nunca límites de crédito, fechas de
  corte o de pago, ni costos de un titular (esos van en el Setup Wizard de cada quien).
- **Holdings (v1.1.117):** cada columna está en un solo mapa, `HC` (`07_investments.gs`); nada lee una columna por número.
  El texto del origen del precio ("live", "last known — possible 3-for-1 split") vive oculto en `HC.sourceRaw`: lo leen
  la espera de precios y el aviso de splits; la columna visible le agrega ✓ / ⚠. Portfolio History lee el valor de
  `HC.value`; T guarda el changepct oculto. Las pruebas leen las columnas por nombre (`tests/holdings_rows.js`).
- **Holdings se dibuja primero en papel (v1.1.190):** `refreshHoldings` construye sobre `sheetPaper()`, que anota lo que se le pide pintar; si es lo
  mismo que la última vez (`SHEET_STYLES`), solo escribe textos, fórmulas y el gráfico (`🎨 Holdings: …` en el registro dice cuál). Una llamada
  nueva en esa construcción falla en el papel hasta agregarla a `PAPER_*_LOOKS` (si pinta) o a `sheetPaper` (si escribe); lo que lea la hoja o guarde una propiedad va con
  `if (!sheet.paper)`. Nunca formato `'@'` en una celda que lleve fórmula: al reescribirla quedaría como texto. Una prueba sobre reconstruir usa `{ redraw: true }`.
- **TODAY de Holdings (v1.1.168):** `changepct` es el de la última sesión hasta que abre la siguiente. El título de la tarjeta y el de los
  movers salen de `sessionLabel()`, con el día de la última operación (`tradetime`) de la acción más grande, oculto en W7.
  El de una cripto (v1.1.185) es contra el último cierre diario de Coinbase, 00:00 UTC, como TradingView; el correo diario la valora a las 12:00 AM
  de aquí, a propósito.
- **Precios entre corridas (v1.1.196):** `updateLivePrices` (disparador, cada 5 min) toma el candado de las corridas solo si está libre; una corrida que lo encuentra a medias
  lo espera hasta 2 minutos (`livePricesBusy`; un turno tarda de 4 a 8 s, y se vio uno de 26.6: ~36 de los 90 min al día), porque si no, la de las 6 AM se saltaría. Lo esperado cuenta
  en el tiempo de la corrida (`RUN_STARTED_AT`, desde antes del candado: v1.1.197). Las fórmulas se quedan en Holdings: solo cambian sus mayúsculas (`respellQuotes`, número en
  `LIVE_PRICES.ask`) y lo que muestran mientras cargan (`withFallback`); el precio con que se verifican no cambia. Una fórmula nueva de precio en Holdings pasa por `ask` en
  `writeHoldingPositions`. Un error se registra y nunca se lanza: Google mandaría un correo por cada uno. El disparador se programa solo (`ensureLivePricesTrigger`).
- **Por año (v1.1.178):** las tarjetas de Holdings cuentan solo el año en curso; *By year* (`investmentYears`, `writeYearsBlock`) tiene una fila por año y otra por cuenta, en B:P sin usar F:H (plegadas en FHD). El valor
  de una cuenta al cambiar el año (`atTurn`): por saldo, su última Valuation (hasta 62 días antes); con posiciones, el día de Portfolio
  History más cercano al 1 de enero (25 dic.–3 ene.). Sin ese valor, el rendimiento es "—" y la nota nombra la cuenta.
- **El registro de cada año (v1.1.193):** `keepInvestmentYears` corre en cada `refreshHoldings`, antes de *By year*, que lee de ahí los años guardados.
  Un año *final* no se recalcula ni se reescribe: una corrección al cálculo no le llega sola (Status de su TOTAL a *preliminary* y Refresh). El Status se
  escribe de último (primero las posiciones): un corte en medio repite el año. Las tasas viven en la fila TOTAL (*Rate start* / *Rate end*) y pasan a
  `investmentYears` como `opts.rates`; sin ellas usa la de hoy, como antes. Empieza en 2026 (`FIRST_YEAR_KEPT`), a pedido. Una columna nueva
  va en `YC` / `YP`. Los precios históricos de GOOGLEFINANCE no se pueden leer desde Apps Script (#N/A): por eso un *Year gain* puede quedar vacío.
  `computeReturns` toma las mismas tasas (`opts.rates`; en los correos, `recordedRates`): sin eso, Holdings daba dos rendimientos para un mismo período.
- **Cada acción da formato solo a sus hojas (v1.1.193):** las de inversiones están en `investmentSheetStyles()`, la única lista; Refresh Investments usa
  `formatInvestmentSheets`. Recategorize desde el menú no las toca: las deja para la siguiente actualización (`forgetSheetStyle`). Los tabs se mueven solo
  si están fuera de lugar (`longestInOrder`): moverlos abre los ocultos. Una hoja cuyo aspecto dependa de sus datos pasa un `extra` a `styleIfChanged`.
  El registro toma las acciones de Portfolio History, que guarda el precio de la primera corrida del día (`keepFirstMarketData`: a las 6 AM, el cierre
  anterior): el del 1 de enero es el cierre del 31 de diciembre. Por eso, mientras el año es *preliminary*, difiere un poco de *By year*, que va en vivo.
  Desde v1.1.194, *Status* y las tasas van solo en la fila TOTAL, y las cuentas en orden (`yearAccountRank`: brokers, fondos, pensión) con un color
  por su lugar en Investment Accounts (`ACCOUNT_TINTS`; las de ahorro, los suyos: `SAVINGS_TINTS`, para no mover los demás; nunca verde, rojo ni amarillo, que ya significan algo).
  La última columna visible de una hoja no tiene una celda al lado que corte su texto: con ajuste de línea (`notesWidth`) o recorte (`subject` en `dataSheetLayout`; v1.1.200).
  Una lista desplegable (`setDataValidation`) va solo en las filas que la usan: en toda la columna, Sheets dibuja una flecha en cada fila vacía.
- **Cuentas de ahorro (v1.1.165):** Kind *Savings* en Investment Accounts. Su saldo es una fila Valuation del ledger, pero `computeHoldings` la
  aparta (`opts.savings` → `h.savings`; una fuera de Investment Accounts, por `unlistedSavings`: v1.1.200): no entra en totales, rendimientos, aportes, efectivo ni Portfolio History.
  En *Investment Years* (v1.1.200) va debajo del TOTAL, con Status *savings* (`yearSavings`): esa marca es lo que la aparta al releer la hoja (`readYearRecords`), de donde *By year* toma los años cerrados. No retienen el cierre
  del año: en uno *final*, `completedYear` completa solo esas filas y la suma hasta el 31 de marzo, con las tasas del registro. Su
  interés sale de Transactions (`savingsInterest`: el nombre exacto de la fila del estado; otro banco con otro nombre se agrega ahí). Quien lea las Valuation
  por su cuenta debe apartarlas también. BDI las llena desde el estado (`parsed.savings`); otro banco, devolviendo lo mismo.
- **Estados recibidos (v1.1.167):** cada estado leído que cuadra se anota en la propiedad `STATEMENT_LOG` (`noteStatements`), el último por
  tarjeta o cuenta; el correo diario lo compara con el último resumen enviado (`statementNotices`). Un lector nuevo no tiene que hacer nada
  si pasa por `parseStatementEmail`; si no, debe anotarlo como `captureFundStatements`.
- **Dos tamaños (v1.1.124):** 📊 Tracker › 🖥️ Display size, FHD o 2K / 4K (`displaySize()`, en las propiedades del script:
  el Setup Wizard reescribe Configuration). Holdings arma ambos desde `holdingsLayout()`; el ancho pone su panel derecho
  en X:AC, después de los auxiliares ocultos R:W. **Ninguna celda unida puede cruzar R:W** (los datos del gráfico van en
  U:V desde la fila 1 hacia abajo) y Accounts (antes Other accounts) comparte filas con las posiciones (su fecha oculta va en W, no en R).
  Pasada la Z, las letras salen de `columnLetter()`. La banda (v1.1.130): mes y año al centro, las tasas al extremo derecho;
  cada posición sale de `dashBand(wide)` (FHD: mes y año apilados en D:F, tasas en H:K; ancho: mes y año en H:K, tasas en U:X); las tasas siguen a Google (`RATE_GOOGLE`, fila 3 oculta) mientras `RATE_UPDATED` no tenga fecha. El Dashboard ancho (v1.1.125) deja izquierda B:F, centro H:K y los
  auxiliares M:R donde estaban, y pone el tercer panel (gráfico y tabla de meses, `MT`) en S:X; ahí la tabla de meses
  comparte filas con las categorías, así que no se pliega. La fila 3 oculta (v1.1.146): L el ritmo del mes en curso (el del correo),
  M el promedio de los otros meses, N los fijos por pagar (v1.1.175, por categoría y con los tres meses anteriores: `Year!W`, igual que `pendingFixed` del correo; `tests/v275.test.js` compara las cifras del Dashboard con las de los dos correos); mientras el mes corre, "vs. usual" muestra solo lo que pasó del mes usual completo, como el rojo de la barra (v1.1.169; antes, a esta altura). Un mes usual es el promedio de los OTROS meses
  (v1.1.147, `usualOf`: incluir el mes a medias lo bajaba), entre todos los que tienen algún gasto, no solo los de esa categoría
  (v1.1.163: así suman lo mismo que el TOTAL, y los correos usan la misma regla). De enero a marzo lo completan los últimos meses del año
  anterior (v1.1.174: hoja Year, R:V ocultas y su fila 3). Se calcula una sola vez, en `Year!P` (*Usual month*, v1.1.176), y el Dashboard lo lee de ahí; un mes negativo (un reembolso) se resta, igual que en los correos (v1.1.177). Una categoría **fija** con casi el mismo monto (±2 %, `USUAL_FIXED_MARGIN`) en los tres meses
  anteriores al elegido tiene ese monto, y los grupos, subtotales y TOTAL de esa columna suman sus categorías (v1.1.181); `Dashboard!M3` sigue siendo el promedio simple. La hoja Cards (v1.1.138) pone en el ancho las promociones en Q:U,
  en las filas de "Which card for what" (todas de 32 px): no se ocultan sus filas vacías, se dejan en blanco; los términos de
  cada programa van al lado de su tarjeta en "Credit cards" (v1.1.139, `cardTermsLayout`, por producto). Un cambio de
  diseño se hace en los dos tamaños. **Ancho:** en
  2560 al 100 %, Sheets deja ~2.390 px a las columnas; las visibles suman a lo más 2.360 (`tests/v226.test.js`).
- **Dashboard (v1.1.116, la maqueta aprobada):** izquierda B:F, derecha H:K, auxiliares ocultos en M:R; el mapa anual
  vive en la pestaña **Year**, de la que el Dashboard lee sus números (`Year!$C$n:$N$n`), y Year lee año, mes y tasas
  por sus nombres (se construye justo después de los controles). Ingresos y deducciones y la tabla de meses son grupos
  de filas plegados. Las tarjetas, "Which card for what" y las promociones van en la hoja **Cards**. Un bloque de la
  columna derecha comparte filas con las categorías: no se puede plegar (un grupo pliega filas enteras) ni ajustar texto
  (una celda con *wrap* estira la fila, y la categoría de al lado con ella; v1.1.111–112).
- **Reescribir una hoja (v1.1.187):** con `replaceRows`, una sola escritura, nunca borrar y luego escribir: un corte en medio pierde lo que solo esa hoja
  tiene. Antes de `rebuildDerivedSheets`, siempre `importTypedTransfers`. `cutAt` (`tests/v287.test.js`) corta la corrida antes de cada escritura.
  Lo editado en el Dashboard se guarda en `DASHBOARD_EDITS` mientras se reconstruye (`keepDashboardEdits`).
- **Una ventana que guarda lo escrito (v1.1.188)** hace dos llamadas: la primera solo guarda, con `saveFromWindow` → `{ ok, message }` (en la página,
  `saveFirst`, de `SAVE_FIRST_JS`), y la ventana se cierra solo si `ok`; la segunda (`finishSetup`, `finishInvestmentEntry`) actualiza las hojas con la
  ventana cerrada. Con una ventana abierta, el servidor no muestra avisos (`busy: ''`). Un texto que aparece al salir de un campo necesita su
  altura fija: mueve el botón que se está pulsando y el clic se pierde.
- **Una compra dividida es una (v1.1.189):** quien cuente compras o comercios en un recorrido de Transactions usa `splitIndex` / `joinSplitParts`
  (`11_split.gs`), y quien sume por comercio salta la fila *Split*: sus partes ya están (`cardRows`).
- **Comparar comercios (v1.1.200):** nunca por el texto exacto, que el banco cambia de un mes a otro: `storeKey` y `sameStore` (`04_sheetsWriter.gs`); para sumar,
  `storeEntry` y `storeList` (`06_monthlySummary.gs`). A una persona (transferencias), por su nombre exacto: dos pueden empezar igual.
- **Un solo *usual month* (v1.1.191):** `Year!P` y `usualMonth()` (`05_dailySummary.gs`, los dos correos) son la misma regla escrita dos veces: un cambio va en
  ambas (`tests/v291.test.js` las compara). Solo cuentan meses terminados. El ritmo de fin de mes no la usa: lo que falta por pagar es el promedio de
  los tres meses anteriores (`Year!W`, `pendingFixed`).
- **El mes usual desde cero cada enero (v1.1.201):** opción del Setup Wizard, apagada (`usualPerYear` en Configuration): `perYear` en `buildYearSheet` y en `usualMonth()`,
  también las dos a la vez (`tests/v301.test.js`). No toca lo que falta por pagar (`Year!W`, `pendingFixed`). A prueba: si se decide quitarla, buscar `usualPerYear`, `perYear` y `NO_USUAL_YET`.
- **El día a día es lo que se compra (v1.1.202):** `isDayToDay(type, cat)` (`05_dailySummary.gs`) deja fuera los costos fijos y toda transferencia, enviada o recibida. Lo usan el día
  típico, las compras grandes, el calendario mensual, los hábitos del año y el ritmo del mes (una transferencia cuenta una vez, no se multiplica por los días que faltan).
  El ritmo del Dashboard es la misma regla escrita en fórmulas (`Year!W`, filas variables): un cambio va en ambas (`tests/v302.test.js`, `tests/v275.test.js`).
- **La tasa y el mercado (v1.1.202):** Portfolio History guarda solo dólares; la tasa con que cada foto valoró los saldos en pesos va en la propiedad `SNAPSHOT_RATES` (`rememberSnapshotRate`,
  7 días). `changeByRate` saca de ahí qué parte del cambio del día es solo la tasa. Nunca deducirla de los saldos: el día que llega un estado, el aumento parecería tasa.
- **Una cifra en un recuadro de un correo (v1.1.202):** `summaryMoneyShort`, `summaryUsdTile` (sin centavos desde US$10) o `summaryUsdShort`; con centavos, tres recuadros no caben en un teléfono.
- **El correo anual (v1.1.202):** apagado hasta marcarlo (`notifyYearly`). Apps Script no tiene disparador anual: el suyo corre el 17 de cada mes y `sendYearlySummary` sale si no es
  enero. Va el 17 porque los estados de diciembre llegan hasta mediados de enero (el de la pensión, el 15). Sus inversiones se leen de Investment Years y Year-end
  Positions (`yearlyInvestments`), nunca se recalculan. A diferencia de los otros, un error se lanza otra vez, para que Google avise: no hay otro envío en un año. Gmail corta un correo de más de 102 KB: la prueba lo limita a 95.
  Las personas van por el número de cuenta de la transferencia si lo trae (`transferPerson`). Un correo cabe en un teléfono si no pasa de ~400 px de ancho mínimo: tres recuadros con cifras de más de 8 caracteres lo rompen.
- **Year-end Positions dice la cuenta y el Kind una vez (v1.1.202):** las repetidas llevan el formato `;;;` (`saidAbove`), pero **todas las filas conservan el valor**: la hoja se relee.
  Nunca vaciarlas ni unir celdas.
- **El correo del día 1 habla de un mes que terminó** (`s.monthOver`): nada de "this month", ritmo ni "more by".
- **¿Es el titular?** `sameHolder` (nombre completo; tolera cortes, Ñ perdida, iniciales y un apellido de menos), o `endsWithHolder` para la fila de un estado.
- **El nombre del usuario** (Setup Wizard, opcional) es `holderName()` (v1.1.192): '' si no lo dio, y entonces todo sigue como antes. Hoy solo lo usa
  Banreservas; serviría para los correos que no nombran al titular (sección 9).
- **El mismo dinero recibido, avisado por dos bancos (v1.1.192):** el recibo del que envía lleva `:RCPT:` en su TxRef, y `findReceiptPair` lo empareja con
  el aviso, el estado o la fila escrita a mano de otro banco. Otro lector de recibos ajenos usa la misma marca (y su banco en `namesTheSender`).
  Ese recibo no nombra tu banco, solo los últimos 4 de tu cuenta (`BANRESERVAS:RCPT:1111:…`, v1.1.195): la fila queda en BANRESERVAS hasta que lo diga el
  aviso de tu banco o el Bank que pongas en Transactions, y los siguientes a esa cuenta lo toman (`learnReceiptAccount`). Un recibo nunca entra en `index.incoming`.
- **Una propiedad o una hoja nueva** va en *Reset System* (`resetSystem`), o en lo que conserva: `tests/v288.test.js` falla si no.
- **Un texto que viene de fuera** (correo, reporte, lista) pasa por `cellText` antes de ir a una celda: si empieza con "=" o "+", Sheets lo toma por
  una fórmula (v1.1.187). Un texto propio tampoco empieza así.
- **El Investment Ledger se lee con `readLedger`** (v1.1.187), que da un solo nombre a cada cuenta; Portfolio History, con `readHistory(names)`.
- **Las hojas derivadas** (Bank Transfers, Incoming Transfers, Raw_<BANCO>) **se reconstruyen desde Transactions** en
  cada actualización. Cualquier lista de hojas en el código debe incluir a todas (un olvido dejó Incoming Transfers
  sin formato). Mejor aún: derivar las listas de una sola fuente, como `BANK_ORDER`.
- **La categoría de una transferencia está en dos hojas (v1.1.200):** Transactions y su hoja de transferencias. *Category written* (oculta, después del Id) guarda la que escribió el tracker:
  solo si la celda difiere de ella se editó ahí (`syncCategoryEditsFrom`). Una diferencia entre dos copias no dice cuál cambió: antes se deshacía lo cambiado en Transactions.
- **Las categorías (v1.1.70)** viven en `DEFAULT_CATEGORIES` con su grupo y si son fijas (`fixed`): el Dashboard y los
  dos resúmenes leen eso (antes cada uno tenía su lista y se separaron). El **orden en que se prueban las palabras
  clave es `CATEGORY_MATCH_ORDER`**, no el orden de la tabla: varias correcciones dependen de que una categoría se pruebe
  antes que otra (Delivery antes que Ride apps por "UBER EATS", Restaurants antes que Fuel por "BONJOUR TOTAL"…).
  Agregar una categoría: la entrada en `DEFAULT_CATEGORIES` (color de fondo único con contraste AA, lo verifica
  `tests/v128.test.js`), su lugar en `CATEGORY_MATCH_ORDER` si tiene palabras clave, y si reemplaza un nombre viejo, la
  entrada en `LEGACY_CATEGORIES` para que Recategorize mueva lo guardado. Un recorrido de filas en JavaScript que agrupe
  por categoría la lee con `canonicalCategory` (v1.1.144): `SUMIFS` no distingue mayúsculas y JavaScript sí. *Exclude*, *Investments & savings* y *Split*
  (v1.1.80) son reservadas: nunca son gasto (`isSpendingCategory`). Una fórmula nueva del Dashboard que filtre por
  categoría con `"<>Exclude"` debe excluir también *Split* (sus partes ya cuentan), y un recorrido nuevo de Transactions
  que busque avisos o compras originales debe saltarse las partes (`isSplitPart`).
- **Lo aprendido de las categorías a mano (v1.1.199):** `learnedCategories` (`04_sheetsWriter.gs`), solo en Recategorize y solo donde el tracker da *Unclassified*. No se guarda aparte: sale de las filas
  puestas a mano, que conservan en *Auto Category* la del tracker (si guardaran la aprendida dejarían de ser tuyas, y se perdería). Los nombres se comparan con `storeKey` (sin ciudad ni país);
  uno genérico o el nombre solo de una procesadora de pagos (`STORE_COMMON_WORD_RE`) no se aprende, y los códigos que cambian en cada cobro no cuentan (`withoutStoreCodes`, v1.1.200). Se descartó buscar cada tienda en la web: sin clave no hay un servicio que lo haga solo. 📘 Start here las lista (`learnedStores`).
- **Una configuración vieja debe seguir funcionando** sin abrir el Wizard (ejemplo: el ingreso adicional único se migra
  a la lista nueva y el Dashboard lo muestra sin quedar en 0).

## 7. Trampas conocidas de Apps Script

- **Diálogos HTML:** el script de cada ventana vive dentro de un *template literal* de JavaScript. Un apóstrofo dentro
  de una cadena del script del cliente (`'account's'`) rompe todo el script de la ventana sin error visible. Usar
  textos sin apóstrofo o comillas dobles. `tests/v141.test.js` compila el script de cada diálogo y verifica que cada
  botón llame a una función existente. **Las barras invertidas también:** dentro del template literal, `\B` y `\d` del
  script del cliente quedan como `B` y `d` (la regex no falla, solo no hace nada); escribir `\\B`, `\\d` (v1.1.80, el
  separador de miles de ✂️ Split). Y al editar con un heredoc de Bash, las barras se pierden igual: usar la herramienta
  de edición.
- **📘 Start here (v1.1.161):** una acción nueva va en tres sitios: `START_HERE_ACTIONS`, la función `act()` del panel y, si abre
  una hoja, `START_HERE_SHEETS`. Dos botones estuvieron muertos, sin error, por faltar en uno (`tests/v261.test.js` los ejecuta).
- **`TEXT()` con moneda:** en el formato, la D de `"RD$#,##0"` es el día de una fecha (`#VALUE!`). Escribir
  `"RD$"&TEXT(x,"#,##0")` (v1.1.112).
- **Un gráfico no dibuja filas ni columnas ocultas** (ni las de un grupo plegado) salvo con
  `setHiddenDimensionStrategy(SHOW_BOTH)`: sin eso, Sheets dice "Add a series" (v1.1.114).
- **Rangos con nombre:** se mueven con `NamedRange.setRange`, nunca se borran y recrean (`setNamedRangeSafe`): una
  fórmula de otra hoja que los nombraba puede quedar en error (v1.1.115, "Value (US$)" vacío en Holdings).
- **Fijar filas o columnas** que corten una celda unida falla ("you can't freeze … part of a merged cell") y detiene la
  construcción (v1.1.118, pestaña Year). El simulador de pruebas lo rechaza igual que Sheets.
- **Quitar un grupo plegado no muestra sus filas:** siguen ocultas. Al reconstruir una hoja con grupos, mostrar todas las
  filas (`showRows`) después de quitarlos (v1.1.119). **Cada grupo que se crea se anota** (`rememberSheetGroup`) y la
  siguiente construcción quita esos (`removeSheetGroups`; una hoja sin grupos anota que no tiene, v1.1.172): preguntar la profundidad fila por fila hasta la 600 costó
  ~160 s en Holdings (v1.1.134). Las alturas de fila también sobreviven a `clear()`: Holdings y el Dashboard las ponen en 21
  al reconstruir.
- **Un formato de número puede sobrevivir a `clear()` y `clearFormats()`.** La columna H del Dashboard conservó el `;;;`
  de la antigua columna auxiliar oculta (v1.1.113–115) y no mostraba ningún texto del panel derecho. Al reconstruir una
  hoja, `resetNumberFormats` da un formato visible solo a las celdas que siguen en `;;;` (v1.1.122–123). **No escribir
  `0.###############` en toda la hoja:** es lo que `getNumberFormat` dice del formato automático, pero escrito es un formato
  fijo; el gráfico de meses perdió el RD$ de sus etiquetas (v1.1.123). Una celda que importa (datos de un gráfico) lleva su formato. Para diagnosticar algo que
  se ve distinto en la hoja real que en el simulador, registrar `getDisplayValue`, `getNumberFormat` y el color de la celda.
- **Las notas y los bordes también sobreviven a la reconstrucción** (v1.1.131–132): quedaban las notas de diseños anteriores
  en celdas vacías y los bordes de las tarjetas del otro tamaño dentro de las tarjetas unidas de ahora (líneas grises).
  Toda hoja que se reconstruye llama a `clearSheetLeftovers` (bordes y notas); el simulador guarda notas y formatos como
  Sheets, y `tests/v232.test.js` busca bordes dentro de celdas unidas después de cambiar de tamaño.
  Aun así salían líneas dentro de dos tarjetas al actualizar, y **desaparecían al recargar la pestaña** (v1.1.155–159): no están en
  la hoja, las dibuja mal el navegador cuando los valores cambian en vivo, aun sin correr nada. Las tarjetas de Holdings **no llevan
  bordes laterales**: se distinguen por el fondo, alternado. Ante una línea rara, primero recargar la pestaña.
- **GOOGLEFINANCE no se vuelve a pedir solo (v1.1.196):** con el mercado abierto, los precios quedaron fijos más de 10 minutos. Recién pedido, en una hoja nueva, el dato tiene de segundos
  a 3 minutos; en una hoja que ya lo pidió, Google repite la respuesta y la renueva cada ~15 minutos, aunque la fórmula cambie de mayúsculas (registro del 30 dic.:
  11:42, 11:55, 12:10). La copia que exporta Drive puede traer precios más viejos que la hoja abierta: medir con la línea `💹 Prices` del registro. No prometer menos de ~20 minutos para acciones; menos que eso pide otra fuente. `tradetime` viene en la hora de cada bolsa, no en la de la hoja (`QUOTE_ZONES`).
- **GOOGLEFINANCE** tarda en cargar después de escribir la fórmula; mientras carga, la fórmula cae al último precio
  conocido. Holdings espera hasta que "Price source" diga *live* (`waitForLivePrices`). Un precio en vivo a más de 50 % del
  último conocido se descarta; ese último es el más nuevo entre la última operación y Portfolio History
  (`lastKnownPrice`, v1.1.153: comparar solo con la compra congelaba una acción que subió de a poco).
- **Límite de 6 minutos por ejecución.** Las corridas largas se detienen a tiempo, guardan lo leído y dejan los pasos
  pesados para la siguiente (`⏸` y `⏭` en el resumen). El registro de ejecución muestra el tiempo de cada fase (`⏱`).
  Un corte a los 6 minutos no ejecuta `finally`: desde v1.1.76 la corrida se registra como *unfinished* (con el paso en
  curso) antes de cada paso, y el resumen y 📘 Start here dicen dónde se cortó. **investments va antes de recategorize**:
  la foto del día en Portfolio History solo se puede tomar ese día; recategorize se rehace en la siguiente corrida.
- **Una llamada a un servicio dentro de un recorrido de filas** (`Utilities.formatDate`, `Session.getScriptTimeZone`,
  `getRange`) cuesta entre ~1 y ~10 ms según la mañana: con miles de filas, de 24 s a 4½ minutos el mismo trabajo
  (v1.1.91). El día de una fecha se saca con `normalizeDateForCompare`, que lee la zona horaria una vez y recuerda cada
  instante; no llamar a `Utilities.formatDate` por fila.
- **Una ventana (`ui.alert`) detiene la ejecución hasta que se cierra**, y Executions cuenta esa espera: una ventana
  abierta 6 minutos termina en "Timed Out" aunque el trabajo haya terminado. Dentro de `withRunLock()` además retenía
  el candado (una corrida de las 6 AM en ese rato se saltaba). Desde v1.1.77, `safeAlert()` dentro del candado guarda
  el mensaje y `withRunLock()` lo muestra después de soltarlo. **Dentro de `withRunLock()`, siempre `safeAlert()`,
  nunca `ui.alert()` directo** (lo verifica `tests/v177.test.js`).
- **Gmail `getPlainBody()`** convierte el HTML del banco a texto a su manera; los extractores trabajan sobre el texto
  **aplanado** (espacios simples) para no depender de cómo reparte las celdas de una tabla.
- **Correos con la parte de texto vacía:** algunos bancos mandan la parte `text/plain` vacía y todo en el HTML (LAFISE
  "¡Transferencia exitosa!"). `emailPlainText()` lee entonces el HTML con `htmlToPlainText()`. Al revisar un `.eml`,
  mirar si la parte de texto tiene contenido: si no, el fixture es el HTML (como `lafise_transferencia_exitosa_html`).
- **Gmail escribe las negritas como `*texto*`** (`*COMERCIO: *UBER*EATS`, `*RD$ 20.00*`), solo las de `<b>` y
  `<strong>`, no las de `font-weight:bold`. Para emular el texto de Gmail desde un `.eml`, reemplazar cada `<b>`/`<strong>`
  por `'*' + texto + '*'` **pegado al texto** (un fragmento aparte mete saltos de línea que Gmail no pone) y no convertir
  los estilos (v1.1.70: hacerlo inventó un comercio falso). **Los fixtures deben llevar las marcas** donde el correo real
  tiene negritas: sin ellas, las pruebas pasaban con correos que en la vida real fallaban (v1.1.62). Los extractores
  nuevos leen con `flatText()`, que quita esas marcas. La hoja Unrecognized muestra el texto tal como lo entrega Gmail:
  es la mejor referencia.
- **Fechas:** `new Date('2026-08-28')` es medianoche UTC, que en Santo Domingo es el día anterior. Un texto
  `yyyy-mm-dd` se toma como su día (`normalizeDateForCompare`).
- **Filas escritas a mano** en Bank Transfers e Incoming Transfers se importan a Transactions antes de reconstruir la
  hoja. Una vez, filas pegadas desde Excel quedaron sin fecha en una corrida que además murió por tiempo, y **no se
  pudo reproducir**. Quedó una verificación posterior al guardado que corrige la fecha y deja en el registro la línea
  "⚠️ … please report this line". Si aparece, investigar con esa evidencia. **Una fila copiada trae el Id oculto de la original** (v1.1.192): se
  pasaba por guardada y se borraba. Cada camino que descarte una fila escrita a mano debe guardarla, llevarla a Unrecognized o avisar.
- **Fechas en el harness de pruebas:** el script corre en otro *realm* de V8; un `Date` creado en Node no pasa
  `instanceof Date` dentro del script. Los stubs que devuelven fechas deben crearlas con el `Date` del contexto (v1.1.85:
  `Utilities.parseDate` no lo hacía y una prueba de v1.1.67 empezó a fallar sola al pasar 35 días). **El harness usa el
  día real:** una prueba con fechas fijas de un fixture que pasa por una regla de "días desde…" (90 días de
  `SANITY_MAX_AGE_DAYS`, 35 de Uber) se rompe sola con el calendario (v1.1.96: una de v1.1.29, el 8 de dic.). Pasar el día
  como parámetro, fijarlo con `load({ now: '2026-12-18' })` (v1.1.186), o probar algo que no dependa de él. `GS_NOW=2027-01-02 npm test` corre
  toda la suite como si fuera ese día: hacerlo al agregar una prueba con fechas.
- **Pruebas en Windows:** desde v1.1.66, `.gitattributes` fija LF en todo el repo, como en CI. Antes, con
  `core.autocrlf=true`, el checkout quedaba en CRLF y fallaban pruebas que buscan `\n` en un fixture y `bundle:check`.
  Un checkout anterior a ese cambio sigue en CRLF hasta renovarlo (`git rm -r --cached -q .` y `git reset --hard`, con
  el árbol limpio). En Windows, `npm run test:bundle` no corre (cmd no entiende `GS_BUNDLE=…`): usar Git Bash.
- **Hojas ocultas (v1.1.80):** cada recategorize oculta las Raw_<BANCO>, las de configuración (`SETTINGS_TABS`) y
  Portfolio History (`AUTO_HIDDEN_SHEETS`). Una hoja oculta se lee y reconstruye igual, pero un enlace de un correo no
  la abre: por eso Custom Rules (los resúmenes enlazan a ella) y el Investment Ledger (se edita a mano) no se ocultan.
- **No editar la hoja mientras corre el tracker.** Las corridas largas (`withRunLock(fn, { protect: true })`) protegen
  **solo con aviso** las 4 hojas donde editar pierde datos (`runProtectedSheets`) y la quitan al terminar. Solo se tocan
  las protecciones con `RUN_PROTECTION_MARK` (una del usuario se respeta); la que deja una corrida cortada la quita la
  siguiente o `onOpen` (más de 7 minutos). Una hoja nueva donde el usuario escriba filas que la corrida lea o reescriba
  debe entrar en `runProtectedSheets`.
- **Contraseña de los PDF (v1.1.97):** va en `getUserProperties()` (solo la lee la cuenta que la guardó; las del script las
  lee cualquier editor). Una contraseña puede ser la *de usuario* o la *de propietario* del PDF (BDI, cuentas): probar ambas. **Nunca** en la hoja, el registro, un error, `prefillJson` ni el repo. Una muestra cifrada se abre
  en memoria, con la contraseña fuera del repo.
- **IBKR:** el token y el Query ID van en las propiedades del script, nunca en una hoja, el registro ni el repo; el
  token viaja en la URL, así que **nunca registrar URLs de IBKR** (los errores de red solo nombran el host). La Flex
  Query debe tener Period = "Last 30 Calendar Days": el Web Service usa el período guardado en la query (uno de 1 día
  pierde lo que una corrida no lea; `ibkrPeriodWarning` lo avisa). IBKR va en Investment Accounts **sin palabra de
  depósito** (contaría la transferencia del banco dos veces). Un ETF que GOOGLEFINANCE no cotice con su ticker va en
  `PRICE_SYMBOLS`. IBKR arma el reporte de noche: un movimiento aparece al día siguiente. HAPI no avisa los **splits**:
  se registran con una fila Split en el Investment Ledger (Holdings y el resumen piden la fila).
- Para diagnosticar en la hoja real, una técnica útil: un archivo temporal `Diagnostico` en Apps Script con una función
  que llame a las funciones del tracker (que son globales) y registre resultados paso a paso; se borra al terminar.

## 8. Cómo agregar un banco o un formato nuevo

1. Pedir al usuario el **correo original**: en Gmail, ⋮ › *Show original* › *Download original* (`.eml`). Uno por
   cada tipo de alerta (consumo, transferencia enviada, recibida…).
2. Verlo con el lector completo, en memoria, sin guardar el contenido en el repo.
3. En `03_gmailMonitor.gs`: una entrada en `BANK_PATTERNS` (`name`, `fromDomain` —el dominio completo de la dirección, o una lista: `senderIs`, v1.1.187—,
   `searchQuery`, `extractors`, `keywords`), el banco en `BANK_ORDER`, y si hace falta, el asunto en
   `TYPE_SUBJECT_KEYWORDS` (el asunto decide el tipo antes que el cuerpo).
4. Fixture en `tests/fixtures/` con la estructura real y datos inventados; pruebas con mutaciones; dominio del remitente
   en la lista de `tests/v124.test.js`.
5. Si tiene tarjetas, sus productos en `CARD_PRODUCTS` (solo condiciones públicas).

## 9. Pendientes y limitaciones conocidas

Solo lo que sigue abierto: qué falta y qué lo resolvería. El porqué y la historia de cada punto están en el CHANGELOG
(la versión entre paréntesis).

**Por construir**
- **Promociones (v1.1.101–106):** por mes (v1.1.106: `banks.<BANCO>.published`; la tarea corre los lunes y los días 1–5;
  falta confirmar dónde publica BDI sus promociones mensuales). BANESCO, BDI y LAFISE en `data/promotions.json` (cómo se actualiza:
  `tools/promotions-update.md`; la tarea programada abre un PR, nunca escribe en `main`). Popular y BHD rechazan las
  lecturas automáticas (403): no se rodea el bloqueo; van a mano en la hoja. Falta: los reglamentos PDF de LAFISE
  (tarjetas y topes; usan *object streams*, que `09_pdfText.gs` no lee) y usarlas en "Which card for what".
- **Tarea de promociones:** lee los tres bancos desde el 23 dic. (sus sitios se permiten en la red del entorno, en claude.ai/code). El correo diario avisa si la
  lista no tiene nada vigente (`promotionsGap`, desde el día 6 y los lunes; v1.1.200). Una categoría más nueva que alguna versión en uso va en `alsoCategories` (v1.1.190), nunca en `categories`. Su PR cambia solo `data/promotions.json`: las pruebas usan una copia fija (v1.1.189). `bdi.com.do/tarjetas-de-credito/` da 404.
- **Retiros de efectivo (v1.1.169):** son gasto, pero no compras con tarjeta: `isCashWithdrawal` los saca de millas, cashback y promociones.
- **Programas de tarjeta (v1.1.105):** una tarjeta nueva del catálogo con cashback necesita su entrada en `CARD_PROGRAMS`
  (y, si paga un tipo de gasto nuevo, una fila en `SPENDING_KINDS`): de ahí salen la tabla y los cálculos de los resúmenes.
- **Pagos de tarjeta (v1.1.104):** el monto y la fecha salen del estado de BDI, BANESCO y BHD; LAFISE y QIK dan solo el día
  del Setup Wizard (su PDF separa etiquetas y valores). Al agregar un lector de estado de tarjeta, que devuelva `due`.
- **Escala del ISR de 2027:** `DR_PAYROLL_PARAMS` (`01_main.gs`) solo tiene 2026. La Ley 30-26 cambia la escala desde
  2027 (exención hasta RD$480,000, un tramo nuevo de 27 %); mientras no haya entrada 2027, el modo automático usa la de
  2026 y el Wizard lo avisa (`stale`). Agregarla cuando DGII y TSS publiquen los valores, con su fuente.
- **Estado de la tarjeta de Popular:** se abre con la cédula, pero no trae balance anterior ni totales con qué cuadrarlo
  (v1.1.97); se filtra (`ignore`).
- **Varias tarjetas por banco (v1.1.78):** el Wizard acepta hasta 4, pero Transactions no guarda con cuál se compró
  (los correos sí lo dicen; LAFISE nombra el producto y los últimos 4). "Which card for what" (`cashbackMatrixFor`)
  sigue escrito para los programas de LAFISE, BANESCO y BHD; otra combinación necesitaría una tabla generada del
  catálogo. El cashback por categorías (topes, mínimos, días) solo está en la nota del catálogo.
- **IBKR, *Corporate Actions*** (splits) no se leen; la comparación con Open Positions avisaría la diferencia de acciones.
- **Texto de Unrecognized cortado a 300 caracteres** (`04_sheetsWriter.gs`): a veces corta lo importante (BHD,
  v1.1.69). Ampliarlo hace las filas más altas: revisar cómo se ve en la hoja real.

**Esperan una muestra (`.eml` o PDF)** — con ella, reproducir en memoria con `parseEmailMessage` y decidir
- **BANESCO:** transferencia **recibida** con la plantilla nueva de `canalesdigitales@` (v1.1.80; hoy la lee el lector
  viejo y el asunto la marca como ingreso), una enviada entre cuentas propias o en dólares; comisiones o cargos en el
  estado de ahorros (agregarlos a `TRANSFER_FEE_RE`); estado de ahorros en dólares con el formato de sept. 2026
  (`US$` en cada monto se supone, v1.1.68); estado de la tarjeta con una fila en US$ (hoy va a
  Unrecognized, v1.1.85; los intereses y cargos ya se leen, v1.1.120); si Banesco avisa el cashback por correo.
- **LAFISE:** estado de la tarjeta Visa Gold y un pago a la tarjeta en pesos (v1.1.79; con otro estado, revisar si el
  balance anterior "0.00" era un saldo a favor); un voucher que no sea "Compra" (devolución, reverso; hoy va a
  Unrecognized con el tipo, v1.1.83); "¡Nuevo depósito!" entre cuentas propias (si llega junto con "¡Transferencia
  exitosa!", emparejar por referencia: `LAFISE:IN:<n>` vs. `LAFISE:<n>`, v1.1.86); "¡Transferencia exitosa!" a un
  tercero (¿nombra al beneficiario?); "Aviso de transferencia en banco local" **exitoso** (solo hay fallidos).
- **QIK:** un reembolso real en el estado y en qué total cuenta (v1.1.72); el estado de la **cuenta de ahorro** (para
  sus transferencias).
- **IBKR:** un dividendo con su retención y una venta reales (v1.1.80; hoy según la documentación).
- **BDI, estado de la tarjeta:** uno con un pago, cashback o consumos en US$ (v1.1.97; el texto no dice en qué columna va
  cada monto: los créditos se reconocen por el concepto y, si no cuadra, va a Unrecognized).
- **BDI, transferencia de otro cliente de BDI a tu cuenta en otro banco (v1.1.200):** si pone tu correo, llega solo el aviso al beneficiario ("Pagado Por" otra
  persona) y hoy se guarda como enviada, a tu nombre. Con uno real, leerlo como recibo ajeno (`:RCPT:`, `holderName()`).
- **BDI, consumos (v1.1.184):** un correo con estado REVERSADA o ANULADA (solo, va a Unrecognized; junto a otra fila, se omite): si anula una
  compra ya guardada, debe restarla como DEVOLUCION.
- **BANESCO y POPULAR, consumos (v1.1.186):** uno con estado Reversada, Anulada o Pendiente: ver si resta una compra ya guardada.
- **BHD, transferencias (v1.1.186):** una a un tercero (se supone la misma plantilla) y una «entre mis productos» a un préstamo propio (hoy Exclude,
  como a cualquier cuenta propia: si es la cuota, ponerle la categoría a mano).
- **BHD, estado de la tarjeta (v1.1.150–152):** uno con intereses o una devolución de un comercio (los conceptos son supuestos; uno
  desconocido va a Unrecognized; "ANULACION COMPRA", los US$ y los cargos ya se leen. Con la tarjeta en 0, el "balance
  anterior" impreso es el del primer día con movimientos), y cuál de los montos es el pago mínimo (el texto no trae etiquetas).
- **Otros sin muestra:** bienvenida de BDI (hoy se filtra por palabras), consumos de Scotiabank en DOP, consumos con
  débito de Banreservas y otros recibos de su app, correos de BHD con varias transacciones agrupadas, consumos de BHD
  sin comercio y transferencias recibidas en Popular leídas como enviadas (ambos vistos en otro archivo, oct. 2026), un
  estado de fila de Popular distinto de los conocidos (agregarlo a `POPULAR_ROW_BY_STATUS_RE`),
  recibos de Uber en español, propinas añadidas después del viaje y viajes en otra zona horaria (v1.1.67).

**Por confirmar en la hoja real**
- **Año del Dashboard (v1.1.95):** que la lista de F4 acepte el año como número sin marcarlo inválido, y que el 1 de
  enero, con *Current year*, el Dashboard muestre enero de 2027.
- **IBKR:** cuánto tarda en preparar el reporte a las 6 AM (si el resumen dice "⏳" a diario, pedirlo antes); el aviso
  del vencimiento del token (v1.1.89) cuando se acerque la fecha.
- **TODAY (v1.1.168):** que antes de la apertura diga "LAST SESSION · <fecha>" y cambie a TODAY después (que `tradetime` no traiga ya el
  día de hoy en el *pre-market* es una hipótesis). Si dice "DAY CHANGE", Google no dio la fecha.
- **Precios entre corridas (v1.1.197):** que las corridas de las 6 AM salgan completas con el disparador activo; si coincidió con un turno, el registro dice `💹 Waited … s for the live prices`.
- **By year (v1.1.178):** que en enero de 2027 la fila de 2026 tenga rendimiento (necesita una corrida entre el 25 dic. y el 3 ene.).
- **El registro de cada año (v1.1.193):** 2026 ya sale *preliminary* y toma la tasa escrita (29 dic.). Falta: que con los estados de diciembre pase a
  *final* desde el 8 de enero, que ninguna cifra de 2026 cambie después, y que *By year* lo muestre como quedó.
- **La línea de la tasa en el correo diario (v1.1.202):** que salga desde el segundo día con esta versión y que las dos partes sumen el cambio.
- **Resumen anual (v1.1.202):** el envío automático del 17 de enero de 2027, y si para entonces el año ya es *final*.
- **Splits (v1.1.81):** que Price source muestre "possible 3-for-1 split" y que, con la fila Split, la acción pase a *live*.
- **Resumen diario:** que los umbrales del "día típico" (60 días, percentil 90, 3×; constantes `SUMMARY_*` en
  `05_dailySummary.gs`, v1.1.64) se sientan bien; que *Day change* (`changepct`) a las 6 AM sea el de la sesión
  anterior (la foto del 4 nov. traía 0 en todas las acciones de EE. UU.) y que `UrlFetchApp` reciba las velas de
  Coinbase (v1.1.74).
- **Resumen diario lento (20 y 22 nov., v1.1.90–91):** el 20 se cortó a los 6 minutos sin correo; el 22 tardó 270 s
  (investments 64 s, brief 151 s, build 51 s; Coinbase 0 s). Causa encontrada: dos llamadas a Apps Script por fila al
  sacar el día de una fecha (~23.000 por resumen); v1.1.91 las deja en ~300. Confirmar con las líneas `⏱ summary › …`
  de los próximos días que cada paso queda en pocos segundos; si alguno sigue alto, contar sus llamadas antes de cambiar nada.
- **Conciliación de estados de tarjeta:** si una alerta llega con más de 3 días de atraso (`CARD_STATEMENT_MATCH_DAYS`),
  el consumo queda dos veces; el registro lo dice ("Only in the statement").
- **LAFISE:** que `getPlainBody()` devuelve vacío para "¡Transferencia exitosa!" (hipótesis de v1.1.66).
- **Scotiabank (v1.1.61):** los consumos que no aparecían se leen bien en memoria; hipótesis: el banco estaba sin
  marcar en la configuración (el resumen nombra los bancos sin marcar que tienen correos).
- **Categorías (v1.1.70–71):** cuánto queda en *Unclassified*; lo que se repita va a Custom Rules o, si es un comercio
  público, a las palabras clave (probar que no atrape otra cosa: una palabra de más de 4 letras coincide *dentro* de
  otras, "EXITO" en "TRANSFERENCIA EXITOSA"; nombres genéricos y procesadores de pago, a Custom Rules).

**Límites conocidos (y qué hacer)**
- **Tiempo de la corrida de las 6 AM:** ~2 min (17 nov., v1.1.87–88); 299 s el 18 dic., sin nada nuevo. De madrugada cada llamada a Sheets
  es varias veces más lenta que de tarde: se recortan llamadas. Desde v1.1.173 solo se da estilo a las hojas que cambiaron
  (`styleIfChanged`, propiedad `SHEET_STYLES`; "🎨 Styled: …"): un cambio de estilo en el código llega con la versión, y una hoja nueva con
  estilo debe pasar por ahí (Holdings, desde v1.1.190, con su papel), y quien haga `clear()` de una, llamar a `forgetSheetStyle` (v1.1.174). Confirmado: 102 s el 21 dic. y 74 s el 28. Si vuelve a acercarse a 6 minutos, mirar qué
  línea `⏱ <paso> › <parte>` creció antes de cambiar nada (lección: contar llamadas a Sheets antes de suponer qué es
  lento). El formato del Dashboard tarda ~80 s en hojas grandes (no corre a diario);
  el de las hojas de datos, ~39 s en un Refresh Investments (18 dic.): `⏱ data sheets › styles` y `› column widths` (v1.1.172) dicen cuál pesa.
- **Fotos de inversiones (v1.1.74–81):** una acción comprada ese día suma 0 su primer día; si la **primera** corrida del
  día es después del cierre, esa sesión cuenta 0 (se arreglaría guardando `tradetime`); un resumen enviado antes de la
  corrida de las 6 AM usa la foto del día anterior.
- **Un pago a la tarjeta desde otro banco** puede salir dos veces en "💳 Credit card payments" (QIK, BANESCO), sin
  tocar el gasto.
- **Transferencias cuyo correo no nombra al titular** (recibidas en Banreservas y Scotiabank, BDI a otra cuenta BDI,
  BANESCO con el nombre abreviado, LAFISE "¡Nuevo depósito!"): no se sabe si son propias; una Custom Rule con el nombre
  propio (como lo escribe el banco) las vuelve Exclude.
- **Pagos de préstamo** (Scotiabank, Banreservas) son gasto (*Loan payments*): si la cuota también está como deducción
  en el Setup Wizard, se cuenta dos veces.
- **Un gasto único en una categoría fija** infla el ritmo de fin de mes de los tres meses siguientes (por eso
  reparaciones y equipo van en Shopping & home).
- **Filas guardadas mal por versiones viejas** no se corrigen solas (la fila no guarda el correo): borrarlas y correr
  *Monitor by Date Range* en sus fechas. Aplica a consumos de POPULAR sin comercio (antes de v1.1.71; 📘 Start here los
  cuenta), vouchers de LAFISE con comercio falso (antes de v1.1.84), retenciones de Uber (antes de v1.1.67; mes por
  mes) y transferencias de BANESCO guardadas dos veces, por correo y por el estado (antes de v1.1.66; borrar la del
  estado). Una transferencia de alguien con tus dos primeros nombres quedó en Exclude (antes de v1.1.189): basta con cambiarle la categoría. Lo mismo para una fila de un estado de cuenta borrada a mano: la corrida diaria ya no relee ese estado (v1.1.87).
- **Estados de cuenta:** cerrar un mes de BANESCO a mano antes del estado = escribir lo que falta y el impuesto del mes
  en **una** fila fechada el último día; si las filas y el estado llegan en la misma corrida, queda la del estado
  (v1.1.80).

## 10. Dos usuarios, un repositorio

El código es el mismo para ambos: lo que cambie uno sirve al otro. Para no divergir:
- Todo cambio parte de la **última versión de GitHub** (`git pull` antes de empezar).
- Cada versión actualiza **este archivo** (estado, bancos, trampas, pendientes) además del CHANGELOG. Así, el
  siguiente Claude, en Claude Code o en el chat, parte del contexto más reciente sin pasarse archivos a mano.
- Nada personal en este archivo: es público, como el resto del repositorio. Lo de cada uno va en `CLAUDE.local.md`.
