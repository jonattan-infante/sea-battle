import { expect, test } from '@playwright/test';
import { PORTS } from '../playwright.config';
import { UNDER_FIRE } from '../server/scenarios';
import { clerkSettled, closePwWelcome, commits, DebugShip, enterGame, hud, installCommitCounter, me, renderInfo, ships, trackSocket, waitFor } from './helpers';
import { startOwnServer } from './own-server';

const EMPTY = `http://localhost:${PORTS.empty}`;

test.describe('Rendimiento @perf', () => {
  test('AC-83 y AC-86: en reposo sin NPC, 0 commits de React en 5 s y 0 mensajes enviados en 10 s', async ({ page }) => {
    await installCommitCounter(page);
    const socket = trackSocket(page);
    await enterGame(page, EMPTY);
    // Recién entrado no está bajo fuego: si lo estuviera, el estado cambiaría solo a los 3 s (commit en reposo)
    expect(((await hud(page)).me as { underFire: boolean }).underFire).toBe(false);
    await page.mouse.move(5, 450); // fuera del HUD y sin hover sobre barcos
    // O-295: los 5 s con 0 commits, con Clerk fuera de `loading`
    await clerkSettled(page, 'AC-83');
    await page.waitForTimeout(2000); // asentarse tras la entrada
    const c0 = await commits(page);
    socket.reset();
    await page.waitForTimeout(5000);
    const c1 = await commits(page);
    await page.waitForTimeout(5000);
    console.log(`AC-83: ${c1 - c0} commits en 5 s · AC-86: ${socket.sent.length} mensajes enviados en 10 s`);
    expect(c1 - c0).toBe(0);
    expect(socket.sent).toEqual([]);
  });

  test('AC-190 (h), AC-83 y AC-86: con la pantalla de niveles abierta y sin eventos, 0 commits de React y 0 mensajes en 10 s; abrirla y cerrarla no envía nada', async ({ page }) => {
    await installCommitCounter(page);
    const socket = trackSocket(page);
    await enterGame(page, EMPTY);
    await page.mouse.move(5, 450);
    await clerkSettled(page, 'AC-190 (h)'); // O-295
    await closePwWelcome(page);
    await page.waitForTimeout(2000);
    socket.reset();
    await page.keyboard.press('KeyN');
    await expect(page.getByTestId('levels')).toBeVisible();
    await page.waitForTimeout(1000);
    const c0 = await commits(page);
    await page.waitForTimeout(10_000);
    const c1 = await commits(page);
    await page.keyboard.press('KeyN');
    await expect(page.getByTestId('levels')).toHaveCount(0);
    await page.waitForTimeout(500);
    console.log(`AC-190 (h): ${c1 - c0} commits en 10 s con la pantalla abierta · ${socket.sent.length} mensajes enviados`);
    expect(c1 - c0).toBe(0);
    expect(socket.sent).toEqual([]);
  });

  // AC-280 (a) y AC-281 (b) (E21): con los pertrechos y el Viento activo, la cuenta atrás de la ranura se pinta por ref (≤ 1
  // commit/s; se espera 0) y el cliente no envía nada en 10 s, con el fin del poder dentro de la ventana: acabar no envía nada.
  // Servidor propio con el escenario "pertrechos" (la Fragata con 3 cargas de Viento), sin NPC más que el mercante anclado
  test('AC-280 (a) y AC-281 (b): con el Viento activo, la cuenta atrás añade ≤ 1 commit/s y el cliente envía 0 mensajes en 10 s, también al acabar el poder', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'pertrechos' });
    try {
      await installCommitCounter(page);
      const socket = trackSocket(page);
      await page.addInitScript(() => localStorage.setItem('sea-battle-hints', '3')); // pistas vistas
      await enterGame(page, server.url);
      await closePwWelcome(page);
      await page.mouse.move(5, 450); // fuera del HUD y sin hover sobre barcos
      // O-295: los 10 s de commits con el Viento, con Clerk fuera de `loading`. Va antes de activarlo: dura 15 s, y la espera se
      // comería casi toda la parte de la ventana con el poder activo
      await clerkSettled(page, 'AC-281 (b)');
      await page.keyboard.press('1');
      const end = (await waitFor(
        () => page.evaluate(() => (window.__SEA_BATTLE__!.runtime() as unknown as { client: { ownPowers(): { w?: number } | undefined } }).client.ownPowers()?.w ?? 0),
        (w) => w > 0,
        5000,
        50
      ))!;
      await page.waitForTimeout(6000); // el commit del uso y la entrada se asientan
      const t0 = await page.evaluate(() => window.__SEA_BATTLE__!.serverTime());
      const c0 = await commits(page);
      socket.reset();
      await page.waitForTimeout(10_000);
      const t1 = await page.evaluate(() => window.__SEA_BATTLE__!.serverTime());
      const added = (await commits(page)) - c0;
      const block = await page.getByTestId('btn-wind').getAttribute('data-power-block');
      console.log(`AC-281 (b): ${added} commits en ${(t1 - t0).toFixed(1)} s con el Viento activo (fin en t ${end.toFixed(1)}, ventana ${t0.toFixed(1)}–${t1.toFixed(1)}; al cerrar, la ranura en «${block}») · AC-280 (a): ${socket.sent.length} mensajes enviados, ${socket.received.length} recibidos`);
      expect(t0).toBeLessThan(end);
      expect(t1).toBeGreaterThan(end); // el poder acaba dentro de la ventana
      expect(block).toBe('cooldown');
      expect(added / (t1 - t0)).toBeLessThanOrEqual(1);
      expect(socket.sent).toEqual([]);
    } finally {
      await server.kill();
    }
  });

  test('AC-87: dos jugadores quietos sin NPC reciben 0 frames en 10 s', async ({ browser }) => {
    test.setTimeout(60_000);
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    try {
      const a = await ctxA.newPage();
      const b = await ctxB.newPage();
      const sa = trackSocket(a);
      const sb = trackSocket(b);
      await enterGame(a, EMPTY);
      await enterGame(b, EMPTY);
      // Aislamiento: los barcos de tests anteriores siguen 10 s en el mundo (margen de reconexión) y su
      // baja es un cambio real que sí genera un frame. Se mide cuando solo quedan A y B.
      const ids = [(await me(a))!.id, (await me(b))!.id];
      await waitFor(() => ships(a), (list) => list.every((s) => ids.includes(s.id)), 15_000, 250);
      await a.waitForTimeout(1000);
      sa.reset();
      sb.reset();
      await a.waitForTimeout(10_000);
      const frames = (l: string[]) => l.filter((p) => p.startsWith('42["frame"')).length;
      console.log(`AC-87: A recibió ${frames(sa.received)} frames, B ${frames(sb.received)}`);
      expect(frames(sa.received)).toBe(0);
      expect(frames(sb.received)).toBe(0);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('AC-84: con NPC patrullando en pantalla y el jugador quieto, ≤ 2 commits/s de media en 10 s', async ({ page }) => {
    test.setTimeout(120_000);
    await installCommitCounter(page);
    await enterGame(page);
    const moveTo = (x: number, z: number) =>
      page.evaluate(([px, pz]) => {
        const rt = window.__SEA_BATTLE__!.runtime() as unknown as { client: { moveTo: (x: number, z: number) => void } };
        rt.client.moveTo(px, pz);
      }, [x, z]);
    const vw = page.viewportSize()!;
    const npcsOnScreen = async () =>
      (await ships(page)).filter((s) => s.kind !== 'player' && s.state === 'alive' && s.screen && s.screen.sx >= 0 && s.screen.sx <= vw.width && s.screen.sy >= 0 && s.screen.sy <= vw.height);

    // DT-07: el "dado" (≥ 1 NPC vivo en pantalla con el barco ya parado) se comprueba después de frenar. Mientras navega,
    // el NPC aparece a pocos px del borde y puede salir durante la frenada; entonces se vuelve a acercar y repite, con un
    // tope de 60 s. Sin el dado, la corrida es NO VERIFICADO (como AC-91), no RECHAZADO
    const GIVEN_TIMEOUT_MS = 60_000;
    const givenEnd = Date.now() + GIVEN_TIMEOUT_MS;
    let start: DebugShip[] = [];
    let attempts = 0;
    while (start.length === 0 && Date.now() < givenEnd) {
      attempts++;
      // Acercarse al mercante más cercano (los piratas atacarían al acabar la protección) hasta ver un NPC en pantalla
      const seen = await waitFor(
        async () => {
          if ((await npcsOnScreen()).length > 0) return true;
          const mine = await me(page);
          const npc = (await ships(page))
            .filter((s) => s.kind === 'merchant' && s.state === 'alive')
            .sort((a, b) => Math.hypot(a.x - mine!.x, a.z - mine!.z) - Math.hypot(b.x - mine!.x, b.z - mine!.z))[0];
          await moveTo(npc ? npc.x : 0, npc ? npc.z : 220);
          return false;
        },
        (ok) => ok,
        Math.max(0, givenEnd - Date.now()),
        1000
      ).catch((e: Error) => {
        if (e.message.startsWith('waitFor: tiempo agotado')) return false;
        throw e;
      });
      if (!seen) break;
      await page.keyboard.press('KeyS');
      await waitFor(async () => { const a = await me(page); await page.waitForTimeout(300); const b = await me(page); return Math.hypot(a!.x - b!.x, a!.z - b!.z); }, (d) => d < 0.05, 15_000, 0);
      await page.mouse.move(5, 450);
      await page.waitForTimeout(1000);
      // O-295: los 10 s de commits con NPC, con Clerk fuera de `loading`. Va antes de comprobar el dado, que tiene que valer al
      // empezar la ventana
      await clerkSettled(page, 'AC-84');
      start = await npcsOnScreen();
    }
    if (start.length === 0) throw new Error(`AC-84 NO VERIFICADO: en ${GIVEN_TIMEOUT_MS / 1000} s no hubo ningún NPC vivo en pantalla con el barco parado (${attempts} intento${attempts === 1 ? '' : 's'})`);

    const c0 = await commits(page);
    await page.waitForTimeout(10_000);
    const rate = ((await commits(page)) - c0) / 10;
    const end = new Map((await ships(page)).map((s) => [s.id, s]));
    const moved = start.filter((s) => { const e = end.get(s.id); return !!e && Math.hypot(e.x - s.x, e.z - s.z) > 1; }).length;
    console.log(`AC-84: ${rate.toFixed(2)} commits/s · ${start.length} NPC en pantalla al empezar (dado en ${attempts} intento${attempts === 1 ? '' : 's'}), ${moved} se movieron`);
    expect(moved).toBeGreaterThan(0);
    expect(rate).toBeLessThanOrEqual(2);
  });

  test('AC-89 (parcial): draw calls ≤ 100 y triángulos ≤ 250 000 en la escena inicial', async ({ page }) => {
    await enterGame(page);
    await page.waitForTimeout(1500);
    const info = await renderInfo(page);
    console.log(`AC-89: ${info.calls} draw calls, ${info.triangles} triángulos`);
    expect(info.calls).toBeLessThanOrEqual(100);
    expect(info.triangles).toBeLessThanOrEqual(250_000);
  });

  // AC-257 (c) y ZB-8 (E20, D127 y D128): la cuenta atrás de bajo fuego se pinta por ref, sin commits de React, y no cambia
  // nada del mundo. Servidor propio con el escenario "under-fire": el jugador, quieto dentro de la zona, dispara una vez al
  // mercante y cancela; la marca corre 10 s sin renovarse
  test('AC-257 (c) y ZB-8: sin marca, 0 commits en reposo; con la marca, la cuenta añade ≤ 1 commit/s y el mundo dibuja lo mismo', async ({ page }) => {
    test.setTimeout(150_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_SCENARIO: 'under-fire' });
    try {
      await installCommitCounter(page);
      await enterGame(page, server.url);
      const { inside } = UNDER_FIRE;
      await page.evaluate(([x, z]) => window.__SEA_BATTLE__!.runtime().client.moveTo(x, z), [inside.x, inside.z]);
      await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - inside.x, s.z - inside.z) < 3, 45_000, 200);
      await page.mouse.move(5, 450);
      await page.waitForTimeout(16_000); // quieto y sin la protección de reaparición (15 s), que también cuenta por ref

      const c0 = await commits(page);
      await page.waitForTimeout(5000);
      const idle = (await commits(page)) - c0;
      const calm = await renderInfo(page);

      const merchant = (await ships(page)).find((s) => s.kind === 'merchant')!;
      await page.evaluate((id) => window.__SEA_BATTLE__!.runtime().client.attack(id), merchant.id);
      const uf = (await waitFor(() => me(page), (s) => !!s && s.underFireUntil > 0, 10_000, 50))!.underFireUntil;
      await page.evaluate(() => window.__SEA_BATTLE__!.runtime().client.cancelAttack());
      await page.waitForTimeout(3500); // el impacto, el humo y el aviso del ataque se asientan
      const t0 = await page.evaluate(() => window.__SEA_BATTLE__!.serverTime());
      const c1 = await commits(page);
      await page.waitForTimeout(5000);
      const counting = (await commits(page)) - c1;
      const t1 = await page.evaluate(() => window.__SEA_BATTLE__!.serverTime());
      const marked = await renderInfo(page);
      const seconds = await page.locator('[data-under-fire-seconds]').getAttribute('data-under-fire-seconds');
      console.log(
        `AC-257 (c): ${idle} commits en 5 s sin marca · ${counting} commits en ${(t1 - t0).toFixed(1)} s de cuenta (uf ${uf.toFixed(1)}, hasta t ${t1.toFixed(1)}, quedan ${seconds} s) · ZB-8: ${calm.calls}/${marked.calls} draw calls y ${calm.triangles}/${marked.triangles} triángulos sin/con marca`
      );
      expect(idle).toBe(0);
      expect(t1).toBeLessThan(uf); // toda la ventana medida, bajo fuego
      expect(counting / (t1 - t0)).toBeLessThanOrEqual(1);
      expect(marked).toEqual(calm);
    } finally {
      await server.kill();
    }
  });
});
