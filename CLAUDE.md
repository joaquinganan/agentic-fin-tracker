# Agentic Finance Tracker — contexto para trabajar en el proyecto con Claude

> **Este archivo es el contexto compartido del proyecto.** Claude Code lo carga automáticamente al abrir el
> repositorio; en una conversación de Claude, adjúntalo (o agrégalo al conocimiento de un Proyecto) y pide que lo lea
> antes de cualquier cambio. Está al día con la **v1.1.86** (14 de noviembre de 2026). **Se actualiza en cada versión,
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
envía un resumen diario y otro mensual por correo. También lleva inversiones (órdenes y dividendos de HAPI desde sus
correos, fondos y pensión por saldo), lee estados de cuenta en PDF (Banesco —ahorros y tarjeta—, QIK y LAFISE) y tiene un panel **📘 Start here** que
verifica la configuración. Es de un solo usuario por hoja: cada persona instala su propia copia en su cuenta de Google.

## 2. Estado actual (v1.1.86)

- **474 pruebas** en Node (sin dependencias), que corren dos veces: sobre `src/` y sobre el archivo único `dist/`.
- **CI** (GitHub Actions, Node 22 y 24): pruebas, verificación de que `dist/` corresponde a `src/`, y pruebas sobre `dist/`.

| Archivo (`src/`) | Responsabilidad |
|---|---|
| `01_main.gs` | Menú, corridas (diaria y por rango de fechas), Setup Wizard, configuración, disparadores. |
| `02_categorizer.gs` | Categorías (25 en 8 grupos, cuál es fija), orden de las palabras clave (`CATEGORY_MATCH_ORDER`), categorías automáticas de transferencias, nombres viejos (`LEGACY_CATEGORIES`), paleta de colores. |
| `03_gmailMonitor.gs` | Búsqueda en Gmail, `BANK_PATTERNS` (un bloque por banco), extractores por formato, filtros (promociones, no transaccionales, rechazados), lectura de estados de cuenta. |
| `04_sheetsWriter.gs` | Guardado en Transactions, recategorización, hojas derivadas (Bank Transfers, Incoming Transfers, Raw_<BANCO>), Dashboard, estilos, Unrecognized, catálogo de tarjetas (`CARD_PRODUCTS`). |
| `05_dailySummary.gs` / `06_monthlySummary.gs` | Correos de resumen diario y mensual. |
| `07_investments.gs` | Ledger, Holdings, Portfolio History, rendimiento, HAPI, formularios de saldos y de posiciones. |
| `08_startHere.gs` | Panel 📘 Start here (lista de pasos que se verifica sola = health check). |
| `09_pdfText.gs` | Lector de PDF en JavaScript puro (inflate, fuentes, posiciones de texto). Sin Drive API. |
| `10_ibkr.gs` | Interactive Brokers: conexión al Flex Web Service (🔗 Connect IBKR), lector del XML de Flex, reporte → Investment Ledger y comparación con IBKR. |
| `11_split.gs` | ✂️ Split Transaction: un movimiento repartido en varias categorías (la fila queda como *Split*; las partes, `split:<id>:<n>`). |

## 3. Instalar y actualizar

- Se instala pegando **un solo archivo**, `dist/FinancialTracker.gs`, como único archivo de código del proyecto de Apps
  Script (Extensions › Apps Script). La línea 2 dice la versión.
- Actualizar = seleccionar todo en ese archivo, pegar la versión nueva y guardar.
- `dist/` se genera con `npm run bundle` a partir de `src/`. **Nunca editar `dist/` a mano.**

## 4. Bancos y formatos soportados

| Banco | Qué lee | Remitente |
|---|---|---|
| LAFISE | Consumos (tres plantillas; la tercera, "Voucher Digital por Consumo", solo HTML, v1.1.83), pagos de tarjeta, transferencias enviadas (app —"¡Transferencia exitosa!", solo HTML; "entre tus cuentas", Exclude— y "Aviso de transferencia en banco local" de la banca en línea: los fallidos se descartan; a una cuenta propia, Exclude), transferencias entrantes (Pagos al Instante, y "¡Nuevo depósito!" de la app —solo HTML; quién envía es solo un nombre, nunca se toma como propio—, v1.1.86), **estado de cuenta de la tarjeta en PDF** (dólares y pesos; lo ya guardado por su alerta no se repite, como en QIK; v1.1.79) | bancolafise.com, digital@ y bancanet@notificaciones.lafise.com, notificacioneslafisedo@lafise.com.do, PagosAlInstanteMT103@lafise.com, info@lafise.com.do (solo el estado de cuenta) |
| BANESCO | Consumos, transferencias enviadas y recibidas (el correo no nombra al remitente, solo su banco), **estado de cuenta de ahorros en PDF** (todos los créditos y, desde v1.1.80, todos los débitos —el impuesto de 0.15 % en una fila por mes—; uno ya avisado por correo o escrito en Bank Transfers / Incoming Transfers no se guarda otra vez, v1.1.66/v1.1.80; formato de sept. 2026 con `RD$` en cada monto, v1.1.68), **estado de cuenta de la tarjeta en PDF** ("Estado de Cuenta Tarjeta Banesco", `cardStatement`; lo ya guardado por su alerta no se repite, como en QIK; v1.1.85); plantilla nueva de transferencias desde `canalesdigitales@` ("Hola <nombre> - Transferencia enviada", la moneda después del monto, v1.1.80) | notificaciones@banesco.com.do, estadodecuenta@banesco.com.do, canalesdigitales@banesco.com.do (solo asuntos con "transferencia") |
| BHD | Consumos (tabla con varias filas; "Denegada- …" se filtra como rechazada, v1.1.69), transferencias | bhd.com.do |
| POPULAR | Consumos (el comercio puede caer en la línea siguiente a la fecha: el texto se corta a ~76 columnas; v1.1.71), Código Cash | popularenlinea.com |
| BDI | Consumos (tabla, solo filas APROBADA), transferencias interbancarias enviadas ("[Salida]") y recibidas ("Recibida"), pago de tarjeta desde la cuenta (también el comprobante "BDI Online", en columnas, v1.1.69), transferencia a otra cuenta BDI ("BDI Digital: Comprobante de Transacción", a menudo un cambio de moneda; v1.1.70) | bdi.com.do |
| SCOTIABANK | Autorizaciones con tarjeta, Pagos al Instante recibidos, transferencias enviadas (a terceros; a cuentas propias: a la tarjeta es pago de tarjeta, a un préstamo es gasto, a otra cuenta es Exclude; v1.1.69) | alertas@scotiabank.com |
| QIK | Consumos con tarjeta de crédito, retiros con Código CASH, **estado de cuenta de la tarjeta en PDF** (consumos sin alerta, pago a la tarjeta, cashback, reembolsos; lo ya guardado por su alerta no se repite, v1.1.72) | notificaciones@qik.do, no-reply-qik@qik.com.do |
| BANRESERVAS | Transferencias enviadas (con impuesto aparte), retiros TuEfectivo, transferencias recibidas, pagos de préstamo desde la app y depósitos en oficina ("Dep de ahorros sin libreta"; propio si el depositante es el titular) (v1.1.69) | NotificacionesTuBancoApp@banreservas.com, notificaciones@banreservas.com |
| HAPI (inversiones) | Órdenes (mercado y límite), dividendos, avisos de depósito | hapi.trade |
| IBKR (inversiones) | Flex Web Service, no correos (su aviso de depósito oculta el monto). v1.1.80: depósitos, retiros, compras y ventas, dividendos (netos), intereses y cargos al Investment Ledger, comparados con el Cash Report y Open Positions | API `ndcdyn.interactivebrokers.com` (token en las propiedades del script) |
| Uber (recibos, no es banco) | Recibo de viaje ("… trip with Uber"): lo cobrado a cada tarjeta y la hora del pedido; corrige los avisos de viajes del banco (v1.1.67) | noreply@uber.com |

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
- **Interfaces (diálogos, Wizard, panel):** además de las pruebas, ejercitarlas en un navegador real con Playwright
  (el HTML se obtiene del mock; `google.script.run` se simula) y revisar una captura.
- **Ser honesto con lo no verificable.** Lo que solo ocurre en Apps Script real (GOOGLEFINANCE, Drive, fechas pegadas
  desde Excel) se dice como hipótesis, se protege con verificaciones y registros, y se confirma con el usuario.

**Privacidad**
- **Nada personal en el repositorio** (es público): ni nombres, ni cuentas, ni tarjetas, ni montos, ni comercios de un
  usuario real. Los fixtures conservan la estructura del correo real con **datos inventados**.
- **Escanear antes de cada patch** con `grep` de los datos reales que se hayan visto en la conversación (nombres,
  números de cuenta, montos). Ese escaneo atrapó, por ejemplo, montos reales que habían quedado en comentarios.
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
- **Las hojas derivadas** (Bank Transfers, Incoming Transfers, Raw_<BANCO>) **se reconstruyen desde Transactions** en
  cada actualización. Cualquier lista de hojas en el código debe incluir a todas (un olvido dejó Incoming Transfers
  sin formato). Mejor aún: derivar las listas de una sola fuente, como `BANK_ORDER`.
- **Las categorías (v1.1.70)** viven en `DEFAULT_CATEGORIES` con su grupo y si son fijas (`fixed`): el Dashboard y los
  dos resúmenes leen eso (antes cada uno tenía su lista y se separaron). El **orden en que se prueban las palabras
  clave es `CATEGORY_MATCH_ORDER`**, no el orden de la tabla: varias correcciones dependen de que una categoría se pruebe
  antes que otra (Delivery antes que Ride apps por "UBER EATS", Restaurants antes que Fuel por "BONJOUR TOTAL"…).
  Agregar una categoría: la entrada en `DEFAULT_CATEGORIES` (color de fondo único con contraste AA, lo verifica
  `tests/v128.test.js`), su lugar en `CATEGORY_MATCH_ORDER` si tiene palabras clave, y si reemplaza un nombre viejo, la
  entrada en `LEGACY_CATEGORIES` para que Recategorize mueva lo guardado. *Exclude*, *Investments & savings* y *Split*
  (v1.1.80) son reservadas: nunca son gasto (`isSpendingCategory`). Una fórmula nueva del Dashboard que filtre por
  categoría con `"<>Exclude"` debe excluir también *Split* (sus partes ya cuentan), y un recorrido nuevo de Transactions
  que busque avisos o compras originales debe saltarse las partes (`isSplitPart`).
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
- **GOOGLEFINANCE** tarda en cargar después de escribir la fórmula; mientras carga, la fórmula cae al último precio
  conocido. Holdings espera hasta que "Price source" diga *live* (`waitForLivePrices`).
- **Límite de 6 minutos por ejecución.** Las corridas largas se detienen a tiempo, guardan lo leído y dejan los pasos
  pesados para la siguiente (`⏸` y `⏭` en el resumen). El registro de ejecución muestra el tiempo de cada fase (`⏱`).
  Un corte a los 6 minutos no ejecuta `finally`: desde v1.1.76 la corrida se registra como *unfinished* (con el paso en
  curso) antes de cada paso, y el resumen y 📘 Start here dicen dónde se cortó. **investments va antes de recategorize**:
  la foto del día en Portfolio History solo se puede tomar ese día; recategorize se rehace en la siguiente corrida.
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
- **Gmail escribe las negritas como `*texto*`** (`*COMERCIO: *UBER*EATS`, `*RD$ 20.00*`). Al parecer solo marca las
  etiquetas `<b>` y `<strong>`, no los estilos `font-weight:bold` (evidencia: el registro real de la plantilla
  "Servicio de Alerta - Nuevo Consumo" de LAFISE no trae asteriscos, y su HTML usa estilos para las etiquetas). Al
  emular desde un `.eml`, reemplazar cada `<b>`/`<strong>` por `'*' + texto + '*'` **pegado al texto**: insertar el
  asterisco como un fragmento aparte mete saltos de línea que Gmail no pone y produce falsos errores. Los extractores nuevos leen
  con `flatText()`, que quita esas marcas y conserva el asterisco dentro de una palabra. **Los fixtures deben llevar las
  marcas** donde el correo real tiene negritas: los de v1.1.60/61 no las tenían y las pruebas pasaban con correos que
  en la vida real fallaban. Para emular el texto de Gmail desde un `.eml`, convertir solo `<b>` y `<strong>` en `*…*`
  (v1.1.70: convertir también `font-weight:bold` hizo que la plantilla de LAFISE de arriba leyera un comercio falso,
  "cia:* 000… *Tipo de Transacción:*"; sin esa conversión, el comercio sale bien). La hoja Unrecognized muestra el texto tal como lo entrega Gmail: es la mejor referencia.
- **Fechas:** `new Date('2026-08-28')` es medianoche UTC, que en Santo Domingo es el día anterior. Un texto
  `yyyy-mm-dd` se toma como su día (`normalizeDateForCompare`).
- **Filas escritas a mano** en Bank Transfers e Incoming Transfers se importan a Transactions antes de reconstruir la
  hoja. Una vez, filas pegadas desde Excel quedaron sin fecha en una corrida que además murió por tiempo, y **no se
  pudo reproducir**. Quedó una verificación posterior al guardado que corrige la fecha y deja en el registro la línea
  "⚠️ … please report this line". Si aparece, investigar con esa evidencia.
- **Fechas en el harness de pruebas:** el script corre en otro *realm* de V8; un `Date` creado en Node no pasa
  `instanceof Date` dentro del script. Los stubs que devuelven fechas deben crearlas con el `Date` del contexto (v1.1.85:
  `Utilities.parseDate` no lo hacía y una prueba de v1.1.67 empezó a fallar sola al pasar 35 días).
- **Pruebas en Windows:** desde v1.1.66, `.gitattributes` fija LF en todo el repo, como en CI. Antes, con
  `core.autocrlf=true`, el checkout quedaba en CRLF y fallaban pruebas que buscan `\n` en un fixture y `bundle:check`.
  Un checkout anterior a ese cambio sigue en CRLF hasta renovarlo (`git rm -r --cached -q .` y `git reset --hard`, con
  el árbol limpio). En Windows, `npm run test:bundle` no corre (cmd no entiende `GS_BUNDLE=…`): usar Git Bash.
- **Hojas ocultas (v1.1.80):** cada recategorize (también el de la corrida diaria) oculta al final las Raw_<BANCO> y las
  pestañas de configuración (`SETTINGS_TABS`: Investment Accounts, Configuration, Categories) y Portfolio History, con
  `hideStorageSheets` (`AUTO_HIDDEN_SHEETS`). El Investment Ledger no se oculta: a veces se edita a mano y Holdings
  manda ahí a corregir filas.
  Una hoja oculta se lee, reconstruye y formatea igual; abrirla desde 📘 Start here la muestra. Un enlace de un correo a
  una hoja oculta no la abre: por eso Custom Rules no se oculta (los resúmenes enlazan a ella).
- **No editar la hoja mientras corre el tracker** (pegar o borrar filas durante una ejecución). Desde v1.1.80, las corridas
  largas (`withRunLock(fn, { protect: true })`: la de las 6 AM, Monitor Gmail Now, por rango, Recategorize, Refresh
  Investments) protegen **solo con aviso** las 4 hojas donde editar pierde datos (`runProtectedSheets`: Transactions,
  Bank Transfers, Incoming Transfers, Investment Ledger) y la quitan al terminar, aunque falle, sin recorrer las hojas
  (`⏱ protect` / `⏱ unprotect` en el registro). Una primera versión protegía todas las hojas que reescribe y se veía
  lenta. El dueño siempre puede editar una hoja protegida: por eso es solo un aviso. Confirmado en la hoja real (4 nov.): el dueño ve el aviso al
  escribir en Transactions y Bank Transfers durante una corrida. Solo se tocan las protecciones con `RUN_PROTECTION_MARK` (una que
  ponga el usuario se respeta); una corrida cortada a los 6 minutos deja la suya: la quita la siguiente corrida (tiene
  el candado) o `onOpen` si tiene más de 7 minutos. Una acción corta (Split, saldos) no protege: se agregaría tiempo.
  Una hoja nueva donde el usuario escriba filas que la corrida lea o reescriba debe entrar en `runProtectedSheets`.
- Para diagnosticar en la hoja real, una técnica útil: un archivo temporal `Diagnostico` en Apps Script con una función
  que llame a las funciones del tracker (que son globales) y registre resultados paso a paso; se borra al terminar.

## 8. Cómo agregar un banco o un formato nuevo

1. Pedir al usuario el **correo original**: en Gmail, ⋮ › *Show original* › *Download original* (`.eml`). Uno por
   cada tipo de alerta (consumo, transferencia enviada, recibida…).
2. Verlo con el lector completo, en memoria, sin guardar el contenido en el repo.
3. En `03_gmailMonitor.gs`: una entrada en `BANK_PATTERNS` (`name`, `fromDomain` —se compara con *contiene*—,
   `searchQuery`, `extractors`, `keywords`), el banco en `BANK_ORDER`, y si hace falta, el asunto en
   `TYPE_SUBJECT_KEYWORDS` (el asunto decide el tipo antes que el cuerpo).
4. Fixture en `tests/fixtures/` con la estructura real y datos inventados; pruebas con mutaciones; dominio del remitente
   en la lista de `tests/v124.test.js`.
5. Si tiene tarjetas, sus productos en `CARD_PRODUCTS` (solo condiciones públicas).

## 9. Pendientes y limitaciones conocidas

- **Estado de cuenta de Popular (cuenta corriente):** ya hay una muestra (oct. 2026). Remitente
  `estados@popularenlinea.com`, asunto "Cuenta: XXXX-<últimos 3> | Fecha: dd/mm/yyyy |", y el PDF está **cifrado con
  la cédula** (RC4 de 40 bits, *Standard security handler* V1/R2: MD5 + RC4, lo más simple de PDF; se puede escribir
  en JS puro). Falta: el descifrado, un lugar para guardar la cédula y el lector de su formato. El formato todavía no se
  ha visto descifrado: para verlo hace falta la cédula del titular en un archivo local fuera del repo, y que el script
  la lea sin imprimirla. Mientras tanto, sus créditos y débitos se pueden pegar a mano en Incoming Transfers y Bank
  Transfers.
- **PDF protegidos con contraseña** (algunos bancos usan la cédula): hoy se detectan y aparecen en Unrecognized como
  *password-protected*. La cédula se guardaría en las propiedades privadas del script, **nunca** en la hoja, los
  registros ni el repo.
- **Estado de cuenta de la tarjeta BANESCO (v1.1.85):** una sola muestra (SuperCashback Visa, en pesos, sin comisiones
  ni intereses). Un banco puede tener dos estados: `statement` (ahorros) y `cardStatement` (tarjeta); `bankStatementFor`
  elige por el asunto. Se exige que cuadren la línea "Total transacciones", el resumen y la cadena de balances. Una fila en
  US$, o comisiones o intereses distintos de 0 en el resumen, mandan el estado a Unrecognized: con esa muestra, ver cómo
  se listan y en qué total cuentan. El pago "Abono A Su Cuenta" se empareja con el débito "Pago Tdc" del estado de ahorros
  (`:STMT:OUT:` cuenta como aviso en `cardPairEntry`); un pago hecho desde **otro** banco puede quedar dos veces en
  "💳 Credit card payments" (como en QIK), sin tocar el gasto. No se sabe si Banesco avisa el cashback por correo.
- **Estado de cuenta de la tarjeta LAFISE (v1.1.79):** una sola muestra (Mastercard Clásica). En pesos, el balance
  anterior (0.00) no cierra con el balance al corte, aunque las filas cuadran con los dos totales (la línea "Total
  transacciones" y el resumen de arriba). Por eso no se exige la cadena de balances; con otro estado se puede revisar
  si el "0.00" era un saldo a favor. "Fondos Administrativos de Crédito" fue un cashback que el banco dio a mano; si
  aparece con otro sentido, cambiarlo en `parseLAFISECardStatement`. Falta ver un estado de la Visa Gold (se supone el
  mismo formato) y un pago a la tarjeta en pesos (hoy se reconoce "ABONO A SU CUENTA" o "PAGO…").
- **LAFISE "Voucher Digital por Consumo" (v1.1.83):** muestras solo de "Compra" (en DOP y en USD, la parte de texto
  vacía); el monto puede venir sin decimales ("DOP 875", v1.1.84). Gmail agrupa estos correos en un hilo (mismo asunto):
  no importa, se lee cada mensaje. Otro tipo (devolución, reverso) va a Unrecognized con el tipo en el motivo (un extractor puede devolver
  un elemento `unknown`): con su `.eml`, decidir cómo leerlo. No se sabe si LAFISE manda también la alerta vieja de la
  misma compra; si se ven dos filas iguales, compararlas (la del voucher lleva `LAFISE:CARD:<referencia>`). Los
  vouchers guardados con el comercio falso antes de v1.1.84 no se releen solos: borrar la fila y correr *Monitor by Date
  Range* en su fecha.
- **BANESCO, plantilla nueva de transferencias (v1.1.80):** desde `canalesdigitales@banesco.com.do`, asunto "Hola <nombre> -
  Transferencia enviada" y "Monto: 12,345.67DOP" (moneda después). Hay muestra solo de la **enviada** a un tercero. La
  **recibida** ("- Transferencia recibida") se lee con el lector de la vieja y el asunto la marca como ingreso; falta su
  `.eml` para confirmar los campos (quién envía: hoy un campo de ordenante o "Concepto: LBTR <nombre>"). Tampoco se ha visto
  una enviada **entre cuentas propias** (el correo no nombra al titular; si se ve, una Custom Rule la vuelve Exclude) ni una
  en dólares (se supone `USD` pegado al monto). `canalesdigitales@` es una plataforma de envíos masivos: solo se buscan
  sus asuntos con "transferencia".
- **Débitos del estado de cuenta de BANESCO (v1.1.80):** en octubre de 2026 Banesco avisó por correo 3 de ~15 transferencias
  enviadas; el estado ahora da todos los débitos y cada uno se empareja con su aviso (correo o fila escrita en Bank
  Transfers; banco, moneda y monto, ±5 días, `findStatementPair`). Así se cierra un mes a mano antes del estado: escribir
  lo que falta y el impuesto del mes en **una** fila fechada el último día (el estado lo da en una fila a la fecha de
  corte). Si se escriben las filas y llega el estado **en la misma corrida**, queda la fila del estado (sin la categoría
  escrita a mano). Comisiones y cargos todavía no se reconocen como *Bank fees & taxes* (no se han visto; "Comisión" en el
  concepto de una transferencia propia los confundiría): con una muestra, agregarlos a `TRANSFER_FEE_RE`. Un concepto
  con el nombre del titular abreviado (nombre y primer apellido) no se reconoce como propio: solo un LBTR al titular o
  una descripción con sus dos primeros nombres; para lo demás, una Custom Rule a Exclude.
- **Transferencias de Banesco contadas dos veces antes de v1.1.66:** una transferencia recibida por correo (desde
  v1.1.62) y la misma en el estado de cuenta se guardaban ambas. Desde v1.1.66 se emparejan (banco, moneda, monto, ±5
  días, `STATEMENT_MATCH_DAYS`), pero los pares ya guardados no se borran: buscar en Incoming Transfers filas iguales
  de BANESCO ("Transferencia recibida desde …" y la del estado de cuenta) y borrar la del estado en Transactions.
- **LAFISE "¡Nuevo depósito!" (v1.1.86):** una sola muestra (DOP, de un tercero por QR). Quién envía viene solo con
  el primer nombre, así que nunca se toma como propio (una Custom Rule lo vuelve Exclude). Falta ver si LAFISE manda
  también este correo al pasar dinero **entre cuentas propias** (junto con "¡Transferencia exitosa!"): si se ven las dos
  filas, ver si la referencia coincide (hoy la del depósito es `LAFISE:IN:<n>`, la de la transferencia `LAFISE:<n>`) y
  emparejarlas. Las filas guardadas antes como compra las corrige Recategorize (tipo y signo; el comercio no).
- **LAFISE "¡Transferencia exitosa!" a un tercero:** solo hay muestra entre cuentas propias. Con un `.eml` a otra
  persona, ver si nombra al beneficiario (hoy se guarda como "LAFISE Transfer (ref: …)").
- **Confirmar en Apps Script real** que `getPlainBody()` devuelve vacío para la transferencia de la app de LAFISE (la
  hipótesis de v1.1.66): una fila "Amount not found" de ese asunto en Unrecognized antes de actualizar lo confirma.
- **LAFISE "Aviso de transferencia en banco local" exitoso:** solo hay muestras fallidas ("Estado: Error"); cualquier
  estado que no sea un fallo se lee como transferencia. Con un `.eml` exitoso, confirmar la palabra del estado.
- **Resumen diario, "día típico" (v1.1.64):** compara ayer con la mediana del día a día de 60 días, avisa solo por
  encima del percentil 90 y nombra aparte las compras de 3 días típicos o más (`SUMMARY_TYPICAL_WINDOW_DAYS`,
  `SUMMARY_HIGH_DAY_PERCENTILE`, `SUMMARY_SPORADIC_MULTIPLE` en `05_dailySummary.gs`). Falta confirmar con correos
  reales que los umbrales (60 días, percentil 90, 3×) se sienten bien; ajustarlos es cambiar esas constantes.
  La clave de la sección en la configuración sigue siendo `vsAverage` para que las configuraciones guardadas sirvan.
  Desde v1.1.80, un día con costos fijos (el alquiler) dice en el asunto el monto del día a día que se compara
  ("day-to-day RD$…, −50% vs. typical day"): antes el total con el alquiler y el −50 % parecían contradecirse. Y el
  dinero recibido para una categoría (una parte de ✂️ Split, la parte del alquiler de un compañero) se resta en el mes,
  pero no del gasto del día, del día típico ni de los últimos 7 días: se nombra aparte.
- **Ritmo de fin de mes (v1.1.65):** las categorías fijas (`fixed` en `DEFAULT_CATEGORIES` desde v1.1.70) cuentan una
  vez, más las de un mes usual (promedio de 3 meses) que aún no se han pagado; solo el día a día se extrapola. Desde
  v1.1.70 Loan payments e Insurance son fijas. Un gasto único dentro de una categoría fija infla el ritmo de los tres
  meses siguientes: por eso reparaciones, lavandería y equipo deportivo van en Shopping & home.
- **Viajes de Uber (v1.1.67):** Uber autoriza un estimado al pedir el viaje; si la tarifa cambia autoriza la final (y
  libera el estimado), o cobra menos sin aviso nuevo; un pedido que no llega a viaje también deja una autorización.
  El banco avisa cada una como consumo. `reconcileRideReceipts` compara los avisos de viajes (`RIDE_MERCHANT_RE`) con
  los recibos de Uber: el cobro se queda, las retenciones van a Exclude con "(Uber hold, not charged)" y un cobro menor
  sin aviso corrige el monto. Verificado con 3 días reales (Sept–Oct 2026): cuadra exacto con lo cobrado. La hora del
  aviso se toma del correo (Gmail), no del cuerpo: el campo "Fecha y Hora" de LAFISE viene en UTC−6 (2 h atrás). Falta:
  recibos en español (hoy solo el formato en inglés), propinas añadidas después del viaje, Uber Eats (por ahora se
  cobra una vez y no se toca), viajes pedidos en otra zona horaria.
- **Hoja Unrecognized, texto cortado a 300 caracteres** (`04_sheetsWriter.gs`): en BHD cortó justo antes de la tabla
  y hizo falta el `.eml` para ver el estado "Denegada" (v1.1.69). Ampliarlo hace las filas más altas (la columna
  ajusta el texto); si se hace, revisar cómo se ve en la hoja real.
- **Pagos de préstamo:** Scotiabank y Banreservas (v1.1.69) se guardan como Transfer con categoría *Loan payments*
  (v1.1.70; es gasto: el préstamo nunca se contó como ingreso). Si la cuota también está como deducción en el Setup
  Wizard, se cuenta dos veces.
- **Categorías nuevas (v1.1.70), por confirmar en las hojas reales:** cuánto queda en *Unclassified* en cada archivo
  después de actualizar (la propuesta estimó 2% clasificando a mano; con palabras clave será más, sobre todo compras en
  el extranjero y PayPal sin comercio): lo que se repita va a una Custom Rule o, si es un comercio público, a las palabras
  clave. Una transferencia fija a una persona (alquiler, por ejemplo) se resuelve con una Custom Rule a su categoría,
  no con una categoría nueva. Desde v1.1.71, *Travel* reconoce aerolíneas, aeropuertos y sitios de hospedaje (se prueba
  después de Restaurants, Shopping y Public transport); lo demás de un viaje, a mano o con Custom Rule.
- **Revisión de Unclassified (v1.1.71):** un comercio público que cualquiera pondría en la misma categoría va a las
  palabras clave, no a una Custom Rule. Antes de agregarlo, probar que no atrape otra cosa: una palabra de más de 4
  letras coincide *dentro* de otras ("EXITO" estaba en "TRANSFERENCIA EXITOSA"); los nombres genéricos ("OPERADORA
  DE", "BOLD*…", un procesador de pagos) se quedan en Custom Rules. "UBR*" es el aviso de un viaje de Uber (v1.1.67),
  no de Uber Eats.
- **Consumos de POPULAR guardados sin comercio antes de v1.1.71** (comercio "1234. A continuación le informamos…"): la
  fila no guarda el texto del correo, así que solo se corrigen leyendo el correo otra vez. 📘 Start here los cuenta;
  borrar esas filas y correr *Monitor by Date Range* en sus fechas los trae con el nombre. Si se ve otro estado que no
  sea Aprobada/Rechazada/Declinada/Denegada/Reversada/Anulada/Pendiente, agregarlo a `POPULAR_ROW_BY_STATUS_RE`.
- **Retenciones de Uber anteriores a v1.1.67:** la conciliación con los recibos solo mira 35 días hacia atrás en la
  corrida diaria; para el histórico, correr *Monitor by Date Range* mes por mes (la búsqueda de recibos trae hasta 200
  hilos por corrida).
- **BDI "Comprobante de Transacción" a otra cuenta BDI (v1.1.70):** el correo no dice si la cuenta es propia; se guarda
  como Transfer por revisar. Una Custom Rule con el nombre propio (como lo escribe el banco: "APELLIDOS, NOMBRES") la
  vuelve Exclude.
- **Sin muestra todavía:** el correo de bienvenida de BDI (hoy se filtra por palabras: "bienvenido/a", "primer
  depósito", "apertura de cuenta"; con su `.eml` se puede confirmar), consumos de Scotiabank en DOP, consumos con
  tarjeta de débito de Banreservas, otros recibos de la app de Banreservas (pagos de servicio, entre cuentas propias),
  correos de BHD con varias transacciones agrupadas, consumos de BHD que se guardan sin comercio y transferencias
  recibidas en Popular que se leen como enviadas (vistos en otro archivo en oct. 2026; hace falta su `.eml`), acreditación de cashback, estado de cuenta de Banesco en dólares con el formato de sept. 2026 (`US$` en cada monto se supone, v1.1.68).
- **Estado de cuenta de QIK (v1.1.72), por confirmar:** hay una sola muestra (sin reembolsos, todo en RD$). Un reembolso
  se lee como cualquier crédito que no es pago ni cashback ("- RD$" con un comercio); falta ver uno real y en qué total
  lo cuenta el banco (se aceptan ambos). Una fila en US$ manda el estado a Unrecognized. El "Cashback ganado" del
  resumen no coincide con la suma de los abonos del período: se guardan los abonos (lo que entró). Un pago a la tarjeta
  hecho desde otro banco puede aparecer dos veces en "💳 Credit card payments" (la transferencia del otro banco y el
  *Card Payment* del estado), sin tocar el gasto. Las transferencias enviadas y recibidas de QIK necesitan el estado de
  la **cuenta de ahorro** de QIK (falta su `.eml`). La conciliación busca la alerta de cada consumo ±3 días
  (`CARD_STATEMENT_MATCH_DAYS`); si una alerta llega con más atraso, el consumo queda dos veces: confirmarlo en la hoja
  real con el registro ("Only in the statement").
- **Resumen diario "hasta las 12 AM" (v1.1.73–v1.1.75):** el gasto ya se cuenta por la fecha de la transacción (lo de
  hoy no entra aunque ya esté guardado). Inversiones: el correo del 22 muestra el cambio del 21 ("20 → 21 Oct"); sin la
  foto del día anterior sale "—" ("no update on …"). Desde v1.1.74 el cambio es **lo que movió el mercado** en lo que se
  tenía al empezar el día (cantidad de la foto anterior): acciones con precio ÷ (1 + Day change) como cierre anterior (0
  si el precio no cambió: fin de semana, feriado), cripto a las 12:00 AM de cada foto (vela por hora de Coinbase,
  `fetchCryptoMidnightPrices`), efectivo 0, fondos y pensión por saldo menos depósitos. Desde v1.1.75 la lista de
  "biggest moves" sigue la misma regla: una acción sale solo si su precio cambió entre las dos fotos (un sábado o domingo,
  solo cripto; la nota dice "stocks unchanged (no market session)"). Así no importa a qué hora corrió
  el tracker (una corrida a media tarde reemplazó la foto del día y el correo dio pérdida en un día de ganancia clara) ni los
  depósitos. Límites: una acción comprada ese día suma 0 su primer día; si la foto más reciente es de media sesión (un
  *Send Daily Summary Now* después de correr a mano en horario de bolsa), muestra la sesión en curso; un resumen
  programado antes de la corrida de las 6 AM usa la foto del día anterior. Desde v1.1.81, una corrida posterior del mismo día conserva el precio y el *Day change* de las acciones de la primera foto (`keepFirstMarketData`) y actualiza cantidades, efectivo, saldos y cripto: una corrida después del cierre del 5 borró esa sesión del correo del 6 (−US$85 en vez de ~−US$625). Límite: si la **primera** corrida del día es después del cierre, la foto siguiente tiene los mismos precios y esa sesión cuenta 0 (se arreglaría guardando `tradetime`). **Por revisar:** la foto del 4 nov. traía *Day change* 0 en todas las acciones de EE. UU.; si fue de una corrida de las 6 AM, `changepct` no siempre da la sesión anterior a esa hora y ese día cuenta 0 aunque el precio cambie. Por confirmar en Apps Script real que
  `UrlFetchApp` recibe las velas (en Node sí) y que *Day change* (`changepct`) a las 6 AM es el de la sesión anterior
  (lo indican los datos reales: TSLA da el mismo cierre del 20 desde la foto del 21 y la del 22).
- **Corrida de las 6 AM cortada a los 6 minutos (v1.1.76):** el 26 de oct. guardar 3 filas tardó 105 s y recategorize
  pasó de 2.5 min (hipótesis: la hoja recalcula sus fórmulas en cada escritura). Desde v1.1.76 la foto de inversiones no se pierde, pero si se
  repite el aviso "did not finish … during "recategorize"", el Dashboard y las hojas derivadas quedan un día atrasados:
  medir con los `⏱` del registro qué parte de recategorize tarda y acelerarla. El 4 nov.: save 31 s (5 filas),
  investments 70 s, recategorize 167 s, total 5 min 7 s. Desde v1.1.80 recategorize registra sus partes
  (`⏱ recategorize › …`): con esas líneas de un registro real se puede decidir qué acelerar. Recategorize a mano (4 nov.):
  72 s: 14 s de estilos y 55 s de anchos de columna. El costo no era el ajuste de Sheets sino preguntar el ancho y si está
  oculta cada columna (~300 llamadas): sin ningún ajuste seguía en 44 s. Desde v1.1.80 una lectura del texto de cada hoja
  decide: se ajusta solo si el texto más largo de una columna creció o la hoja es nueva (otro id; `COLUMN_FIT:<hoja>` en
  las propiedades del script); los anchos se leen solo al ajustar. Las hojas cuyo estilo fija anchos de base en cada
  corrida (`widthsResetByStyle`: Investment Ledger, Portfolio History, Investment Accounts) reciben los anchos ajustados
  sin leer nada; una prueba compara esa lista con lo que hacen los estilos. Un ancho puesto a mano se respeta. Resultado
  real (4 nov.): column widths 55 s → 7 s; recategorize a mano ~31 s (la corrida de las 6 AM gastó 167 s ese día). Lección:
  en Apps Script, contar llamadas a Sheets antes de suponer qué es lento. Corrida de las 6 AM del 5 nov.: **2 min 19 s**
  en total (recategorize 53 s, column widths 9 s, nada dejado para la siguiente).
- **Splits de acciones (v1.1.81):** HAPI no avisa los splits por correo y tarda en actualizar las acciones. El primer día
  después de un split, el `changepct` de GOOGLEFINANCE compara con el cierre de antes (SOXX 3 por 1, nov. 2026: −67.71 %
  por un día de −3.1 %), y el precio en vivo (~1/3) no pasa la verificación de 50 %: la posición queda a su último
  precio. Se registra con una fila **Split** en el Investment Ledger (Quantity = acciones nuevas por cada vieja, fecha =
  ex-date, el primer día que cotiza dividida). Sin la fila, Holdings dice "possible n-for-1 split" en Price source, el
  resumen de la corrida pide la fila y el correo diario deja la acción fuera del cambio y de la lista. Cuando HAPI
  actualice, una foto de posiciones (Snapshot) posterior ya trae las acciones nuevas y la fila Split anterior no se
  aplica dos veces. **Por confirmar en Apps Script real:** que la fórmula de Price source muestre "possible 3-for-1
  split" y que, con la fila, SOXX pase a *live*. IBKR reporta los splits como *Corporate Actions*, que todavía no se leen
  (la comparación con Open Positions avisaría la diferencia de acciones).
- **Cashback por categorías** (topes, mínimos, días): el catálogo solo guarda el cashback base y una nota.
- **Varias tarjetas por banco (v1.1.78):** el Wizard acepta hasta 4 por banco (`MAX_CARDS_PER_BANK`), pero las compras
  no se separan por tarjeta: Transactions no guarda cuál se usó. Los correos sí lo dicen (LAFISE nombra el producto y
  los últimos 4 dígitos); con un `.eml` de la Visa Gold se puede ver cómo la nombra y, si hace falta, agregar la columna.
  Con dos tarjetas de un banco, los consejos de cashback usan la de mejor tasa.
- **"Which card for what" (v1.1.78)** sigue la tarjeta LAFISE configurada (`cashbackMatrixFor`: Clásica, Visa Gold o
  ambas). Las columnas de BANESCO y BHD y la recomendación ("Best per the terms") siguen escritas para esos tres
  programas; otra combinación de tarjetas necesitaría una tabla generada a partir del catálogo.
- **El formato del Dashboard** tarda ~80 s en hojas grandes; vigilar el límite de 6 minutos si crecen los datos.
- **IBKR (v1.1.80):** se lee por el **Flex Web Service** (una Activity Flex Query en XML, 30 días; secciones Account
  Information —solo Account ID y Currency—, Cash Transactions, Open Positions, Trades y Cash Report con *Base Currency
  Summary*). El correo "Deposit Activity Update" (`donotreply@interactivebrokers.com`) oculta el monto: no sirve para
  montos. El token y el Query ID van en las propiedades del script (🔗 Connect IBKR), nunca en una hoja, el registro ni
  el repo; el token viaja en la URL, así que **nunca registrar URLs de IBKR**. IBKR arma el reporte de noche con el
  cierre del día: un movimiento aparece al día siguiente. Confirmado en Apps Script real (2 nov.): `UrlFetchApp` llega a
  IBKR y el token funciona; GetStatement respondió 1019 (en proceso) más de 30 s. Por eso la corrida diaria **pide el
  reporte al empezar** (antes de buscar en Gmail, `requestIbkrReport`) y lo recoge en el paso de inversiones esperando
  30 s como máximo (`IBKR_RUN_WAITS_MS`); si no está, queda pendiente (`IBKR_FLEX_PENDING`, 6 h) para la siguiente.
  Connect y 📈 Refresh Investments esperan hasta 100 s. El reporte pasa al Investment Ledger (`readIbkrReport`): Id
  `ibkr:<transactionID>` / `ibkr:trade:<tradeID>`; la retención es un Dividend negativo (dividendos netos, como HAPI);
  interés recibido = Dividend sin ticker; cargos = Fee. Lo dudoso va a Unrecognized (nunca se adivina). Cada lectura
  compara el efectivo y las acciones del Ledger con el Cash Report y Open Positions (`checkIbkrLedger`). Si los 30 días
  no llegan al inicio de la cuenta, la primera lectura escribe un Snapshot con las cifras de IBKR (`ibkrStartSnapshot`).
  IBKR va en Investment Accounts **sin palabra de depósito** (una palabra contaría la transferencia del banco dos veces).
  **Primer reporte real (3 nov.):** solo un depósito; las filas no traen `accountId`, la fecha viene sin hora
  ("20261102") y una sección vacía es `<Trades>⏎</Trades>`; los fixtures tienen esa estructura con datos inventados.
  **El reporte que recibe el script puede cubrir menos días que el que se corre a mano:** la corrida del 4 nov. recibió
  "2026-11-03 to 2026-11-03" (1 día) y el del portal, 30. Con menos de 7 días, un día que la corrida pierda no se lee:
  el resumen y 📘 Start here lo avisan (`ibkrPeriodWarning`); se arregla en IBKR, Period = "Last 30 Calendar Days".
  Confirmado (4 nov.): la query del usuario tenía un período de 1 día; se cambió a 30 días en IBKR. Los reportes que
  se corren a mano desde el portal piden el período al correrlos; el Web Service usa el que está guardado en la query.
  **Confirmado con el segundo reporte real (4 nov., corrida de las 6 AM):** compras de acciones fraccionadas (varias
  ejecuciones por orden, una con comisión 0) se leen con `tradeID`, `tradePrice`, `proceeds`, `ibCommission` y `buySell`;
  `dateTime` trae hora ("20261103;095010"); Open Positions usa `position`; el Ledger cuadra con el *endingCash* (por
  fecha de operación; el *endingSettledCash* es distinto hasta liquidar) y con las posiciones. Un ETF de Londres en
  dólares se cotizó *live* con el ticker solo en GOOGLEFINANCE (el precio coincide con el de IBKR); si otro no lo hace,
  agregarlo a `PRICE_SYMBOLS`. El costo en Holdings no incluye la comisión (como en HAPI; IBKR la suma en
  `costBasisMoney`). **Por confirmar:** el tipo exacto de los dividendos y su retención, una venta, y cuánto tarda IBKR
  en preparar el reporte en la corrida de las 6 AM (si el resumen dice "⏳" a diario, pedirlo antes). Falta: avisar antes de que venza el token (IBKR no da la fecha por la API; habría que pedirla en
  Connect IBKR).
  **5 nov.:** una corrida a mano falló con "DNS error" en `gdcdyn.interactivebrokers.com`, el servidor que IBKR nombró para
  recoger el reporte (los servidores de Google no lo resolvieron; el DNS del navegador del usuario no influye). Desde
  v1.1.81, si ese servidor no responde, se recoge en `ndcdyn` (la dirección de la petición), y los errores de red solo
  nombran el host (antes la URL completa, con el token tapado, llegaba al registro).

- **Consumos de QIK que no aparecían:** resuelto en v1.1.62 (las negritas). **Consumos de Scotiabank (v1.1.61):** el correo real se lee bien en memoria; la hipótesis es que el
  banco está sin marcar en la configuración. Desde v1.1.61 el resumen nombra los bancos sin marcar que tienen correos y
  cuenta lo leído por banco. Confirmar con el usuario.
- **Transferencias recibidas en Banreservas y Scotiabank:** el correo no nombra al titular, así que no se sabe si es
  dinero propio. Se resuelve con una Custom Rule (nombre propio → Exclude).

## 10. Dos usuarios, un repositorio

El código es el mismo para ambos: lo que cambie uno sirve al otro. Para no divergir:
- Todo cambio parte de la **última versión de GitHub** (`git pull` antes de empezar).
- Cada versión actualiza **este archivo** (estado, bancos, trampas, pendientes) además del CHANGELOG. Así, el
  siguiente Claude, en Claude Code o en el chat, parte del contexto más reciente sin pasarse archivos a mano.
- Nada personal en este archivo: es público, como el resto del repositorio. Lo de cada uno va en `CLAUDE.local.md`.
