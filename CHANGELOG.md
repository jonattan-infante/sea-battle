# Changelog

Todos los cambios relevantes de Sea Battle se documentan en este archivo.

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto usa [versionado semántico](https://semver.org/lang/es/).

## [Unreleased]

## [1.6.0] - 2026-12-28

### Añadido

- **El Galeón del tesoro.** Un barco grande y lento, cargado de oro, que da una vuelta alrededor del puerto y se va. El primero sale 10 minutos después de arrancar el servidor, y cada uno de los siguientes, 10 minutos después de que el anterior se hunda o escape. Nunca hay 2. Al aparecer, un aviso dice a todos dónde está, por ejemplo «¡Galeón del tesoro en el noroeste, sector C5!», y una marca azul y cuadrada lo sigue en el minimapa desde cualquier punto del mapa.
- **No ataca a nadie, pero se defiende.** Puedes pasar a su lado sin peligro. Si le haces daño, acelera y te dispara con 8 cañones por banda mientras estés a 60 m o menos. Tiene 2 400 de vida. Con la Balandra de serie, tú solo, te hunde; un Bergantín con los Cañones y el Casco a nivel 2, o una Fragata, puede con él. En grupo es más fácil.
- **Reparte un buen botín.** Son 600 de oro y 160 de experiencia, repartidos según el daño que hizo cada uno, y una caja de restos con 150 de oro para el primero que pase. Si completa la vuelta, de unos 5 minutos, escapa sin dar nada, también en mitad de un combate.

### Cambiado

- **El audio se para tras 10 segundos sin sonar nada,** y el sonido siguiente lo despierta: en el equipo con tarjeta AMD en el que lo medimos, en menos de 0,05 segundos. Antes se quedaba en marcha todo el tiempo.
- **Tu primer clic responde antes en un equipo lento.** Si entras directo a la partida, sin pasar por la portada, la marca del destino ya no espera a que arranque el audio. Y lo que suena justo con ese primer clic llega a tiempo en el equipo con tarjeta AMD en el que lo medimos: en menos de 0,05 segundos, cuando antes eran hasta 0,1.
- **El panel de Opciones cabe en los móviles más pequeños.** Con 320×568 y 360×640, los botones del volumen se ven enteros y el panel ya no tapa tu barco.
- **Un doble toque ya no hace nada de más.** En el icono de tu barco, abría y cerraba la pantalla de niveles. En el botón de Opciones, cerraba el panel o, en el móvil en vertical, podía cambiarte la cámara.
- **`P` te dice por qué no abre el puerto también con la pantalla de niveles abierta:** porque estás bajo fuego, porque estás fuera de la zona segura o porque la tienda no está disponible. Antes, el aviso quedaba detrás.
- **En el móvil, el aviso de que ha caído el Capitán pirata lleva el borde azul de las noticias,** y no el verde de tus logros.
- **Interno: pruebas más fiables.** La medida de la caja de cada barco ya no cuenta piezas que casi no se ven, los duelos de prueba no se juegan junto a una isla, y la prueba de la entrada mide siempre con el navegador en las mismas condiciones. Y una prueba con tarjeta gráfica que en la versión anterior solo se comprobó al repetirla se vigila ahora como las demás.

### Operación

- **Sin migración de la base de datos.** La partida guardada tiene el mismo formato que en la 1.5.0, y el Galeón no se guarda.
- **Sin interruptores nuevos en producción.** La variable `SEA_BATTLE_GALLEON` es solo para las pruebas: en el servidor publicado no hace nada. El Galeón no se puede apagar por separado.
- **La vuelta atrás es a la 1.5.0,** que lee todo lo que guarda la 1.6.0. El oro y la experiencia ganados con el Galeón se conservan.

### Límites conocidos

- **El juego no dice cuánto da el Galeón ni avisa antes de que se vaya.** Reparte 600 de oro, y se va unos 5 minutos después de aparecer, o antes si lo atacan, porque navega más deprisa.
- **El sonido no está probado en Safari ni en iPhone.** Las pruebas son en Chromium. Si al volver al juego, o después de un rato en silencio, no suena, toca la pantalla.
- **En un equipo lento, lo que suene justo con tu primer clic puede llegar tarde si entras directo a la partida,** sin pasar por la portada. En una prueba sin tarjeta gráfica llegó hasta 1,4 segundos después del clic, porque la imagen también tardaba. Solo puede pasar al empezar, hasta que el audio arranca.
- **Si el servidor se atasca cerca de 1 segundo o más, el juego puede quedarse sin sonido un rato,** aunque el combate se siga viendo. En una prueba con una parada de 1,2 segundos se perdieron 18 de 21 sonidos. Si te pasa, recarga la página: sigues con el mismo barco. Ya ocurría en la 1.5.0, y no sabemos si pasa en el servidor publicado.
- **En un móvil en horizontal de menos de 700 px de ancho, la lista de niveles se ve mejor en vertical.** En horizontal solo cabe un trozo, y tu nivel puede quedar fuera de la vista al abrirla.
- **En 2 casos, una etiqueta todavía puede quedar sobre otra.** La de tu objetivo puede quedar sobre la tuya, porque las 2 se ven siempre enteras. Y la de un barco que acaba de aparecer puede montarse sobre otra durante menos de una décima de segundo.
- **El juego da al navegador más trabajo que la 1.3.1 en las imágenes más costosas: un 5 %, medido con la 1.4.2 en un equipo con tarjeta AMD.** En la 1.6.0 no lo hemos vuelto a medir, y nada de lo que trae lo reduce. A 60 fps no se nota, aunque en un equipo que ya va justo podría notarse.
- **Las pruebas automáticas no miden cuántas imágenes por segundo da el juego con una tarjeta gráfica real,** porque las máquinas de GitHub donde corren no la tienen. Solo se ha medido en un equipo con tarjeta AMD, con la 1.4.0: iba a 60 con 41 barcos en combate.
- **Algunas pruebas que piden tarjeta gráfica quedan sin comprobar en GitHub.** No quiere decir que el juego falle ahí: la máquina de pruebas no fue lo bastante fluida para saberlo. Detalle técnico: son 2 de 21, las mismas 2 que en la 1.5.0, y las 2 pasan en un equipo con tarjeta AMD, 5 de 5 veces cada una. La primera es que, al hacer clic en el agua, la marca del destino salga en 0,05 s y el barco empiece a moverse en 0,35 s (AC-14). La otra es que el ataque quede parado al pulsar dos veces seguidas Atacar en el móvil (AC-125).
- **No está comprobado cuánto alarga la entrada esperar al modelo de tu barco, si tiene familia.** La espera tiene un tope de medio segundo, y eso sí se comprueba. La máquina de pruebas no es lo bastante fluida para medir la diferencia.

## [1.5.0] - 2026-12-26

### Añadido

- **Una pantalla de niveles.** Enseña los 20 niveles y las 5 insignias, con la experiencia que pide cada nivel, la que llevas y la que te falta para el nivel y la insignia siguientes. Los niveles 5 y 9 dicen además qué barco piden: la Goleta y el Navío de línea. Se abre con la tecla `N` o pulsando el icono de tu barco, en tu panel; en el ordenador, también pulsando tu nivel. Se cierra con `N`, con `Esc`, con la cruz o pulsando fuera. Puedes mirarla en cualquier parte, también en combate, pero el juego no se para.
- **El juego suena.** Hay 5 sonidos: el cañonazo, el impacto, las balas que caen al agua, el hundimiento y el oro que cobras. Después de cada cañonazo oyes si la andanada ha acertado, con un golpe en la madera, o si ha caído al agua. Lo tuyo suena siempre igual de fuerte; lo de los demás, más flojo cuanto más lejos esté del centro de la pantalla, y a 200 m o más no se oye. No hay música.
- **El sonido se ajusta en Opciones,** con un interruptor y un volumen de 10 a 100. Empieza activado y en 60, y tu navegador recuerda lo que elijas. Empieza a sonar con tu primer clic, toque o tecla, y se calla cuando la pestaña está oculta.

### Cambiado

- **La portada enseña el juego de ahora.** El fondo es la isla del volcán del mapa actual, con una Fragata española en combate contra un barco pirata, con los modelos que ves al jugar. Las páginas de iniciar sesión y de crear la cuenta llevan el mismo fondo.
- **En el móvil en horizontal, las descripciones de la cámara en Opciones son más cortas,** para que quepa el sonido.
- **Interno: los sonidos se generan en el juego.** No hay archivos de audio que descargar, y el sonido no envía nada al servidor. Las pruebas comparan lo que suena con lo que pasa en la partida, y comprueban que nada suena antes del primer gesto.
- **Interno: la prueba de que la cámara vuelve a tu barco cuando te dan, te hundes o reapareces se juzga también imagen a imagen.** Así detecta un fallo aunque la máquina de pruebas vaya lenta.
- **Interno: las imágenes de la portada salen del propio juego.** El guion que las genera falla si no carga el modelo de las islas o si pesan más de lo previsto.

### Operación

- **Sin variables nuevas, sin interruptores y sin migración de la base de datos.** La partida guardada tiene el mismo formato que en la 1.4.2.
- **La vuelta atrás es a la 1.4.2,** que lee todo lo que guarda la 1.5.0. El volumen elegido se guarda en el navegador, y la 1.4.2 no lo usa.

### Límites conocidos

- **El sonido no está probado en Safari ni en iPhone.** Las pruebas son en Chromium. Si al volver al juego no suena, toca la pantalla.
- **Con el sonido activado, el navegador mantiene el audio en marcha aunque no suene nada.** No hemos medido cuánta batería gasta. Si lo desactivas en Opciones, se para.
- **Si entras directo a la partida, sin pasar por la portada, lo que suene justo con tu primer clic, toque o tecla puede llegar un poco tarde.** En un equipo con tarjeta AMD medimos hasta 0,1 segundos; en una prueba sin tarjeta gráfica, hasta 0,42. Si el retraso pasa de medio segundo, ese sonido no se oye. Solo puede pasar al empezar, hasta que el audio arranca.
- **En móviles muy pequeños, el panel de Opciones queda justo.** Con 320 px de ancho, el botón + del volumen se corta un poco por la derecha, pero funciona. Con 360×640, el panel tapa parte de tu barco mientras está abierto.
- **En un móvil en horizontal de menos de 700 px de ancho, la lista de niveles se ve mejor en vertical.** En horizontal solo cabe un trozo, y tu nivel puede quedar fuera de la vista al abrirla.
- **En 2 casos, una etiqueta todavía puede quedar sobre otra.** La de tu objetivo puede quedar sobre la tuya, porque las 2 se ven siempre enteras. Y la de un barco que acaba de aparecer puede montarse sobre otra durante menos de una décima de segundo.
- **El juego da al navegador más trabajo que la 1.3.1 en las imágenes más costosas: un 5 %, medido con la 1.4.2 en un equipo con tarjeta AMD.** En la 1.5.0 no lo hemos vuelto a medir, y nada de lo que trae lo reduce. A 60 fps no se nota, aunque en un equipo que ya va justo podría notarse. Detalle técnico: es el p95 del trabajo por frame del hilo principal, 1,0501 veces el de la 1.3.1 (mediana de 24 pares).
- **Las pruebas automáticas no miden cuántas imágenes por segundo da el juego con una tarjeta gráfica real.** Solo se ha medido en un equipo con tarjeta AMD, con la 1.4.0: iba a 60 con 41 barcos en combate. Detalle técnico: los runners de GitHub, donde corren las pruebas, no tienen una GPU real. El de esta versión da «Apple Paravirtual device», una tarjeta virtual.
- **Algunas pruebas que piden tarjeta gráfica quedan sin comprobar.** No quiere decir que el juego falle ahí: la máquina de pruebas no fue lo bastante fluida para saberlo. Detalle técnico: son 2 de 21, las mismas 2 que en la 1.4.2. La primera, que al hacer clic en el agua la marca del destino salga en 0,05 s y el barco empiece a moverse en 0,35 s (AC-14), sí está comprobada en un equipo con tarjeta AMD: 5 de 5. La otra es que el ataque quede parado al pulsar dos veces seguidas Atacar en el móvil (AC-125): se comprobaron 5 de las 8 combinaciones, y las 3 que faltan no se pudieron medir como pide la prueba. Aparte de esas 2, otras 3 quedaron sin comprobar a la primera, se relanzaron en otra máquina y pasaron: parar el ataque pulsando dos veces `Espacio` o `Esc` (AC-125), y reparar, navegar y volver a reparar con 0,1 s de retraso en la red (AC-128).
- **No está comprobado cuánto alarga la entrada esperar al modelo de tu barco, si tiene familia.** La espera tiene un tope de medio segundo, y eso sí se comprueba. Detalle técnico: el runner no fue lo bastante fluido para dar un veredicto. En las entradas más lentas (el p95), la diferencia medida es de −36 ms en una red de casa y de +70 ms con el móvil como punto de acceso, y la cota de la prueba es de +517 ms. Que en casa salga negativa no quiere decir que la espera acorte la entrada: con tan pocas imágenes por segundo, ninguna de estas cifras vale como prueba. La máquina fue a 30 fps o más el 7,4 % del tiempo en casa y el 6,5 % con el móvil.

## [1.4.2] - 2026-12-21

### Cambiado

- **Las etiquetas de los barcos ya no se montan una sobre otra, ni enseñan durante un instante el nombre de otro barco.** El juego reparte las etiquetas 10 veces por segundo. Entre un reparto y el siguiente, cada etiqueta seguía a su barco sin mirar a las demás, así que 2 podían solaparse durante unas imágenes. Ahora se comprueba en cada imagen: la etiqueta que cede se aparta, se encoge o, si no tiene sitio, se esconde en ese momento, hasta el reparto siguiente. Y cuando un barco desaparece y aparece otro, el juego le pasa al nuevo la etiqueta del que se fue: hasta el reparto siguiente podía salir con el nombre, la relación (pirata, mercante…) o la vida del barco anterior. Ahora no se dibuja hasta tener los datos de su barco, como mucho una décima de segundo después. Quedan 2 casos para la versión siguiente: la etiqueta de tu objetivo puede quedar sobre la tuya, porque las 2 se ven siempre enteras, y la de un barco que acaba de aparecer puede montarse sobre otra durante menos de una décima de segundo.
- **Una etiqueta que ya no cabe en ningún sitio se esconde enseguida.** Si la etiqueta de un barco está a un costado o encima de él y deja de caber en los 4 sitios, se esconde en ese mismo reparto, en lugar de bajar a su sitio de debajo del barco demasiado cerca de un botón o de un aviso. Vuelve a verse cuando ese sitio queda libre.
- **Interno: menos trabajo en cada imagen, sin cambiar nada de lo que se ve.** Las ranuras de los poderes y de la munición especial, en la barra y en los botones del móvil, solo se repintan en cada imagen mientras un poder está activo o recargándose, o mientras se espera la confirmación de un cambio de munición; el resto del tiempo, solo cuando cambia lo que enseñan. Y la preferencia de movimiento reducido del sistema se lee 1 vez por imagen, en lugar de en cada uso, que con 41 barcos eran 83. Lo que queda del trabajo de más frente a la 1.3.1 está en «Límites conocidos».
- **Interno: las pruebas de las etiquetas miran cada imagen.** Las pruebas de navegador comprueban en cada imagen que 2 etiquetas visibles no se solapan, y juzgan si una etiqueta tenía que haber cambiado de sitio por las veces que el juego las ha repartido, no por el tiempo. Una prueba falla también con cualquier cambio de sitio sin justificar, y vuelve a mirar sus capturas. Y unos guiones quitan a propósito cada uno de estos arreglos para comprobar que alguna prueba lo detecta.
- **Interno: las pruebas que piden tarjeta gráfica dicen por qué quedan sin comprobar.** Una ronda que no se pudo medir lleva como motivo cuántos intentos tuvo y por qué no valió ninguno. Si al relanzar una prueba en otro runner no se puede juzgar, el informe nombra solo lo que falta, y una prueba vigila que ese relanzamiento no pueda fallar sin que se note.
- **Interno: la medida de rendimiento frente a la 1.3.1 sabe medir también con poderes en pantalla,** con la misma versión en los 2 lados, y comprueba que la escena de cada lado es la que dice. De ahí sale la cifra con poderes de «Límites conocidos».

### Operación

- **Sin variables nuevas, sin interruptores y sin migración de la base de datos.** La partida guardada tiene el mismo formato que en la 1.4.1.
- **La vuelta atrás es a la 1.4.1,** que lee todo lo que guarda la 1.4.2.

### Límites conocidos

- **En el equipo con tarjeta AMD en el que lo medimos, la 1.4.2 da al navegador un 5 % más de trabajo que la 1.3.1 en las imágenes más costosas.** A 60 fps no se nota, aunque en un equipo que ya va justo podría notarse. Una parte es el precio de cosas que se ven: que la etiqueta de cada barco no se esconda tras los botones ni se monte sobre otra, y preparar en cada barco los efectos de los poderes, aunque nadie lleve uno. Lo que queda se seguirá buscando en la versión siguiente, empezando por cómo se recolocan las etiquetas. Detalle técnico: es el p95 del trabajo por frame del hilo principal, 1,0501 veces el de la 1.3.1 (mediana de 24 pares en 4 medidas separadas, de 6 pares cada una; 21 de 24 por encima de 1). Con este método no se distingue de la cifra de la 1.4.1 (1,065). El p50 da 1,0405, con 19 de 24 pares por encima de 1; el control entre 2 copias de la 1.3.1 da 1,0252, con 14 de 24. Con 21 barcos con un poder y 8 duelos con munición especial en pantalla, el p95 es 1,23 veces el de la misma versión sin ellos: de 4,3 a 5,4 ms por frame.
- **Las pruebas automáticas no miden cuántas imágenes por segundo da el juego con una tarjeta gráfica real.** Solo se ha medido en un equipo con tarjeta AMD, con la 1.4.0: iba a 60 con 41 barcos en combate. Detalle técnico: los runners de GitHub, donde corren las pruebas, no tienen una GPU real. El de esta versión da «Apple Paravirtual device», una tarjeta virtual.
- **Algunas pruebas que piden tarjeta gráfica quedan sin comprobar.** No quiere decir que el juego falle ahí: la máquina de pruebas no fue lo bastante fluida para saberlo. Son menos que en la 1.4.1, y ninguna de las que la 1.4.1 comprobó ha quedado sin comprobar. Detalle técnico: son 2 de 21, frente a 3 en la 1.4.1, y las 2 ya quedaban sin comprobar entonces. Una es que, al hacer clic en el agua, la marca del destino salga en 0,05 s y el barco empiece a moverse en 0,35 s (AC-14). La otra es que el ataque quede parado al pulsar dos veces seguidas Atacar en el móvil (AC-125). En esa se comprobaron 5 de las 8 combinaciones, frente a 7 en la 1.4.1. En las 3 que faltan no falló nada de lo que se pudo comprobar, pero ninguno de los 3 intentos de cada una se pudo medir como pide la prueba: faltaron imágenes por segundo, o no se pudieron dar las 2 pulsaciones con el intervalo pedido. Aparte de esas 2, la prueba de que la cámara vuelva a tu barco en 0,3 s cuando recibes daño, te hundes o reapareces (AC-119) quedó sin comprobar a la primera, porque la máquina no fue lo bastante fluida; se relanzó en otra y pasó.
- **No está comprobado cuánto alarga la entrada esperar al modelo de tu barco, si tiene familia.** La espera tiene un tope de medio segundo, y eso sí se comprueba. Detalle técnico: el runner no fue lo bastante fluido para dar un veredicto. En las entradas más lentas (el p95), la diferencia medida es de −135 ms en una red de casa y de −51 ms con el móvil como punto de acceso, y la cota de la prueba es de +517 ms. Que salga negativa no quiere decir que la espera acorte la entrada: en la entrada típica (la mediana) la diferencia es de +16 y +55 ms, y con tan pocas imágenes por segundo ninguna de estas cifras vale como prueba. La máquina fue a 30 fps o más el 4,7 % del tiempo en casa y el 14,9 % con el móvil.

## [1.4.1] - 2026-12-14

### Cambiado

- **La etiqueta de un barco ya no se esconde cuando los botones tapan su sitio:** se pasa a un costado del barco o encima de él. Solo se esconde mientras el barco pasa entre los botones o queda pegado al borde de la pantalla junto a un panel.
- **En el móvil, la pestaña Pertrechos del Astillero nombra los botones de la pantalla.** Dice que los poderes «se activan con los botones Viento y Pólvora» y que la munición especial «se carga con el botón de la munición: cada toque cambia de bala», en lugar de nombrar las teclas `1` a `4`, que solo existen en el ordenador.
- **La tarjeta «Mejora» de la portada dice que pasas de la Balandra al Navío de línea,** en lugar de nombrar solo el Bergantín y la Fragata.
- **En el móvil, el botón Zarpar ya no tapa el final de la última tarjeta de la portada.**
- **Interno: el HUD repinta las ranuras de la barra solo cuando cambia lo que enseñan, y los efectos de los pertrechos solo actualizan sus estilos cuando hay alguno en pantalla.** No cambia nada de lo que se ve. La medida de esta versión no distingue el trabajo por frame del de la 1.4.0 (ver «Límites conocidos»).
- **Interno: las pruebas que piden tarjeta gráfica, más fiables.** En las de pulsaciones seguidas, si la máquina va demasiado lenta para medir una ronda, la ronda se repite hasta 3 veces, y solo queda sin comprobar si no se puede medir en ninguna. Un fallo que no depende de la velocidad de la máquina cuenta siempre como fallo. Y si una prueba que la versión anterior comprobó queda sin comprobar en el runner de macOS, se relanza una vez en otro antes de darla por no comprobada.
- **Interno: los informes de las pruebas ya no llevan el correo del autor ni los cambios del commit,** y la integración continua falla si alguno los lleva. La prueba de arrastrar en el móvil lo hace en 10 pasos, como un dedo.

### Operación

- **`/healthz` cuenta cuántas veces el servidor no pudo cargar el progreso de un jugador porque la fila guardada no era válida** (`progressReadsRejected`, desde el arranque). Es solo un número, sin datos de ningún jugador, y es público, como el resto de `/healthz`.
- **Sin variables nuevas, sin interruptores y sin migración de la base de datos.** La partida guardada tiene el mismo formato que en la 1.4.0.
- **La vuelta atrás es a la 1.4.0,** que lee todo lo que guarda la 1.4.1.

### Límites conocidos

- **En el equipo con tarjeta AMD en el que lo medimos, la 1.4.1 sigue dando al navegador más trabajo que la 1.3.1 en las imágenes más costosas:** un 6,5 % con las 2 medidas de esta versión juntas, y un 3,1 % y un 10,7 % por separado. A 60 fps no se nota, aunque en un equipo que ya va justo podría notarse. La causa se sigue buscando. Detalle técnico: es el p95 del trabajo por frame del hilo principal, 1,065 veces el de la 1.3.1 (mediana de 12 pares en 2 medidas separadas, de 6 pares cada una). Con este método, la cifra no se distingue de la de la 1.4.0 (1,084 y 1,072, en 2 medidas de otros días). Se mide sin poderes ni munición especial en pantalla; con ellos no está medido.
- **Las pruebas automáticas no miden cuántas imágenes por segundo da el juego con una tarjeta gráfica real.** Solo se ha medido en un equipo con tarjeta AMD, con la 1.4.0: iba a 60 con 41 barcos en combate. Detalle técnico: los runners de GitHub, donde corren las pruebas, no tienen una GPU real. El de esta versión da «Apple Paravirtual device», una tarjeta virtual.
- **Algunas pruebas que piden tarjeta gráfica quedan sin comprobar.** No quiere decir que el juego falle ahí: la máquina de pruebas no fue lo bastante fluida para saberlo. Son menos que en la 1.4.0, y ninguna de las que la 1.4.0 comprobó ha quedado sin comprobar. Detalle técnico: son 3 de 21, frente a 6 en la 1.4.0, y las 3 ya quedaban sin comprobar entonces. Una es que, al hacer clic en el agua, la marca del destino salga en 0,05 s y el barco empiece a moverse en 0,35 s (AC-14). Las otras 2 son que el ataque quede parado al pulsar dos veces seguidas Espacio o, en el móvil, Atacar (AC-125, 2 pruebas). En esas 2 se comprobaron 7 de las 8 combinaciones de cada una. En la que falta no falló nada de lo que se pudo comprobar, pero ninguno de sus 3 intentos se pudo medir como pide la prueba: le faltaron imágenes por segundo, o no se pudieron dar las 2 pulsaciones con el intervalo pedido. Al no haber ninguna nueva, no hubo que relanzar ninguna en otra máquina.
- **No está comprobado cuánto alarga la entrada esperar al modelo de tu barco, si tiene familia.** La espera tiene un tope de medio segundo, y eso sí se comprueba. Detalle técnico: el runner no fue lo bastante fluido para dar un veredicto. La diferencia medida es de 71 ms en una red de casa y de 91 ms con el móvil como punto de acceso, y la cota de la prueba es de 517 ms. La máquina fue a 30 fps o más el 7,7 % del tiempo en casa y el 3,8 % con el móvil.

## [1.4.0] - 2026-12-08

### Añadido

- **Pertrechos: 2 poderes y 2 municiones especiales.** Se compran con oro en el puerto y se gastan al usarlos. Son opcionales: el juego se juega igual sin ellos, y la bala de siempre, que ahora se llama **bala rasa**, sigue siendo infinita y gratis. Valen en todos tus barcos, contra los piratas y contra otros jugadores.
- **Viento a favor.** Durante 15 s, la velocidad máxima de tu barco sube un 25 %: una Fragata con las Velas a nivel 3 pasa de 12 a 15 m/s. Gira y acelera como siempre. Cada carga cuesta 100 de oro, y puedes llevar 5.
- **Pólvora fina.** Durante 15 s, cada bala que disparas hace un 25 % más de daño: 38, 48 o 60 según el nivel de tus Cañones, en lugar de 30, 38 o 48. Cada carga cuesta 100 de oro, y puedes llevar 5.
- **Bala calibrada.** Acierta más: el 85, el 90 o el 95 % de las balas según el nivel de tus Cañones, en lugar del 70, el 75 o el 80 %. Un lote de 20 andanadas cuesta 300 de oro, y puedes llevar 100.
- **Bala ligera.** Llega 15 m más lejos, a 75, 85 o 95 m según el nivel de tus Cañones, pero cada bala hace menos daño: 24, 30 o 38. El círculo de alcance y el «En alcance» del objetivo cuentan con ella mientras la llevas cargada. Un lote de 20 andanadas cuesta 300 de oro, y puedes llevar 100.
- **Cómo se usan.** En el ordenador, `1` activa el Viento a favor y `2` la Pólvora fina; `3` carga la Bala calibrada y `4` la Bala ligera, y la misma tecla otra vez vuelve a la bala rasa. También puedes hacer clic en sus 4 ranuras nuevas de la barra. En el móvil hay 3 botones nuevos: **Viento**, **Pólvora** y el de la munición, que enseña la que llevas cargada y, al tocarlo, pasa a la siguiente que tengas. Nada de esto corta el ataque, la reparación ni el rumbo.
- **Las reglas, en corto.** Puedes tener los 2 poderes activos a la vez, y cada uno se puede repetir 45 s después de activarlo. Cada andanada especial gasta una carga, acierte o no. Cuando se acaba una munición especial, el barco sigue disparando con la bala rasa y un aviso te lo dice. Activar un poder o cambiar de munición no te pone bajo fuego; disparar, sí, como siempre. Si te hunden, el poder activo se acaba, pero no pierdes las cargas que te quedan.
- **De regalo, para todos.** La primera vez que entras en la 1.4 tienes 1 carga de cada poder y 20 andanadas de cada munición especial, también si ya jugabas. Un aviso te lo cuenta al entrar.
- **La pestaña Pertrechos del Astillero.** Enseña lo que hace cada uno con las cifras de tu barco, lo que cuesta y cuántas cargas llevas. Como el resto del puerto, está cerrada mientras estás bajo fuego.
- **Se ve quién lleva un poder, y cuál.** El Viento a favor tiñe las velas de turquesa y la Pólvora fina enciende un halo naranja alrededor del casco. El Viento también tiene el suyo, turquesa. La etiqueta del barco dice «Viento» o «Pólvora», y en los últimos 3 s todo parpadea. Las andanadas también se distinguen: la Bala calibrada deja una raya blanca, la ligera es más pequeña, vuela más alta y deja un rastro de puntos, y con la Pólvora las balas van al rojo y el número de daño lleva un barril delante.

### Cambiado

- **La barra del ordenador tiene 9 ranuras.** Las 5 de siempre van a la izquierda y los pertrechos, a la derecha, así que el botón Puerto está más a la izquierda que antes.
- **Las teclas `1` a `4` son ahora de los pertrechos.** Si en Opciones habías puesto alguna de ellas para mover la vista, para Centrar o para Detener, tus Opciones vuelven a las de serie: las 6 teclas que se pueden cambiar y también la cámara, que pasa a Centrada. Puedes volver a elegirlas.
- **Tu partida sigue como estaba.** Conservas tu oro, tu experiencia, tus barcos con sus mejoras y tus familias. Desde esta versión, tu cuenta guarda también las cargas que te quedan.
- **Interno: la prueba del servidor lleno usa los pertrechos.** Los 20 jugadores simulados activan poderes y disparan munición especial durante los 10 minutos que dura.
- **Interno: las pruebas que piden tarjeta gráfica corren en la integración continua al publicar,** en un runner de macOS de GitHub, con una regla que dice cuándo ese runner ha ido lo bastante fluido para que el resultado valga.
- **Interno: una prueba pasa miles de partidas guardadas con cada formato anterior por la 1.4,** y comprueba que no se pierde nada al leerlas ni al guardarlas.

### Operación

- **Los pertrechos vienen encendidos, sin ninguna variable y sin interruptor.** No hay ninguna migración de la base de datos.
- **La vuelta atrás es a la 1.3.1, no a una versión anterior.** La 1.3.1 lee las partidas que guarda la 1.4 y conserva las cargas, aunque no las muestre. La 1.3.0 y las anteriores no las leen.

### Límites conocidos

- **A veces no se ve la etiqueta de otro barco que está junto a los botones.** El juego esconde la etiqueta de un barco, con su nombre, su vida y el poder que lleva, cuando chocaría con un botón o un panel, y con los botones nuevos pasa en algo más de pantalla que antes. El barco se sigue viendo, con el color de sus velas y su halo si lleva un poder, y si lo seleccionas, su panel te dice su nombre y su vida. Se arreglará en una próxima versión.
- **Las pruebas automáticas no miden cuántas imágenes por segundo da el juego con una tarjeta gráfica real.** Solo está medido en un equipo, con una tarjeta AMD: va a 60 con 41 barcos en combate. Detalle técnico: los runners de GitHub, donde corren las pruebas, no tienen una GPU real. El de esta versión da «Apple Paravirtual device», una tarjeta virtual.
- **Las imágenes más costosas le dan al juego un 8 % más de trabajo que en la 1.3.1, y todavía no sabemos por qué.** En el equipo con tarjeta AMD pasan de 3,7 a 4,0 milésimas de segundo, y el juego sigue a 60 imágenes por segundo, que dejan 16,7 para cada una. En un equipo que ya iba justo podría notarse: no lo hemos medido. Buscaremos la causa antes de la próxima versión. Detalle técnico: es el p95 del trabajo por frame del hilo principal, 1,084 veces el de la 1.3.1 (mediana de 6 pares, con la 1.4 más lenta en los 6). Se mide sin poderes ni munición especial en pantalla; con ellos no está medido. En el runner de GitHub, sin GPU real, da 1,10 veces, en una corrida en la que la máquina no fue estable.
- **Algunas pruebas que piden tarjeta gráfica quedan sin comprobar.** No quiere decir que el juego falle ahí: la máquina de pruebas no fue lo bastante fluida para saberlo. Detalle técnico: son 6 de 21: que la cámara vuelva a tu barco en 0,3 s como mucho al recibir daño, al hundirte y al reaparecer (AC-119); que, al hacer clic en el agua, la marca del destino salga en 0,05 s y el barco empiece a moverse en 0,35 s (AC-14); que el ataque quede parado al pulsar dos veces seguidas Espacio, Esc o, en el móvil, Atacar (AC-125, 3 pruebas); y que el barco ataque y deje de reparar al pulsar `R` y enseguida Espacio (AC-128). En las 4 de pulsaciones seguidas, que una salga verificada depende en parte del azar de cada corrida; se arreglará antes de la próxima versión.
- **No está comprobado cuánto alarga la entrada esperar al modelo de tu barco, si tiene familia.** La espera tiene un tope de medio segundo, y eso sí se comprueba. Detalle técnico: el runner no fue lo bastante fluido para dar un veredicto. La diferencia medida es de 318 ms en una red de casa y de 291 ms con el móvil como punto de acceso. La máquina fue a 30 fps o más el 10,6 % del tiempo en casa y el 2,6 % con el móvil.

## [1.3.1] - 2026-11-29

### Cambiado

- **Nada cambia para quien juega.** El juego se ve y se juega igual que en la 1.3.0.
- **Preparada para la 1.4.** La 1.4 traerá los pertrechos (poderes y munición especial que se compran en el puerto) y guardará en tu partida las cargas que te queden. Si después de publicarla hubiera que volver atrás, la 1.3.0 no podría leer esas partidas y quien hubiera jugado a la 1.4 vería «No podemos cargar tu progreso ahora mismo». La 1.3.1 sí las lee: juegas como en la 1.3, sin pertrechos, y tus cargas se quedan guardadas tal como estaban, aunque esta versión no las muestre. Al volver a la 1.4, las tienes.
- **Interno: el balance tiene sus pruebas automáticas.** Los duelos de referencia (Goleta, Navío, Capitán y Fragata) y la curva hasta el Navío de línea corren en las pruebas, y la integración continua las exige cuando un cambio toca el juego (`src/game/`).
- **Interno: las pruebas de navegador del modo invitado ya no dependen de Clerk.** Una caída del servicio de inicio de sesión de pruebas ya no puede tumbarlas; las de inicio de sesión siguen usando Clerk.
- **Interno: lo que se medía en un equipo concreto antes de cada versión se mide en la integración continua,** en runners de GitHub: el rendimiento frente a la versión anterior, el tiempo de entrada contra el servidor de pruebas y las capturas del inicio de sesión.
- **Interno: los cambios que solo tocan documentación no corren las pruebas de navegador,** y las pruebas de base de datos esperan lo necesario para prepararla cuando la máquina va cargada.

### Límites conocidos

- **Los fps con tarjeta gráfica real y las 21 pruebas que la necesitan no se verifican en esta versión.** Los runners de macOS de GitHub no tienen GPU real. La comparación de rendimiento con la versión anterior en esa misma máquina se mide, pero todavía no da veredicto, porque su medida no es estable; sí se comprueba el presupuesto de lo que se dibuja.

## [1.3.0] - 2026-11-17

### Añadido

- **Dos barcos nuevos: la Goleta y el Navío de línea.** Se compran en el Astillero del puerto. La **Goleta** cuesta 3 000 de oro y pide nivel 5 (Marinero). Es el barco más rápido del juego: 15 m/s, y 18 con las Velas a nivel 3. Tiene 1 100 de vida y 4 cañones por banda, y pasa por los escollos del sureste. Con los Cañones a nivel 3 dispara más lejos que cualquier pirata, y es más rápida que todos ellos. Cuando se ve pequeña, como en el móvil, una franja oscura separa sus dos velas de cangreja, y así no se confunde con el Bergantín. El **Navío de línea** cuesta 12 000 de oro y pide nivel 9 (Contramaestre). Es el final de la progresión: la mayor vida, 3 200, y la mayor potencia de fuego, con 10 cañones por banda, pero también el barco más lento y el que peor gira. No cabe por los escollos, así que un barco pequeño puede escaparle por ahí.
- **Familias de barcos: la británica y la española.** Una familia cambia cómo se ven tus barcos, nunca cómo navegan ni cómo combaten. La **británica**, al estilo de la flota de Nelson, lleva el casco azul marino con franjas claras y la bandera británica. La **española**, al estilo del galeón, lleva el casco rojo con detalles dorados y la popa labrada. Cada una cuesta 4 000 de oro y no pide nivel. Se compra una sola vez y vale para todos tus barcos, también los que compres después. Al comprarla se pone en uso. Se compran en la pestaña **Familia** del Astillero, que antes de pagar te enseña tu barco con cada aspecto. Los demás jugadores ven tus barcos con tu familia. Tus familias se guardan en tu cuenta, y hundirte no te las quita.
- **«Sin familia», el aspecto de siempre.** Es como empieza todo jugador, y como siguen tus barcos si ya jugabas: con el aspecto que tenían hasta ahora. La Goleta y el Navío también lo tienen. En el puerto puedes cambiar gratis entre «sin familia» y las familias que tengas, cuando quieras.
- **Mejorar cualquiera de tus barcos sin navegarlo.** En la pestaña Barcos del Astillero, cada barco tuyo tiene un botón **«Mejoras»** que abre sus Cañones, su Casco y sus Velas, con su nivel y su precio. Puedes mejorar un barco que no navegas: sigues en el tuyo, con la misma vida y el mismo destino, y la mejora se nota cuando cambias a él.
- **Ves cuándo estás bajo fuego.** Si disparas una andanada o te la disparan, aciertes o no, quedas bajo fuego durante 10 s, y cada andanada nueva vuelve a empezar la cuenta. En cualquier punto del mar, el HUD lo dice con «Bajo fuego», una llama y los segundos que faltan, sobre una franja rayada que se distingue también sin color.

### Cambiado

- **Cada barco tiene ahora sus propias mejoras.** Hasta ahora, las mejoras que comprabas valían para todos tus barcos. Desde esta versión, cada barco tiene sus propios niveles de Cañones, Casco y Velas, y los conserva cuando cambias de barco y cuando te hunden.
- **Tus barcos conservan las mejoras que tenías.** Si ya jugabas, cada barco que tenías empieza con los niveles que tenías: si tenías los Cañones a nivel 3, los tienen a nivel 3 todos tus barcos. No pierdes nada de lo que pagaste.
- **Un barco nuevo llega a nivel 1.** El barco que compres desde ahora llega con las 3 mejoras a nivel 1 y la vida llena. Al principio puede disparar menos y llegar menos lejos que el barco mejorado que traes. La tienda te lo avisa antes de comprar, y puedes seguir navegando el de siempre mientras mejoras el nuevo.
- **Las mejoras cuestan según el barco.** El precio va con los cañones por banda: la mitad que hasta ahora en la Balandra y la Goleta, tres cuartos en el Bergantín, lo mismo en la Fragata y un cuarto más en el Navío de línea. Por ejemplo, los Cañones de nivel 2 cuestan 250 de oro en la Balandra, 375 en el Bergantín, 500 en la Fragata y 625 en el Navío.
- **La tienda enseña tus barcos.** En la pestaña Barcos, cada barco sale con la imagen de su modelo, con tu familia o sin ella, en lugar del icono de siempre. En los tuyos ves sus 3 niveles, cuál navegas, «Elegir» y «Mejoras».
- **La zona segura solo te protege si no estás bajo fuego.** Dentro de los 110 m del puerto, y sin estar bajo fuego, nadie puede atacarte, como siempre. Pero si entras bajo fuego, el combate sigue: el aviso de la zona dice «Bajo fuego: la zona aún no te protege», con los segundos que faltan; un pirata que te tenga a tiro sigue disparándote; un jugador que te atacaba puede seguir haciéndolo, y tú puedes responderle. 10 s después de la última andanada, el aviso vuelve a «Zona segura» y la zona te protege. Los piratas siguen sin entrar en el puerto: si te alejas de su alcance dentro de la zona, te sueltan y vuelven a su zona. Si disparas desde dentro, también quedas bajo fuego, y ahora el pirata te responde. Si te hunden dentro, pasa lo mismo que fuera. La protección de 15 s al zarpar tras hundirte no cambia.
- **El puerto cierra bajo fuego.** Mientras estás bajo fuego no puedes usar la tienda ni cambiar de barco, aunque estés dentro de la zona. El botón Puerto se ve apagado, con los segundos que faltan y una llama, y al pulsarlo te dice «Bajo fuego: el puerto abre tras N s sin disparos». Si tienes la tienda abierta y disparas, se cierra.
- **El panel de otro jugador dentro de la zona dice si puedes atacarle:** «✕ No atacable» si la zona le protege, y «En alcance» o «Fuera de alcance» si está bajo fuego.
- **La primera vez que ves barcos con familia, el juego descarga sus modelos.** Las siguientes veces ya los tiene tu navegador. Con una conexión lenta, puedes ver un barco un momento con su aspecto sin familia hasta que llega su modelo. Si el tuyo tiene familia, al entrar el juego lo espera como mucho medio segundo.

## [1.2.1] - 2026-11-16

### Cambiado

- **Nada cambia para quien juega.** El juego se ve y se juega igual que en la 1.2.0.
- **Preparada para la 1.3.** La 1.3 guardará las mejoras de cada barco por separado y las familias de barcos que compres. Si después de publicarla hubiera que volver atrás, la 1.2.0 no podría leer esas partidas y quien hubiera jugado a la 1.3 vería «No podemos cargar tu progreso ahora mismo». La 1.2.1 sí las lee: juegas con tu oro, tu experiencia y tus barcos de siempre, con las mejoras del barco que navegas, y lo demás (las familias, la Goleta, el Navío y las mejoras de los barcos que no navegues) se queda guardado tal como estaba, aunque esta versión no lo muestre. Si compras algo, también se guarda, y al volver a la 1.3 lo tienes. Ninguna mejora baja nunca de nivel.

## [1.2.0] - 2026-11-12

### Añadido

- **Un mapa nuevo.** El mar sigue midiendo 1 × 1 km, con el puerto en el centro y la misma zona segura de 110 m, pero ahora tiene 8 islas, 4 calas piratas y un paso entre escollos. Cerca del puerto hay dos islotes con poblados de pescadores, y cuanto más te alejas, más oscuro y rocoso es el paisaje. Cada zona pirata se reconoce por el suyo: el acantilado al noreste, el volcán al noroeste, la roca al suroeste y los escollos y la selva al sureste. Al fondo de cada una hay una cala pirata, la guarida del Capitán. Las 6 islas de siempre siguen en su sitio, con otra forma y con sus islotes. Como antes, las islas cortan el paso, pero no paran los disparos.
- **Un paso entre escollos.** Al sureste, 3 rocas a flor de agua dejan pasos estrechos. Caben la Balandra y el Bergantín; la Fragata, las cañoneras y el Capitán pirata, no. Si te persigue un barco grande, puedes escapar por ahí. No hace falta calcularlo: haz clic al otro lado y la ruta cruza el paso o lo rodea según tu barco.
- **Un puerto con forma de isla,** con ciudad, fuerte, muelles, un palmar y 12 amarres.
- **El Capitán pirata, el jefe del mar.** Aparece cuando se han hundido 10 piratas o cañoneras en el servidor desde que cayó el anterior, en la guarida de la zona pirata con menos jugadores, y todos reciben el aviso, por ejemplo «¡Capitán pirata en el noroeste, sector B2!». Su icono se ve en el minimapa desde cualquier punto, y nunca hay dos a la vez. Tiene 1 800 de vida y cañones que llegan a 65 m. Si se aleja más de 150 m de su guarida, o tú te alejas más de 110 m de él, vuelve a la guarida y recupera toda la vida. Hundirlo da 600 de oro y 240 de experiencia, repartidos según el daño, y deja una caja de restos de 150 de oro. El aviso de su hundimiento nombra a quienes se reparten el botín.
- **Cañoneras piratas.** Hay 4, una por zona pirata, en lugar de 4 de los 12 piratas: ahora son 8 piratas y 4 cañoneras. Mantienen la distancia: sus cañones llegan a 65 m, más que los de nivel 1 (60 m), y si te acercas a menos de 55 m se alejan sin dejar de disparar. Son más lentas que cualquiera de tus barcos, así que puedes alcanzarlas. Tienen 900 de vida, dan 210 de oro y 60 de experiencia, dejan una caja de 50 y reaparecen a los 45 s.
- **«Demasiado fuerte para tu barco».** El panel del objetivo te avisa cuando hundir ese barco tú solo te costaría más de la mitad de tu vida. Con la Balandra y los cañones de nivel 1, sale con las cañoneras y con el Capitán; con los cañones de nivel 2, deja de salir con las cañoneras.

El Capitán pirata, las cañoneras y ese aviso ya navegaban desde el 7 de noviembre de 2026. Desde esta versión son parte fija del juego.

### Cambiado

- **Apareces atracado en el puerto.** Al entrar al juego y al zarpar tras hundirte, tu barco aparece atracado de popa en un amarre libre, con la proa hacia el mar. Si los 12 amarres están ocupados, apareces junto al puerto, como antes.
- **La primera vez que entras, el juego descarga los modelos de las islas y del puerto.** Las siguientes veces ya los tiene tu navegador y no descarga nada. Con una conexión lenta, al entrar puedes ver el puerto y las islas un momento en una versión sencilla, con la misma costa, hasta que llegan.
- **Interno: las pruebas de rutas usan el mapa nuevo,** con las 7 clases de barco. Otra prueba lanza barcos de 3 clases contra la costa de las 16 formas, en 8 rumbos, y ningún casco toca tierra.
- **Interno: un escenario de prueba de combate con el Capitán y una cañonera,** para medir el rendimiento del juego con ellos. Solo existe en el modo invitado de pruebas, que nunca corre en Railway.
- **Interno: las pruebas de navegador esperan hasta 120 s a que entre cada página** (antes, 30). Con el mapa nuevo y varias páginas abiertas a la vez, el WebGL por software de la CI tarda más en dibujarlas.
- **Interno: 6 pruebas de la cámara y del HUD pasan a correr solo con tarjeta gráfica,** en el Mac, antes de cada versión. Miden lo que tarda una transición, y con el mapa nuevo el WebGL por software de la CI no les da los frames que necesitan.

### Operación

- **El mapa nuevo, el Capitán pirata y las cañoneras vienen encendidos sin ninguna variable.** `SEA_BATTLE_I2=1` ya no hace falta, y dejarla puesta no cambia nada ni da avisos. Para una emergencia, `SEA_BATTLE_MAP=1.0` vuelve al mapa de la 1.0 y `SEA_BATTLE_I2=0` apaga el Capitán y las cañoneras, con un redespliegue y sin tocar código. El arranque escribe qué mapa queda y si el Capitán y las cañoneras están encendidos, y `/healthz` lo dice en `map` e `i2`.

### Límites conocidos

- **La portada todavía enseña las islas de antes.** El juego ya usa el mapa nuevo; la portada se pondrá al día en una próxima versión.
- **Sin tarjeta gráfica, el mapa nuevo va muy lento.** Si tu navegador dibuja el juego por software, sin la tarjeta gráfica (por ejemplo, en una máquina virtual), la 1.2 va a unos 4 fps en un equipo de 2 núcleos, frente a unos 12 de la 1.1, y cuesta jugar. Si puedes, activa la aceleración por hardware del navegador. Se estudia para una próxima versión.

## [1.1.4] - 2026-11-04

### Corregido

- **El Capitán pirata ya no gira en el sitio junto a una isla.** Cuando su punto de órbita caía en la orilla, daba vueltas sin avanzar. Ahora mira cuánto mar libre le queda en cada sentido de la órbita: si el suyo se cierra y el otro está más libre, da la vuelta, con 15 s como mínimo entre un cambio y otro. Si no le queda mar libre en ningún sentido, como en un canal entre dos islas, se queda quieto a tiro y sigue disparando. Los piratas y la cañonera navegan igual que antes. En mar abierto, el Capitán también.
- **Interno: pruebas del regreso del Capitán a su guarida (AC-112).** Al llegar, su registro de daño queda vacío. A un jugador que se desconecta lo sigue atacando durante sus 10 s de gracia, y cuando su barco desaparece, el Capitán vuelve sin disparar. La prueba de 10 minutos ya no exige que el Capitán vuelva a la guarida, porque eso dependía del azar.

### Cambiado

- **Interno: la CI corre en Node 24 y en Ubuntu 26.04.** Las acciones de GitHub pasan a versiones que usan Node 24: checkout v5.1.0, setup-node v5.0.0, upload-artifact v6.0.0 y download-artifact v7.0.0. El runner queda fijado en `ubuntu-26.04`, la imagen que ya usaba. Se acaban los avisos de Node 20 y de `ubuntu-latest`.

## [1.1.3] - 2026-11-02

### Cambiado

- **Nada cambia para quien juega.** El juego se ve y se juega igual que en la 1.1.2.
- **Interno: las escenas de la prueba de legibilidad del Capitán pirata (AC-115).** Son las capturas que se enseñan a los evaluadores. En escritorio, el Capitán sale a 225°. En móvil sale a 90°, con su propia escena: desde el puesto de escritorio, la proa se salía de la pantalla. En las dos, cada barco ocupa sus propias celdas de la rejilla, para que no puntúe quien confunda los 3 piratas. Estas escenas solo existen en el modo invitado de pruebas, que nunca corre en Railway, y necesitan `SEA_BATTLE_I2=1`.

## [1.1.2] - 2026-11-02

### Corregido

- **Barcos que daban vueltas alrededor de un punto.** Si mandabas la Fragata a un punto cercano a su espalda, a veces se quedaba girando alrededor sin llegar nunca, y mientras giraba no se reparaba. Les pasaba también a los mercantes. Ahora cada barco frena según lo que gira y llega al punto. Las rutas largas no cambian.
- Los enlaces del final de este archivo llegan a todas las versiones publicadas.

## [1.1.1] - 2026-11-02

### Añadido

- **Opciones de cámara y teclas.** Un botón nuevo con un engranaje, junto a tu oro, abre el panel de opciones. El juego no se pausa mientras lo tienes abierto, y el panel se cierra con Esc, con su botón de cerrar o con un clic fuera. Puedes elegir entre dos cámaras: **«Centrada»**, que sigue a tu barco en todo momento, y **«Libre»**, la vista libre de la 1.1.0. En escritorio, con ratón, también puedes cambiar las teclas de mover la vista, Centrar y Detener: si eliges una tecla que ya usa otra de ellas, se intercambian, y **Restablecer** vuelve a las de siempre. Lo que elijas se guarda en tu navegador.

### Cambiado

- **La cámara de partida es «Centrada».** Tu barco queda siempre en el centro de la pantalla. Arrastrar en el agua te lleva hasta donde sueltas, como un clic, y el minimapa solo se mira. Si prefieres la vista libre de la 1.1.0, elige «Libre» en Opciones y se recordará la próxima vez.
- La ranura de Detener y el botón Centrar enseñan la tecla que tengas asignada.

## [1.1.0] - 2026-10-25

### Añadido

- **Experiencia y niveles.** Hundir barcos da experiencia: 10 un mercante y 30 un pirata, repartidos según el daño que hizo cada jugador, igual que el oro. Hundir a otro jugador da 100, repartidos igual, con un 10 % más por cada nivel que te saque (hasta un 50 % más) y un 25 % menos por cada nivel que tú le saques. Si vuelves a hundir al mismo jugador en los 30 minutos siguientes, da la mitad, y a partir de la tercera vez, nada. Quien se hunde no pierde experiencia. Hay 20 niveles; pasado el 20, la experiencia se sigue sumando.
- **Rangos e insignias.** Cada 4 niveles subes de rango: Grumete (desde el nivel 1), Marinero (5), Contramaestre (9), Teniente (13) y Almirante (17). Tu insignia se ve en tu panel y sobre tu barco. La de los demás jugadores se ve sobre sus barcos y, con su nivel, en el panel del objetivo. Al subir de nivel, un aviso te lo dice, por ejemplo «¡Nivel 5! Ahora eres Marinero».
- **Barra de experiencia** en tu panel, con tu nivel. Al pasar el ratón por encima ves cuánta llevas en tu nivel y cuánta pide el siguiente.
- **Vista libre.** Puedes mover la vista por el mar sin que el clic deje de servir para navegar: arrastra en el agua, haz clic o arrastra en el minimapa o, en escritorio, usa las flechas. Si haces clic en el agua, tu barco va hasta allí aunque esté lejos. `C` o **Centrar** devuelven la vista a tu barco, y también vuelve sola cuando te dañan. Si tu barco queda fuera de la pantalla, una flecha en el borde te dice dónde está, y otra te avisa de quién te dispara aunque no lo veas.

### Cambiado

- **Tu experiencia se guarda** con tu oro, tus mejoras y tus barcos. Si vienes de la 1.0, entras con todo lo que tenías y 0 de experiencia. Si hubiera que volver a la 1.0.3, tu experiencia se queda guardada y la recuperas al volver a la 1.1.

## [1.0.4] - 2026-10-23

### Seguridad

- **Next.js 15.5.28.** Corrige dos fallos de seguridad de Next.js publicados el 2026-10-22, que afectaban a la 15.5.27 que usaba la 1.0.3. El primero, crítico, estaba en la optimización de imágenes y podía permitir ejecutar código en el servidor (GHSA-2464-fhr4-w9xw). El segundo, de gravedad alta, dejaba saturar el servidor con peticiones preparadas contra las Server Actions (CVE-2026-94482). La 15.5.28 también exige `sharp` 0.35.5 o superior, la versión que cierra el primero. Nada cambia en lo que ves ni en cómo se juega.

## [1.0.3] - 2026-10-17

### Cambiado

- **Preparada para la 1.1.** La 1.1 guardará también la experiencia y dos barcos nuevos, la Goleta y el Navío de línea. Si después de publicarla hubiera que volver a la versión anterior, la 1.0.2 no podría leer esas partidas y quien hubiera jugado a la 1.1 vería «No podemos cargar tu progreso ahora mismo». La 1.0.3 sí las lee: juegas con tu oro, tus mejoras y tus barcos de siempre, y la experiencia y los barcos nuevos se quedan guardados tal como estaban, aunque esta versión no los muestra. Si tu barco activo era uno nuevo, entras con el mejor de los de siempre que tengas; al volver a la 1.1, el barco nuevo se elige otra vez en el puerto, sin coste. Nada cambia en lo que ves ni en cómo se juega.
- **Interno: las pruebas de navegador solo recogen los `.spec.ts`.** Los tests de Jest del arnés de estrés (`e2e/stress/__tests__/`), añadidos después de la 1.0.2, hacían que `npm run test:e2e`, `test:perf`, `test:soak` y `qa:capture` terminaran con error y 0 tests; ahora vuelven a correr los suyos (H-30). No cambia nada del juego.

## [1.0.2] - 2026-10-12

### Corregido

- **Un segundo rebote al entrar.** Con la 1.0.1, si la sesión volvía a desincronizarse en menos de 30 s después de la primera recarga, la página podía volver a rebotar entre el juego y el inicio de sesión. Ahora, al entrar al juego se borra la marca de esa recarga, así que cada desacuerdo se resuelve con una sola recarga. Una sesión que ni la recarga arregla sigue yendo al inicio de sesión sin recargar en bucle.

## [1.0.1] - 2026-10-12

### Corregido

- **Bucle al entrar después de crear una cuenta.** Tras registrarse, la página podía rebotar entre el juego y el inicio de sesión durante cerca de un minuto. Pasaba cuando el servidor todavía no reconocía la sesión que el navegador ya tenía: en prod, Clerk actualiza por su cuenta una cookie de sesión y, en una navegación interna de la página, el servidor no puede renovar el token. Ahora, en ese caso, la página del juego se recarga una sola vez, Clerk renueva la sesión y se entra al juego. Sin sesión, `/game` sigue llevando al inicio de sesión como antes.

## [1.0.0] - 2026-10-12

Primera versión numerada de Sea Battle, un juego naval multijugador de navegador inspirado en Seafight. Navegas con un clic, marcas un barco, das la orden de atacar y tu barco dispara andanadas solo hasta hundirlo. Con el botín compras en el puerto mejores cañones, casco, velas y barcos. Se juega en escritorio y en móvil, en https://seabattle.jonattan.dev.

### Añadido

#### Combate y NPC
- **Mar compartido:** hasta 20 jugadores por servidor, en un mar de 1 × 1 km con el puerto en el centro y 6 islas.
- **Navegar con un clic** o un toque: el barco traza la ruta solo, esquivando las islas. `S` lo detiene.
- **Seleccionar y atacar:** clic en un barco para marcarlo (`Tab` recorre los atacables a menos de 150 m) y `Espacio` o **Atacar** para atacar. El doble clic selecciona y ataca a la vez. `Esc` cancela el ataque y, si lo pulsas otra vez, la selección.
- **Ataque persistente:** tu barco dispara una andanada cada vez que los cañones están cargados y el objetivo está a tiro, en cualquier dirección. Puedes moverte sin dejar de disparar. Si el objetivo se aleja, el ataque espera a que vuelva a tiro, pero tu barco no lo persigue.
- **Reparación gratis** con `R` o **Reparar**: el barco se detiene y recupera el 4 % de su vida máxima por segundo, o el 1,5 % si le han dado en los últimos 3 s. Navegar o atacar la cancela. Con menos del 30 % de vida, el botón pulsa.
- **Piratas** (12, repartidos en cuatro zonas lejos del puerto): hostiles. Te atacan si te acercas a menos de 70 m o si les disparas, y te rodean a unos 45 m. Si te alejas, vuelven a su zona y recuperan la vida. Nunca se acercan al puerto. Reaparecen a los 30 s.
- **Mercantes** (8, en rutas cerca del puerto): pasivos. Nunca disparan y, si los atacas, huyen durante 12 s. Reaparecen a los 20 s.
- **Zona segura** de 110 m alrededor del puerto: los piratas no te eligen como objetivo y no hay combate entre jugadores.
- **Combate entre jugadores** fuera de la zona segura, cuando ninguno de los dos tiene protección. Quien hunde a otro jugador se lleva el oro que este pierde.
- **Hundimiento y vuelta al mar:** al hundirte ves quién te hundió y cuánto oro perdiste, con una cuenta atrás de 8 s. Después, **Zarpar** (o `Espacio` / `Enter`) te devuelve junto al puerto con la vida llena, el mismo barco y las mismas mejoras. Durante 15 s, o hasta que ataques, tienes protección: los piratas no te eligen y ningún jugador puede dañarte.

#### Economía y tienda
- Empiezas con **100 de oro** y una Balandra.
- **Botín:** un pirata da 105 de oro y un mercante 60, repartidos según el daño que hizo cada jugador. Al hundirse dejan una **caja de restos** (25 y 15 de oro) para el primero que pase a menos de 8 m. La caja dura 30 s.
- **Hundirte cuesta el 10 % de tu oro.**
- **Tienda del puerto** (`P` o **Puerto**, solo dentro de la zona segura). Las mejoras valen para todos tus barcos y se conservan al hundirte:

| Mejora | Nivel 2 | Nivel 3 |
|---|---|---|
| Cañones (ver la tabla de «Barcos y arte») | 500 de oro | 1 500 de oro |
| Casco: vida máxima ×1,2 / ×1,4 | 400 de oro | 1 200 de oro |
| Velas: velocidad máxima ×1,1 / ×1,2 | 300 de oro | 900 de oro |

- **Barcos:** el Bergantín cuesta 2 000 de oro y la Fragata, 6 000. Comprar un barco te pasa a él con la vida llena. Los barcos comprados son tuyos y puedes cambiar entre ellos gratis en el puerto.
- Todo junto cuesta 12 800 de oro. La munición es infinita y la reparación, gratis.

#### Barcos y arte
- **Tres clases de barco:**

| Barco | Vida | Velocidad máxima | Cañones por banda | Precio |
|---|---|---|---|---|
| Balandra | 800 | 14 m/s | 4 | Inicial |
| Bergantín | 1 400 | 12 m/s | 6 | 2 000 de oro |
| Fragata | 2 200 | 10 m/s | 8 | 6 000 de oro |

- **Tres niveles de cañones**, para cualquier barco:

| Cañones | Daño por bala | Precisión | Alcance | Recarga |
|---|---|---|---|---|
| Nivel 1 (de 8 libras) | 30 | 70 % | 60 m | 4,0 s |
| Nivel 2 (de 12 libras) | 38 | 75 % | 70 m | 3,5 s |
| Nivel 3 (de 18 libras) | 48 | 80 % | 80 m | 3,0 s |

- **Vista isométrica** que sigue a tu barco, con tres niveles de zoom. Con el zoom por defecto ves entero el alcance de tus cañones.
- **Islas** con muelles, rocas y palmeras.
- **Cada barco se reconoce de un vistazo:** los piratas llevan velas negras, mástiles inclinados y bandera con calavera; los mercantes son panzudos, con velas crema de franjas azules y carga en cubierta; los jugadores llevan velas claras, y el tuyo, además, un anillo propio.
- **Velas con textura de lona y cubiertas de tablas de madera.**
  <!-- O-11: si QA no aprueba AS-V22 antes del corte, quitar «y cubiertas de tablas de madera» y añadir la cubierta a «Límites conocidos» (BACKLOG, O-11). -->
- **Efectos de combate:** fogonazo y humo de los cañones, balas en arco, salpicaduras en los fallos, impactos en el casco, humo y fuego cuando a un barco le queda poca vida, hundimiento y estela.

#### HUD y móvil
- **Vida** (con alerta por debajo del 30 %) y **oro** (con «+N» al ganar).
- **Panel del objetivo:** nombre, tipo (hostil, pasivo o jugador), vida, distancia y si está a tiro.
- **Indicador de recarga** junto a tu barco, **anillo de selección** sobre el objetivo y **círculo de alcance** de tus cañones.
- **Un número de daño por andanada**, la suma de sus impactos, y «Fallo» cuando una andanada tuya o contra ti no acierta ninguna bala.
- **Etiquetas** con nombre, vida e icono de tipo sobre cada barco, que no se solapan entre sí.
- **Minimapa** con las islas, el puerto, la zona segura y los barcos cercanos.
- **Feed de eventos:** lo que hundes y su botín («Hundiste a Pirata +105 oro») y quién te hundió.
- **Avisos:** zona segura, protección con su tiempo restante y estado de la conexión (con el ping si pasa de 200 ms).
- **Primera partida:** tres pistas (navegar, seleccionar y atacar) que desaparecen al hacer cada cosa.
- **Móvil, en vertical y en horizontal:** tocar el agua navega y tocar un barco lo selecciona. Hay botones de **Atacar**, **Objetivo**, **Reparar** y **Puerto**, y el zoom va con el pellizco. Mientras juegas, la página no hace scroll ni zoom.

#### Cuentas y progreso guardado
- **Cuenta con usuario y contraseña**, sin correo.
- **Tu progreso se guarda:** oro, mejoras, barcos comprados y barco activo. La vida y la posición no: al volver, apareces en el puerto con la vida llena.
- Las compras y los cambios de barco se guardan antes de confirmarse, y el oro, en menos de 5 s. Las actualizaciones del servidor no te hacen perder progreso, salvo el caso de otra pestaña del límite (g).
- **Si no se puede cargar tu progreso**, ves «No podemos cargar tu progreso ahora mismo» con **Reintentar**. Nunca entras con una partida vacía que pise la tuya.
- **Si el guardado falla en plena partida**, sigues jugando con el aviso «Progreso sin guardar, reintentando…», y la tienda se cierra hasta que vuelva. Entonces se guarda todo.
- **Una sola sesión por cuenta:** si abres el juego en otra pestaña u otro dispositivo, la nueva toma tu barco y la anterior se cierra con «Has abierto el juego en otra pestaña».
- **Si se corta la conexión**, tu barco sigue 10 s en el mar y lo recuperas si vuelves a tiempo. El juego reintenta la conexión solo tres veces (a 1, 2 y 4 s) y después ofrece **Reintentar** o **Salir**.

#### Landing e icono
- **Portada** con el botón **Zarpar** y tres tarjetas: Navega, Combate y Mejora. Si el servidor está lleno, lo avisa: «Servidor lleno. Inténtalo en unos minutos».
- **Inicio de sesión y registro en español**, centrados en cualquier pantalla y con un enlace de vuelta a la portada. El registro avisa: «Guarda tu contraseña: no se puede recuperar».
- **Icono propio de Sea Battle** en la pestaña del navegador y en la pantalla de inicio del móvil.

### Límites conocidos

Detalle y criterios en `docs/game/BACKLOG.md`, «Conocidos de la 1.0.0».

- **(a) Comprar justo al hundirte.** Si tu barco se hunde en los ~20 ms en que una compra se está guardando, la compra se completa y el precio se cobra con el oro que te queda, sin bajar de 0, así que puede salirte más barata. Lo que se deja de cobrar no pasa del 10 % de tu oro, y nunca acabas con más oro que si hubieras comprado antes de hundirte. No se puede provocar a propósito: solo se compra en la zona segura, donde no entran los piratas ni hay combate entre jugadores.
- **(b) Cada actualización del servidor desconecta a todos unos segundos.** El juego reconecta solo y vuelves al puerto con la vida llena y todo tu progreso. El combate en curso se pierde. Se acepta porque, con dos servidores a la vez, habría dos mundos y dos copias de tu barco. Medido en staging: la pestaña vuelve a conectar 1,55 s y 4,75 s después de que el servidor anterior la suelte, dentro de los 7 s de reintentos automáticos.
- **(c) Sin correo no hay recuperación de contraseña.** Si la olvidas, pierdes la cuenta y su progreso. El registro lo avisa: «Guarda tu contraseña: no se puede recuperar».
- **(d) Avisos de seguridad de `postcss`.** `next` 15.5.27 lleva su propia copia de `postcss` (≤ 8.5.22), con 4 avisos de severidad alta, y `next` sale como moderada por depender de ella:
  - [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93): XSS por un `</style>` sin escapar en el CSS que genera;
  - [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q): lectura de archivos arbitrarios mediante un `sourceMappingURL` controlado por el atacante en comentarios CSS;
  - [GHSA-fxqj-rqcc-2cmp](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp): arreglo incompleto del anterior, cuando `from` no está definido;
  - [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849): recorrido de rutas al cargar los source maps previos, que expone archivos `.map`.

  El arreglo exige `next` 16.4.0. Ese salto de versión mayor, con riesgo de regresión justo antes de publicar, va a la 1.1. Es la única excepción: `npm audit` pasa de 15 vulnerabilidades antes de la 1.0.0 (2 críticas, 9 altas y 4 moderadas) a estas 2 (1 alta y 1 moderada), y ninguna otra dependencia de producción tiene avisos altos ni críticos.
- **(e) El botón de ver la contraseña se anuncia en inglés.** En el inicio de sesión y en el registro, un lector de pantalla lee «Show password» / «Hide password». En pantalla no se ve ningún texto en inglés. El texto está fijo en el componente de Clerk y no se puede traducir. Se revisará si Clerk lo permite en una versión futura.
- **(f) El rendimiento se mide en un Apple M4 Pro, no en un portátil común.** El objetivo son 60 fps en un portátil común, y la 1.0.0 no tiene uno para comprobarlo. Por eso se mide en un M4 Pro con un umbral más exigente: el p95 del trabajo por frame, ≤ 7 ms, frente a los 20 ms del criterio original. La equivalencia, ~2,8 veces un M1, es una estimación por especificaciones, no una medida. Medido en la 1.0.0: 120 fps de media y 2,55 ms de p95 en 60 s de combate, con Chrome y la GPU Metal del M4 Pro a DPR 2.
- **(g) Otra pestaña abierta durante una actualización del servidor.** Si en los primeros segundos de una actualización abres el juego en otra pestaña, o recargas, mientras tu sesión sigue en el servidor anterior, la pestaña nueva puede cargar tu progreso anterior. Durante ese rato puede haber dos barcos tuyos, uno en cada servidor. El juego lo detecta al guardar: no sobrescribe lo más reciente, y la sesión con el progreso anterior se cierra con «Has abierto el juego en otra pestaña». Al volver a entrar cargas lo último. Como mucho pierdes el botín que ganaste en esa sesión antes de su primer guardado, nunca lo ya guardado ni una compra o un cambio de barco confirmados. Ventana medida en staging con la 1.0.0: el servidor anterior guarda tu progreso entre 1,29 y 1,45 s después de que el tráfico pase al nuevo, y el navegador ve el cierre a los 1,52 s (2,30 s en el primer despliegue de la versión).

### Operación
- **Postgres.** El progreso se guarda en Postgres (tabla `player_progress`). En Railway, `DATABASE_URL` es obligatoria: sin ella, el servidor no arranca. Las migraciones se aplican al arrancar, antes de abrir el puerto. Si fallan, el healthcheck no pasa y sigue el despliegue anterior. Staging usa Postgres 18, y las suites de persistencia pasan con la 18.6.
- **Railway: la configuración vive en los ajustes y las variables del servicio de cada entorno, no en el repo.** Railway no aplica `railway.json` a este servicio, y el archivo ya no existe. Los deploys se lanzan a mano: ningún entorno tiene disparador. Se comprueba en solo lectura con `python3 scripts/railway/check_deploy.py --env staging` (o `production`), que sale con 1 si algo no coincide.

| Valor | Dónde | Por qué |
|---|---|---|
| Arranque `node dist/server/index.js` | Ajuste Start Command | El arranque con `node` (sin `npm`) hace que el `SIGTERM` llegue al servidor y el progreso se guarde antes de cerrar |
| Healthcheck `/healthz` | Ajuste Healthcheck Path | Sin respuesta 2xx, el tráfico no pasa al despliegue nuevo |
| 1 réplica | Ajuste Replicas | Un solo mundo y un solo escritor por cuenta |
| Solape 0 | Variable `RAILWAY_DEPLOYMENT_OVERLAP_SECONDS=0` | El servidor anterior recibe el `SIGTERM` al empezar el relevo |
| Drenaje de 15 s | Variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=15` | Más que los 10 s del apagado, para que no se corte el guardado |

- **clerk-js fijada en 5.128.0** (`src/lib/clerk-js.ts`). El navegador carga esa versión y no la última 5.x, así que Clerk no puede cambiar textos ni comportamiento en prod sin un deploy nuestro. Mantenimiento: cada subida de `@clerk/nextjs` o de clerk-js cambia la versión fijada a propósito, en un commit propio, y vuelve a pasar las pruebas de los textos en español del inicio de sesión y el registro (AC-140 c y AD-35 d). Así ningún texto nuevo de Clerk en inglés llega a prod sin que nadie lo vea.
- **Node 24 en todo**: local, CI y Railway usan la misma versión mayor. La fijan `engines.node` (`24.x`) en `package.json`, `.nvmrc` y la CI, que lee `.nvmrc`. Si `verify` corre con otra versión mayor, falla `server/__tests__/node-runtime.test.ts`.

[Unreleased]: https://github.com/jonattan-infante/sea-battle/compare/v1.4.0...HEAD
[1.4.0]: https://github.com/jonattan-infante/sea-battle/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/jonattan-infante/sea-battle/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/jonattan-infante/sea-battle/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/jonattan-infante/sea-battle/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/jonattan-infante/sea-battle/compare/v1.1.4...v1.2.0
[1.1.4]: https://github.com/jonattan-infante/sea-battle/compare/v1.1.3...v1.1.4
[1.1.3]: https://github.com/jonattan-infante/sea-battle/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/jonattan-infante/sea-battle/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/jonattan-infante/sea-battle/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/jonattan-infante/sea-battle/compare/v1.0.4...v1.1.0
[1.0.4]: https://github.com/jonattan-infante/sea-battle/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/jonattan-infante/sea-battle/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/jonattan-infante/sea-battle/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/jonattan-infante/sea-battle/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/jonattan-infante/sea-battle/releases/tag/v1.0.0
