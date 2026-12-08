# Plantillas WATI para Mimosa Spa Retreat

## Guías de Mensajes Utility (WhatsApp)

Las plantillas tipo UTILITY deben cumplir con estas reglas para ser aprobadas:

| ✅ Permitido | ❌ No Permitido |
|-------------|-----------------|
| Confirmaciones de transacciones | Lenguaje promocional/marketing |
| Recordatorios de citas | Frases como "¡Te esperamos!" |
| Emojis informativos (📍📅🕐) | Firmas de marca |
| Información esencial | URLs no relacionadas con la acción |
| Lenguaje informativo | Exclamaciones excesivas |

---

## Configuración en WATI Dashboard

1. Ir a **WATI Dashboard** → **Broadcast** → **Templates**
2. Click **New Template**
3. Configurar según las plantillas abajo

---

## Plantilla 1: `confirmacion_reserva`

### Configuración

| Campo | Valor |
|-------|-------|
| **Template Name** | `confirmacion_reserva` |
| **Category** | `UTILITY` |
| **Language** | `Spanish (es)` |

### Mensaje

```
Hola {{1}}, tu cita ha sido confirmada.

📍 Ubicación: {{2}}
📅 Fecha: {{3}}
🕐 Hora: {{4}}
⏱️ Duración: {{5}}
👤 Terapeuta: {{6}}
💆 Servicios: {{7}}

Llega 10 minutos antes de tu cita. Para cancelar o modificar, contáctanos con 24 horas de anticipación.
```

### Variables

| # | Nombre en WATI | Descripción |
|---|----------------|-------------|
| 1 | `nombre_cliente` | Nombre del cliente |
| 2 | `ubicacion` | Ubicación del spa |
| 3 | `fecha` | Fecha de la cita |
| 4 | `hora` | Hora de la cita |
| 5 | `duracion` | Duración total |
| 6 | `terapeuta` | Nombre del terapeuta |
| 7 | `servicios` | Lista de servicios (separados por coma) |

### Ejemplo de Mensaje Final

```
Hola María García, tu cita ha sido confirmada.

📍 Ubicación: Costa del Este
📅 Fecha: Lunes, 15 de Enero 2026
🕐 Hora: 10:00 AM
⏱️ Duración: 90 minutos
👤 Terapeuta: Ana López
💆 Servicios: Masaje Relajante, Facial Hidratante

Llega 10 minutos antes de tu cita. Para cancelar o modificar, contáctanos con 24 horas de anticipación.
```

---

## Plantilla 2: `recordatorio_cita` (Con Botones)

### Configuración

| Campo | Valor |
|-------|-------|
| **Template Name** | `recordatorio_cita` |
| **Category** | `UTILITY` |
| **Language** | `Spanish (es)` |

### Mensaje (Body)

```
Hola {{1}}, te recordamos tu cita de mañana.

📍 Ubicación: {{2}}
📅 Fecha: {{3}}
🕐 Hora: {{4}}

Llega 10 minutos antes. Si necesitas cancelar, avísanos lo antes posible.
```

### Botones (Call to Action - URL)

| Botón | Texto | Tipo | URL |
|-------|-------|------|-----|
| 1 | Confirmar asistencia | URL | `https://mimosaretreat.com/api/cita/confirmar?id={{5}}` |
| 2 | Cancelar cita | URL | `https://mimosaretreat.com/api/cita/cancelar?id={{5}}` |

### Variables

| # | Nombre en WATI | Descripción |
|---|----------------|-------------|
| 1 | `nombre_cliente` | Nombre del cliente |
| 2 | `ubicacion` | Ubicación del spa |
| 3 | `fecha` | Fecha de la cita |
| 4 | `hora` | Hora de la cita |
| 5 | `id_cita` | ID de la cita en Mindbody (para los botones) |

### Configuración de Botones en WATI

1. Al crear la plantilla, seleccionar **"Add Button"**
2. Tipo de botón: **"Call to Action"** → **"Visit Website"**
3. Para cada botón:
   - **Button Text:** El texto del botón (sin emojis)
   - **URL Type:** **Dynamic**
   - **Website URL:** La URL base con `{{5}}` como variable
   
### Ejemplo de Mensaje con Botones

```
Hola María García, te recordamos tu cita de mañana.

📍 Ubicación: Costa del Este
📅 Fecha: Martes, 16 de Enero 2026
🕐 Hora: 10:00 AM

Llega 10 minutos antes. Si necesitas cancelar, avísanos lo antes posible.

[Confirmar asistencia]  [Cancelar cita]
```

### Flujo de los Botones

```
Cliente recibe recordatorio
         ↓
    Toca "Confirmar asistencia"
         ↓
Abre: mimosaretreat.com/api/cita/confirmar?id=12345
         ↓
    Actualiza Mindbody
         ↓
Muestra página de confirmación exitosa
```

### ¿Cómo Mindbody identifica la cita?

Cuando se crea una cita en Mindbody, el sistema genera un **AppointmentId** único (ej: `12345`). Este ID:

1. Es único globalmente en todo Mindbody (no solo en tu sitio)
2. Identifica exactamente esa cita específica
3. Contiene internamente la referencia al sitio, cliente, servicio, etc.

**Flujo técnico:**

```
1. Cliente reserva cita → Mindbody crea AppointmentId: 12345

2. Sistema envía recordatorio con URL:
   mimosaretreat.com/api/cita/confirmar?id=12345

3. Cliente toca botón → API recibe id=12345

4. API llama a Mindbody:
   POST /appointment/updateappointment
   { AppointmentId: 12345, Notes: "Confirmado vía WhatsApp" }

5. Mindbody busca AppointmentId 12345 → Actualiza ESA cita específica
```

**Nota:** El Site ID (-41931) ya está configurado en las credenciales del servidor (API Key + Site ID), por lo que Mindbody sabe que la solicitud viene de Mimosa Spa.

---

## Plantilla 3: `giftcard_entrega_b` (entrega de Gift Card por WhatsApp)

Es el mensaje que recibe la persona a quien le regalan una Gift Card comprada
en la tienda online, cuando quien compra elige "Por WhatsApp". Sirve para todas
las tarjetas (de monto y de tratamientos): **no dice el monto**; se ve al abrir
la tarjeta.

**Estado (7 dic 2026):** creada en WATI y aprobada por Meta como `UTILITY`, en
español. Se leyó de vuelta desde WATI y coincide con lo que envía el sitio. Es
la única plantilla de Gift Cards: la primera (`giftcard_entrega`, con el texto
neutro que sugirió WATI) se borró en WATI. El sitio envía con el nombre escrito
en `src/lib/giftshop/whatsappMessage.ts` (`GIFT_WHATSAPP_TEMPLATE`); si algún
día se crea otra plantilla, el nombre se cambia ahí.

### Configuración

| Campo | Valor |
|-------|-------|
| **Template Name** | `giftcard_entrega_b` |
| **Category** | `UTILITY` |
| **Language** | `Spanish (es)` |
| **Botón** | Call to Action → Visit Website → **Dynamic** |
| **Texto del botón** | `Ver Gift Card` |
| **URL del botón** | `https://www.mimosaretreat.com/gift/{{tarjeta}}` |

### Mensaje

```
Hola {{nombre}},

{{remitente}} te ha enviado una Gift Card de Mimosa Spa Retreat.

Consulta los detalles de tu Gift Card a continuación.
```

### Variables

| Variable | Descripción | Valor de ejemplo para el formulario |
|----------|-------------|-------------------------------------|
| `{{nombre}}` | Nombre de quien recibe | Ana |
| `{{remitente}}` | Nombre de quien compra | María |
| `{{tarjeta}}` | Final del enlace de la tarjeta (solo en el botón) | abc123 |

Los nombres los escribe quien compra. El sitio los envía en una sola línea, con
60 caracteres como máximo. Si alguien escribe una dirección web o un número de
teléfono en lugar de un nombre, el sitio lo envía de forma que WhatsApp no lo
convierta en enlace, y quita los signos que WhatsApp usa para negrita o cursiva.
El mensaje personal de quien compra **no** va en el WhatsApp; se ve en la
tarjeta.

### Sin emoji ni invitación a reservar

El texto es neutro a propósito: un emoji de regalo o una frase como "reserva tu
cita" hace más probable que Meta lo clasifique como `MARKETING` (cuesta más por
mensaje, no se entrega a números de Estados Unidos (+1) y Meta puede retenerlo si
la persona ya recibió muchos mensajes de empresas).

### Pruebas hechas (7 dic 2026)

Dos envíos reales, pedidos por el dueño:

- A un WhatsApp real: llegó, y el botón abre la Gift Card.
- A un teléfono fijo (sin WhatsApp): WATI aceptó el envío, pero respondió que el
  número no tiene WhatsApp, y después dejó el mensaje como `FAILED`.

### Corrección (8 dic 2026)

Con ventas reales se vio que esa respuesta de WATI al enviar ("el número no
tiene WhatsApp") no es confiable: la dio para dos celulares a los que WATI nunca
les había escrito, y los dos mensajes **llegaron** (`DELIVERED`). El sitio ya les
había avisado por correo a quienes compraron que el regalo no se había entregado.

Por eso ahora el sitio cuenta como enviado todo mensaje que WATI acepta, y lo
único que decide si llegó o falló es lo que WATI reporta después (`DELIVERED` o
`FAILED`). Un número que de verdad no tiene WhatsApp se le avisa a quien compró
unos minutos después del envío, no al instante.

### Qué pasa cuando el mensaje no llega

- Un número que no puede recibir mensajes (un fijo, `6000-0000`, pocos dígitos)
  se rechaza en el checkout, antes de cobrar.
- El sitio espera la respuesta de WATI 10 segundos. Si WATI no responde, el envío
  cuenta como fallido ("WATI no respondió").
- Después del envío, el sitio le pregunta a WATI por cada mensaje: cada 10
  minutos durante la primera hora y luego una vez por hora, hasta 48 horas.
- Si WATI rechaza el envío, o después reporta que el mensaje no se entregó:
  - el pedido aparece en `/admin/giftcards/orders` con `💬✗` en rojo y el motivo;
  - quien compró recibe **un solo correo** ("No pudimos entregar tu Gift Card
    por WhatsApp") con el enlace de la tarjeta y el botón "Enviar por WhatsApp"
    para reenviarla por su cuenta;
  - el sitio no lo reintenta solo.
- Si el motivo **no es el número** de quien recibe (por ejemplo: la sesión de
  WATI venció, Meta pausó la plantilla, WATI no respondió), además llega un
  correo a la dirección de avisos de la tienda: "WhatsApp de Gift Card no enviado
  (pedido): revisar WATI". En ese caso los demás regalos por WhatsApp también
  pueden estar fallando.
- Marcas de la columna "Entrega": `💬—` pendiente de enviar, `💬✓` enviado,
  `💬✓✓` entregado, `💬✗` no entregado.
- Si WATI no encuentra el mensaje o no contesta la pregunta, no cambia nada: el
  pedido queda como `💬✓` enviado. Un `💬✓` que al día siguiente no pasó a `💬✓✓`
  merece una mirada en WATI.

### Los dos botones de reenvío

- **"Reenviar"**, en `/admin/giftcards/orders`: envía todo otra vez, los correos
  y el WhatsApp. Es la forma de reintentar un WhatsApp que falló. Si el WhatsApp
  ya se había enviado o entregado, la lista pregunta antes, porque la persona
  recibiría el mensaje por segunda vez. No manda un segundo correo de aviso a
  quien compró.
- **"Reenviar correo"**, en la página de la tarjeta: envía solo los correos.
  Nunca envía un WhatsApp.

### Antes de encender la entrega

1. El código de esta entrega está publicado en el sitio (rama `main`).
2. Correr `supabase/migrations/20261207_gc_whatsapp_delivery.sql` en el SQL
   editor de Supabase. Solo agrega dos columnas a `gc_orders`.
3. Correr `supabase/checks/gc_whatsapp_waiting.sql` (solo lee). Lo esperado:
   ninguna fila. Si responde `column ... does not exist`, falta el paso 2.
4. Encender "Entrega por WhatsApp activa" en `/admin/giftcards/shop`.
5. Comprar una tarjeta real con entrega por WhatsApp y verla llegar. En la lista
   de pedidos pasa de `💬✓` a `💬✓✓` dentro de unos 10 minutos (hay que volver a
   cargar la página).

Con el interruptor apagado, el sitio funciona igual con o sin la migración.

---

## Notas Importantes

### Aprobación de WhatsApp
- Las plantillas deben ser aprobadas por WhatsApp antes de poder usarse
- Tiempo de aprobación: 24-48 horas típicamente
- Categoría `UTILITY` tiene mayor tasa de aprobación
- Mantener lenguaje neutro e informativo

### Formato de Teléfono
- El sistema envía números en formato: `507XXXXXXXX`
- Sin signo `+` al inicio
- Código de país Panama: `507`

### Notas sobre Variables
- La variable `{{6}}` (terapeuta) siempre contendrá el nombre del terapeuta asignado
- La variable `{{7}}` (servicios) contiene los tratamientos separados por coma en una sola línea

---

## Credenciales WATI

| Variable | Valor |
|----------|-------|
| `WATI_API_URL` | `https://live-mt-server.wati.io` |
| `WATI_ACCESS_TOKEN` | *(Configurado en Vercel)* |

---

## Soporte

Para problemas con las plantillas WATI:
- Dashboard: https://app.wati.io
- Documentación: https://docs.wati.io
