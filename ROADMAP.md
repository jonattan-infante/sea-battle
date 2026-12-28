# Hoja de ruta

Última actualización: 28 de diciembre de 2026.

La versión que se juega hoy es la **1.6.0**: el Galeón del tesoro, un barco cargado de oro que da una vuelta alrededor del puerto y se va si nadie lo hunde. También trae retoques del sonido y de las pantallas pequeñas. La 1.5 trajo el sonido, la pantalla con los 20 niveles y la portada con el mapa y los barcos de ahora. La 1.4 trajo los pertrechos: 2 poderes de 15 s, el Viento a favor y la Pólvora fina, y 2 municiones especiales, la Bala calibrada y la Bala ligera. Sus arreglos, la 1.4.1 y la 1.4.2, hicieron que las etiquetas de los barcos no se escondan tras los botones ni se monten una sobre otra. Antes, la 1.3 trajo la Goleta, el Navío de línea, las familias británica y española, y las mejoras propias de cada barco. El detalle está en el [CHANGELOG](CHANGELOG.md).

Esta hoja dice en qué se trabaja y en qué orden. No lleva fechas: cada mejora sale cuando está probada.

## Ahora

La versión siguiente está por decidir. Estas son las 2 ideas que van primero:

- **Un uso nuevo para el oro** cuando ya tienes el barco que querías y sus mejoras: comprar llaves en el puerto y buscar cofres en el mar.
- **Que el Galeón se explique solo:** que el juego diga cuánto oro reparte y avise cuando le quede poco para irse.

## Próximo

- **Que la pantalla de niveles se vea mejor en un móvil pequeño en horizontal.** Hoy solo cabe un trozo de la lista.
- **Quitar un pequeño tirón de la imagen** al entrar al juego y al cambiar de barco. Dura menos de una décima de segundo, pero se nota.
- **Confirmar con una revisión independiente que los escollos y el puerto se reconocen de un vistazo.**
- **Jugar sin tarjeta gráfica.** Si tu navegador dibuja el juego sin la tarjeta gráfica, el juego va muy lento: unas 4 imágenes por segundo en un equipo de 2 núcleos, medidas con la 1.2. Primero contaremos cuántos jugadores entran así, y el juego les dirá cómo activarla. Si son bastantes, haremos que vaya al menos a 10 imágenes por segundo.
- **Buscar lo que queda del trabajo de más que el juego le da al navegador desde la 1.4.** En el equipo con tarjeta AMD en el que lo medimos, con la 1.4.2, las imágenes más costosas cuestan un 5 % más que en la 1.3.1. Una parte es el precio de cosas que se ven, como que las etiquetas no se monten una sobre otra. A 60 imágenes por segundo no se nota.
- **Probar el servidor lleno**, con 20 jugadores a la vez, también en el servidor de pruebas. Hoy se prueba con 20 jugadores simulados en una máquina aparte.
- **Más comprobaciones automáticas,** para que no se rompa sin que nadie lo vea:
  - que subir de nivel siga llevando el tiempo previsto;
  - que el barco choque justo donde se ve la costa de cada isla;
  - que las islas se distingan también en blanco y negro.

## Después

- **Pequeños retoques en las islas:** 4 rocas que sobresalen hacia el agua unos centímetros más de la cuenta, y corregir la descripción del islote del puerto en la documentación del diseño.
- **Pruebas automáticas más estables,** que no fallen solo porque el ordenador que las corre va lento.
