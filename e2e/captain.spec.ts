// AC-111 (H-305): aviso del Capitán pirata a todos, su marcador en el minimapa desde cualquier punto (fuera del área de
// interés) y el feed de todos al hundirse. Dos contextos en un servidor propio con un escenario determinista
// (server/scenarios.ts), para no alterar los servidores compartidos.
import { BrowserContext, expect, Page, test } from '@playwright/test';
import { CAPTAIN_CLASS, INTEREST_RADIUS } from '../src/game/constants';
import { CAPTAIN_BAIT_POINT, CAPTAIN_DOWN_POINT } from '../server/scenarios';
import { describeNoticeVerdict, noticeBound, noticeVerdict, REACT_COMMIT_FRAMES, syncDue } from './frame-rule';
import { clerkSettled, DebugShip, enterGame, me, MIN_FRAME_MS, ships, slowFrames, waitFor } from './helpers';
import { startOwnServer } from './own-server';

const VIEWPORT = { width: 1440, height: 900 };
const quadrantOf = (s: { x: number; z: number }) => (s.x > 0 ? (s.z < 0 ? 'NE' : 'SE') : s.z < 0 ? 'NO' : 'SO');
// Aviso de D49 por cuadrante, escrito a mano (no con captainSpawnText): con los dos jugadores junto al puerto, la guarida
// es el punto de 45° del arco de 440 m (GDD §9), a 311 m de los ejes, así que la patrulla (≤ 120 m) no cambia el cuadrante
const SPAWN_TEXT = {
  NE: '¡Capitán pirata en el noreste, sector I2!',
  NO: '¡Capitán pirata en el noroeste, sector B2!',
  SO: '¡Capitán pirata en el suroeste, sector B9!',
  SE: '¡Capitán pirata en el sureste, sector I9!'
} as const;

// Lleva el barco propio a (x, z) (posicionarse no es lo que se verifica) y espera a que llegue
async function sailTo(page: Page, x: number, z: number): Promise<void> {
  await page.evaluate(([px, pz]) => {
    const rt = window.__SEA_BATTLE__!.runtime() as unknown as { client: { moveTo: (x: number, z: number) => void } };
    rt.client.moveTo(px, pz);
  }, [x, z]);
  await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - x, s.z - z) < 4, 30_000, 200);
}

// O-255 (QA-94; BACKLOG, «O-255, decidido antes de leer la traza», salida 1): el aviso vive TOAST_MS (3,5 s), y en llvmpipe
// el frame que pinta al capitán congela la página segundos. En el run 46287868011 el aviso de B salió y caducó mientras el
// test comprobaba a A, y B lo buscó después. Por eso se observa desde antes de hundir el 10.º pirata. Se apunta la llegada
// del evento del capitán, con el reloj del servidor de su frame, y la entrada del aviso en el DOM: su texto, si es visible
// y el serverTime() de ese instante. El aviso tiene que entrar ≤ 5 s después de la aparición, con el reloj del servidor
// O-263 (QA-96; BACKLOG, «Aceptación y triaje de QA-96»): en llvmpipe el aviso entra a 2,7–2,8 s de la aparición, porque el
// cliente reproduce el evento en el frame (game-client.ts, update: DELAY_S y EVENT_LEAD_S) y los frames duran cientos de ms.
// Los ≤ 5 s solo se asertan con la página a ≥ 30 fps en la ventana de O-270 (frame-rule.ts, noticeVerdict): de la aparición
// en el servidor, pasada al reloj de la página, al frame siguiente al del aviso, con ≥ 3 frames y ninguno de más de 100 ms.
// Por debajo, quedan NO VERIFICADOS, y lo que se aserta, siempre, es la regla en frames: la (b) de O-157 con el margen de
// O-158, contada desde el frame en que el cliente reproduce el evento (onEvent, con la hora del frame: document.timeline)
interface CaptainWatch {
  spawn: { t: number; at: number; p: number } | null; // t: el reloj del servidor del frame con el evento; at: serverTime() y p: performance.now() al recibirlo
  played: { p: number } | null; // la hora del frame (rAF) en que el cliente reproduce el evento y empuja el aviso
  toasts: { text: string; t: number; p: number; visible: boolean }[]; // los avisos del capitán al entrar en el DOM, con serverTime() y performance.now() (O-270 b)
  done: boolean; // el muestreo por frame ya tiene el aviso y 5 frames más
}
type CaptainFrame = { p: number; toast: boolean }; // cada frame (rAF): su hora y si el aviso del capitán está en el DOM

async function watchCaptain(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __CAPTAIN__: CaptainWatch };
    const client = window.__SEA_BATTLE__!.runtime().client;
    const watch: CaptainWatch = { spawn: null, played: null, toasts: [], done: false };
    const frames: CaptainFrame[] = [];
    w.__CAPTAIN__ = watch;
    (window as unknown as { __CAPTAIN_FRAMES__: CaptainFrame[] }).__CAPTAIN_FRAMES__ = frames;
    client.onFrame((f) => {
      for (const e of f.e ?? []) if (e.type === 'captain' && !watch.spawn) watch.spawn = { t: f.t, at: client.serverTime(), p: performance.now() };
    });
    client.onEvent((e) => {
      if (e.type === 'captain' && !watch.played) watch.played = { p: (document.timeline.currentTime as number | null) ?? performance.now() };
    });
    const box = document.querySelector('[data-testid="toasts"]');
    if (!box) throw new Error('sin [data-testid="toasts"] al empezar a observar');
    const isCaptain = (el: Element) => !!el.textContent?.includes('Capitán pirata');
    const seen = new WeakSet<Element>();
    new MutationObserver(() => {
      for (const el of Array.from(box.querySelectorAll<HTMLElement>('.toast'))) {
        if (seen.has(el) || !isCaptain(el)) continue;
        seen.add(el);
        watch.toasts.push({ text: el.textContent!, t: client.serverTime(), p: performance.now(), visible: el.checkVisibility({ visibilityProperty: true }) });
      }
    }).observe(box, { childList: true, subtree: true });
    // Hasta tener el aviso y 5 frames más (o 3 min, de tope)
    const until = performance.now() + 180_000;
    const frame = (p: number) => {
      frames.push({ p, toast: Array.from(box.querySelectorAll('.toast')).some(isCaptain) });
      const at = frames.findIndex((f) => f.toast);
      if ((at >= 0 && frames.length - at > 5) || performance.now() > until) watch.done = true;
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

// Selecciona el objetivo atacable más cercano y ataca con el teclado, como el jugador (Tab + Espacio, GDD §5)
async function attackNearest(page: Page, targetId: string): Promise<void> {
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('target-frame')).toHaveAttribute('data-target-id', targetId);
  await page.keyboard.press('Space');
}

// Marcador del capitán en el minimapa: píxeles coral (#FF7A7A) del canvas alrededor de su posición (y, como control, en el
// punto opuesto del mapa, donde no hay nadie), y el halo centrado en ella. Devuelve las medidas para el log y los asserts
async function minimapMarker(page: Page, captain: DebugShip) {
  return page.evaluate(([cx, cz]) => {
    const canvas = document.querySelector('[data-testid="minimap"] canvas') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    const k = canvas.width / 1000;
    const r = Math.ceil(7 * (canvas.width / canvas.getBoundingClientRect().width));
    const coralAt = (x: number, z: number) => {
      const data = ctx.getImageData(Math.round((x + 500) * k) - r, Math.round((z + 500) * k) - r, 2 * r + 1, 2 * r + 1).data;
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - 0xff) <= 12 && Math.abs(data[i + 1] - 0x7a) <= 18 && Math.abs(data[i + 2] - 0x7a) <= 18) n++;
      }
      return n;
    };
    const coral = coralAt(Number(cx), Number(cz));
    const control = coralAt(-Number(cx), -Number(cz));
    const halo = document.querySelector('[data-testid="minimap-captain"]') as HTMLElement;
    const hb = halo.getBoundingClientRect();
    const cb = canvas.getBoundingClientRect();
    const expected = { x: cb.left + ((Number(cx) + 500) / 1000) * cb.width, y: cb.top + ((Number(cz) + 500) / 1000) * cb.width };
    return {
      coral,
      control,
      haloVisible: getComputedStyle(halo).display !== 'none',
      haloShip: halo.dataset.shipId ?? null,
      haloError: Math.hypot(hb.left + hb.width / 2 - expected.x, hb.top + hb.height / 2 - expected.y)
    };
  }, [captain.x, captain.z] as const);
}

// Placa del capitán (ART-DIRECTION §11.1, D43): 2 iconos de 12 px y «Capitán pirata» entero, con el ancho máximo + 14 px
async function captainPlate(page: Page, captainId: string) {
  const plate = page.locator(`[data-plate][data-ship-id="${captainId}"]`);
  await expect(plate).toBeVisible();
  return plate.evaluate((el) => {
    const name = el.querySelector('.wo-plate__name') as HTMLElement;
    const icon = el.querySelector('.wo-plate__icon') as HTMLElement;
    const body = el.querySelector('.wo-plate__body') as HTMLElement;
    return { text: name.textContent, scroll: name.scrollWidth, client: name.clientWidth, icons: icon.querySelectorAll('svg').length, maxW: getComputedStyle(body).maxWidth, width: Math.round(body.getBoundingClientRect().width) };
  });
}

test.describe('Capitán pirata (AC-111)', () => {
  test('AC-111: al hundir el 10.º pirata, los dos jugadores reciben el aviso con la región y la celda de la guarida (D49) y ven el marcador propio del capitán en el minimapa, fuera de su área de interés', async ({ browser }) => {
    test.setTimeout(150_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_I2: '1', SEA_BATTLE_SCENARIO: 'captain' });
    const contexts: BrowserContext[] = [];
    try {
      const pages: Page[] = [];
      for (let i = 0; i < 2; i++) {
        const ctx = await browser.newContext({ viewport: VIEWPORT });
        if (MIN_FRAME_MS > 0) await slowFrames(ctx, MIN_FRAME_MS); // el control de O-263 (BACKLOG, QA-96)
        contexts.push(ctx);
        const page = await ctx.newPage();
        await enterGame(page, server.url);
        pages.push(page);
      }
      const [a, b] = pages;
      for (const page of pages) await watchCaptain(page);
      // A se acerca al cebo desde el borde de la zona segura y lo hunde (el 10.º pirata)
      await sailTo(a, CAPTAIN_BAIT_POINT.x, CAPTAIN_BAIT_POINT.z - 45);
      const bait = (await ships(a)).find((s) => s.kind === 'pirate')!;
      expect(bait).toBeDefined();
      // O-295: la ventana de AC-111 (de la aparición del capitán al aviso), con Clerk fuera de `loading` en las 2 páginas
      for (const [label, page] of [['A', a], ['B', b]] as const) await clerkSettled(page, `AC-111 ${label}`);
      await attackNearest(a, bait.id);

      for (const [label, page] of [['A', a], ['B', b]] as const) {
        const captain = await waitFor(async () => (await ships(page)).find((s) => s.classId === CAPTAIN_CLASS), (s) => !!s, 30_000, 100);
        const own = (await me(page))!;
        const dist = Math.hypot(captain!.x - own.x, captain!.z - own.z);
        const text = SPAWN_TEXT[quadrantOf(captain!)];
        // El aviso, con su texto exacto y visible al entrar (O-255). La espera de 15 s es el tope para un aviso que no llega
        // nunca; el retraso se lee con el reloj del servidor y según la cadencia (O-263)
        const readWatch = () => page.evaluate(() => (window as unknown as { __CAPTAIN__: CaptainWatch }).__CAPTAIN__);
        await waitFor(readWatch, (w) => !!w.spawn && w.toasts.length > 0, 15_000, 100);
        const watch = await waitFor(readWatch, (w) => w.done && !!w.played, 30_000, 100);
        const toast = watch.toasts[0];
        const delay = toast.t - watch.spawn!.t;
        expect(toast.text).toBe(text);
        expect(toast.visible, 'el aviso, visible al entrar').toBe(true);
        expect(delay).toBeGreaterThanOrEqual(0);
        // O-263: el frame en que el cliente reproduce el evento, el primero con el aviso en el DOM y, con O-270, la cadencia de
        // la página desde el último frame antes de la aparición (pasada al reloj de la página con el desfase de serverTime())
        // hasta el frame siguiente al del aviso
        const frames = await page.evaluate(() => (window as unknown as { __CAPTAIN_FRAMES__: CaptainFrame[] }).__CAPTAIN_FRAMES__);
        const playedAt = frames.findIndex((f) => f.p >= watch.played!.p);
        const enterAt = frames.findIndex((f) => f.toast);
        const due = syncDue(frames, playedAt);
        const appearP = watch.spawn!.p - (watch.spawn!.at - watch.spawn!.t) * 1000;
        const verdict = noticeVerdict({ frames, appearP, arrivalP: watch.spawn!.p, noticeP: toast.p, enterAt, delayMs: delay * 1000 });
        console.log(`AC-111 ${label}: aviso en el DOM a ${delay.toFixed(2)} s de la aparición del capitán (reloj del servidor; el evento llegó a ${(watch.spawn!.at - watch.spawn!.t).toFixed(2)} s), visible ${toast.visible} · evento reproducido en el frame ${playedAt}, aviso en el ${enterAt}, debido ≤ ${due} (${REACT_COMMIT_FRAMES} de margen tras el primero > 100 ms después) · ${describeNoticeVerdict(verdict)}`);
        expect(playedAt, 'el frame en que se reproduce el evento').toBeGreaterThanOrEqual(0);
        expect(enterAt, 'un frame con el aviso').toBeGreaterThanOrEqual(0);
        expect(enterAt, `el aviso en el frame ${enterAt}; el evento se reprodujo en el ${playedAt} y el debido es el ${due}`).toBeLessThanOrEqual(due);
        noticeBound(`AC-111 ${label}: el aviso tras la aparición (≤ 5 s, reloj del servidor)`, verdict);
        // El marcador se redibuja a 2 Hz: se espera a que el halo siga al capitán y luego se mide
        await waitFor(() => minimapMarker(page, captain!), (m) => m.haloShip === captain!.id, 3000, 100);
        const fresh = (await ships(page)).find((s) => s.id === captain!.id)!;
        const marker = await minimapMarker(page, fresh);
        console.log(`AC-111 ${label}: «${text}»; capitán a ${dist.toFixed(0)} m (área de interés ${INTEREST_RADIUS} m); minimapa: ${marker.coral} px coral (control en el punto opuesto: ${marker.control}), halo visible ${marker.haloVisible}, error del halo ${marker.haloError.toFixed(1)} px`);
        expect(dist).toBeGreaterThan(INTEREST_RADIUS);
        // Modelo: ★ de R 5,5 px y r 2,2 px (D43) = 5·R·r·sin 36° ≈ 36 px²; el trazo de 1 px se come ~20 px² hacia dentro, así
        // que quedan ~16 px de relleno, y el suavizado deja 10–12 (medido en 1440×900 con DPR 1). Umbral: la mitad del mínimo
        // medido; el control en el punto opuesto (0 px) es el que asegura que esos píxeles son del capitán
        expect(marker.coral).toBeGreaterThanOrEqual(5);
        expect(marker.control).toBe(0);
        expect(marker.haloVisible).toBe(true);
        expect(marker.haloError).toBeLessThanOrEqual(3);
      }
    } finally {
      for (const ctx of contexts) await ctx.close();
      await server.kill();
    }
  });

  test('AC-111: al hundirse el capitán, el feed de los dos jugadores dice "El Capitán pirata ha caído: <quien lo hundió>" y su marcador sale del minimapa; su placa lleva calavera y corona y el nombre entero (D43)', async ({ browser }) => {
    test.setTimeout(150_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_I2: '1', SEA_BATTLE_SCENARIO: 'captain-down' });
    const contexts: BrowserContext[] = [];
    try {
      const pages: Page[] = [];
      for (let i = 0; i < 2; i++) {
        const ctx = await browser.newContext({ viewport: VIEWPORT });
        contexts.push(ctx);
        const page = await ctx.newPage();
        await enterGame(page, server.url);
        pages.push(page);
      }
      const [a, b] = pages;
      await sailTo(a, CAPTAIN_DOWN_POINT.x, CAPTAIN_DOWN_POINT.z + 55);
      const captain = (await ships(a)).find((s) => s.classId === CAPTAIN_CLASS)!;
      expect(captain).toBeDefined();
      const nameA = (await me(a))!.name;
      // Placa del capitán: 2 iconos de 12 px y «Capitán pirata» sin truncar (máx. 128 + 14 px)
      const plateInfo = await captainPlate(a, captain.id);
      console.log(`AC-111 placa: ${JSON.stringify(plateInfo)}`);
      expect(plateInfo).toMatchObject({ text: 'Capitán pirata', icons: 2, maxW: '142px' });
      expect(plateInfo.scroll).toBeLessThanOrEqual(plateInfo.client);
      // Antes del hundimiento, los dos ven el marcador
      for (const page of [a, b]) await waitFor(() => minimapMarker(page, captain), (m) => m.haloVisible && m.coral >= 5 && m.control === 0, 3000, 100);
      await attackNearest(a, captain.id);
      const line = `El Capitán pirata ha caído: ${nameA}`;
      for (const [label, page] of [['A', a], ['B', b]] as const) {
        await expect(page.getByTestId('feed').getByText(line, { exact: true })).toBeVisible({ timeout: 15_000 });
        // El marcador desaparece en el redibujado en que llega el hundimiento (≤ 500 ms, D43)
        const t0 = Date.now();
        const gone = await waitFor(() => minimapMarker(page, captain), (m) => !m.haloVisible && m.coral === 0, 1500, 50);
        console.log(`AC-111 ${label}: feed «${line}»; marcador fuera del minimapa a los ${Date.now() - t0} ms del feed (${JSON.stringify(gone)})`);
      }
      // 1.1 (AC-152): la línea del botín lleva la XP de A, que lo hundió en solitario (240, GDD §10b)
      await expect(a.getByTestId('feed').getByText('Hundiste a Capitán pirata +600 oro · +240 XP', { exact: true })).toBeVisible();
    } finally {
      for (const ctx of contexts) await ctx.close();
      await server.kill();
    }
  });

  test('D43 / AD-28: en 390×844 la placa del capitán lleva calavera y corona y «Capitán pirata» entero (máx. 116 + 14 px) @mobile', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await startOwnServer({ SEA_BATTLE_NPCS: '0', SEA_BATTLE_I2: '1', SEA_BATTLE_SCENARIO: 'captain-down' });
    try {
      await enterGame(page, server.url);
      await sailTo(page, CAPTAIN_DOWN_POINT.x, CAPTAIN_DOWN_POINT.z + 55);
      const captain = (await ships(page)).find((s) => s.classId === CAPTAIN_CLASS)!;
      const info = await captainPlate(page, captain.id);
      console.log(`D43 placa en 390×844: ${JSON.stringify(info)}`);
      expect(info).toMatchObject({ text: 'Capitán pirata', icons: 2, maxW: '130px' });
      expect(info.scroll).toBeLessThanOrEqual(info.client);
    } finally {
      await page.context().close();
      await server.kill();
    }
  });
});
