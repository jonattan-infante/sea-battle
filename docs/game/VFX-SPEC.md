# Sea Battle — Especificación de efectos (VFX)

> Autor: `game-ux` · v1.0 · 2026-10-10 · **v1.4 · 2026-11-28**: pertrechos (§17, VFX-27 a VFX-33) · **v1.1 · 2026-10-17**: experiencia ganada, ascenso de rango (D70; §9 y §16) y balas que no se recortan contra las islas (§3, VFX-26); fase 2 ajustada a GDD §14 y AC-151, AC-152 y AC-159 · Consumidores: `game-developer`, `game-qa`
> Reglas de juego: [`GDD.md`](./GDD.md) (§7 combate, §8 reparación, §10 restos, §12 muerte). Estética y paleta: [`ART-DIRECTION.md`](./ART-DIRECTION.md). Sockets: [`ASSET-SPEC.md`](./ASSET-SPEC.md) §3.
> Las reglas verificables llevan id `VFX-NN` (§15). Los tamaños van en metros del mundo y tienen un **mínimo en px de pantalla**: tamaño final = `max(m, px_min / ppm)`, para que se lean también en móvil (2,29 ppm).
> **Citas** (BACKLOG, «Convenciones»): los otros documentos se citan por sección o id (GDD §13, AS-V22, D51, AC-159), nunca por línea. En el código, salvo que la cita diga otra cosa, las `ruta:línea` de `src/`, `server/`, `e2e/` y `scripts/` son del tag `v1.0.2` (como en el GDD); las de `node_modules/three`, de three 0.180.0; y las de clerk-js, de la versión que dice cada cita. Los scripts de `scripts/ux/` se citan por nombre y sección de su salida.

## 0. Arquitectura y presupuesto global

### 0.1 Principios
1. **Todo está preasignado.** Se usan *pools* de tamaño fijo con *ring buffer*: si el pool se llena, se sobrescribe la instancia más vieja. Cero `new` por frame (AC-91).
2. **Las partículas se animan en la GPU.** La CPU solo escribe al emitir (`addUpdateRange` sobre los atributos de instancia). El vertex shader calcula posición, tamaño y color a partir de `uTime`.
3. **Los VFX son imperativos.** Ningún efecto pasa por el estado de React (CLAUDE.md, regla 3; AC-83).
4. **Están sincronizados con la interpolación.** Un evento del servidor con marca `t` se dispara cuando el reloj de render (`serverTime − 100 ms`, GDD §13) alcanza `t`, así que el fogonazo coincide con la posición interpolada del barco.
5. **Se recortan por vista.** Un emisor fuera del suelo visible + 30 m no emite, salvo los eventos del barco propio.

### 0.2 Pools (7 draw calls en total)
| Pool | Geometría | Mezcla | Instancias (escritorio / móvil) | Draw calls | CPU por frame | Usado por |
|---|---|---|---|---|---|---|
| `P_ADD` | Quad *billboard* | Aditiva, `depthWrite: false` | 384 / 192; **1.4: 512 / 256** (§17.8) | 1 | Solo al emitir | Fogonazo, chispas, núcleo del fuego, brasas, destellos, chispas de ascenso (§16); 1.4: brasas de la Pólvora y trazadora (§17) |
| `P_ALPHA` | Quad *billboard* | Normal, `depthWrite: false` | 1 280 / 640 (D21: entran los cuerpos de llama) | 1 | Solo al emitir | Humo, cuerpo de las llamas, rocío, astillas, vapor, cruces de reparación |
| `P_WATER` | Quad horizontal en y = 0,03 | Normal, `depthWrite: false` | 768 / 384 | 1 | Solo al emitir | Estela, ondas, espuma, restos del naufragio |
| `P_BALL` | Quad *billboard* | Normal | 96 / 64 | 1 | Escribe ≤ 96 posiciones | Balas de cañón |
| `P_BALL_SHADOW` | Quad horizontal | Normal | 96 / 64 | 1 | Escribe ≤ 96 posiciones | Sombras de las balas en el agua |
| `P_CONTACT` | Quad horizontal | Normal | 64; **1.4: 96** (§17.8) | 1 | Escribe ≤ 41 matrices; 1.4: ≤ 81 | Espuma de contacto bajo cada casco; 1.4: halos de los poderes (§17.1) |
| `RINGS` | Quad horizontal en y = 0,05 + shader de anillo | Normal, `depthTest: false` | 64 | 1 | Escribe los anillos activos (≤ 30) | Selección, hover, propio, alcance, marcador de clic, protección, restos, ascenso (§16) |
| **Total** | | | | **7** (tope de ASSET-SPEC §5: 11) | | |

**Orden de render** (`renderOrder`): océano 0 → `P_WATER` 1 → `P_CONTACT` 2 → islas 3 → `RINGS` 4 → barcos 5 → `P_BALL_SHADOW` 6 → `P_BALL` 7 → `P_ALPHA` 8 → `P_ADD` 9. Los anillos se pintan sobre las islas y los barcos los tapan.

**Alfa del framebuffer (verificado; D20).** three r180 crea el contexto WebGL **siempre** con `alpha: true` (`node_modules/three/src/renderers/WebGLRenderer.js:345`), así que `gl={{ alpha: false }}` no basta. Regla: todo material con `CustomBlending` fija `blendSrcAlpha = ONE` y `blendDstAlpha = ONE_MINUS_SRC_ALPHA`, y así el alfa del framebuffer se queda en 1. `NormalBlending` ya lo cumple (`WebGLState.js:684`: `ONE, ONE_MINUS_SRC_ALPHA` en alfa) y `AdditiveBlending` satura en 1. Sin esos factores, el humo abría huecos de alfa, el fondo oscuro de la página se veía a través y el humo **oscurecía** lo que debía aclarar (dev-render: 42 254 px con α < 255 antes del arreglo y 0 después; aplicado en `particles.ts:233`, `balls.ts:208` y `rings.ts:157`). Lo comprueba VFX-22.

### 0.3 Partícula estándar (atributos de instancia)
| Atributo | Contenido |
|---|---|
| `aP0T0` (vec4) | Posición inicial xyz + `t0` (s) |
| `aV0Life` (vec4) | Velocidad inicial xyz (m/s) + vida (s) |
| `aSize` (vec4) | Tamaño inicial, tamaño final (m), gravedad (m/s², + = sube), arrastre (s⁻¹) |
| `aC0` / `aC1` (vec4) | Color RGBA inicial y final (lineal) |
| `aMisc` (vec4) | Forma (0 disco suave · 1 anillo · 2 llama · 3 astilla cuadrada · 4 estela de chispa · 5 espuma ruidosa: disco suave × ruido de valor **interpolado** (bilineal, 3 celdas por diámetro, semilla por instancia). Un `floor()` sin interpolar da bloques pixelados · 6 cruz · 7 **bocanada** (D20): disco de borde firme `a = 1 − smoothstep(0.6, 1.0, r)` con luz cenital `rgb *= 0.9 + 0.2·smoothstep(−0.6, 0.6, uv.y)`; solo para el humo de vida baja · 8 **llama de daño** (D24): el perfil de la forma 2 con el sesgo de profundidad de la 7; solo para el fuego de vida baja), rotación inicial, velocidad de giro (rad/s), estiramiento |

```
τ = uTime − t0 ;  si τ < 0 o τ > life → fuera del clip
p = p0 + v0 · (1 − e^(−drag·τ)) / drag + ½ · g · τ² · ŷ          (drag = 0 → v0·τ)
size = max(mix(s0, s1, 1 − (1 − τ/life)²), px_min / uPpm)
color = mix(c0, c1, τ/life);  alpha *= smoothstep(0, 0.08, τ/life)    (entrada rápida)
forma 7: alpha = c0.a · (1 − smoothstep(0.55, 1.0, τ/life)) · smoothstep(0, 0.08, τ/life)   (ignora c1.a: opaca y se apaga en el último 45 %)
formas 7 y 8: mvPosition.z += uFxBias  (antes `uSmokeBias`; **7 m** hacia la cámara, D31; antes 6; en ortográfica no mueve la imagen, solo la profundidad: la cangreja y las velas cercanas no tapan la columna)
         Mínimo: con rumbo ±X, el puño de escota abierto del pirata queda a 7,5·sin 25° = 3,2 m de crujía → 3,2 / 0,574 = 5,5 m de profundidad; y el gratil alto del trinquete
         del Mercante puede tapar una llama desde ≈ 6,7 m por delante (D24). Con 6 m quedaba oclusión residual en el Mercante (98 px² con profundidad frente a 150 sin ella; D31).
         Coste: el humo de A pinta encima de cualquier parte de un vecino B (vela, foque, bauprés) que esté < 7·0,574 = 4,0 m por delante en planta (y ≤ 7·0,819 = 5,7 m más alto).
         Corrección (D22): escribí «barcos casi tocándose», pero eso solo vale para los cascos; foques y baupreses sobresalen > 10 m. Medido: 9,5 % de los píxeles
         que cambia el sesgo caen sobre otro barco (D22, pausa arreglada; antes 10,5 %), siempre con las arboladuras ya cruzadas en pantalla. Se mantiene (VFX-23).
billboard: offset = (uCamRight·x + uCamUp·y)·size (cámara ortográfica: mismos vectores para todos)
```
Las formas son procedurales en el fragment shader. **Sin texturas.**

### 0.4 Calidad adaptativa (ART-DIRECTION §5)
En calidad "baja" (media del frame > 20 ms durante 3 s, o en móvil): tasas × 0,5, vida de la estela × 0,7, sin estela de humo en las balas y fuego en ≤ 4 barcos (antes ponía 3; el código y §6 usan 4). **Excepción (D32): el humo y el fuego de vida baja no reducen su tasa ni su vida**, porque son información de daño (AC-104), no decoración. A cambio, en esta calidad el humo de vida baja se limita a ≤ 12 barcos, los más cercanos al centro: 12 × 21 + 4 × 21 llamas = 336 partículas en el pico (medido por dev-render), dentro de las 640 del pool móvil. Con I2, la segunda columna de las 4 cañoneras (`socket_smoke_02`, §6) suma ≤ 4 × 21: 420 en el pico (D48). En móvil las partículas miden pocos px (una bocanada densa de 0,32·h a 2,82 px/m ocupa ≈ 16 px), así que el coste de relleno es bajo.

---

## 1. Fogonazo de cañón

| Campo | Valor |
|---|---|
| Disparador | Evento `volley { shipId, targetId, from, to, duration, hits, cannons }` (`src/game/types.ts:99`; D3). **Banda**: babor si `dot(to − from, (cos ψ, 0, −sin ψ)) > 0` (el +X local del tirador en el mundo), si no estribor. Un fogonazo por cada uno de los `min(cannons, sockets de la banda)` sockets `socket_cannon_<banda>_NN`, con un desfase visual de 45 ms del cañón 01 (popa) a N (proa) |
| Duración | 100 ms |
| Forma | Núcleo: disco aditivo en la boca, de 0,9 a 1,5 m. Penacho: disco a `boca + dir·0.9 m`, de 0,6 a 1,2 m. Chispas: 3 de forma 4 a 9 m/s dentro de un cono de 25° alrededor de `dir`, g = −9,8, vida 0,25 s, 0,18 m |
| Colores | Núcleo `#FFF6C8` α1 → `#FFB347` α0 · penacho `#FF8A2B` α0,9 → `#FF5A1F` α0 · chispas `#FFD27A` → `#FF6A1F` α0 |
| Escala por clase | Balandra 0,8 · Bergantín y Pirata 1,0 · Fragata, Capitán y Cañonera 1,2. La escala va por el tamaño del barco, no por el calibre (D48): la Cañonera (28 m) cae junto al Capitán (30 m), y su daño por bala (20, GDD §9) es menor que el del Pirata (22) y el del Capitán (28), así que un fogonazo mayor que el del jefe daría una pista falsa. **Galeón del tesoro (1.1, P2): 1,2**, desde el 2026-10-18, cuando pasó a responder con 8 cañones por banda (GDD §9). Por tamaño (36 m) va con la Fragata, y no supera al del Capitán, aunque su andanada esperada (115) sea mayor que la del jefe (109): esa diferencia la dice la marca de peligro del panel, no el fogonazo |
| Mínimo en pantalla | Núcleo 10 px |
| Partículas | 5 por cañón (andanada de Fragata = 40 `P_ADD`) |
| Técnica | `P_ADD`, sin luces dinámicas |

## 2. Humo de cañón

| Campo | Valor |
|---|---|
| Disparador | El mismo del §1, en el mismo instante |
| Duración | 1,6 s ±0,3 |
| Forma | 3 discos suaves por cañón. Velocidad 3,5 m/s en `dir` (±25°) + 0,8 m/s hacia arriba + viento `(0.5, 0, −0.5)` m/s; arrastre 2,5 s⁻¹; g = +0,3; tamaño de 0,9 a 3,4 m × escala de clase |
| Colores | `#E9E4DA` α0,75 → `#9A958C` α0 |
| Mínimo en pantalla | 8 px |
| Partículas | 3 por cañón (Fragata = 24) |
| Técnica | `P_ALPHA` |

## 3. Bala con arco

| Campo | Valor |
|---|---|
| Disparador | Una bala por cañón del §1. **Qué balas aciertan**: se eligen `hits` de los `cannons` al azar. Es cosmético; si se siembra con `shipId` + `t`, todos los clientes ven el mismo reparto (D3) |
| Tiempo de vuelo | `T = duration` del evento (= `d/120` s, GDD §7; ≈ 0,5 s a 60 m y 0,67 s a 80 m). La bala k sale en `t + k·45 ms` y llega en `t + T + k·45 ms`. La primera llegada coincide con el tick de daño |
| Trayectoria | `p(s) = lerp(boca, P_imp(ahora), s) + ŷ · 4h·s(1−s)`, con `s = τ/T` y `h = clamp(0.06·d, 1.5, 5)` m. `P_imp` sigue la posición **interpolada actual** del objetivo (la CPU actualiza ≤ 96 balas por frame), así que la bala no se queda atrás de un barco que se mueve |
| Punto de impacto | **Acierto**: punto aleatorio dentro de la elipse del casco del objetivo (0,6·L/2 × 0,6·B/2) a y = 0,6·F. **Fallo**: en el agua, a una distancia del centro ∈ [0,5·`sb_radius` + 2, `sb_radius` + 4] m y un ángulo de ±60° alrededor de la dirección al tirador (cae del lado visible del duelo) |
| Forma | Bala: disco de **tamaño constante en pantalla**, 7 px (escritorio) o 6 px (móvil): núcleo `#2E2E30` (r < 0,35) + aro `#FFE2B0` (0,35–0,5), que se ve sobre agua oscura y sobre arena. Sombra: elipse `#000000` en el agua bajo la bala, de 6 px × (1 − 0,5·y/h), con α = 0,35·(1 − y/8). La sombra es lo que hace legible el arco con la cámara ortográfica |
| Estela de humo | Solo en las balas del jugador o dirigidas a él, solo en escritorio y calidad alta: 1 disco cada 60 ms, de 0,6 a 1,6 m (mínimo 3 px), vida 0,4 s, `#D8D3CA` α0,45 → α0 (≤ 7 vivos por bala) |
| Sobre las islas (1.1; VFX-26) | `P_BALL` y `P_BALL_SHADOW` llevan `depthTest: false`: la bala y su sombra se dibujan encima de cualquier isla, porque los disparos no chocan con nada (GDD §7) y una bala recortada contra el acantilado de I4 (9 m, más alto que el arco de ≤ 5 m) parecería parada por la isla (ART-DIRECTION §8.3). Su `renderOrder` (7 y 6) ya va después de las islas (3), así que no hace falta nada más. Con los barcos sí cambia algo: una bala que pasa por detrás de una vela también se ve. Se acepta: es un disco de 6–7 px y ayuda a seguir la andanada |
| Partículas | 1 `P_BALL` + 1 `P_BALL_SHADOW` por bala (+ ≤ 7 `P_ALPHA` de estela) |
| Al llegar (s = 1) | Acierto → §5. Fallo → §4 |

## 4. Salpicadura (fallo)

| Campo | Valor |
|---|---|
| Disparador | Una bala de fallo llega a `s = 1` |
| Duración | Columna 0,75 s · ondas 0,8 s · espuma 1,2 s |
| Forma | **Columna**: 12 discos suaves a 6–9 m/s hacia arriba (±1,5 m/s en horizontal), g = −18, de 0,6 a 1,2 m. **Ondas**: 2 anillos (forma 1) en `P_WATER`, de 0,8 a 6,0 m y de 0,8 a 8,4 m de diámetro (el 2.º con 120 ms de retraso), con un grosor del 18 % del radio. **Espuma**: 1 disco (forma 5) de 3,2 m |
| Colores | Columna `#F4FBFD` α0,95 → `#BFE3F0` α0 · ondas `#EAF6FA` α0,8 → α0 · espuma `#EAF6FA` α0,5 → α0 |
| Mínimo en pantalla | Diámetro final de la onda: 36 px; partícula de la columna: 4 px |
| Partículas | 15 (12 `P_ALPHA` + 3 `P_WATER`) |
| Legibilidad | AC-75: el fallo se lee como una salpicadura blanca y el impacto como fuego naranja más un número. Se distinguen por la forma, no solo por el color |

## 5. Impacto en madera

| Campo | Valor |
|---|---|
| Disparador | Una bala de acierto llega a `s = 1` |
| Duración | Destello 90 ms · chispas 0,35 s · astillas 0,7 s · humo 1,0 s |
| Forma | **Destello**: 1 disco aditivo de 1,6 m (mínimo 14 px). **Chispas**: 8 de forma 4, de 0,15 m (mínimo 2 px), a 6–10 m/s hacia arriba y afuera, g = −12. **Astillas**: 6 de forma 3, de 0,22 m (mínimo 3 px), girando a 6–12 rad/s, a 4–7 m/s, g = −14. **Humo**: 3 discos de 0,8 a 2,6 m |
| Colores | Destello `#FFE7A8` → `#FF7A1A` α0 · chispas `#FFD27A` → `#FF6A1F` α0 · astillas `#7A4E2A` α1 → α0 · humo `#6B6660` α0,7 → `#4A4642` α0 |
| Destello del casco | Uniform `uHit` del material del barco = 1 al impactar, decae linealmente a 0 en 120 ms; el shader suma `vec3(0.35)·uHit` al color difuso |
| Sacudida | Si el objetivo es el barco propio: ART-DIRECTION §6.3 |
| Partículas | 18 por impacto. A partir del 5.º impacto de una misma andanada: 4 chispas y 3 astillas (tope por andanada de Fragata con 8 impactos: 9·4 + 5·4 = 56 `P_ADD` y 9·4 + 6·4 = 60 `P_ALPHA`) |
| Técnica | `P_ADD` + `P_ALPHA` + uniform por barco |

## 6. Fuego y humo con vida baja

| Campo | Valor |
|---|---|
| Disparador | Vida del barco en el snapshot. **Humo**: se enciende con ≤ 50 % y se apaga con > 53 %. **Fuego**: se enciende con ≤ 25 % y se apaga con > 28 % (histéresis). La reparación lo apaga al cruzar el umbral: las partículas vivas terminan su vida |
| Duración | Continuo mientras se cumpla la condición |
| Humo (≤ 50 %) | En `socket_smoke` (y en `socket_smoke_02` si existe; solo la cañonera, D25: su huella `L·B` es grande para su mástil), 3 bocanadas/s (forma 7) por socket. Velocidad inicial `(0, 0.22·h, 0)` m/s + viento `(0.6, 0, −0.6)` m/s, con flotación `g = +0.035·h` m/s² y `h = sb_mast_height`. En coordenadas de mundo, así que deja un rastro si el barco navega. Vida **3,4 s**: sube `0,22h·3,4 + ½·0,035h·3,4²` ≈ 0,95h sobre el socket. La parte que se ve con ΔE ≥ 15 llega a la punta del mástil más alto, contando la deriva del viento, que la sube ≈ 0,6·3,4·sen 55°·ppm (≈ 10 px a 6,2 px/m): VFX-20 (c) da 1,03–1,06 en los 8 rumbos, medido por QA con el método de D33. **Palanca condicionada** (D34): bajar la vida a 3,1 s solo si, tras D32, VFX-20 (c) da > 1,15 en algún rumbo con ese método Tamaño de 0,07·h a 0,25·h m, × (1 ± 0,15) al azar por bocanada para que la columna no parezca un collar de cuentas. **Claro**: `#B8B3AC` α0,42, **color constante** (c1 = c0; el alfa sigue la curva de la forma 7). Con α0,35 y oscureciéndose a `#8E8984`, una bocanada sola sobre el agua daba ΔE76 14,7 y solo contaban los solapes (Q17; Q10, D20, D22) |
| Humo denso (≤ 25 %) | 6 bocanadas/s (forma 7), con la misma cinemática. Tamaño de 0,10·h a 0,32·h m (× (1 ± 0,15)). **No 0,40·h**: era el remedio de D19 para la forma 0; con la forma 7 basta y más grande tapa el barco (D21). `#A29D97` (L\* 65) α0,8, **color constante**, con la curva de alfa de la forma 7. Con `#8A8580` (L\* 56) → `#5E5A56`, una bocanada sobre el agua daba ΔL\* +12,2 y la Fragata no llegaba a la lectura en grises (Q19; D22). Sobre vela pirata da ΔL\* +40 y sobre vela blanca −22. **Antes** (forma 0, de 1,5 a 0,30·h m, 5/s, α0,75 → α0 lineal) la columna era una hebra fina: el borde suave y la caída lineal dejaban α ≈ 0,15–0,3 en la mayoría de sus píxeles y VFX-20 dio una mediana de +6,3 (Q15). **Antes era `#45413D` y se fundía con las velas negras del pirata y con el agua**: el humo tiene que aclarar lo que cubre (L\* inicial ≥ 55; vela pirata L\* ≈ 15; agua L\* ≈ 38) (Q10) |
| Fuego (≤ 25 %) | En `socket_fire_01` y `_02` (y `_03` con ≤ 12 %). **Cuerpo** en `P_ALPHA` (mezcla normal, D21): 12 llamas/s por socket (**forma 8**, D24) a 1,8 ±0,4 m/s hacia arriba, de **3,0 a 1,2 m** × (L/24) (**mínimo `min(10, 0,22·L·ppm)` px**, D35: el mínimo no puede pasar de ≈ 1/4 de la eslora en pantalla; da 10 px en escritorio para todas las clases y 8 px para la Balandra en 390×844 con N3; el final pasa de 0,9 a 1,2 m en D29 para que el Mercante pase VFX-09b con N1, donde el mínimo en px no infla la llama), vida 0,55 s, `#FF9E2C` α1 → `#D9381A` α0. Cada llama nace en un punto al azar de una **elipse de cubierta de semiejes 0,06·L (eslora) × 0,15·B (manga)** centrada en el socket. Antes nacían a ±0,3 m y las 6–7 llamas vivas se apilaban en un óvalo. Las elipses no se tocan: hay 0,13·L entre `_01` y `_02` y 0,18·L entre `_02` y `_03`. **Núcleo** en `P_ADD`: **forma 8** con la misma subida que el cuerpo (1,8 ±0,4 m/s), 6/s por socket, en el centro del socket, **de 0,45 a 0,6 m × (L/24)** (mínimo `min(5, 0,11·L·ppm)` px, D35), vida 0,4 s, `#FFE08A` α0,6 → α0. Antes ponía «0,5× el tamaño de la llama», que era ambiguo. Se fija la interpretación de dev-render (D31): un núcleo de medio cuerpo al nacer (1,5 m) blanquearía el centro, porque en aditivo satura a un tono ≈ 95° y restaría píxeles de fuego en VFX-09b. **Por qué**: en aditivo puro, la llama satura a blanco-amarillo (tono ≈ 90°) sobre la cubierta clara (`#CA975F`, L\* 66) y a cian sobre el agua, y el naranja se pierde: con la regla de fuego de VFX-09b, las capturas de `tanda-d15-d19` dan 0–3 px de fuego. Historial: de 0,9 a 0,25 m (H-05: llama de ~2 px) → de 2,0 a 0,6 m (D19) → D21. **Por qué la forma 8** (Q20; D24): las cuadras braceadas a 20° del Mercante tapaban la mitad del fuego de `_01` (79 px² con velas, 125 con las velas plegadas y 143 sin prueba de profundidad). El punto de vela que tapa la llama puede estar hasta 5,5 / 0,819 ≈ 6,7 m por delante a lo largo de la vista (pie de la llama en y ≈ 2,7 m, gratil alto del trinquete en 8,2 m), así que se usa el mismo sesgo que el humo (6 m en D24 y 7 m desde D31) |
| Brasas (≤ 25 %) | 2/s por socket de fuego, de 0,12 m (mínimo 2 px), a 3 m/s hacia arriba, vida 1,2 s, `#FFB347` → α0 |
| Casco dañado | Uniform `uDamage = clamp((0.5 − hp)/0.5, 0, 1)` → difuso × (1 − 0,25·uDamage) |
| Topes | Por barco y socket de humo: humo ≤ 11 (denso ≤ 21), cuerpos de llama ≤ 20 (`P_ALPHA`), núcleos ≤ 8 y brasas ≤ 7 (`P_ADD`) vivos. Fuego en ≤ 8 barcos a la vez (los más cercanos al centro de la pantalla); el resto, solo humo. Móvil y calidad baja: fuego en ≤ 4 barcos y humo en ≤ 12, **con las tasas completas** (§0.4, D32) |
| Técnica | `P_ALPHA` (humo y cuerpo de las llamas) + `P_ADD` (núcleo y brasas); la CPU recorre ≤ 41 barcos para acumular los temporizadores |

## 7. Hundimiento

| Campo | Valor |
|---|---|
| Disparador | La entidad pasa a `Hundiéndose` (GDD §12, AC-61) |
| Duración | **3,0 s**; en t = 3,0 s el barco deja de dibujarse (su material vuelve al pool; la geometría por clase se comparte y no se libera) |
| Animación de la raíz (CPU) | Escora `rotation.z = ±22°·easeInOut(t/3)` hacia la banda del último impacto · cabeceo de proa abajo `rotation.x = +14°·easeInOut(t/3)` · `y = −(sb_mast_height + 2)·easeInCubic(t/3)`. El océano opaco oculta lo que queda bajo y = 0 (ASSET-SPEC §2.2) |
| t = 0 | Impacto §5 a 1,5× de tamaño en el centro del casco. La placa se desvanece en 300 ms y el anillo de selección en 300 ms. El fuego sigue encendido |
| 0–3 s | **Ondas de espuma** (`P_WATER`, forma 1) cada 0,4 s, de 0,5·L a 1,2·L de diámetro, vida 1,2 s, `#EAF6FA` α0,7 → 0. **Rocío** (`P_ALPHA`): 2 cada 0,1 s en el contorno del casco, a 3 m/s hacia arriba, de 0,5 a 1,2 m, vida 0,6 s, `#F4FBFD` α0,8 → 0 |
| Cuando un socket de fuego pasa bajo y = 0 | Se apaga ese emisor y salen 4 bocanadas de **vapor**: `#F2F2F0` α0,6, de 1 a 3,5 m, a 2 m/s hacia arriba, vida 1,2 s |
| t = 2,6 s | **Restos**: 6 tablones en `P_WATER` (forma 3 estirada a 1,4 × 0,3 m × L/24) dentro de 0,4·L, que derivan a 0,3 m/s hacia afuera girando a 0,3 rad/s, vida 5 s (se desvanecen el último 1,5 s), `#6B4426` |
| Partículas | ≈ 65 por hundimiento |
| Muerte propia | Además, la secuencia de pantalla de ART-DIRECTION §15 |

## 8. Estela

| Campo | Valor |
|---|---|
| Disparador | Por barco, cuando la velocidad interpolada es > 0,6 m/s. Se emite por **distancia recorrida** (densidad constante): `Δs = max(1.5, 0.06·L)` m |
| Espuma de popa | En `socket_wake`, 1 mancha (forma 5) por `Δs`: elipse de 0,8B × 0,6B (ancho × largo, orientada al rumbo) a 2,2B × 1,6B; vida 2,6 s; α0 = 0,55·f con `f = clamp(v/v_max, 0.3, 1)`; `#F2FAFC` |
| Bigote de proa | En `socket_bow` ± B/2 en lateral, 2 manchas cada 2·`Δs`, con velocidad lateral ±0,15·v m/s perpendicular al rumbo (forman la V); de 0,3B a 0,9B; vida 1,6 s; α 0,45·f |
| Espuma de contacto | `P_CONTACT`: 1 por barco **siempre**, incluso parado. Elipse anular suave de 1,1L × 1,4B orientada al rumbo, α de 0,22 (parado) a 0,35 (a velocidad máxima). Separa el casco oscuro del agua (ART-DIRECTION §4.5) |
| Topes | ≤ 50 manchas vivas por barco. El *ring buffer* recorta la cola de la estela si el pool se llena. Móvil: pool de 384 y vida × 0,7 |
| Técnica | `P_WATER` (CPU: acumular la distancia de ≤ 41 barcos) + `P_CONTACT` |

## 9. Números de daño flotantes

| Campo | Valor |
|---|---|
| Disparador | **Uno por andanada** (GDD §14): cuando llega la primera bala de acierto se muestra `impactos × daño` (lo informa el servidor). Con 0 impactos: "Fallo", solo si el tirador o el objetivo es el jugador. Reparación propia: se suma cada 1 s. Oro: al acreditarse una recompensa o recoger restos |
| Técnica | Capa DOM (ART-DIRECTION §11, z = 15) con un pool de 24 (escritorio) o 16 (móvil) pares `<div><span/></div>`. El `div` exterior se reposiciona en cada frame, por ref, en la proyección de un **punto fijo del mundo** (`socket_label` del objetivo en el instante de aparecer), así que acompaña a la cámara. El `span` interior se anima con la Web Animations API (`el.animate`) solo sobre `transform` y `opacity` (compositor). Sin estado de React |
| Contorno | `text-shadow: -1px 0 #07121B, 1px 0 #07121B, 0 -1px #07121B, 0 1px #07121B, 0 2px 4px rgba(0,0,0,.6)` (contraste frente al contorno ≥ 7,5:1 en todos los tipos; ART-DIRECTION §4.5) |
| Movimiento | 0–90 ms escala 0,8 → 1,15; 90–200 ms → 1,0. Sube 36 px en 900 ms (`cubic-bezier(.22,1,.36,1)`). Opacidad 1 hasta 600 ms → 0 en 900 ms. Jitter horizontal aleatorio de ±10 px al aparecer. Si en el mismo objetivo aparece otro número antes de 250 ms, empieza 18 px más arriba |
| Tope | 24 / 16 simultáneos; si se supera, se recicla el más viejo |

| Tipo | Texto | Color | Fuente (Barlow Semi Condensed) |
|---|---|---|---|
| Daño infligido por ti | `−90` | `#FFD166` | 20 px / 700 |
| Golpe fuerte (≥ 15 % de la vida máxima del objetivo) | `−144` | `#FFD166` | 26 px / 700 + pulso inicial de 1,4 → 1,0 |
| Daño recibido | `−66` | `#FF7A7A` | 22 px / 700 |
| Daño entre terceros | `−44` | `#F5F1E6` α0,75 | 15 px / 600 |
| Fallo | `Fallo` | `#C9D4DB` | 14 px / 600 cursiva |
| Reparación propia | `+32` | `#3DDC97` | 15 px / 600 |
| Oro | `+120 ◉` | `#F2C14E` | 18 px / 700; dura 1 200 ms y sube 48 px |
| Experiencia (1.1; D70) | `+30 XP` | `#B79CFF` (`--ui-xp`; 8,3:1 con el contorno) | 16 px / 700. Sale con el oro de la misma recompensa, 18 px más arriba (la regla de los 250 ms), y solo para quien recibe la XP. Dura 1 200 ms y sube 48 px. Lleva siempre el texto «XP»: el color no basta con daltonismo (ART-DIRECTION §4.5) |

## 10. Marcador de clic de destino

| Campo | Valor |
|---|---|
| Disparador | Clic o toque en el agua, **local e inmediato** (≤ 50 ms, AC-14), antes de la respuesta del servidor. El destino se ajusta en el cliente con la misma función pura de la simulación (límite ±490 m y punto navegable más cercano si cae en una isla; GDD §5, §6) |
| Forma | **Ping**: anillo de 8 a 44 px de diámetro en 350 ms *ease-out*, trazo de 2 px, α 1 → 0. **Marcador persistente**: anillo de 24 px de diámetro con trazo de 2 px y α 0,6 que late (escala 0,92 ↔ 1,08 a 1,2 Hz) + punto central de 5 px. Tamaños en px constantes (el shader usa `uPpm`) |
| Colores | `#E6F7FF` con un contorno de 1 px `#07121B` α0,5 a ambos lados (visible sobre arena y espuma) |
| Destino ajustado (> 1 m del clic) | Una ✕ de 12 px `#FF7A7A` en el punto del clic, que se desvanece en 300 ms, y una línea discontinua de 1 px hasta el marcador |
| Fin | Al llegar (≤ 2 m, GDD §6) el marcador se encoge a 0 en 200 ms. Con `S` (detener) o un clic nuevo se reemplaza al instante |
| Tope | 1 persistente + 1 ping + 1 ✕ (instancias de `RINGS`) |
| P2 | Ruta prevista: línea discontinua `#E6F7FF` α0,25 del barco al destino |

## 11. Anillos: selección, hover, propio y alcance

**Técnica:** `RINGS`, un único `InstancedMesh` de quads horizontales con un shader de anillo. Atributos por instancia: centro, radio (m), trazo (px), color RGBA, número de trazos, fracción llena, velocidad de giro y contorno. El grosor y el contorno se calculan en px con `uPpm`, así que se ven igual en escritorio y en móvil. `depthTest: false` y `renderOrder` entre las islas y los barcos (§0.2).

| Anillo | Disparador | Radio | Trazo | Color | Patrón y animación |
|---|---|---|---|---|---|
| **Objetivo** | Selección local (clic, toque o Tab; AC-26) | `sb_radius` del objetivo × 1,1 | 3 px + contorno de 1 px `#07121B` α0,6 | `#FFD166` | 12 trazos llenos al 70 %, girando a 25°/s. **Fuera de alcance**: llenos al 40 %, sin giro y **α 1** (con α 0,6 el oro se mezclaba con el agua y se veía caqui, `#A9B086` en `desktop-target.png`; D11) |
| Hover (escritorio) | Puntero sobre la caja de selección (`sb_pick`), raycast a 30 Hz | `sb_radius` × 1,05 | 2 px | `#FFFFFF` α0,5 | Continuo |
| **Propio** | Siempre que se está vivo | `sb_radius` × 1,1 | 2 px | `#F2C14E` α0,4 | Continuo (adapta el anillo verde propio de Seafight, ART-DIRECTION R5) |
| **Alcance** | Hay un objetivo seleccionado | Alcance del cañón actual (60/70/80 m, GDD §7), centrado en el barco propio | 1,5 px | **En alcance**: `#3DDC97` α0,45 · **Fuera**: `#F5F1E6` α0,25 | En alcance: trazos de 2 m / huecos de 2 m. Fuera: trazos de 2 m / huecos de 6 m. Se distinguen en grises (AC-74) |

- Al hundirse el objetivo, su anillo se desvanece en 300 ms.
- Con `prefers-reduced-motion`, los anillos no giran.

## 12. Reaparición y protección

| Campo | Valor |
|---|---|
| Disparador | Reaparición (`respawn` aceptado; GDD §12) |
| Emersión | El barco sube de `y = −(F + 1)` a 0 en 600 ms (`easeOutBack`), más 3 ondas en `P_WATER` de 2 m a 2,4·L de diámetro en 1,2 s con 0,2 s de desfase, `#EAF6FA` α0,8 → 0 |
| Protección (15 s o hasta atacar) | El anillo propio se sustituye por 2 anillos `RINGS` `#BDEBFF`: r × 1,1 continuo de 2 px α0,7 + r × 1,22 discontinuo de 2 px α0,5 girando a −30°/s. Lo ven todos los jugadores. Además, el uniform `uShield` añade un **borde luminoso (rim)**, no un velo sobre el difuso, porque el velo dejaba el casco grisáceo (D8): antes de `#include <opaque_fragment>`, `outgoingLight += uShieldColor · 0.6 · uShield · vRimMask · pow(1 − abs(dot(normal, geometryViewDir)), 2)` con `uShield = 0,4 + 0,6·(0,5 + 0,5·sin(2π·2t))`. **Dirección de vista** = `geometryViewDir` de three: `(0, 0, 1)` con cámara ortográfica (`lights_fragment_begin.glsl.js:18`). Con `normalize(vViewPosition)`, el borde cambiaría según la posición en pantalla (D18). **Máscara** `vRimMask`: viene del atributo `_rim_mask` (ASSET-SPEC §6) y vale 1 en el casco y 0 en mástiles, vergas y velas, que con el rim se veían azulados (D18). La placa muestra el escudo + segundos (ART-DIRECTION §11.1) |
| Fin de la protección | Los anillos se encogen y se desvanecen en 300 ms y `uShield` vuelve a 0 |
| Tope | 2 instancias de `RINGS` por barco protegido (con 20 jugadores reapareciendo, 40 de 64) |

## 13. Reparación

| Campo | Valor |
|---|---|
| Disparador | Estado `Reparando` (GDD §8) |
| Forma | 3 cruces/s (forma 6) desde puntos aleatorios de la cubierta, a 1,2 m/s hacia arriba, de 0,6 m (mínimo 6 px), vida 1,0 s, `#3DDC97` α0,9 → α0. Más 2 virutas/s (forma 3), `#C9965E`, de 0,2 m, a 2 m/s hacia arriba, g = −10, vida 0,6 s |
| Bajo fuego (+1,5 %/s) | Tasas × 0,5 |
| Números | "+N" cada 1 s, solo en el barco propio (§9) |
| Técnica | `P_ALPHA` |

## 14. Restos flotantes (P1, GDD §10)

| Campo | Valor |
|---|---|
| Disparador | Aparece la caja `prop_loot` en la posición de un NPC hundido |
| Movimiento | Balanceo `y = 0.15·sin(2πt/2.4)` y giro en Y a 0,4 rad/s (instancia de `prop_loot`) |
| Marca | Anillo `RINGS` de 5 m de diámetro (mínimo 20 px), `#F2C14E` α0,45, latiendo a 1 Hz. Destello `P_ADD` cada 0,6 s sobre la caja: 0,5 m (mínimo 6 px), `#FFF2B3`, vida 0,4 s |
| Últimos 5 s (de 30) | El anillo parpadea a 2 Hz. Se cuenta con `expiresAt` de `WreckView` (hora del servidor, convertida con el desfase de reloj de la interpolación). Hasta que el servidor lo envíe, se cuenta desde que el cliente ve el resto (D4) |
| Recogida | 6 chispas doradas `P_ADD` + número de oro "+30 ◉" (§9) + la caja escala a 0 en 200 ms |

---

## 15. Reglas verificables (QA)

Escena de combate estándar = AC-89 (20 barcos + 20 NPC + islas) con ≥ 6 duelos simultáneos en pantalla. **Se compone en metros con la densidad de N3**: todas las entidades caben en pantalla con 5,04 px/m en 1440×900. Luego se puede renderizar con cualquier nivel. Si se rellenara la pantalla con el ppm de N1, los barcos quedarían un 19 % más juntos en metros, una densidad que el juego no tiene por cambiar el zoom (D31).

| Id | Regla | Medición | Umbral | AC |
|---|---|---|---|---|
| VFX-01 | Draw calls de VFX | `renderer.info.render.calls` con los VFX activos menos con los VFX desactivados, en la escena estándar | ≤ 7 (tope 11) | AC-89 |
| VFX-02 | Sin asignaciones | 60 s de combate: `renderer.info.memory.geometries` y `.textures` constantes; heap atribuible a VFX | Δ = 0 · ≤ 2 MB | AC-91 |
| VFX-03 | Pools acotados | Contador de depuración de instancias vivas por pool | ≤ tamaño del pool (§0.2) | — |
| VFX-04 | Fogonazo visible | Captura de frames a 60 fps | Visible entre 3 y 9 frames | — |
| VFX-05 | Andanada correcta | Fogonazos por andanada y banda | = cañones por banda de la clase (4/6/8; Pirata 4), en la banda que mira al objetivo | — |
| VFX-06 | Sincronía de la bala | Llegada de la primera bala frente a `t + d/120` | ±1 frame | AC-33 |
| VFX-07 | Fallo legible | Captura con el zoom por defecto en 1440×900 y 390×844 | La salpicadura es visible ≥ 300 ms y la onda llega a ≥ 36 px de diámetro | AC-75 |
| VFX-08 | Número de daño legible | Captura + DOM | Aparece ≤ 50 ms tras la llegada; daño propio ≥ 20 px; contraste con el contorno ≥ 4,5:1; desaparece a los 900 ms ±1 frame; ≤ 24 simultáneos | AC-75 |
| VFX-09 | Umbrales de daño | Barco al 60/50/30/25/20 % de vida (y reparado al 54 %) | Humo solo con ≤ 50 % (se apaga con > 53 %); fuego solo con ≤ 25 % (se apaga con > 28 %) | — |
| VFX-09b | **Área y contraste del daño** (H-05; D19 → **D21**; D29) | 1440×900 y **390×844** (AC-104), zoom 1,0× **con N1 y con N3** (tiene que pasar en los cuatro casos), **rumbo 90°** (proa a la derecha), ≥ 3,4 s dentro del estado de daño (régimen estable). El mismo frame con y sin VFX, comparado en la captura de pantalla (sRGB; Lab D65). «Sin VFX» oculta `P_ADD`, `P_ALPHA` y `P_WATER`; `P_CONTACT` y `RINGS` siguen visibles. Media de 3 capturas separadas 0,5 s. **La pausa de captura detiene también el reloj de VFX**: si solo se congela la emisión, al reanudar las partículas envejecen de golpe lo que duró la pausa y la columna queda con un hueco (D22: el Mercante caía de 0,31 a ~0,25·A a lo largo de 12 capturas). ROI = caja proyectada del casco ampliada hacia arriba `sb_mast_height·cos 55°·ppm + 20 px`. `A_casco = L·B·ppm²·sin 55°`, con el ppm de la captura (con 5,04: Balandra ≈ 1 465 px², Mercante ≈ 3 480, Fragata ≈ 6 080; con N1, 6,20, × 1,51). **Píxel cambiado**: ΔE76 ≥ 15. **Píxel de fuego** (en la captura con VFX): tono `h_ab = atan2(b*, a*)` de CIELab entre 20° y 80°, C\* ≥ 45, C\* ≥ C\*sin + 10 y ΔE76 ≥ 15. **Máscara del barco**: píxeles que cambian (ΔE76 ≥ 3) al ocultar el barco en el mismo frame sin VFX | **≤ 50 %**: cambiados ≥ 0,07·A_casco. **≤ 25 %**: cambiados ≥ 0,25·A_casco; fuego ≥ 0,03·A_casco y ≥ 60 px² en escritorio (**≥ 25 px² CSS en 390×844**, el área de una llama mínima de 10 px entera: allí `A_casco` es ≈ 1/5 del de escritorio y 60 px² serían ≈ 8 % del casco; D32); píxeles con \|ΔL\*\| ≥ 15 ≥ 0,04·A_casco (lectura en grises). **Tope** con ≤ 25 %: como mucho el 20 % de la máscara del barco cambiada (el barco no se tapa). Previsión del modelo D21 (Balandra / Mercante / Fragata): 0,12 / 0,09 / 0,15·A con ≤ 50 %; 0,55 / 0,32 / 0,41·A, fuego 0,075 / 0,044 / 0,049·A, grises 0,19 / 0,07 / 0,06·A y barco tapado 16 / 12 / 8 % con ≤ 25 %. Si el render queda por debajo, primero se busca la causa (oclusión por velas a más de 6 m, tamaño o α distintos del spec) y no se sube el tamaño a ciegas | H-05 |
| VFX-10 | Hundimiento | Captura secuencial | Dura 3,0 s ±1 frame; en t = 2,9 s no queda geometría del barco sobre y = 0; en t = 3,0 s no se dibuja | AC-61 |
| VFX-11 | Estela | Barco a > 0,6 m/s frente a parado | Hay espuma de popa y bigote al navegar; parado solo queda la espuma de contacto | — |
| VFX-12 | Marcador de clic | Marca de tiempo del evento frente a la del marcador (e2e) | ≤ 50 ms; persiste hasta llegar a ≤ 2 m; `S` lo quita | AC-14, AC-19 |
| VFX-13 | Anillo de objetivo visible | Captura con el objetivo sobre agua y junto a una isla | Hay píxeles del anillo con contraste ≥ 3:1 frente al fondo local en los dos casos | AC-74 |
| VFX-14 | Alcance distinguible | Captura en escala de grises en alcance y fuera de alcance | Patrón de trazos distinto (2/2 m frente a 2/6 m) | AC-74 |
| VFX-15 | Movimiento reducido | Emular `prefers-reduced-motion: reduce` | Sin sacudida ni anillos girando | — |
| VFX-16 | Sin React | Profiler durante un combate sin cambios de HUD | 0 commits atribuibles a VFX | AC-85 |
| VFX-17 | Coste | Traza de Performance en el portátil de referencia: escena estándar con VFX frente a sin VFX | p95 del frame +≤ 2 ms | AC-90 |
| VFX-18 | Protección | Captura tras reaparecer | Anillos `#BDEBFF` y escudo durante 15 s o hasta atacar | AC-64 |
| VFX-19 | Restos (P1) | Captura | Anillo dorado visible; parpadea los últimos 5 s; desaparece a los 30 s | AC-59 |
| VFX-20 | **Humo con vida baja legible** (D20) | Pirata al 20 % de vida, 1440×900, zoom 1,0×, ≥ 3,4 s en el estado. El mismo frame con el humo y el fuego de vida baja encendidos y apagados (el resto de VFX igual), **los dos leídos de la captura de pantalla** (sRGB). Máscara del humo: píxeles con ΔE76 ≥ 3 cuyo croma no sube (C\*con ≤ C\*sin + 5; así se excluyen llamas y brasas). Rumbo elegido para que ≥ 150 px de la máscara caigan sobre vela (L\*sin ≤ 25); se anota en el reporte. Se mide el núcleo con p75: el borde suave del disco es intencionado y no cuenta | (a) p75 de ΔE76 en la máscara ≥ 20 (agua y vela); (b) sobre vela, p75 de ΔL\* ≥ +20; (c) la columna llega a la punta del mástil más alto: **en cada uno de los 8 rumbos, cociente entre 0,85 y 1,15** (D33). **Método** (D32): en el mismo par, máscara con ΔE76 ≥ 15 cuyo croma no sube. Banda de la columna: x entre `x_socket − 0,3·h·ppm` y `x_socket + 0,3·h·ppm + 0,6·3,4·ppm` (deriva del viento a la derecha). Cima `y_c` = la fila más alta con ≥ 3 px de máscara en la banda, **media de 12 capturas separadas 0,5 s** (la pausa detiene el reloj de VFX). Esos 6 s cubren un periodo completo de balanceo (5,7 s). Con 3 capturas la media bailaba ±0,1; con 12, dos corridas difieren ≤ 0,022 (dev-render; D34). Cociente = `(y_s − y_c) / D`. `y_s` = proyección de `socket_smoke` con la pose **sin balanceo**. **Denominador de diseño** `D = ((h_tope − y_socket)·cos 55° + 0,6·vida·sen 55°)·ppm`: lo que mediría en pantalla una columna que sube exactamente hasta la punta del mástil más alto, deriva del viento incluida. No depende del rumbo, del balanceo ni de la caída del mástil (D33). Con el denominador medido de D32 (`y_s − y_m`), la punta del mástil se movía ±5 px por el balanceo con un denominador de 50–58 px, y la caída de 8° la llevaba a popa según el rumbo: daba de 1,06 a 1,53 sin que la columna cambiara. La subida que añade el viento está en el numerador y en el denominador, así que se compensa. El cociente no depende del nivel de cañón. Medido por QA sobre b5dc2c1 con vida de 3,4 s: 1,03–1,06 en los 8 rumbos ✓ | — |
| VFX-21 | Humo de andanada visible | Captura 300 ms después del fogonazo | Hay humo junto a cada boca, ≥ 8 px de diámetro y L\* ≥ 70 | — |
| VFX-22 | Alfa del framebuffer (§0.2; D20) | Escena estándar con todos los pools activos: `gl.readPixels` del canvas completo | 0 px con α < 255 | — |
| VFX-23 | Sesgo del humo y de las llamas sobre barcos ajenos (§0.3; D22, D24) | 8 frames congelados de la escena estándar con zoom 1,0× y 1,5×. Se comparan con `uFxBias` = 7 m y = 0, y cada píxel cambiado se atribuye por id al emisor o a otro barco. Entre muestras, la pausa detiene también el reloj de VFX, igual que en VFX-09b | ≤ 15 % de los píxeles cambiados caen sobre otro barco. Medido con D22 y la pausa arreglada: 9,5 %. El 10,5 % de D20/D21 tenía el sesgo de la pausa, que dejaba menos humo en las muestras 2.ª a 4.ª | — |
| VFX-24 | **Ascenso de rango** (1.1; D70; §16; AC-159) | e2e con 2 contextos en la escena sintética, en 1440×900 y 390×844 con N3 a 1,0×: A cambia de rango (XP preparada) con su barco en el área de interés de B; otra corrida en la que A sube de nivel sin cambiar de rango; otra en la que A cambia de rango fuera del área de B y luego entra; contador de instancias de VFX-03; *profiler* de AD-20; cajas y `visibility` de las placas por ref; y una corrida con `prefers-reduced-motion: reduce` | En A y en B, empieza en el frame del evento (±1) y dura 1,6 s ±1 frame; ≤ 32 instancias de `P_ADD` y 2 de `RINGS` por barco; el anillo llega a 2,0·`sb_radius` con un trazo ≥ 1,5 px; **0 nodos DOM nuevos** y las placas de todos los barcos conservan su caja (±1 px) y su `visibility` durante el efecto (no las tapa: todo va en el canvas, debajo de la capa de placas); 0 commits de React. Sin cambio de rango: 0 instancias nuevas en los 2 contextos. **Entrada con otra insignia** (AC-159 c): B ve a A, A sale de su área, cambia de rango fuera y vuelve a entrar; en B, 0 instancias nuevas y 0 líneas en el feed, y la placa ya muestra la insignia nueva. Con *reduced motion*, 0 chispas | AC-159 |
| VFX-25 | **Experiencia ganada legible** (1.1; D70; §9; AC-152) | Captura y DOM al hundir un pirata con la XP acreditada, en 1440×900 y 390×844 | El «+30 XP» flotante aparece ≤ 50 ms tras la acreditación, 18 px por encima del oro de la misma recompensa, solo en el cliente que la recibe; el texto contiene «XP»; contraste con el contorno ≥ 4,5:1 (8,3:1 calculado) | AC-152 |
| VFX-26 | **Las balas no se recortan contra las islas** (1.1; §3; GDD §7) | Test unitario sobre los materiales de los pools; y captura de evidencia con 2 barcos que se disparan a 80 m por encima del acantilado de I4 | `P_BALL` y `P_BALL_SHADOW` con `depthTest: false`; en la captura, cada bala en vuelo sobre la isla se ve entera (su disco de 6–7 px con el aro `#FFE2B0`) | — |

---

## 16. Ascenso de rango (1.1; D70)
Celebra el cambio de insignia en el barco, para que lo vean todos los que están cerca (GDD §14, AC-159), sin tapar el combate ni las placas. **Lámina** (AC-192): `docs/game/art/D70-ascenso.png`, con el efecto modelado sobre capturas reales del candidato `4a125e0` (tu Balandra al ascender, en 1440×900 y 390×844, y otro jugador a 35 m), la línea «X asciende a Y» en el registro y en el aviso de móvil, y la variante de «reducir movimiento». Fuente: `scripts/ux/laminas/lamina_ascenso.py`. **Solo al cambiar de rango** (Grumete → Marinero → Contramaestre → Teniente → Almirante: 4 veces en toda la progresión). Una subida de nivel sin cambio de rango no tiene efecto en el mundo: la celebra el aviso del HUD del propio jugador (ART-DIRECTION §12.9). El aviso, la barra de XP y la línea del feed están en ART-DIRECTION §12.9; la insignia, en §11.5.

| Campo | Valor |
|---|---|
| Disparador | **Solo el evento de ascenso** de GDD §13, «Piezas de red de la 1.1»: `{ type: 'rankUp'; shipId: string; rank: 2 \| 3 \| 4 \| 5 }`, un `GameEvent` más de la lista `e` del frame (`src/game/types.ts:98-105` y `:165`). `rank` es la insignia nueva en el orden de §11.5 de ART-DIRECTION (2 Marinero, 3 Contramaestre, 4 Teniente, 5 Almirante; nunca 1) y la que pone la placa. No trae posición: el efecto sale de la del barco `shipId` en ese frame. Llega en el frame del tick en que el jugador cambia de insignia, al propio y a cada cliente que tiene ese barco en su área de interés (también por la vista libre), con la regla de visibilidad de los barcos: centro a ≤ 300 m (`INTEREST_RADIUS`, `server/game-server.ts:312`), y no los 300 + 60 m de los demás eventos; a 299, 301 y 359 m llegan 1, 0 y 0 eventos (AC-159 a). Como mucho 1 por jugador y tick: un hundimiento que cruza 2 insignias da 1 evento y 1 efecto, con la final (AC-159 d). **El cliente nunca deduce un ascenso de un cambio de nivel o de insignia**: un barco que entra en el área de interés con otra insignia que la última vista solo cambia su placa, con 0 efectos y 0 líneas en el feed (AC-159 c); una subida de nivel sin cambio de insignia no trae evento (AC-159 b); y un frame completo no lleva eventos (`server/game-server.ts:372`), así que un ascenso que coincide con uno solo cambia la placa, igual que el caso c |
| Duración | 1,8 s: los anillos acaban a 1,1 s (el 2.º sale a 0,2 y dura 0,9) y las chispas a 1,8 (la última sale a 0,6 y vive hasta 1,2). Antes decía 1,6 s, que no cuadraba con la vida de las chispas (D84) |
| Anillos (`RINGS`) | 2 anillos `#FFD166` con contorno de 1 px `#07121B` α0,6: el radio pasa de 0,6·`sb_radius` a 2,0·`sb_radius` en 900 ms (`ease-out`), el trazo de 4 a 1,5 px y la α de 1 a 0 en los últimos 300 ms. El 2.º sale 200 ms después. Continuos y sin giro, para no confundirse con el anillo de objetivo (§11), que es discontinuo y gira |
| Chispas (`P_ADD`) | **32 en 600 ms desde el borde del primer anillo** (D84): cada una nace en el radio que tiene el anillo en ese instante, a un rumbo al azar y a 0,2 m, con velocidad hacia arriba de 4–7 m/s y hacia fuera de 1–2 m/s, arrastre 1,5 s⁻¹ y g = −2 (saltan y caen). Vida 0,8–1,2 s, tamaño 0,8 → 0,3 m (mínimo 3 px), `#FFE9A8` → `#F2C14E` y α 1 → 0. Forma 4 (estela de chispa) con estiramiento 1,5. Antes salían de la cubierta: en el modelo (lámina D70) subían unos 40 px y se perdían contra las velas, que a 55° ocupan ese mismo trozo de pantalla |
| Placas | **No hay nada en DOM**: la insignia que subía en la fase 1 tapaba placas y se quita. Anillos y chispas van en el canvas, que está debajo de la capa de placas (z 10, ART-DIRECTION §12.6), así que no pueden taparlas. La insignia de la placa cambia en el frame en que empieza el efecto |
| Con `prefers-reduced-motion: reduce` | Sin chispas: los anillos aparecen ya en su radio final y se desvanecen en 600 ms |
| Coste | ≤ 32 instancias de `P_ADD` (de 384 / 192) y 2 de `RINGS` (de 64) por barco; 0 draw calls nuevos (§0.2) y 0 commits de React. Los ascensos son raros: con 3 a la vez, 96 chispas y 6 anillos |
| Tamaño en pantalla | El anillo final de una Balandra (`sb_radius` 9,0 m) mide 18 m de radio: con N3, 41 px en 390×844 y 91 px en 1440×900. El de un Navío (22 m), 44 m: 101 y 222 px |

---

## 17. Pertrechos (1.4; ART-DIRECTION «Pertrechos (1.4)», D130 a D135 y D140)

Los efectos del barco potenciado y de las andanadas especiales (GDD §7b, «Qué debe comunicar», puntos 1 a 3 y 7; BACKLOG E21, AC-277, AC-278, AC-279 y AC-281). **Láminas** (AC-192): `docs/game/art/D130-barco-potenciado-1440x900.png`, `D130-barco-potenciado-390x844.png` y `D130-barco-potenciado-estados.png` (el barco) y `D135-andanadas-especiales.png` (las andanadas), con los efectos modelados en 2D sobre capturas reales de `npm run qa:capture` por `scripts/ux/pertrechos/mundo.py`, que usa estas cifras. **Todo va en los pools de §0.2: 0 llamadas de dibujo nuevas.**

### 17.0 Qué lee el cliente y cuándo
| Pieza | Regla |
|---|---|
| Poder activo | `pw.w` y `pw.p` del barco (GDD §7b, «Red»): el instante en que acaba cada uno, en el reloj del servidor. Activo mientras `serverTime < fin`. Lo ven todos los clientes que tienen el barco en su área de interés, desde el primer frame que trae `pw` (AC-277 c) |
| Entrada y salida | Entra en 200 ms (`ease-out`) y sale en 300 ms. El final lo pone el reloj del cliente (`pw` no viaja al acabar solo, como `uf`). Al hundirse, `pw` llega con el instante del hundimiento y sale en los mismos 300 ms en que se desvanece la placa (§7) |
| **Últimos 3 s** (D133) | Mientras `fin − serverTime ≤ 3`, cada pieza del barco se multiplica por `m(t) = 1` si `fract(2·(fin − serverTime)) ≥ 0,5` y por **0,25** si no: una onda cuadrada de 2 Hz con la fase atada al final, así que todos los clientes parpadean a la vez. Con `prefers-reduced-motion: reduce`, `m = 0,5` fijo durante esos 3 s |
| Andanada especial | El evento `volley` con `am` (`'c'` calibrada, `'l'` ligera; sin campo, rasa) y `pf` (con Pólvora). El tirador, el blanco y un tercero dibujan lo mismo (AC-278) |

### 17.1 Viento a favor
| Pieza | Valor |
|---|---|
| **Velas turquesa** (D130; shader del barco, 0 llamadas) | Uniforms por barco `uWind` (0..1, ya multiplicado por la entrada, la salida y `m`) y `uWindTint` = `lin(#3FE0D0) / Y` = **(0,0844; 1,2651; 1,0705)**. En el mismo `onBeforeCompile` que el borde de protección (`src/client/models/ship-geometry.ts:1045-1071` en `020e0d4`), justo después de `#include <color_fragment>` y **antes** de la línea del daño y del golpe (`:1058`), para que el destello del golpe no cambie la máscara: `float sbLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)); float sbSat = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) - min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b); float sbSail = (1.0 - vRimMask) * smoothstep(0.25, 0.40, sbLum) * (1.0 - smoothstep(0.25, 0.40, sbSat)); diffuseColor.rgb = mix(diffuseColor.rgb, sbLum * uWindTint, 0.70 * uWind * sbSail);`. **Qué tiñe:** lo que no es casco (`_rim_mask` = 0), claro (luminancia lineal ≥ 0,25) y poco saturado (≤ 0,25 en lineal): la lona. **Qué no:** el casco, las franjas y la regala (`_rim_mask` = 1), la cubierta, los palos y los cañones (oscuros o saturados), el gallardete y la bandera dorados `#F2C14E` (saturación 0,81), los faroles (0,61) y los rojos y azules de las banderas de familia. **Límite aceptado:** el blanco de la Union Jack y de la cruz de Borgoña también se tiñe, porque el shader no lo distingue de la lona sin un dato nuevo en el GLB; la bandera mide ≤ 1,5 m y la familia se lee en el casco, que no cambia (VFX-27; ART-DIRECTION O-168). Vale igual en el procedural y en el GLB, porque los 2 llevan `_RIM_MASK` (AS-V09) y el color sale de `diffuseColor` tras el mapa. **Conserva la luminancia**: la vela media `#E0D9C9` pasa a `#8DEAD9`, L\* 86,8 → 86,8 (AD-10 sin cambios) |
| **Halo** (D131; `P_CONTACT`, 1 instancia más) | Anillo en el agua con el centro, el rumbo y el plano del barco. Semiejes `a = L/2 + margen` (eslora) y `b = B/2 + margen` (manga); `ρ = √((lz/a)² + (lx/b)²)`; `α(ρ) = α0 · exp(−1,4 · ((ρ − 1) / w)²)` con `w = max(1,6 m, 4 px / ppm) / b`, más un velo de `0,22 · α0` dentro (`ρ < 1`, que el casco tapa casi entero). **α0 = 0,75 · m**, color `#3FE0D0`, margen **2,0 m** (con los 2 poderes, **4,4 m y sin velo**; §17.3). Se dibuja con la espuma de contacto (`renderOrder` 2: encima del agua y de la estela, debajo de islas, anillos y barcos). Atributos de instancia nuevos de `P_CONTACT`: `aCenterHeading` (x, z, ψ), `aAxes` (a, b, w, velo) y `aColor` (RGBA lineal). La espuma blanca de siempre sigue debajo (§8) |
| **Ráfagas** (D132; `P_WATER`, forma 4 estirada) | Con el mismo acumulador de distancia que la estela (§8): 1 por `Δs = max(1,5; 0,06·L)` m, alternando banda. Nacen a `lx = ±(B/2 + 4,0 + U(0; 2,5))` m (por fuera del halo) y `lz = U(−L/2; L/2)`, alineadas con el rumbo, quietas en el mundo (el barco las deja atrás). Largo `max(0,40·L; 24 px / ppm)`, ancho `max(0,6 m; 2 px / ppm)`, con α de 1 en la cabeza (proa) a 0,25 en la cola. Vida **1,0 s** (0,7 en móvil y calidad baja). `#DFFFFA` α `0,9·m` → `#3FE0D0` α 0. Parado (≤ 0,6 m/s) no hay ráfagas: el Viento se lee por las velas, el halo y la placa |
| **Estela teñida** | Mientras dura el Viento, la espuma de popa y el bigote de proa de §8 salen en **`#90ECE4`** (`#F2FAFC` mezclado al 55 % con `#3FE0D0`) en lugar de `#F2FAFC`, con el mismo α. 0 partículas más |
| Topes | Ráfagas ≤ 10 vivas por barco (a 18,75 m/s, la Goleta con el Viento: 18,75 / 1,5 × 1,0 ≈ 13 emitidas por segundo, de 1 s de vida, recortadas a 10 por el *ring buffer* del barco) |

### 17.2 Pólvora fina
| Pieza | Valor |
|---|---|
| **Halo ascua** (D131) | El de §17.1 en **`#FF8A3D`**, margen 2,0 m (con los 2, **1,6 m**, por dentro) |
| **Brasas** (D132; `P_ADD`, forma 4, estiramiento 1,5) | **10/s por barco** (5/s en móvil y calidad baja), cada una de un `socket_cannon_*` al azar de las 2 bandas. Velocidad inicial: 1,0 m/s hacia fuera (el +Z del socket, AS-V07) + 3,2 m/s hacia arriba (± 0,4); g = −2,5; arrastre 0,5; vida **0,9 s**; de 0,45 a 0,2 m (mínimo **4 px**); `#FFC47A` α `0,85·m` → `#FF8A3D` α 0. ≤ 10 vivas por barco (5 en móvil) |
| Sin tinte en el barco | La Pólvora no cambia ningún color del barco: el «otro color» que pidió Jonattan es del poder de velocidad (Q45), y un tinte cálido en las velas las acercaría a las crema del mercante |

### 17.3 Los 2 a la vez, los últimos 3 s y el final
- **Los 2:** velas turquesa, ráfagas, brasas y **2 halos concéntricos**: el de la Pólvora por dentro (margen 1,6 m, con velo) y el del Viento por fuera (4,4 m, sin velo), pintado antes. A 1,0× en 390×844 (2,82 px/m), en el Bergantín, los 2 picos quedan a 11,8 y 16,9 px del centro en vertical.
- **Últimos 3 s:** `m(t)` multiplica `uWind`, el α0 de cada halo y el α de las ráfagas y brasas que nacen. La placa parpadea con su CSS (ART-DIRECTION, D134).
- **Final:** `uWind` y α0 bajan a 0 en 300 ms; las partículas vivas terminan su vida.

### 17.4 Andanada con Pólvora (`pf: true`; D135)
| Pieza | Valor |
|---|---|
| Fogonazo (§1) | **× 1,35** en tamaño (núcleo de 1,2 a 2,0 m, mínimo 14 px), núcleo `#FFFFFF` α1 → `#FFD27A` α0 y penacho `#FF6A1F` α0,9 → `#D9381A` α0; **6 chispas** por cañón en lugar de 3 |
| Bala (§3): «bala roja» | Núcleo **`#FF6A1F`** (en lugar de `#2E2E30`), aro **`#FFD27A`** y un brillo de 1,9 × el tamaño de la bala, `#FF8A3D` α 0,45, en la misma instancia de `P_BALL` (el quad crece a 1,9 ×; atributos `aCore`, `aRim` y `aGlow`) |
| Brasas tras la bala | `P_ADD`, 1 cada 50 ms por bala, vida 0,25 s, 0,4 m (mínimo 3 px), `#FF8A3D` α 0,8 → 0. ≤ 5 vivas por bala |
| Impacto (§5) | Destello × 1,3 |
| Número (§9) | El icono de la Pólvora (barril, ART-DIRECTION D144) en `#FF8A3D`, a 0,8 × el cuerpo del número y 2 px antes de él, en los 3 tipos de daño (tuyo, recibido y entre terceros) y en el golpe fuerte. Va en el `span` del pool, oculto si no hay `pf` |

### 17.5 Munición especial (`am`; D135)
| Munición | Bala | Estela | Arco |
|---|---|---|---|
| Rasa | La de §3 | La de §3 (solo la tuya o contra ti, en escritorio) | §3 |
| **Calibrada** (`'c'`) | Aro **`#E6F6FF`** | **Trazadora**: `P_ADD`, forma 4 estirada en la dirección del vuelo, 1 cada 25 ms por bala, vida 0,15 s, 2,2 px de ancho (fijo en pantalla), `#E6F6FF` α 1 → 0. Se lee como una raya blanca, también en grises. ≤ 6 vivas por bala | §3 |
| **Ligera** (`'l'`) | **5 px** (escritorio y móvil) con aro **`#F7C2EF`** | `P_ALPHA`, forma 0, 1 cada 60 ms por bala, vida 0,5 s, de 0,5 a 1,2 m (mínimo 4 px), **`#F07FE0`** α 0,7 → 0: una estela punteada. ≤ 9 vivas por bala | **Más alto**: `h = clamp(0,08·d; 2; 7)` m. Vuela hasta 0,79 s (95 m / 120) |
| Con Pólvora | La bala roja de §17.4, del tamaño de su munición | La de su munición. Con la calibrada, sin las brasas tras la bala (manda la trazadora) | El de su munición |

**Presupuesto de las estelas:** todas las balas de las andanadas en que el tirador o el blanco es el barco propio; de las demás, solo las 4 balas centrales de la banda (2 en móvil y calidad baja). La estela de humo de §3 no se suma a una estela especial.

### 17.6 El círculo de alcance con la Bala ligera (D140)
Con la ligera cargada y un objetivo seleccionado, el anillo de alcance de §11 pasa al **alcance efectivo** (75 / 85 / 95 m), con los patrones de siempre (en alcance, verde 2 m / 2 m; fuera, hueso 2 / 6), y un **anillo fantasma** marca el alcance del cañón sin munición especial (60 / 70 / 80 m): **1 px continuo, `#F5F1E6` α 0,30**, 1 instancia más de `RINGS`. Con la rasa o la calibrada, solo el de siempre. El hueco entre los 2 anillos es lo que «se nota más largo» (GDD §7b, punto 7).

### 17.7 Lo que no lleva
Ni luces dinámicas, ni pases extra (contornos de casco), ni texturas, ni un tinte del casco (D130). La protección (§12) puede coincidir con el Viento: su borde va en el casco y el tinte en las velas, así que no se mezclan.

### 17.8 Coste y topes (AC-281 a)
| Recurso | Antes | Con los pertrechos | Peor caso de AC-281 (20 jugadores con los 2 poderes, disparando munición especial) |
|---|---|---|---|
| Llamadas de dibujo | 7 (§0.2) | **7** | 7 (VFX-01 sigue en ≤ 7) |
| `P_CONTACT` | 64 instancias, ≤ 41 vivas | **96**, ≤ 81 vivas (41 espumas + 2 halos × 20) | 81 de 96 |
| `P_ADD` | 384 / 192 | **512 / 256** | Brasas 20 × 10 = 200 (móvil 100) + andanadas: con las 20 a la vez, 20 × 4 balas × 6 = 480, que el *ring buffer* recicla; con el ritmo real (recarga de 3 s, vuelo ≤ 0,79 s) hay ≈ 5 andanadas en el aire: ≈ 120 |
| `P_WATER` | 768 / 384 | Igual | Ráfagas 20 × 10 = 200 (móvil 20 × 7 = 140) |
| `P_ALPHA` | 1 280 / 640 | Igual | Estela de la ligera: ≈ 5 andanadas × 4 balas × 9 = 180 |
| Triángulos | — | + 64 (`P_CONTACT`) + 256 (`P_ADD`) = **+ 320** | Dentro de los 250 000 de AC-197 |
| CPU por frame | — | + ≤ 40 instancias de halo y + 20 uniforms `uWind` | — |
| React | — | 0 commits (todo por ref; el HUD, ART-DIRECTION D137) | — |

### 17.9 Reglas verificables (QA)
| Id | Regla | Medición | Umbral | AC |
|---|---|---|---|---|
| VFX-27 | **Velas turquesa sin tocar el casco** (D130) | Captura de un barco del jugador de cada familia (y sin familia) con y sin el Viento, a 1,0× y rumbo 90°, quieto. Máscara del casco = píxeles del barco con `_rim_mask` = 1 (pase de depuración) | En el casco, ΔE76 medio ≤ 2 entre las 2 capturas; en la lona, ΔE76 medio ≥ 20 y ΔL\* medio ≤ 3 (AD-10 se mantiene: L\* medio de la lona ≥ 80 con el Viento) | AC-277 |
| VFX-28 | **El efecto se ve a 1,0×** | Mismo frame con y sin el poder, en 1440×900 y 390×844, con el barco en la caja del casco ampliada 6 m (sin la estela): píxeles CSS con ΔE76 ≥ 15 y con \|ΔL\*\| ≥ 10 | Viento, Pólvora y los 2: ≥ 600 px CSS con ΔE76 ≥ 15 y ≥ 250 con \|ΔL\*\| ≥ 10 en escritorio; ≥ 150 y ≥ 60 en 390×844. El modelo de la lámina da, en escritorio, de 1 462 a 4 275 y de 810 a 2 434 (`scripts/ux/pertrechos/medidas-a.json`) | AC-277 |
| VFX-29 | **Últimos 3 s** | 2 capturas a 250 ms en los últimos 3 s, y una antes | Entre las 2 de los últimos 3 s, el halo cambia su α de pico en un factor 4 (± 15 %); antes, no cambia. Los 3 clientes de AC-277 (c) están en la misma fase (± 1 frame). Con *reduced motion*, α fijo a la mitad | AC-277 c |
| VFX-30 | **Andanadas distinguibles** | Captura a t = 0,30 s de los 4 tipos, en color y en grises, en el tirador, el blanco y un tercero (e2e con 3 contextos) | Calibrada: una línea continua de ≥ 18 px por bala con trazas, L\* ≥ 85. Ligera: ≥ 3 manchas separadas por bala con trazas y bala de 5 px. Pólvora: núcleo de la bala con tono h_ab entre 30° y 70° y C\* ≥ 50, y fogonazo ≥ 1,3 × el de la rasa. Los 3 clientes, los mismos tipos | AC-278 |
| VFX-31 | **Número con Pólvora** | DOM del número de una andanada con `pf` y otra sin | Con `pf`, un `svg` del barril delante del número en los 3 tipos; sin `pf`, oculto | AC-278 |
| VFX-32 | **Círculo con la ligera** | e2e de AC-279 + captura | Anillo de alcance de 95 m (radio en el mundo) y anillo fantasma de 80 m, 1 px, α 0,30; con la rasa, solo el de 80 m | AC-279 |
| VFX-33 | **Coste** | `npm run test:perf` con el peor caso de §17.8 | Llamadas de dibujo de VFX ≤ 7 (VFX-01); `P_CONTACT` ≤ 96 vivas; triángulos dentro de AC-197; 0 asignaciones (VFX-02) con poderes que empiezan y acaban | AC-281 |
