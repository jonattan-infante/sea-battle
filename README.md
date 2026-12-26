# Sea Battle

Batallas navales multijugador en el navegador, inspiradas en Seafight: navega con un clic, hunde piratas y mercantes con ataques persistentes y mejora tu barco con el botín.

**[Juega en seabattle.jonattan.dev](https://seabattle.jonattan.dev)**, en el navegador y sin instalar nada. Para entrar hace falta crear una cuenta.

![El puerto de Sea Battle 1.2, con la ciudad, el fuerte y el faro, y una Balandra atracada en un amarre](docs/img/sea-battle-1-2-puerto.webp)

## Para jugar

### Cómo se juega

- **Navegar:** haz clic (o toca) en el agua. Tu barco va solo hasta allí y esquiva las islas. `S` lo detiene.
- **Atacar:** selecciona un barco con un clic (o con `Tab`) y pulsa `Espacio` o **Atacar**. Tus cañones disparan solos mientras esté a tiro.
- **Reparar:** `R` o **Reparar**. El barco se para y recupera vida, gratis.
- **Pertrechos:** `1` y `2` activan un poder durante 15 s (más velocidad o más daño), y `3` y `4` cargan munición especial (más aciertos o más alcance). En el móvil, con sus 3 botones. Son opcionales y se compran con oro del juego.
- **Puerto:** dentro de la zona segura, y sin estar bajo fuego, `P` o **Puerto** abre el astillero, donde gastas el oro del botín en barcos, mejoras, familias y pertrechos.
- **Cámara:** sigue a tu barco. En **Opciones** puedes elegir la cámara **Libre**, y con **Centrar** (`C`) vuelves al barco. La rueda del ratón o el pellizco acercan y alejan la vista.
- **Sonido:** se activa, se calla y se ajusta en **Opciones**.
- **Niveles:** hundir barcos da experiencia. Hay 20 niveles y 5 insignias, y `N` te enseña lo que te falta.

Todo lo demás está en la [guía del jugador](docs/GUIA-DEL-JUGADOR.md).

### Qué hay nuevo y qué viene

- **Versión actual: 1.5.0.** El juego suena, y se ajusta en Opciones; una pantalla enseña los 20 niveles y lo que te falta para el siguiente; y la portada enseña el mapa y los barcos de ahora. La 1.4 trajo los pertrechos: 2 poderes de 15 s y 2 municiones especiales que se compran en el puerto. El detalle de cada versión está en el [CHANGELOG](CHANGELOG.md).
- **Lo que ya hay en el mar:** 5 barcos, de la Balandra al Navío de línea, cada uno con sus mejoras; 2 familias que cambian el aspecto de tu flota, la británica y la española; 8 islas, 4 calas piratas y un paso entre escollos; y mercantes, piratas, cañoneras y el Capitán pirata.
- **Lo que viene**, en lenguaje llano y sin fechas, está en la [hoja de ruta](ROADMAP.md).
- **Para que vaya fluido**, el navegador tiene que usar la tarjeta gráfica (la «aceleración por hardware», que suele venir activada). Sin ella, el juego va muy lento.

---

## Para desarrolladores

### Puesta en marcha

1. Clona el repositorio:
   ```bash
   git clone https://github.com/jonattan-infante/sea-battle.git
   cd sea-battle
   ```
2. Usa Node 24 (el de Railway; lo fijan `.nvmrc` y `engines` en `package.json`) e instala las dependencias:
   ```bash
   nvm use
   npm install
   ```
3. Copia las variables de entorno y pon tus claves de [Clerk](https://dashboard.clerk.com/) en `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
4. Arranca el servidor de desarrollo y abre [http://localhost:3000](http://localhost:3000):
   ```bash
   npm run dev          # con Clerk
   npm run dev:guest    # modo invitado local (AUTH_BYPASS=1), sin cuenta
   ```

### Scripts

| Script | Qué hace |
|---|---|
| `npm run dev` / `npm run dev:guest` | Servidor de desarrollo, con Clerk o en modo invitado local |
| `npm run build` / `npm start` | Build de producción (Next.js + servidor en `dist/`) y su arranque |
| `npm run typecheck` | TypeScript estricto: cliente, servidor y tests |
| `npm test` | Jest: simulación por criterio de aceptación, protocolo y servidor con sockets reales |
| `npm run test:map11` | Jest: las pruebas largas en el mapa del juego (la economía, la curva hasta el Navío de línea, el balance de los pertrechos y las rutas con el Viento a favor) |
| `npm run test:e2e` | Playwright: jugabilidad y multijugador sobre el build de pruebas |
| `npm run test:perf` | Rendimiento: commits de React, mensajes de red y draw calls |
| `npm run test:soak` | 10 minutos de juego sin fugas de memoria, DOM ni geometrías (`AC91_MINUTES=2` para el modo corto) |
| `npm run test:stress` | Servidor lleno con bots, en local |
| `npm run qa:capture` | Capturas de escritorio y móvil en `qa-artifacts/` |
| `npm run verify` | typecheck + test + scripts + build: la puerta de la CI |

### Arquitectura

- Servidor autoritativo (Socket.IO) con una simulación pura y determinista en `src/game/`, a 20 Hz.
- Red por deltas a 10 Hz dentro de un área de interés de 300 m, y sin tráfico cuando nadie actúa.
- Render con React Three Fiber, sin re-renders por frame; el HUD en React a 10 Hz como mucho.
- Autenticación con Clerk; el modo invitado solo existe en local (`AUTH_BYPASS=1`).

La documentación del juego está en `docs/game/`: `GDD.md` y `BACKLOG.md` (producto), `ART-DIRECTION.md`, `ASSET-SPEC.md` y `VFX-SPEC.md` (diseño) y `TECH-ARCHITECTURE.md` (desarrollo). El equipo de agentes (producto, diseño, desarrollo y QA) está definido en `CLAUDE.md` y `.claude/agents/`.

### Despliegue

Corre en Railway, con un servidor Node propio. Cómo se despliega este proyecto y cómo montar el tuyo: [docs/DEPLOY.md](docs/DEPLOY.md).

### Tecnologías

- [Next.js](https://nextjs.org/): framework React
- [Socket.IO](https://socket.io/): WebSockets en tiempo real
- [Three.js](https://threejs.org/) con [React Three Fiber](https://r3f.docs.pmnd.rs/): render 3D
- [Clerk](https://clerk.com/): autenticación
- [Tailwind CSS](https://tailwindcss.com/): estilos
- [Zustand](https://zustand-demo.pmnd.rs/): gestión de estado

## Licencia

[MIT](LICENSE).
