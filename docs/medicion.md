# Saber de dónde llegan las consultas

Cada botón de WhatsApp del sitio abre el chat con un texto distinto. Así, cuando alguien escribe, el primer mensaje te dice de qué botón vino. No hace falta instalar nada ni usar cookies.

## 1. Etiquetas en WhatsApp Business

En WhatsApp Business creá estas etiquetas (Herramientas de negocio > Etiquetas). Cuando entra un chat, mirá el primer mensaje y ponele la etiqueta que corresponde.

| El mensaje empieza con | Botón de la web | Etiqueta sugerida |
|---|---|---|
| "Vi su página y quería hacerles una consulta" | Botón de arriba (menú) | Web - Menú |
| "Quería consultarles por sus macetas y kokedamas" | Botón principal del inicio | Web - Inicio |
| "Me interesan las macetas pintadas…" | Consultar por macetas | Web - Macetas |
| "Quiero consultar por kokedamas…" | Consultar por kokedamas | Web - Kokedamas |
| "Quiero consultar por un arreglo con plantas…" | Consultar por arreglos | Web - Arreglos |
| "Busco souvenirs para…" | Consultar por souvenirs | Web - Souvenirs |
| "Quiero encargar una maceta pintada a mano" | Cómo encargar | Web - Encargar |
| "Quería hacerles una consulta" | Contacto (al final) | Web - Contacto |
| "Quiero reservar mi cupo para…" | Botón de un taller o feria | Web - Taller |
| "Quiero que me avisen cuando haya fecha…" | Aviso en el inicio | Web - Aviso inicio |
| "Quedé con ganas de un taller…" | Aviso en Talleres y ferias | Web - Aviso talleres |

Los textos pueden cambiar si se editan en el sitio: si pasa, esta tabla se actualiza (están en `src/content/site/es.json`, clave `whatsapp.messages`). Los chats que no tienen ninguno de estos textos vienen de Instagram, del boca a boca o de alguien que escribió por su cuenta.

## 2. Planilla simple

Una fila por consulta, en una hoja de cálculo compartida:

| Columna | Qué se anota |
|---|---|
| Fecha | Día en que escribió |
| Etiqueta | La de la tabla de arriba, o "Otro" |
| Qué quería | Maceta, kokedama, arreglo, souvenir, taller |
| Cantidad | Cuántas piezas o lugares |
| Para cuándo | Fecha que necesita |
| Respondida | Sí o no, y en cuánto tiempo |
| Resultado | Compró, pensándolo o no avanzó |
| Monto | Lo que se vendió, si compró |

No anotes datos personales de más: alcanza con la fecha y la etiqueta.

## 3. Qué mirar a las 2 semanas

- Cuántas consultas llegaron en total y cuántas por cada etiqueta.
- Qué botones traen más consultas y cuáles casi ninguna.
- De cada etiqueta, cuántas terminaron en venta. Pocas consultas pero muchas ventas también es buena señal.
- Cuántas consultas son de "Aviso" de talleres: dicen cuánta gente espera el próximo taller.
- Cuánto tardás en responder. Si pasa de unas horas, se pierden consultas.
- Qué piden más (macetas, kokedamas, souvenirs) para decidir qué mostrar primero y qué fotos sacar.

Con dos semanas hay pocos datos: sirven para ver tendencias, no para decidir cosas grandes. Repetí la revisión al mes.
