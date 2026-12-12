# Invitación de Mimosa Spa Retreat: a quién enviarla en Klaviyo

Para el equipo de marketing de Farmacias Arrocha. Diciembre de 2026.

> **Para el dueño, antes de entregarlo:** llenar `{{FECHA_FIN}}` (el último día del beneficio, en palabras, el mismo de la invitación). Es el único marcador de este archivo.

El correo `arrocha-invitacion.html` es un beneficio para los clientes de Arrocha: un precio especial en su primera visita a Mimosa Spa Retreat. Arrocha lo envía desde su Klaviyo, a sus propios suscriptores. A quién y cuándo lo deciden ustedes; abajo va nuestra sugerencia, en orden.

## Lo esencial

- **Arrocha nunca comparte su lista con Mimosa.** Mimosa solo recibe el nombre y el correo de quien se inscribe por su cuenta en la página de Mimosa (el botón del correo).
- **Arrocha no tiene que excluir a nadie por Mimosa.** Si alguien que ya es cliente de Mimosa recibe la invitación, el sistema de reservas de Mimosa le dice, antes de confirmar, que el precio es solo para la primera visita.
- **Solo a perfiles con consentimiento de email marketing en Klaviyo (Suscrito), en todos los grupos.** Nunca pasar por encima de las reglas de consentimiento y de baja de Arrocha.
- **Nunca enviar a suscriptores fuera del segmento `Engaged 90 days`** (la razón, más abajo).
- **Último envío:** a más tardar 4 semanas antes del {{FECHA_FIN}}, para que quien se inscriba alcance a recibir sus correos y reservar.
- **El enlace del botón no se cambia**, con sus parámetros `utm`. Si Klaviyo agrega parámetros `utm` automáticamente, desactivarlo para este correo.

## Orden sugerido

| Orden | Grupo | Tamaño aproximado | Cuándo |
|---|---|---|---|
| 1 | Lista `Big spenders` | 214 | Primer envío |
| 2 | `Recent customers` suscritos | 1,162 | Primer envío |
| 3 | `Engaged 90 days` que compraron o tienen etiqueta VIP o dermo, y dieron clic | 1,881 | Primer envío |
| 4 | `Engaged 90 days` que compraron o tienen etiqueta VIP o dermo, sin ningún clic | 15,573 | Primer envío |
| 5 | `Engaged 90 days` que dieron clic, sin compra ni etiqueta | 11,946 | Segundo envío, unas dos semanas después del primero, solo si los grupos 1 a 4 traen reservas |
| 6 | El resto de `Engaged 90 days` | 155,487 | Tercer envío, unas dos semanas después del segundo, solo si el grupo 5 trae reservas |

Los tamaños son aproximados, de contactos suscritos en diciembre de 2026; en Klaviyo pueden verse algo distintos.

Entre un envío y el siguiente: unas dos semanas. Si así lo acordamos, Mimosa les cuenta los totales de cada envío (inscritos y reservas), nunca datos de una persona. Sugerencia: enviar de lunes a miércoles, para que el beneficio (de lunes a jueves) se pueda usar esa misma semana.

## Cómo armar cada grupo en Klaviyo

Cada grupo es un segmento. En todos: solo perfiles que pueden recibir email marketing (consentimiento Suscrito); Klaviyo lo aplica al enviar una campaña, y no se desactiva. Al enviar, en "No enviar a" (Don't send to) se ponen los segmentos de los grupos anteriores, para que nadie reciba la invitación dos veces.

**Grupo 1. Big spenders**
- *If someone is or is not in a list* → la persona **está** en la lista `Big spenders`.

**Grupo 2. Clientes recientes suscritos**
- *If someone is or is not in a segment* → la persona **está** en el segmento `Recent customers`
- **Y** consentimiento de email marketing = **Suscrito** (*Subscribed*).

**Grupo 3. Engaged que compraron o tienen etiqueta, con clic**
- La persona **está** en el segmento `Engaged 90 days`
- **Y** (cualquiera de estas, unidas con **O**):
  - *Predictive analytics* → `Historic Number Of Orders` es **al menos 1**
  - **O** *Properties about someone* → `Shopify Tags` contiene `Silver VIP`
  - **O** `Shopify Tags` contiene `Gold VIP`
  - **O** `Shopify Tags` contiene `Bronze VIP`
  - **O** `Shopify Tags` contiene `Comprador Dermo`
  - **O** `Shopify Tags` contiene `Mail_Dermo`
- **Y** *What someone has done* → `Clicked Email` **al menos una vez** en los **últimos 90 días**.

**Grupo 4. Los mismos, sin ningún clic**
- La persona **está** en el segmento `Engaged 90 days`
- **Y** las mismas condiciones de compra o etiqueta del grupo 3 (unidas con **O**)
- **Y** *What someone has done* → `Clicked Email` **cero veces** en los **últimos 90 días**.
- Así los grupos 3 y 4 no tienen a nadie en común.

**Grupo 5. Engaged con clic**
- La persona **está** en el segmento `Engaged 90 days`
- **Y** `Clicked Email` **al menos una vez** en los **últimos 90 días**.
- En "No enviar a": los segmentos de los grupos 1 a 4. Quedan quienes dieron clic pero no compraron en línea ni tienen las etiquetas.

**Grupo 6. El resto de Engaged 90 days**
- La persona **está** en el segmento `Engaged 90 days`.
- En "No enviar a": los segmentos de los grupos 1 a 5.

## Por qué nunca fuera de `Engaged 90 days`

Fuera de ese segmento quedan unos 587,548 suscriptores sin actividad en los últimos 90 días. Entre ellos es 4.6 veces menos probable encontrar a alguien que se parezca a un cliente de Mimosa (18 de cada 10,000, frente a 82 de cada 10,000 en `Engaged 90 days`). Y enviarles afecta la reputación de envío de Arrocha: más rebotes y quejas, y más correos de Arrocha que terminan en spam.

Por la misma razón el orden usa los clics y no las aperturas: 9 de cada 10 contactos de `Engaged 90 days` abrieron algún correo pero nunca dieron clic, porque la protección de privacidad de Apple Mail cuenta aperturas que no ocurrieron. Un clic sí muestra interés.

## Lo que pasa después del botón

1. La persona llega a la página de Mimosa (Mailchimp), escribe su nombre y su correo, y marca ella misma la casilla para recibir correos de Mimosa.
2. Mimosa le envía su código y tres correos de bienvenida; puede darse de baja en cualquier momento.
3. Reserva en línea con el código, de lunes a jueves, y paga en el spa.
