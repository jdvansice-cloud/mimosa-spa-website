# Mailchimp: página de inscripción y serie de bienvenida (beneficio Arrocha)

Borrador para el dueño. Todo el texto se revisa antes de publicar la página o activar la serie. Quien llega aquí viene del correo que Farmacias Arrocha envía (`arrocha-invitacion.html`).

## Marcadores que debes llenar

| Marcador | Qué va | De dónde sale |
|---|---|---|
| `{{TRATAMIENTO}}` | El tratamiento del beneficio, como se llama en el menú del sitio | Tu elección |
| `{{PRECIO}}` | El precio de primera visita, con el signo de dólar, como lo muestra el sitio | Tu elección |
| `{{CODIGO}}` | El código de campaña, en mayúsculas | El que creas en `/admin/correos`, pestaña Arrocha ("Nuevo código de campaña") |
| `{{PROMO_ID}}` | El identificador de la promoción del tratamiento, marcada "Solo por enlace" y con los días lunes a jueves | `/admin/promociones` (es la misma que eliges en "Promoción que abre el enlace" al crear el código) |
| `{{FECHA_FIN}}` | El último día del beneficio, en palabras ("31 de marzo de 2027") | El mismo día que pones en "Válido hasta" del código |
| `{{MAILCHIMP_SIGNUP_URL}}` | No va en este archivo: es la dirección de la página de inscripción una vez publicada (si ya trae un "?", ver la nota al inicio de `arrocha-invitacion.html`) | Va en `arrocha-invitacion.html` |

`*|FNAME|*` y `*|UNSUB|*` no son marcadores tuyos: son etiquetas de Mailchimp y se quedan tal cual. Aquí van entre comillas invertidas solo para que se lean completas; en Mailchimp se escriben sin ellas.

## Cómo se arma en Mailchimp (notas para ti)

- **Antes de publicar la página:** la política de privacidad de mimosaretreat.com (`/es/privacidad`) debe nombrar los servicios de correo que usamos: Mailchimp (bienvenida y novedades) y Resend (los correos del sitio). Hoy no los nombra.
- **Audiencia:** la misma que usa el sitio (`MAILCHIMP_LIST_ID`). No importes ni agregues contactos a mano: la página es la única entrada. Mailchimp prohíbe listas de terceros, y el sitio solo cuenta como "sí" una inscripción hecha en un formulario.
- **Campos del formulario:** Nombre (`FNAME`, obligatorio) y Correo (obligatorio). Nada más.
- **Casilla de consentimiento:** un campo de casilla en la audiencia con una sola opción, con el texto exacto de abajo, **obligatorio y sin marcar**. Prueba en la vista previa que el formulario no se envía con la casilla vacía. Si Mailchimp no deja hacerla obligatoria, no publiques la página: avísame.
- **Marca de origen:** quien se inscribe en esta página debe quedar marcado como venido de Arrocha. Lo ideal: la página le pone la etiqueta `arrocha`. Si el formulario no deja poner etiquetas, una de estas dos:
  - un campo oculto en el formulario, `FUENTE`, con el valor `arrocha`;
  - o ninguna marca, y el recorrido empieza con el disparador "se inscribe por esta página / este formulario".
  Prueba la que elijas inscribiéndote tú con un correo tuyo y revisa en la audiencia que el contacto quedó marcado.
- **Inicio de la serie:** el recorrido (Customer Journey) empieza con esa marca: la etiqueta `arrocha`, el campo `FUENTE` = `arrocha`, o la inscripción por esta página. **Nunca** con "se une a la audiencia": cada noche el sitio sube a la misma audiencia a los clientes de Mimosa que dijeron que sí (etiqueta `cliente`), y ellos no deben recibir una bienvenida de primera visita.
- **Tiempos:** correo 1 el día 0, al inscribirse; correo 2 el día 4 (esperar 4 días); correo 3 el día 10 (esperar 6 días más). Los días 4 y 10, enviar a las 10:00 a. m., hora de Panamá (la zona horaria de la audiencia debe ser Panamá).
- **Salida de la serie:** en la configuración del recorrido, condición de salida "el contacto tiene la etiqueta `booked`" (si tu plan no la tiene: un paso "Si / Si no: tiene la etiqueta `booked` → terminar" antes de los correos 2 y 3). El sitio pone `booked` cada noche, a las 2:00 a. m., a quien reservó con el código o se registró como cliente nuevo, cuando usa el mismo correo que en Mailchimp. Por eso quien reserva puede recibir todavía, como máximo, un correo de la serie.
- **Opcional:** excluir del recorrido a quien ya tenga la etiqueta `cliente`. Si un cliente de Mimosa se inscribe igual, el sitio le dice al reservar que el precio es solo para la primera visita, antes de confirmar.
- **Cada contacto entra una sola vez.** Apaga el "correo de bienvenida final" estándar de la audiencia para que no llegue un correo de más.
- **Fin del beneficio:** apaga el recorrido el {{FECHA_FIN}}. Arrocha debe hacer su último envío al menos 4 semanas antes (ver `arrocha-segmentos.md`), para que los tres correos lleguen antes de esa fecha.
- **Enlaces:** desactiva el seguimiento automático de Google Analytics de Mailchimp en estos correos, para que los enlaces conserven sus parámetros `utm`.
- **Confirmación doble:** decisión tuya. Si la activas, Mailchimp envía primero un correo "confirma tu inscripción" y el correo 1 sale después de que la persona confirma.
- **Fotos:** se suben a la biblioteca de Mailchimp desde estas direcciones (texto alternativo entre paréntesis):
  - Logo: https://www.mimosaretreat.com/logo.png (Mimosa Spa Retreat)
  - Masaje: https://aoqbaxfynmlcxwrnaeyo.supabase.co/storage/v1/object/public/images/site-images/category_body_treatments_1769180769688.jpeg (Masaje con compresas de hierbas tibias en Mimosa Spa Retreat)
  - Facial: https://aoqbaxfynmlcxwrnaeyo.supabase.co/storage/v1/object/public/images/site-images/category_facial_treatments_1769095426049.jpeg (Facial en una cabina de Mimosa Spa Retreat)
  - Costa del Este: https://aoqbaxfynmlcxwrnaeyo.supabase.co/storage/v1/object/public/images/site-images/location_costa_del_este_1786904736721.png (Entrada de Mimosa Spa Retreat en Costa del Este)
  - San Francisco: https://aoqbaxfynmlcxwrnaeyo.supabase.co/storage/v1/object/public/images/site-images/location_san_francisco_1786904798097.png (Fachada de Mimosa Spa Retreat en San Francisco)

---

## Página de inscripción

**Título de la pestaña:** Beneficio Arrocha en Mimosa Spa Retreat

**Arriba:** logo, y la foto del masaje.

**Título:** Tu primera visita a Mimosa, con un beneficio para ti

**Texto:**
> Como cliente de Farmacias Arrocha, tienes un precio especial para conocer Mimosa Spa Retreat, en Costa del Este o en San Francisco.

**Recuadro del beneficio:**
> **{{TRATAMIENTO}}**
> por {{PRECIO}}
> De lunes a jueves, hasta el {{FECHA_FIN}}. Solo para tu primera visita a Mimosa.

**Antes del formulario:**
> Déjanos tu nombre y tu correo y te enviamos tu código para reservar en línea.

**Campos:**
- Nombre
- Correo electrónico

**Casilla (sin marcar, obligatoria):**
> ☐ Quiero recibir ofertas y novedades de Mimosa por correo

**Debajo de la casilla:**
> Te enviaremos tu código de primera visita y, de vez en cuando, ofertas y novedades de Mimosa. Puedes darte de baja cuando quieras con el enlace "Darme de baja" que va al final de cada correo.
>
> Usamos tu nombre y tu correo solo para enviarte estos correos. Arrocha no comparte tus datos con nosotros: solo recibimos lo que escribes aquí. Lee nuestra [política de privacidad](https://www.mimosaretreat.com/es/privacidad).

**Botón:** Recibir mi beneficio

**Si falta la casilla (mensaje de error):**
> Marca la casilla para recibir tu beneficio por correo.

**Después de inscribirse (mensaje en la página):**
> ¡Listo! Revisa tu correo: te acabamos de enviar tu código para tu primera visita. Si no lo ves en unos minutos, busca en la carpeta de promociones o de correo no deseado.

**Al pie:** ★ 4.8 — 201 reseñas en Google · Costa del Este: Star Plaza, frente al Riba Smith · San Francisco: Calle 74E, al lado de la Delta de Calle 50 · WhatsApp +507 6404-9464

---

## Pie de los tres correos

Se pone en el bloque de pie de Mailchimp (reemplaza su texto; deja sus etiquetas):

> Recibes este correo porque aceptaste recibir ofertas de Mimosa Spa Retreat.
> Mimosa Spa Retreat · Costa del Este: Star Plaza, frente al Riba Smith · San Francisco: Calle 74E, al lado de la Delta de Calle 50 · Panamá
> [Darme de baja](*|UNSUB|*)

---

## Correo 1 — día 0 (al inscribirse)

**Asunto:** `*|FNAME|*`, aquí está tu beneficio para Mimosa
**Texto de vista previa:** Tu código para tu primera visita, de lunes a jueves.

**Foto:** el masaje.

**Título:** Te damos la bienvenida a Mimosa

> Hola, `*|FNAME|*`:
>
> Gracias por inscribirte. Este es tu beneficio de cliente Arrocha para tu primera visita a Mimosa Spa Retreat:

**Recuadro:**
> **{{TRATAMIENTO}}**
> por {{PRECIO}}
> De lunes a jueves, hasta el {{FECHA_FIN}}.
> Tu código: **{{CODIGO}}**

> Reserva con este botón: tu código ya va incluido y queda anotado en tu cita. Para confirmar que eres tú, te enviamos un código por WhatsApp.

**Botón:** Reservar mi primera visita
**Enlace:** `https://www.mimosaretreat.com/es/reservar?promotionId={{PROMO_ID}}&oferta={{CODIGO}}&utm_source=arrocha&utm_medium=email&utm_campaign=bienvenida-1`

> Es para tu primera visita a Mimosa, una vez por persona, de lunes a jueves, y no se combina con otras ofertas. Pagas en el spa el día de tu cita.
>
> ¿Tienes preguntas? Escríbenos por WhatsApp al +507 6404-9464.
>
> Con cariño,
> el equipo de Mimosa

---

## Correo 2 — día 4

**Asunto:** `*|FNAME|*`, ¿Costa del Este o San Francisco?
**Texto de vista previa:** Dos spas, el mismo cuidado. Tu beneficio te espera de lunes a jueves.

**Título:** Elige tu spa

> Hola, `*|FNAME|*`:
>
> Tu {{TRATAMIENTO}} por {{PRECIO}} te espera en cualquiera de nuestros dos spas. Al reservar eliges el spa, el día y la hora.

**Dos columnas, con sus fotos:**
> **Costa del Este**
> Star Plaza, frente al Riba Smith
> ★ 4.8 en Google

> **San Francisco**
> Calle 74E, al lado de la Delta de Calle 50
> ★ 5.0 en Google

**Foto:** el facial.

> En Mimosa te esperan masajes, faciales y tratamientos corporales con nuestro equipo de terapeutas, en un ambiente tranquilo pensado para que desconectes. Así nos califican en Google: ★ 4.8 — 201 reseñas.
>
> Un consejo para tu primera visita: llega unos minutos antes, para empezar con calma.
>
> Tu código **{{CODIGO}}** ya va en el botón.

**Botón:** Elegir día y hora
**Enlace:** `https://www.mimosaretreat.com/es/reservar?promotionId={{PROMO_ID}}&oferta={{CODIGO}}&utm_source=arrocha&utm_medium=email&utm_campaign=bienvenida-2`

> Con cariño,
> el equipo de Mimosa

---

## Correo 3 — día 10

**Asunto:** Tu beneficio en Mimosa vence el {{FECHA_FIN}}
**Texto de vista previa:** Último recordatorio: {{TRATAMIENTO}} por {{PRECIO}}, de lunes a jueves.

**Foto:** el masaje.

**Título:** Tu pausa sigue esperándote

> Hola, `*|FNAME|*`:
>
> Te escribimos por última vez sobre tu beneficio de primera visita, para que no se te pase:

**Recuadro:**
> **{{TRATAMIENTO}}**
> por {{PRECIO}}
> De lunes a jueves, hasta el {{FECHA_FIN}}.
> Tu código: **{{CODIGO}}**

> Regálate ese momento para ti. De lunes a jueves hay más horarios para elegir.

**Botón:** Reservar mi primera visita
**Enlace:** `https://www.mimosaretreat.com/es/reservar?promotionId={{PROMO_ID}}&oferta={{CODIGO}}&utm_source=arrocha&utm_medium=email&utm_campaign=bienvenida-3`

> Después de esta fecha seguirás recibiendo, de vez en cuando, ofertas y novedades de Mimosa. Si prefieres no recibirlas, usa "Darme de baja" aquí abajo.
>
> Con cariño,
> el equipo de Mimosa
