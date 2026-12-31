# Guía de uso — Financial Tracker

El tracker lee las alertas de tus bancos en Gmail, registra cada consumo y transferencia en una hoja de Google, las
categoriza y te envía un resumen diario y otro mensual. También puede llevar tus inversiones: las órdenes y dividendos
de HAPI llegan solos desde sus correos, y los fondos o la pensión se registran con su saldo.

Todo vive en **tu propia hoja y tu propia cuenta de Google**. Nadie más ve tus datos. La interfaz (menús, hojas y
paneles) está en inglés; esta guía usa los nombres tal como aparecen en pantalla.

> ¿Algo no está claro o no funciona? Abre **📊 Tracker › 📘 Start here**: te dice qué falta y qué hacer.

---

## 1. Instalación (5 minutos)

1. Crea una **hoja de cálculo nueva** en Google Sheets (por ejemplo, "Financial Tracker").
2. En la hoja, abre **Extensions › Apps Script**. Tiene que ser desde la hoja: el tracker vive "pegado" a ella.
3. Abre el archivo **[dist/FinancialTracker.gs](../dist/FinancialTracker.gs)** del repositorio, copia **todo** su
   contenido y pégalo en `Code.gs`, reemplazando lo que haya. Ese único archivo es el tracker completo.
4. Guarda (**Ctrl+S**) y **recarga la hoja**. Aparece el menú **📊 Tracker**.
5. La primera vez que uses una opción del menú, Google te pedirá permisos: leer tu Gmail (para las alertas del banco),
   editar la hoja y enviarte los correos de resumen. Acéptalos con tu cuenta.

## 2. Configuración inicial

Abre **📊 Tracker › 🔧 Setup Wizard**. Te pide:

- **Tu correo** y los **bancos** cuyas alertas llegan a tu Gmail: LAFISE, BANESCO, BHD, BDI, POPULAR, Scotiabank, QIK y
  Banreservas. Si tienes una configuración guardada de antes, los bancos que se agreguen en una versión nueva aparecen
  sin marcar: márcalos. Si una corrida encuentra correos de un banco sin marcar, el resumen te lo dice.
- **Tu nombre completo**, como lo escriben tus bancos (opcional; hace falta con Banreservas, v1.1.192): su app manda el mismo recibo
  a quien envía el dinero y a quien lo recibe, y solo el nombre dice cuál eres tú. Sin él, todo recibo cuenta como dinero que enviaste.
- **Tus ingresos:** el sueldo, y los **otros ingresos** que quieras (freelance, alquileres…), cada uno con su moneda
  (DOP, USD o EUR), con **+ Add another income**.
- **Tus descuentos:** ARS, AFP e ISR (automáticos con las reglas de nómina dominicanas, o con tus montos), y **otros
  descuentos** (un préstamo, una cooperativa, un seguro…), cada uno con su moneda, con **+ Add a deduction**. Con todo
  eso, el tracker compara tu gasto contra lo que realmente te queda.
- Tus **tarjetas de crédito**, con su día de corte y de pago. Si tienes más de una del mismo banco, **+ Another card**
  agrega otra fila (hasta 4 por banco); para quitar una, elige *No credit card*.
- Si tu **mes usual** empieza de cero cada enero (**Start it over each January**, sin marcar; v1.1.201). Ver *Where the money went*, más abajo.
- Los **correos de resumen** que quieres recibir: diario, mensual, anual (v1.1.202) o varios, y a qué hora.

Al guardar, el tracker crea las hojas y programa la **actualización diaria a las 6 AM**. Termina con "Next: 📘 Start
here".

## 3. 📘 Start here: tu lista de pendientes

**📊 Tracker › 📘 Start here** abre un panel al lado de la hoja con cada paso: configuración, actualización diaria,
contraseña de los estados en PDF, tamaño de pantalla, correos del año, correos que no se pudieron leer, transferencias sin
categoría y, si llevas inversiones, sus pendientes (posiciones, balances, conexión con IBKR, posibles splits). Los pasos con ○
son opcionales y no cuentan como pendientes.

Los pasos **se revisan solos contra tu hoja**: no se marcan a mano. Por eso también sirve para detectar problemas: si
algo se rompe después (una corrida que dejó de programarse, un correo que no se pudo leer), vuelve a aparecer con un botón
para resolverlo. Ábrelo al terminar el Wizard y cada vez que algo te parezca raro.

## 4. Primera lectura: los correos del año

Para cargar lo que ya pasó, usa **📊 Tracker › 📅 Monitor by Date Range** del 1 de enero a hoy.

Google corta cualquier ejecución a los **6 minutos**. Si tienes muchos correos, el tracker se detiene antes, guarda lo que
leyó y el resumen lo dice ("⏸ Stopped reading early…" o "⏭ Left for the next run…"). **Repite la misma búsqueda** hasta
que esas líneas no aparezcan: los correos ya leídos se saltan, así que cada vuelta llega más lejos.

## 5. El día a día

**Lo que pasa solo:**

- Cada mañana a las 6 AM se leen las alertas nuevas y se actualizan las hojas y el Dashboard.
- Si los activaste, recibes el **resumen diario** (lo que gastaste ayer, cómo vas en el mes, recomendaciones) y el
  **resumen mensual** el día 1. El diario compara ayer con un **día típico** (la mediana de tus últimos 60 días, sin
  facturas, costos fijos ni transferencias (v1.1.202): cuenta lo que compras; si ayer hubo un costo fijo, como el alquiler, el asunto dice cuánto fue el día a día que se
  comparó; el dinero recibido para una categoría, como la parte del alquiler de un compañero, se resta en el mes pero no
  en el gasto del día), avisa solo si fue uno de tus días más altos (el 10% de arriba) y nombra aparte una compra
  grande y esporádica, como un tanque de combustible. En inversiones, dice qué parte del cambio del día es solo la tasa del
  dólar en las cuentas que están en pesos, como la pensión (v1.1.202).
- El **resumen anual** (v1.1.202) llega el **17 de enero** con el año que terminó: a dónde fue tu ingreso neto (gastos fijos, variables, lo
  invertido, lo ahorrado y el resto), cada categoría mes por mes, qué cambió, los comercios y las personas a quienes más les
  pagaste, las suscripciones, el cashback y lo que te cobraron los bancos, y tus inversiones y ahorros. Va a mitad de mes porque hasta entonces llegan
  los estados de diciembre; si falta alguno, lo dice. Se activa en el Setup Wizard (**Yearly**).
- **📊 Tracker › 🔄 Monitor Gmail Now** hace la misma actualización en el momento.
- Al final de cada actualización (también de Recategorize y de Refresh Investments) se **ocultan** las hojas Raw_<BANCO>, Portfolio History,
  Investment Accounts, Configuration y Categories: casi nunca se abren (el Investment Ledger queda visible: a veces se
  corrige a mano). Se siguen actualizando ocultas. Para verlas: la lista de hojas (☰,
  abajo a la izquierda) o 📊 Tracker › 🙈 Show / Hide Settings Tabs; la siguiente actualización las vuelve a ocultar.
- **Mientras corre una actualización, no edites las hojas que reescribe.** Desde v1.1.80, la corrida de las 6 AM, Monitor
  Gmail Now, Monitor by Date Range, Recategorize y Refresh Investments protegen Transactions, Bank Transfers, Incoming
  Transfers, el Investment Ledger e Investment Years mientras corren: Sheets pregunta antes de una edición (solo un aviso; puedes
  confirmar). Las demás hojas que la corrida reconstruye (Raw_, Dashboard, Holdings) no se protegen: lo que se edite
  ahí se pierde de todos modos. Una fila escrita en Bank Transfers o Incoming Transfers durante la corrida se puede
  perder cuando la hoja se reconstruye, y una fila insertada o borrada en Transactions puede hacer que una categoría
  caiga en otra fila. La protección se quita al terminar; si una corrida se corta a los 6 minutos, la siguiente o volver
  a abrir la hoja la quita. Una protección que pongas tú en esas hojas nunca se toca.

**Lo que conviene revisar de vez en cuando:**

- **Transferencias sin categoría.** Aparecen en naranja en **Bank Transfers**. Escribe la categoría en esa hoja o en
  **Transactions**; usa **Exclude** para movimientos entre tus propias cuentas.
- **Unrecognized.** Los correos del banco que el tracker no pudo leer, con el motivo, un fragmento del correo y un enlace
  **Open** para abrirlo en Gmail. Si no te importa, pon su *Status* en **Ignore**. Si es un formato nuevo, ver la sección
  10.

## 5b. El Dashboard, Year y Cards

**📊 Tracker › 📊 Dashboard** abre el resumen principal:

- **Las tarjetas de arriba:** ingreso neto; lo gastado (*Spent*), comparado con los mismos días del mes anterior y con su ritmo a
  fin de mes; el **% del ingreso gastado**, cuya barra completa es todo tu ingreso (verde si vas bien, naranja si vas adelantado
  al mes); lo que queda; y lo que falta por revisar.
- **Where the money went:** cada categoría con su barra contra un **mes usual** tuyo: lo gastado en ella en los
  otros meses del año (de enero a marzo, también los últimos del año anterior), entre todos esos meses (un viaje al año pesa poco cada mes, y el mes en que ocurre sale en rojo).
  Un gasto **fijo** (alquiler, gimnasio…) con casi el mismo monto en los tres meses anteriores usa ese monto (v1.1.181). Los correos de
  resumen usan el mismo mes usual (v1.1.191), y solo cuentan los meses que ya terminaron.
  Si prefieres que **empiece de cero cada año**, marca *Start it over each January* en el Setup Wizard (v1.1.201): en enero no hay con qué
  comparar, en febrero solo con enero, y desde abril es igual. Puedes marcarlo o quitarlo cuando quieras. Lo que falta por pagar del mes (el alquiler…) se sigue contando.
  **vs. usual** (v1.1.169): en el mes en curso muestra, en rojo, solo lo que ya pasó de tu mes usual completo; vacío si no te has
  pasado. En un mes cerrado, ▲ si gastaste más de lo usual y ▼ si gastaste menos.
- **Your cards:** qué necesita cada tarjeta ahora (un mínimo, un tope, una promoción de hoy). **By bank** y **Not spending**:
  gasto por banco, y lo que no es gasto (pagos de tarjeta, movimientos entre tus cuentas, inversiones).
- **Month by month:** el gráfico del año. En FHD su tabla está plegada, y en ambos tamaños también las líneas de ingresos y
  deducciones: se abren con el **+** del margen izquierdo.

Dos hojas lo completan: **Year**, el año entero por categoría y mes como mapa de color, con el
promedio de cada categoría en **Usual month** (los demás meses, sin el elegido en el Dashboard), y **Cards**, con tus tarjetas, sus
promociones del mes y **Which card for what** (qué tarjeta conviene para cada tipo de gasto).

**Solo se escribe en las celdas amarillas:** el mes, el año y las tasas de cambio. Lo demás son fórmulas y se reconstruye.
Para ver otro año, elígelo en su celda; al correr **📊 Dashboard** vuelve a **Current year**.

## 6. Categorías

- Cada consumo recibe una categoría automática según el nombre del comercio. Si ninguna palabra lo reconoce, queda en
  **Unclassified**, a la vista, para que le pongas la categoría o una Custom Rule.
- **Aprende de ti (v1.1.199):** ponle la categoría a una compra *Unclassified* en Transactions, una sola vez, y las demás compras *Unclassified* de esa tienda,
  guardadas y nuevas, la toman desde la siguiente corrida. Si la cambias en la fila donde la pusiste, las demás la siguen; si la borras, vuelven atrás. No
  se aplica a las tiendas que el tracker ya conoce, a una tienda con dos categorías tuyas (no adivina), a *Exclude*, a las transferencias ni a un nombre
  que el banco cortó demasiado ("INVERSIONES") o que solo dice la empresa de pagos ("PAYPAL"). Para esos casos, una Custom Rule.
  **📘 Start here** lista las tiendas aprendidas, con la fecha de la compra donde pusiste la categoría (v1.1.200).
- Hay 26 categorías en 8 grupos (desde v1.1.70; *Couriers & shipping*, desde v1.1.183). El Dashboard muestra cada grupo con su subtotal y sus categorías debajo:

  | Grupo | Categorías (★ = fija: una factura de cada mes) |
  |---|---|
  | Housing | Rent & housing ★ · Utilities ★ (luz, agua) · Phone & internet ★ |
  | Food | Groceries · Restaurants & cafés · Delivery |
  | Mobility | Ride apps & taxis · Public transport & parking · Fuel & vehicle |
  | Health & care | Health & pharmacy · Personal care · Pets · Gym ★ |
  | Lifestyle | Subscriptions ★ · Shopping & home · Couriers & shipping · Leisure & going out · Education & books |
  | Travel | Travel (aerolíneas, aeropuertos y sitios de hospedaje; lo demás de un viaje, a mano o con una Custom Rule) |
  | Bank & debt | Bank fees & taxes · Loan payments ★ · Insurance ★ |
  | Other | Cash · Government & procedures · Payments to people · Unclassified |

- Algunas transferencias se categorizan solas: la fila de impuesto y comisión de una transferencia (*Bank fees & taxes*),
  un pago de préstamo (*Loan payments*) y un depósito a tu bróker (*Investments & savings*, que no es gasto: aparece en el
  bloque **Not spending** del Dashboard junto a los pagos de tarjeta, lo que mueves entre tus cuentas y lo que recibes).
- Si venías de una versión anterior, **🔁 Recategorize** pasa solo las filas y las Custom Rules a los nombres nuevos
  (*Rent* → *Rent & housing*, *Electricity* → *Utilities*…). Una Custom Rule con un nombre viejo que juntaba varias
  categorías (como *Groceries + Barbershop*) se queda como está y el panel 📘 Start here te pide elegir la nueva.
- **Puedes cambiarla a mano** en **Transactions**, **Bank Transfers** o **Incoming Transfers**: el tracker respeta lo que pusiste y no lo
  vuelve a cambiar. Para volver a la categoría automática, **borra la celda**. En una transferencia sirve cualquiera de las dos hojas: gana el
  último cambio (v1.1.200).
- Para que algo se categorice siempre igual (un comercio, una persona a la que le transfieres), agrega una regla en
  **Custom Rules**: tu correo, la categoría y una palabra que aparezca en el comercio o beneficiario. Puedes crear
  categorías nuevas escribiendo su nombre.
- **📊 Tracker › 🔁 Recategorize Saved Transactions** vuelve a aplicar las reglas a todo lo guardado.
- **Un movimiento que es de varias categorías** (desde v1.1.80): selecciona su fila en **Transactions**, **Bank
  Transfers** o **Incoming Transfers** y usa **📊 Tracker › ✂️ Split Transaction**. Pones una categoría y un monto por
  parte (por ejemplo, lo que te devolvió tu roommate: renta, luz y compra); solo se guarda cuando las partes suman el
  total. La fila original se queda con la categoría **Split** —no cuenta ni como gasto ni como ingreso; si es un depósito a tu bróker, en inversiones cuenta entero (v1.1.187)— y sigue
  reconociéndose en el estado de cuenta o en su correo, así que nada se duplica. Las partes aparecen debajo, con "↳" delante del
  nombre, y son las que cuentan en el Dashboard y en los resúmenes, cada una en su categoría; en los correos siguen siendo una sola compra (v1.1.189). Para cambiarla, vuelve a
  abrir la ventana sobre la fila (o una de sus partes); para deshacerla, **Undo the split**. Escribir "Split" a mano no
  divide nada: 📘 Start here te avisa si una división quedó incompleta.
  **Cada parte tiene su fecha** (la de la fila, si no la cambias): una parte de noviembre dentro de un pago de octubre
  cuenta en noviembre. La fila original conserva su fecha, que es la que se busca en el estado de cuenta. Se acepta hasta
  un año antes o después de la fecha de la fila, y al volver a abrir la ventana cada parte aparece con la suya.
- Las hojas **Raw_** (una por banco) son copias: lo que edites ahí no se guarda.
- Si borras una fila de **Transactions**, la siguiente corrida que cubra esa fecha la vuelve a traer desde el correo.

## 6b. Transferencias entrantes: lo que te devuelven

Si compartes gastos (la renta o los servicios con un roommate, por ejemplo) y la otra persona te transfiere su parte,
el tracker puede **restarla de lo que gastaste** en esa categoría.

- Lo recibido aparece en la hoja **Incoming Transfers**, sin categoría y resaltado en naranja.
- **Dale la categoría que devuelve.** Si pagaste 30,000 de renta y te transfirieron 15,000 con categoría *Rent & housing*, la
  renta muestra 15,000 en el Dashboard y en los resúmenes. Usa **Exclude** para dinero que no devuelve ningún gasto.
- Si la transferencia trae el nombre de quien envía (LAFISE lo trae), una regla en **Custom Rules** con ese nombre y la
  categoría lo hace sola desde entonces.
- Lo que te transfieres **desde tu propia cuenta** se reconoce y queda en *Exclude*. Las transferencias de BHD «entre mis productos»
  también (v1.1.186).
- **¿Te enviaron dinero desde Banreservas a tu cuenta de otro banco?** El recibo es del banco de quien envía y no dice cuál es el tuyo (v1.1.195). Si
  tu banco también avisa, la fila pasa sola a tu banco. Si no, cambia **Bank** en **Transactions** una vez: los siguientes a esa cuenta lo siguen.
- En **By bank**, lo recibido con categoría se resta del banco donde llegó: un banco sale en negativo si recibió más de lo que gastaste con él.
- La categoría que escribes en Incoming Transfers (o en Bank Transfers) se aplica **al instante**: el Dashboard cambia
  sin esperar a la siguiente actualización. Recuerda que cada transferencia cuenta en el mes de su fecha: lo que llegó
  en agosto se resta de agosto.
- **¿Una transferencia que el tracker no vio?** Escríbela tú en una fila vacía de **Incoming Transfers** (si la
  recibiste) o de **Bank Transfers** (si la enviaste): fecha
  (yyyy-mm-dd), banco (opcional), de quién, categoría y monto (positivo; moneda DOP si la dejas vacía). En la siguiente
  actualización, o con **🔁 Recategorize Saved Transactions**, se guarda y queda como las demás. Si le falta la fecha o
  el monto, no se pierde: aparece en Unrecognized con lo que escribiste. Si pegas otra vez una fila que ya se había
  guardado sin fecha, se le pone la fecha en lugar de duplicarla.
- **¿Copiaste una fila para no escribirla entera?** Cámbiale lo que haga falta y se guarda como una transferencia nueva (v1.1.192; antes se
  perdía). No escribas encima de una fila ya guardada: ahí solo se puede cambiar la categoría, lo demás se deshace en la siguiente actualización.

**Banesco** no avisa la mayoría de las transferencias que recibes, pero su **estado de cuenta mensual** (el PDF que llega
por correo) las lista. El tracker toma **todos los créditos** del estado, con su descripción tal cual ("Ach Ibanking",
"Lbtr <nombre>", depósitos, intereses…): los categorizas a mano o con una Custom Rule sobre su descripción, y *Exclude*
para lo que no devuelve ningún gasto. Los que nombran al titular de la cuenta se reconocen como tuyos. El tracker lee el
PDF por sí solo, sin activar nada, y comprueba que lo leído cuadre con los totales del propio estado de cuenta; si no
cuadra, no toma nada y lo avisa en Unrecognized.

Desde v1.1.80 también toma los **débitos** del estado, porque Banesco tampoco avisa por correo muchas de las
transferencias que envías: las transferencias (a tu nombre, *Exclude*; desde v1.1.189 cuenta el nombre completo, no solo las dos primeras palabras), los **pagos a tu tarjeta** (*Card Payment*, con
solo los últimos 4 dígitos), la retención de intereses y el **impuesto de 0.15 %** (Ley 288-04), este en **una sola fila
por mes**, a la fecha de corte (*Bank fees & taxes*). Un débito que ya está guardado —por su correo, o porque lo
escribiste en **Bank Transfers**— se reconoce (mismo monto y moneda, ±5 días) y no se guarda otra vez. Así puedes cerrar
un mes antes de que llegue el estado: escribe en Bank Transfers lo que falta (con el impuesto del mes en una fila, fechada
el último día del mes) y, cuando llegue el estado, solo se agrega lo que no escribiste.

**QIK** (desde v1.1.72): el **estado de cuenta de la tarjeta de crédito** (el PDF que llega por correo) completa lo que
las alertas no avisaron. Cada consumo que ya está guardado por su alerta se reconoce (mismo monto, ±3 días; una compra en
dólares en el extranjero, por el nombre del comercio) y no se guarda otra vez: solo se agregan los que faltaban. También
guarda el **pago a la tarjeta** (*Card Payment*, nunca es gasto), el **cashback abonado** (*Cashback*) y, si aparece, un
**reembolso** de un comercio (resta en la categoría de ese comercio). Igual que con Banesco, todo debe cuadrar con los
totales del estado; si no, no toma nada y lo avisa en Unrecognized. El registro de ejecución nombra cada consumo que
solo estaba en el estado ("Only in the statement").

**LAFISE** (desde v1.1.79): el **estado de cuenta de la tarjeta de crédito** funciona igual que el de QIK, con sus dos
secciones (dólares y pesos). Los consumos ya guardados por su alerta y el pago a la tarjeta avisado por correo no se
repiten. "ABONO A SU CUENTA" es el pago a la tarjeta; "Reembolso en efectivo - DESCUENTO CASHBACK …" y "Fondos
Administrativos de Crédito" (un cashback que el banco da a mano) son *Cashback*; "Purchase Returns" es un reembolso. Cada
moneda debe cuadrar con su total y con el resumen de arriba del estado.

**BANESCO, tarjeta de crédito** (desde v1.1.85; también el formato anterior a octubre de 2026, v1.1.110): el estado "Estado de Cuenta Tarjeta Banesco" (el PDF de *Tus Finanzas*)
funciona igual que el de QIK. "Abono A Su Cuenta" es el pago a la tarjeta y no se repite si ya está guardado por su aviso
o como débito ("Pago Tdc") del estado de cuenta de ahorros; las filas "Cashback …" son *Cashback*. Las filas deben cuadrar
con la línea "Total transacciones", con el resumen (Consumos/Débitos y Pagos/Créditos) y con el balance anterior y el
balance al corte. Los intereses ("Interes Mes Corriente", "Interes Mes Anterior") y los cargos ("Cargo Por Emision…",
"Cargo De Seguro…") son filas como las demás y se guardan en *Bank fees & taxes* (v1.1.120); deben coincidir con
"Intereses del corte" y cubrir "Comisiones" del resumen. Un estado con filas en dólares aparece en Unrecognized sin tomar nada.

**Promociones** (desde v1.1.101): en **📊 Tracker › 🏷️ Promotions** escribes una promoción por fila: banco, tarjeta
(vacía = cualquiera de ese banco), categoría o comercio, % de devolución, días ("martes", "viernes a domingo"), vigencia y
tope. El resumen diario muestra las de hoy y te avisa cuando una compra de ayer habría devuelto más con otra de tus
tarjetas. Solo cuentan tus bancos y tarjetas del Setup Wizard, y las vencidas se ignoran solas.
Desde v1.1.102 las de **BANESCO, BDI y LAFISE** llegan solas: el tracker descarga una lista compartida del repositorio,
revisada antes de publicarse, y solo usa las que aplican a tu tarjeta (las de BANESCO, por ejemplo, excluyen la Super
Cashback). Las de Popular y BHD se escriben a mano. Van **por mes** (desde v1.1.106): el resumen mensual del día 1
trae las del mes que empieza, el diario avisa una vez cuando un banco publica el mes siguiente, y la hoja **Cards** las
muestra hasta fin de mes, o hasta el mes siguiente si ya está publicado. Un courier cuenta para los miércoles de BDI por su
categoría, *Couriers & shipping*, tenga el nombre que tenga (v1.1.190). Si desde el día 6 la lista sigue sin nada vigente para uno de tus bancos, el diario
lo avisa (v1.1.200).

**Tus tarjetas en los resúmenes** (desde v1.1.104): el diario avisa los **pagos de tarjeta** que vencen en 3 días (con
el monto del estado de cuenta de BDI, Banesco y BHD; de los demás, el día del Setup Wizard), cuánto te falta para el
**mínimo** de cada categoría en el mes calendario (LAFISE no paga nada por debajo) o qué **tope** ya alcanzaste, los **consejos de tarjeta** (una compra que otra de tus tarjetas paga mejor según su programa, v1.1.129) y los lunes las
promociones de la semana. Las **tasas de cambio** del Dashboard siguen a Google mientras no edites una; si la editas,
quedan tuyas (borra la fecha de "rates edited" para que vuelvan a seguir a Google). Cuando un estado de cuenta trae cashback abonado, el diario siguiente lo dice en **Cashback credited** (desde v1.1.149); el cuadro "Cashback (est.)" es una estimación según tus compras, no lo que pagó el banco: el mínimo de cada tarjeta cuenta solo lo pagado con ella (v1.1.186). El mensual calcula el **cashback que dejaste de ganar** compra por compra y lista los **cobros
recurrentes**, con los nuevos y los que subieron de precio. Una suscripción se reconoce aunque el banco escriba su nombre de otra forma cada mes (v1.1.200).

**Estados de cuenta en el resumen diario** (desde v1.1.167): cuando llega el estado de una tarjeta, una cuenta, un fondo o la pensión, el
correo siguiente lo dice en **Statements received**, con la fecha de corte, el monto y la fecha de pago o el saldo, y cuántos movimientos
agregó que las alertas no avisaron. De LAFISE y QIK no sale el monto a pagar, porque su PDF no lo deja leer con certeza. Si pasa un mes y diez
días desde el último y no ha llegado otro, te avisa una vez. Solo conoce los estados que ha leído desde esa versión.

**Estados con contraseña: BDI (tarjeta y cuentas), Popular (cuenta)** (desde v1.1.97) **y BHD (tarjeta)** (desde v1.1.150): estos PDF se abren con tu cédula. Escríbela
una vez en **📊 Tracker › Setup Wizard › 🔐 PDF Statements**. Se guarda en propiedades privadas que solo tu cuenta de
Google puede leer: nunca en la hoja ni en un correo. Para quitarla, marca *Delete the saved password* y guarda. Si falta o
no abre el PDF, el correo aparece en Unrecognized y se intenta otra vez en la siguiente actualización.
El de la tarjeta de BDI agrega los consumos que no llegaron por alerta; el de BHD, además, el pago y el cashback ("Ahorro Mi País"); los de las cuentas, las transferencias, los pagos a la tarjeta, los
retiros y el impuesto de 0.15 % (una fila por mes). Lo que ya estaba guardado no se repite.

## 7. Inversiones

### HAPI: primeros pasos

1. **Tus posiciones actuales.** En la web de HAPI abre el portafolio y selecciona desde **Total balance** hasta el último
   activo (baja hasta el final de la lista). Copia, y en **📊 Tracker › 📋 Paste Broker Positions** pega, revisa la
   vista previa y guarda. Si incluyes *Total assets*, el tracker comprueba que no falte ninguna posición; si falta
   algo, te dice cuánto. *Total money* se registra como el efectivo.
2. **El valor al inicio del año**, para medir tu rendimiento anual. Búscalo en el estado de cuenta de diciembre de HAPI:
   es el **valor de cierre** ("closing balance", *no* el de apertura). Regístralo en **📊 Tracker › ➕ Add Balance or
   Deposit**: cuenta *HAPI*, tipo *Broker*, fecha del cierre, *A balance*, en USD.
3. **Corre el Monitor by Date Range** del año, si no lo has hecho: trae tus compras, ventas y dividendos desde los correos
   de HAPI.

### Qué se registra solo

- **Compras y ventas** (con su comisión) y **dividendos**, desde los correos de HAPI.
- **Depósitos**, desde tus transferencias bancarias a la cuenta de HAPI (en República Dominicana, "OUROSR SRL"). La
  palabra que las identifica está en la hoja **Investment Accounts**.
- HAPI también envía un correo "Deposit Completed" **sin el monto**. El tracker lo guarda como aviso y, si no encuentra el
  depósito correspondiente, lo lista en **Unrecognized** como *Deposit without amount*. Agrega el monto con **➕ Add
  Balance or Deposit › A deposit** (con la fecha de HAPI) y la fila desaparece sola.
- Si HAPI no envió el correo de algún dividendo, puedes agregarlo como una fila *Dividend* en el **Investment Ledger**.

### Interactive Brokers (IBKR): conectar

IBKR no envía por correo el monto de sus movimientos (su aviso de depósito dice "USD ******"), así que el tracker lee
un reporte de IBKR, una **Flex Query**, con un token que **solo puede leer reportes**: no puede operar ni mover dinero,
y lo puedes revocar en IBKR cuando quieras.

1. En IBKR, **Performance & Reports › Flex Queries**, crea una **Activity Flex Query** en formato **XML**, período
   *Last 30 Calendar Days*, con las secciones *Account Information* (solo Account ID y Currency), *Cash Transactions*,
   *Open Positions*, *Trades* y *Cash Report*. Anota el número que aparece junto a la consulta (**Query ID**).
2. En la misma página, **Flex Web Service Configuration**: actívalo y genera el **token**. Fíjate en la fecha en que vence.
3. En la hoja, **📊 Tracker › 🔗 Connect IBKR**: pega el Query ID, el token y la fecha en que vence (*Token expires on*, opcional), y *Save and test*. El tracker le pide el
   reporte a IBKR y te dice qué trae (movimientos, operaciones, posiciones). El token se guarda en las propiedades del
   script, nunca en una hoja.

Desde ahí, **cada actualización diaria lee el reporte** y lo pasa al **Investment Ledger** (cuenta *IBKR*): depósitos y
retiros, compras y ventas (con su comisión), dividendos (netos: la retención aparece como un dividendo negativo),
intereses y cargos. Cada fila lleva el número que le da IBKR, así que aunque el reporte repita 30 días, nada se guarda
dos veces. Para leerlo en el momento: **📈 Refresh Investments**.

- **Se compara con IBKR:** el efectivo y las acciones del Ledger deben ser iguales a los del reporte. Si no, el resumen
  lo dice con las dos cifras (falta un movimiento, o se escribió uno a mano que el reporte ya trae).
- **Lo que no se puede leer con certeza** (otra moneda, opciones, una operación cancelada, un campo que la Flex Query no
  incluye) va a **Unrecognized** con el motivo; nunca se adivina.
- **Cuenta nueva:** si la abriste dentro de los 30 días del reporte, no hace falta nada más. Si ya tenía dinero o
  acciones antes, la primera lectura toma una foto (*Snapshot*) con lo que dice IBKR y las posiciones parten de ahí.
- La cuenta *IBKR* aparece en **Investment Accounts** **sin palabra de depósito**: los depósitos vienen en el reporte, y
  una palabra contaría cada transferencia del banco como un segundo depósito.
- Si IBKR todavía está preparando el reporte, la actualización no espera más de 30 s: lo recoge la siguiente (o *Refresh
  Investments* en unos minutos). **📘 Start here** muestra cuándo se leyó por última vez y si falló.

IBKR arma el reporte con el cierre de cada día hábil, durante la noche: un movimiento aparece **al día siguiente**.
Con la fecha guardada, 14 días antes del vencimiento el correo diario, el resumen de la actualización y 📘 Start here
te avisan. Entonces genera otro token en IBKR y guárdalo con la misma ventana, con su nueva fecha (deja el Query ID
como está).

### Fondos y pensión

**AFP Popular y BHD Fondos se leen solos** (desde v1.1.108), con la cédula guardada en el Setup Wizard: el balance mensual
de la pensión (y tus aportes del mes como depósito) y las cuotas del fondo por su valor. Para otros fondos y pensiones,
con cada estado de cuenta, usa **➕ Add Balance or Deposit**: el fondo con *Units × unit price* (cuotas y valor de la
cuota) y la pensión con *A balance*. Cada estado de cuenta es una **fila nueva**: no edites las anteriores, que son el
historial. Si guardas otra vez la misma cuenta con la misma fecha, se actualiza en lugar de duplicarse. Para medir el
rendimiento del año, registra también el saldo al inicio del año.

### Cuentas de ahorro

Desde v1.1.165, Holdings muestra tus cuentas de ahorro en un bloque aparte, **Savings**, debajo del total invertido: el saldo, la
fecha del estado, su valor en US$ y si está por debajo del mínimo que quieres mantener. No cuentan en *TOTAL INVESTED*, Return ni
Performance, porque es dinero que entra y sale. La tabla cierra con *TOTAL SAVINGS*; aparte, debajo, *INVESTED + SAVINGS* suma las
inversiones y los ahorros.

- **BDI (Cuenta Digital, en pesos y en dólares)** se lee sola desde su estado mensual en PDF, con la cédula del Setup Wizard.
- **De otro banco:** **➕ Add Balance or Deposit**, con *Kind* = **Savings**. Si la cuenta ya estaba con otro *Kind*, elegirlo ahí lo cambia (v1.1.188).
- **El mínimo** se escribe en US$ en la última columna de **Investment Accounts**, también para una cuenta en pesos: se compara a la
  tasa del Dashboard, así que puede cambiar con el dólar. 📘 Start here te lleva a esa hoja y te avisa si un saldo queda por debajo.

### Cómo leer Holdings

- **Positions:** cada acción con su precio actual (acciones y ETFs desde Google Finance; cripto desde Coinbase), valor,
  ganancia no realizada y peso.
- **Price as of** (v1.1.196): la hora del precio, en tu hora: la última operación de cada acción o ETF, o cuándo dio Coinbase el de la cripto. Con
  fecha ("✓ Dec 29"), el mercado no ha operado hoy. Los precios se actualizan solos: las criptomonedas, cada 5 minutos a
  toda hora; las acciones y ETFs, de lunes a viernes mientras hay mercado en Europa o Estados Unidos, pero con hasta unos 20 minutos de retraso, que es como los
  da Google. Por eso pueden no coincidir con la página de Google Finance. *Performance* y
  *By year* siguen con los precios de la última corrida.
- **TODAY** (v1.1.168): el cambio del día de tus posiciones. Antes de que abra el mercado, en fines de semana y en feriados dice
  **LAST SESSION** con su fecha, porque la cifra es la de la última sesión; cambia sola a TODAY con la primera operación del día.
  Las criptomonedas cuentan desde el último cierre diario de su mercado (00:00 UTC, 8:00 PM en Santo Domingo), como en TradingView
  (v1.1.185).
- **Accounts:** cada cuenta en RD$ y en US$: los brókers con sus posiciones y su efectivo, y los fondos y la pensión con su último
  estado. El total es la suma de todas.
- **By year:** debajo de las posiciones, una fila por año y otra por cuenta: valor al inicio y al final, depósitos netos, dividendos,
  ganancia realizada, comisiones, ganancia y rendimiento. Un año pasado que solo tenga comisiones no sale. Las tarjetas de arriba cuentan solo el año en curso; aquí quedan los anteriores. Un "—" en *Return* quiere decir que falta el valor de alguna
  cuenta cerca del 1 de enero: la nota de la celda dice cuál.
- **El registro de cada año** (v1.1.193): dos hojas guardan los resultados de cada año en cifras fijas, desde 2026.
  - **Investment Years:** un TOTAL y una fila por cuenta, en su moneda y en US$, con las fechas y de dónde salió cada valor (el estado del año y las tasas, en
    la fila TOTAL). Cada cuenta tiene su color, el mismo en las dos hojas; en gris, lo que en una cuenta en dólares se repite.
    Tus **cuentas de ahorro** (v1.1.200) van debajo del TOTAL y no cuentan en él, con *savings* en Status: su resultado es el interés, ya sin la
    retención. *INVESTED + SAVINGS* es la suma de todo. El primer año empieza en el primer saldo que tiene el tracker. Un saldo escrito a mano no dice su interés.
    No retienen el cierre del año: si el estado de diciembre de una llega después, se completan solo su fila y la suma, hasta el 31 de marzo.
  - **Year-end Positions:** en qué estaba el dinero al cierre (acciones, ETF, cripto, efectivo, fondos y pensión) y qué hizo cada cosa en
    el año, también lo que vendiste entero. Primero los brokers, luego los fondos y la pensión; en cada cuenta, el efectivo, las acciones y ETF, y las cripto. Suma lo mismo que el *End US$* de Investment Years.
    La cuenta y el *Kind* se leen una vez, donde empieza cada grupo (v1.1.202); todas las filas los tienen (haz clic en la celda), así que puedes filtrar por ellos.
  - Un año aparece el 25 de diciembre como *preliminary* y se recalcula en cada actualización. Pasa a *final* desde el 8 de enero, cuando
    cada fondo y pensión tiene su estado de diciembre y se conocen las tasas (después del 31 de marzo, con lo que haya). Ya *final*, no cambia más.
  - **La tasa del 1 de enero de 2026 la escribes tú**, una vez: celda amarilla *Rate start* de la fila TOTAL. Las siguientes salen solas.
  - *Year gain* vacío: tenías esa acción desde antes de 2026 y el tracker no sabe cuánto valía ese 1 de enero. Desde 2027 lo sabe.
  - Mientras es *preliminary* puede diferir un poco de *By year*: usa el precio de la primera corrida del día (el cierre anterior) y Holdings va
    en vivo. El 1 de enero, ese precio es el cierre del 31 de diciembre.
  - ¿Corregiste algo de un año cerrado? Pon *preliminary* en el Status de su fila TOTAL y usa **📈 Refresh Investments**.
- **Performance:** la ganancia de cada cuenta es *valor actual − valor inicial − dinero que metiste*. Las compras no
  cuentan como aporte, porque solo convierten efectivo en acciones; los **depósitos** sí. El rendimiento anualizado
  aparece a partir de 180 días. Los pesos se convierten a la tasa de cada fecha (v1.1.193, con las tasas de *Investment Years*): el
  rendimiento es en dólares e incluye lo que ganó o perdió el peso, igual que en *By year*.
- **Realized P/L** (v1.1.154): lo que ganaron o perdieron tus ventas de este año contra su costo promedio, sin restar
  comisiones. Al vender, esa ganancia sale de *Unrealized P/L*, y lo que compras con ese dinero empieza ahí en cero: para
  saber cómo te ha ido en total, mira Performance, que incluye ambas. Es una tarjeta en 2K / 4K; en FHD va en la nota de
  *Unrealized P/L*. Las ventas del año anteriores al último Snapshot también
  cuentan (v1.1.155): su costo se calcula hacia atrás desde el Snapshot con las compras del Investment Ledger. Si una acción ya
  no estaba en el Snapshot, no hay de dónde sacarlo: queda fuera y la tarjeta dice cuántas son (*with no known cost*).
- Si lo que compraste supera lo que depositaste, Performance lo advierte: probablemente falta registrar algún depósito, y
  ese dinero se estaría contando como ganancia.
- **📊 Tracker › 📈 Refresh Investments** actualiza todo al momento y dibuja la hoja entera. Desde v1.1.190, las corridas diarias solo
  escriben las cifras y no tocan el diseño si no cambió: si le cambiaste un color o un ancho y quieres el original, usa esta opción.
- En el **resumen diario**, los *biggest moves* son el cambio de la **última sesión** de cada acción o ETF (un lunes
  muestran los del viernes); las criptomonedas, el cambio desde la actualización anterior. Si alguna posición no tuvo
  precio en vivo en la actualización, el correo lo dice y la valora a su último precio conocido.

## 8. Actualizar a una versión nueva

1. En **Extensions › Apps Script** abre `FinancialTracker.gs`.
2. Selecciona todo (**Ctrl+A**), pega la versión nueva y guarda (**Ctrl+S**).
3. Recarga la hoja. La segunda línea del archivo dice la versión, y **📘 Start here** también la muestra.

Tus datos, configuración y corridas programadas no se tocan.

## 9. Problemas comunes

| Qué ves | Qué hacer |
|---|---|
| **No aparece el menú 📊 Tracker** | Casi siempre es un pegado incompleto o duplicado. En Apps Script, elige la función `onOpen` y pulsa **Run**: el error dice qué pasa. Si dice *"has already been declared"*, el código está pegado dos veces: deja un solo `FinancialTracker.gs`. |
| **Un aviso se queda abierto** | La ejecución terminó o se cortó. Recarga la hoja. |
| **"Exceeded maximum execution time"** | Repite la misma búsqueda: cada vuelta avanza. |
| **Una fila en rojo en Transactions** | El tracker no pudo leer el comercio de ese correo. Aparece también en Unrecognized. |
| **Una fila en rojo en el Investment Ledger** | Le falta la fecha y no se está contando. Escríbela en la columna A. |
| **Los precios de Holdings no se mueven** | Mira la hora en *Price as of*. Las acciones y ETFs van hasta unos 20 minutos atrás. Si pasan más de 30 con el mercado abierto, corre **📈 Refresh Investments**: también vuelve a programar la actualización automática (📘 Start here dice si está programada). |
| **Un saldo o una cifra no cuadra** | Abre **📘 Start here** y revisa sus advertencias. |
| **Una línea o un color raro en la hoja** | Recarga la pestaña del navegador primero. Si desaparece, era solo el dibujo de la pantalla: tus datos están bien. |
| **"Another run is in progress"** en una ventana | Hay otra corrida en curso y todavía no se guardó nada. Deja la ventana abierta y pulsa el botón otra vez en un par de minutos (v1.1.188). |
| **"Statement not read" en Unrecognized** | El PDF necesita tu cédula (Setup Wizard › PDF Statements), llegó cortado (v1.1.186) o no cuadró con sus propios totales: en ese caso no se guardó nada de él. |

El menú está en grupos (v1.1.161): correos y movimientos; hojas; inversiones; resúmenes; configuración; y, aparte, Reset
System. Otras opciones:

- **📊 Tracker › 📊 Dashboard**: arriba eliges el mes y el año: **Current month** y **Current
  year** siguen el calendario (el 1 de enero pasa solo al año nuevo, v1.1.95); un año elegido de la lista se queda fijo
  hasta que lo cambies o corras otra vez **📊 Dashboard** (v1.1.179).
- **📊 Tracker › 📬 Send Daily Summary Now**, **🗓️ Send Monthly Summary Now** y **🎆 Send Yearly Summary Now** envían los resúmenes en
  el momento, para probarlos. El anual es el del último año completo; desde el 25 de diciembre, el del año que termina.
- **📊 Tracker › 🙈 Show / Hide Settings Tabs** oculta o muestra las hojas de configuración (Investment Accounts,
  Configuration, Categories).
- **📊 Tracker › 🖥️ Display size** (v1.1.124): **FHD** (1920 de ancho, el de siempre) o **2K / 4K** (2560 de ancho; una
  pantalla 4K con la escala de Windows al 150 % tiene el mismo ancho, o usa el zoom de Sheets al 150 %). Holdings ancho
  muestra todas las columnas de las posiciones (costo promedio, costo y dividendos sin plegar) y, a su derecha, Accounts, Performance y el valor en el tiempo, con cuatro tarjetas más: efectivo, la ganancia realizada, los movimientos del día y dónde está.
  El Dashboard ancho (v1.1.125) agrega un tercer panel: el gráfico de meses y su tabla, abierta, junto a las categorías
  y tus tarjetas; fijo vs. variable e ingresos y deducciones pasan a tarjetas (las líneas de ingresos siguen plegadas,
  debajo de los paneles). La elección es de la hoja (el diseño está en ella); al cambiarla se reconstruyen ambas.
- **📊 Tracker › ⚙️ View Config** muestra tu configuración actual.
- **📊 Tracker › 🗑️ Reset System** borra **todo lo que el tracker creó**: la configuración, Transactions, Bank Transfers,
  el Dashboard (con Year, Cards y Categories), las hojas Raw_, Custom Rules, Promotions, Unrecognized, la conexión con IBKR, la
  contraseña de los PDF y las corridas programadas. **No se puede deshacer.** Solo
  conserva las hojas de inversiones, porque tienen lo que escribiste a mano. Después, el Setup Wizard y un Monitor by
  Date Range reconstruyen lo demás desde tus correos.

## 10. Agregar un banco o una tarjeta nueva

Los correos de un banco que el tracker aún no sabe leer aparecen en **Unrecognized**. Para agregarlo:

1. Abre el correo con el enlace **Open**.
2. En Gmail: **⋮ › Show original › Download original**. Eso descarga un archivo `.eml`.
3. Envíalo a quien mantiene el tracker, con un ejemplo de **cada tipo** de alerta de ese banco (consumo, transferencia,
   retiro…). Para el cashback de una tarjeta, agrega el **reglamento oficial** del programa.

**Cambiar de tarjeta** (por ejemplo, de la Clásica a la Visa Gold de LAFISE) no requiere empezar de cero: abre el
**Setup Wizard** (viene lleno con tu configuración), cambia la tarjeta en la fila del banco y guarda. Desmarcar un banco oculta sus tarjetas; vuelven al marcarlo (v1.1.188). El Dashboard y
la hoja **Cards** se reconstruyen con la tarjeta nueva.

Los `.eml` tienen tus datos: compártelos solo en privado, **nunca** en el repositorio público.

## 11. Privacidad

- Tus datos quedan en tu hoja y tu cuenta de Google.
- El tracker se conecta fuera de Google solo para tres cosas, y en ninguna envía tus movimientos, montos ni correos:
  - **Coinbase:** precios públicos de las criptomonedas que tengas (pide el precio por su símbolo).
  - **GitHub:** descarga la lista pública de promociones de este repositorio.
  - **Interactive Brokers,** solo si lo conectas: pide tu reporte con tu token, que solo puede leer reportes.
- La **cédula** que abre los PDF se guarda en propiedades privadas de tu cuenta de Google; los PDF se abren dentro del script.
- El código del repositorio no contiene datos personales de nadie.
