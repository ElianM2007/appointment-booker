# Cómo se hizo: del pseudocódigo al código

Este documento explica cómo se construyó el sistema de citas, en el orden en que conviene pensarlo:
primero el problema, después los datos, después la lógica en pseudocódigo y al final el código real que
la implementa. Sirve para entender el proyecto, defenderlo o usarlo como base para otro negocio.

## 1. El problema

Un negocio que trabaja con citas (una barbería, un salón, un estudio) necesita dos cosas:

- **El cliente** quiere ver qué servicios hay, cuánto cuestan y cuánto duran, elegir una hora libre y
  reservar sin llamar ni crear una cuenta.
- **El dueño** quiere saber a quién atiende ahora y después, marcar lo que ya hizo, cancelar cuando
  haga falta y ver cuánto dinero entra.

Y tres reglas que no se pueden romper:

1. Dos citas nunca se pueden cruzar en el tiempo.
2. Los datos de contacto de los clientes solo los ve el personal.
3. Lo que diga la pantalla tiene que coincidir con lo que está guardado.

## 2. Los datos

Antes de escribir lógica se decidió qué se guarda:

```text
NEGOCIO     nombre, moneda, zona horaria, horario por día, paso entre horas (30 min),
            aviso mínimo (60 min), cuántos días por adelantado se puede reservar (30)
SERVICIO    id, nombre, descripción, duración en minutos, precio en centavos, activo
CITA        id, servicio, inicio, fin, nombre, email, teléfono, nota,
            precio al reservar, estado (booked | served | cancelled), atendida_en
PERSONAL    usuario que puede entrar al panel
```

Decisiones importantes:

- **Precios en centavos** (3500 = $35.00): los enteros no tienen errores de redondeo.
- **La cita guarda su precio**: si mañana sube el corte, los ingresos de ayer no cambian.
- **Las horas se guardan como momentos exactos** (`timestamptz`) y se muestran en la hora del negocio.
  En pantalla se trabaja con "minutos desde medianoche" (9:30 = 570), que es fácil de sumar y comparar.
- **Cancelar no borra**: la cita pasa a `cancelled` y su hora queda libre otra vez.

Código: [`supabase/migrations/20261217000000_booking_schema.sql`](../supabase/migrations/20261217000000_booking_schema.sql).

## 3. La lógica en pseudocódigo

### 3.1 ¿Se cruzan dos citas?

```text
FUNCIÓN se_cruzan(a, b):
    DEVOLVER a.inicio < b.fin Y b.inicio < a.fin
    // 10:00–10:30 y 10:30–11:00 se tocan pero NO se cruzan
```

Código: `overlaps()` en [`js/slots.js`](../js/slots.js). En la base de datos la misma idea es una
restricción `EXCLUDE ... WITH &&` sobre el rango de la cita, así que es imposible guardar dos citas que
se crucen aunque dos personas confirmen en el mismo segundo.

### 3.2 Horas libres para un servicio en un día

```text
FUNCIÓN horas_libres(negocio, servicio, día, citas_ocupadas, ahora):
    SI día está antes de hoy O más allá de la ventana de reserva: DEVOLVER []
    horario ← negocio.horario[día de la semana]
    SI no hay horario (cerrado): DEVOLVER []
    más_temprano ← SI día = hoy: ahora + aviso mínimo, SI NO: 0
    libres ← []
    PARA inicio DESDE apertura, MIENTRAS inicio + duración ≤ cierre, SUMANDO paso:
        hueco ← (inicio, inicio + duración)
        SI inicio < más_temprano: CONTINUAR
        SI hueco se cruza con alguna cita de ese día: CONTINUAR
        AGREGAR hueco A libres
    DEVOLVER libres
```

Código: `generateSlots()` en [`js/slots.js`](../js/slots.js). Si un día no tiene huecos,
`findNextOpenDate()` repite esto día por día para ofrecer "Show next open day".

### 3.3 Reservar (en el navegador)

```text
AL CONFIRMAR:
    recalcular horas libres con los datos más recientes
    SI el servicio o la hora ya no son válidos: volver al paso que falla y decir por qué
    limpiar y validar nombre, email, teléfono y nota
    SI hay errores: mostrar resumen de errores con enlaces a cada campo; PARAR
    enviar (servicio, día, hora, datos) a la base de datos
    SI responde "hora ocupada": volver a elegir hora con el aviso "that time was just taken"
    SI responde bien: mostrar la tarjeta de confirmación con la referencia
    SI no hay respuesta: decir que no se pudo confirmar (puede haber llegado), nunca "falló"
```

Código: `onSubmit()` en [`js/book.js`](../js/book.js), `addBooking()` en [`js/store.js`](../js/store.js).

### 3.4 Reservar (en el servidor, la regla que manda)

Cualquiera puede llamar a la API sin usar la página, así que el servidor repite todas las reglas:

```text
FUNCIÓN book_appointment(servicio, día, minuto_inicio, nombre, email, teléfono, nota):
    validar longitudes y formato de los datos            → si no: "invalid_details"
    servicio debe existir y estar activo                 → si no: "invalid_selection"
    día dentro de la ventana, hora dentro del horario,
    alineada al paso y con el aviso mínimo               → si no: "slot_unavailable"
    convertir día + minuto (hora del negocio) a momento exacto
    ESPERAR turno (una reserva a la vez)
    SI ese email ya tiene 3 citas pendientes             → "too_many_bookings"
    INSERTAR la cita con el precio actual del servicio
        (si se cruza con otra, la restricción la rechaza → "hora ocupada")
    DEVOLVER id de la cita
```

Código: `book_appointment()` en la migración SQL.

### 3.5 ¿Qué cita está "activa"?

Una sola regla alimenta el filtro "Upcoming", la etiqueta "Next up" y los "ingresos esperados":

```text
FUNCIÓN activa(cita, ahora):
    SI cita fue atendida: DEVOLVER falso
    DEVOLVER cita.día > hoy O (cita.día = hoy Y cita.fin > ahora)
    // se compara con el FIN: quien está en la silla todavía cuenta

next_up ← la primera cita activa en orden de fecha y hora (solo puede haber una)
```

Código: `isActiveBooking()` en [`js/slots.js`](../js/slots.js), `findNextUpId()` en [`js/owner.js`](../js/owner.js).

### 3.6 Ingresos

```text
ganado      ← suma del precio de las citas atendidas
esperado    ← suma del precio de las citas activas
por mes     ← agrupar por el mes de la cita: ganado (barra sólida) + esperado (barra con borde)
promedio    ← ganado / número de citas atendidas
```

Código: [`js/revenue.js`](../js/revenue.js). El gráfico es SVG hecho a mano y los mismos números
aparecen en una tabla, para lectores de pantalla.

### 3.7 Quién puede ver qué

```text
visitante  → puede leer negocio y servicios, preguntar horas ocupadas (sin nombres) y reservar
usuario    → igual que un visitante...
             ...SALVO que su id esté en PERSONAL: entonces puede leer citas y cambiar SOLO
                estado y atendida_en
```

Iniciar sesión no basta, porque Supabase deja que cualquiera cree una cuenta. Por eso cada regla
pregunta `is_staff()`. Código: la sección *Row Level Security* y los `GRANT` de la migración.

### 3.8 El panel del dueño

```text
AL ENTRAR:   pedir email y contraseña → comprobar que es personal → cargar TODAS las citas
CADA MINUTO (si la pestaña está visible): cargar citas desde hoy y redibujar
AL MARCAR / DESHACER / CANCELAR:
    guardar en la base de datos PRIMERO
    solo si se guardó: cambiar la lista en memoria y redibujar
AL SALIR:    olvidar la sesión y las citas, borrar todos los nombres de la página
```

Código: [`js/owner.js`](../js/owner.js), [`js/api.js`](../js/api.js).

## 4. Del pseudocódigo al código: los patrones

Todo el código sigue cuatro patrones, para que cualquier parte se pueda leer igual:

1. **Estado y luego dibujar.** Cada página tiene un objeto `state`. Una acción cambia `state` y llama
   a `render()`, que dibuja todo desde ahí. La pantalla nunca contradice a los datos.
2. **Un solo escuchador por contenedor.** Un `click` en `body`, un `change`/`submit` en el formulario.
   Los botones dicen qué hacen con `data-action="..."` y el controlador decide.
3. **HTML solo con `el()`.** [`js/dom.js`](../js/dom.js) crea elementos con `textContent` y
   `setAttribute`. Nunca `innerHTML`: el nombre de un cliente nunca puede convertirse en código.
4. **Una fuente para cada dato.** Servicios y horario vienen de la base de datos; ninguna página tiene
   precios escritos a mano.

## 5. Seguridad, en capas

| Capa | Qué evita |
| --- | --- |
| `textContent` y Trusted Types en la CSP | Que texto de un cliente se ejecute como HTML o script |
| CSP con `connect-src` solo hacia el proyecto de Supabase | Que un script envíe datos a otro servidor |
| Validación en el navegador y otra vez en `book_appointment()` | Datos inválidos aunque alguien salte la página |
| Restricción `EXCLUDE` | Dos citas cruzadas, incluso al mismo tiempo |
| Row Level Security + tabla `staff` | Que un extraño lea los datos de los clientes |
| Sesión solo en memoria | Que quede una sesión abierta guardada en el navegador |
| `configure.py` rechaza claves secretas | Publicar por error una clave con acceso total |
| Respaldo cifrado con GPG | Que una copia de la base de datos quede legible en GitHub |

## 6. Cómo evolucionó

1. **Versión de clase** (tag `course-version`): todo en el navegador. Las citas en `localStorage`, los
   datos del cliente cifrados con Web Crypto (RSA-OAEP + AES-GCM) y un passcode para el dueño.
2. **Rediseños** a partir de los comentarios del profesor: el panel giró alrededor de "¿quién sigue?",
   los ingresos pasaron a su propia vista y el estilo cambió al de una barbería clásica.
3. **Backend real**: Supabase para compartir los datos entre clientes y dueño, reglas en el servidor,
   cuentas para el personal y la hora del negocio en vez de la del visitante.
4. **Demo sin servidor**: `demo/api.js` responde como la base de datos pero con datos de ejemplo, para
   probarlo sin configurar nada.

## 7. Cómo se probó

- **Pruebas en el navegador** (Edge sin ventana, controlado por script) contra una API simulada:
  reservar, hora ya tomada, límite de reservas, nombre con HTML que se muestra como texto, entrar con
  contraseña incorrecta, cuenta sin permiso, marcar, deshacer, cancelar, más de 1000 citas en ingresos,
  servidor caído y sesión vencida, con un visitante en otra zona horaria.
- **Auditoría de seguridad** y registro de pruebas de la versión de clase: [`AUDIT-AND-TESTS.md`](AUDIT-AND-TESTS.md).
- **Pendiente:** ejecutar la lista del paso 4 de la guía de configuración en un proyecto real de Supabase.

## 8. Ideas para seguir

- Varios profesionales: una columna `barber_id` y la restricción de cruce por profesional.
- Recordatorios por email o SMS, y que el cliente pueda cancelar con un enlace.
- Cloudflare Turnstile contra reservas falsas.
- Depósitos o pagos al reservar.
