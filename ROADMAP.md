# Hoja de ruta

Última actualización: 8 de diciembre de 2026.

La versión que se juega hoy es la **1.4.0**. Trae los pertrechos: 2 poderes de 15 s, el Viento a favor y la Pólvora fina, y 2 municiones especiales, la Bala calibrada y la Bala ligera. Antes, la 1.3 trajo la Goleta, el Navío de línea, las familias británica y española, y las mejoras propias de cada barco. El detalle está en el [CHANGELOG](CHANGELOG.md).

Esta hoja dice en qué se trabaja y en qué orden. No lleva fechas: cada mejora sale cuando está probada.

## Ahora

- **Una pantalla de niveles** para ver los 20 niveles, las 5 insignias y lo que te falta para el siguiente.
- **Que la etiqueta de un barco no desaparezca junto a los botones.** Hoy, si el nombre y la vida de otro barco chocan con un botón o un panel, el juego los esconde hasta que el barco se aparta o el panel se cierra.
- **Quitar un pequeño tirón de la imagen** al entrar al juego y al cambiar de barco. Dura menos de una décima de segundo, pero se nota.
- **Poner al día la portada.** La página de entrada todavía enseña las islas de antes, y pasará a enseñar las de ahora.
- **Confirmar con una revisión independiente que los escollos y el puerto se reconocen de un vistazo.**

## Próximo

- **Jugar sin tarjeta gráfica.** Si tu navegador dibuja el juego sin la tarjeta gráfica, el juego va muy lento: unas 4 imágenes por segundo en un equipo de 2 núcleos, medidas con la 1.2. Primero contaremos cuántos jugadores entran así, y el juego les dirá cómo activarla. Si son bastantes, haremos que vaya al menos a 10 imágenes por segundo.
- **Probar el servidor lleno**, con 20 jugadores a la vez, también en el servidor de pruebas. Hoy se prueba con 20 jugadores simulados en una máquina aparte.
- **Más comprobaciones automáticas,** para que no se rompa sin que nadie lo vea:
  - que subir de nivel siga llevando el tiempo previsto;
  - que el barco choque justo donde se ve la costa de cada isla;
  - que las islas se distingan también en blanco y negro.

## Después

- **Pequeños retoques en las islas:** 4 rocas que sobresalen hacia el agua unos centímetros más de la cuenta, y corregir la descripción del islote del puerto en la documentación del diseño.
- **Pruebas automáticas más estables,** que no fallen solo porque el ordenador que las corre va lento.
