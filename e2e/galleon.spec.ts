// Galeón del tesoro (1.6; AC-307 b, c, e y f; AC-166 e; ART-DIRECTION §10.1, §11.1 y §12.10). Cada test, con su servidor: el
// Galeón se enciende con SEA_BATTLE_GALLEON. Con el escenario "galleon" (server/scenarios.ts) está anclado a 52 m de un puesto
// y responde a quien lo ataca; el del aviso sale solo, con un jugador en el puerto. Lo que no se ve en el navegador (el reloj,
// la ruta, los agresores, el reparto) está en Jest: src/game/__tests__/galleon.test.ts y server/__tests__/galleon.test.ts
import { BrowserContextOptions, expect, Page, test } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { externalUris } from '../scripts/glb/glb-fallback';
import { GALLEON_ESCAPE, GALLEON_SCENE } from '../server/scenarios';
import type { ChipRect } from '../src/client/edge-chip-layer';
import { shapeEdge } from '../src/client/edge-chips';
import { SHIP_GLB } from '../src/client/models/ship-glb';
import { enterGame, hud, me, presetOptions, ships, waitFor } from './helpers';
import { sailTo } from './net';
import { startOwnServer } from './own-server';

type Size = '1440×900' | '390×844' | '844×390';
const SIZES: Record<Size, BrowserContextOptions> = {
  '1440×900': { viewport: { width: 1440, height: 900 } },
  '390×844': { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  '844×390': { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
};
const SCENARIO = { SEA_BATTLE_NPCS: '0', SEA_BATTLE_GALLEON: '600', SEA_BATTLE_SCENARIO: 'galleon' };
const GLB = SHIP_GLB.galleon!;
const FILES = [GLB, ...externalUris(new Uint8Array(fs.readFileSync(path.join(__dirname, '..', 'public', GLB)))).map((uri) => `/models/${uri}`)];

const galleonOf = async (page: Page) => (await ships(page)).find((s) => s.classId === 'galleon');
async function toPost(page: Page, post: { x: number; z: number } = GALLEON_SCENE.post) {
  await sailTo(page, post.x, post.z);
  await waitFor(() => me(page), (s) => !!s && Math.hypot(s.x - post.x, s.z - post.z) < 4, 60_000, 200);
  return (await waitFor(() => galleonOf(page), (s) => !!s, 10_000, 100))!;
}
// Tocándolo o con un clic, como el jugador
async function select(page: Page, size: Size, id: string) {
  const { sx, sy } = (await galleonOf(page))!.screen!;
  if (size === '1440×900') await page.mouse.click(sx, sy);
  else await page.touchscreen.tap(sx, sy);
  await expect(page.getByTestId('target-frame')).toHaveAttribute('data-target-id', id);
}

// AD-31, en grises: copia un indicador del borde de los que hay en pantalla al tablero (el azul de la lámina D89, oculto), con el
// mismo triángulo (−30°) y la misma distancia. De uno en uno: la andanada de un atacante devuelve la cámara (AC-119), así que
// el suyo y el propio no se ven a la vez
const BOX = 128;
const copyChip = (page: Page, id: string, slot: 0 | 1) =>
  page.evaluate(
    ([id, slot, edges, BOX]) => {
      let board = document.getElementById('ad31');
      if (!board) {
        board = document.createElement('div');
        board.id = 'ad31';
        board.style.cssText = `position:fixed;left:0;top:0;width:${2 * BOX}px;height:${BOX}px;background:rgb(31,88,128);z-index:999;visibility:hidden;pointer-events:none`;
        document.querySelector('.layer-chips')!.parentElement!.appendChild(board);
      }
      const chip = document.querySelector(`[data-edge-chip][data-ship-id="${id}"]`)!.cloneNode(true) as HTMLElement;
      const [w, cy] = [parseFloat(chip.style.width), parseFloat(chip.style.getPropertyValue('--cy'))];
      delete chip.dataset.edgeChip;
      chip.dataset.side = 'below';
      chip.style.transform = `translate(${slot * BOX + BOX / 2 - w / 2}px, ${BOX / 2 - cy}px)`;
      chip.style.opacity = '1';
      (chip.querySelector('.wo-chip__shape') as HTMLElement).style.transform = '';
      (chip.querySelector('.wo-chip__tri') as SVGElement).style.transform = `rotate(-30deg) translateX(${edges[chip.dataset.chip as 'self' | 'attacker'] + 2}px)`;
      chip.querySelector('.wo-chip__dist')!.textContent = '80 m';
      board.appendChild(chip);
    },
    [id, slot, { attacker: shapeEdge('attacker', 'desk', -Math.PI / 6), self: shapeEdge('self', 'desk', -Math.PI / 6) }, BOX] as const
  );

// La correlación normalizada de las luminancias de los 2 indicadores del tablero
async function chipCorrelation(page: Page): Promise<number> {
  await page.evaluate(() => (document.getElementById('ad31')!.style.visibility = 'visible'));
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 2 * BOX, height: BOX }, path: test.info().outputPath('ad31.png') });
  return page.evaluate(
    async ([b64, BOX]) => {
      document.getElementById('ad31')!.remove();
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' }));
      const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const lum = [0, BOX].map((x) => {
        const d = ctx.getImageData(x, 0, BOX, BOX).data;
        const l = Array.from({ length: BOX * BOX }, (_, i) => 0.2126 * d[4 * i] + 0.7152 * d[4 * i + 1] + 0.0722 * d[4 * i + 2]);
        const mean = l.reduce((a, v) => a + v, 0) / l.length;
        return l.map((v) => v - mean);
      });
      const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
      return dot(lum[0], lum[1]) / Math.sqrt(dot(lum[0], lum[0]) * dot(lum[1], lum[1]));
    },
    [png.toString('base64'), BOX] as const
  );
}

test.describe('Galeón del tesoro (AC-307)', () => {
  for (const size of Object.keys(SIZES) as Size[]) {
    test(`AC-307 (b) y (c) en ${size}: la placa dice «Galeón del tesoro» sin recortar, con una moneda; el panel, que es pasivo y muy fuerte para la Balandra`, async ({ browser }) => {
      test.setTimeout(180_000);
      const server = await startOwnServer(SCENARIO);
      const ctx = await browser.newContext(SIZES[size]);
      try {
        const page = await ctx.newPage();
        await enterGame(page, server.url);
        const galleon = await toPost(page);
        const plate = await page.evaluate((id) => {
          const root = document.querySelector(`[data-plate][data-ship-id="${id}"]`) as HTMLElement;
          const name = root.querySelector('.wo-plate__name') as HTMLElement;
          const rect = window.__SEA_BATTLE__!.runtime().plateRects().find((r: { id: string }) => r.id === id) as { w: number; mode: string } | undefined;
          return { name: name.textContent, cut: name.scrollWidth - name.clientWidth, icons: (root.querySelector('.wo-plate__icon') as HTMLElement).dataset.icons, relation: root.dataset.relation, w: rect?.w ?? null, mode: rect?.mode ?? null };
        }, galleon.id);
        console.log(`AC-307 (b) ${size}: ${JSON.stringify(plate)}`);
        expect(plate).toMatchObject({ name: 'Galeón del tesoro', icons: '1', relation: 'merchant', mode: 'full' });
        expect(plate.cut).toBeLessThanOrEqual(0);
        expect(plate.w!).toBeLessThanOrEqual(size === '1440×900' ? 142 : 130);

        // (c) El panel del objetivo, tocándolo como el jugador
        await select(page, size, galleon.id);
        const type = await page.getByTestId('target-type').evaluate((el) => {
          const span = el.querySelector('span')!;
          return { text: el.textContent, icon: !!el.querySelector('svg'), fits: el.scrollWidth <= el.clientWidth && span.scrollWidth <= span.clientWidth };
        });
        console.log(`AC-307 (c) ${size}: ${JSON.stringify(type)}`);
        expect(type).toEqual({ text: 'Pasivo · muy fuerte para tu barco', icon: true, fits: true });
      } finally {
        await ctx.close();
        await server.kill();
      }
    });
  }

  test('AC-307 (e): si lo atacas y responde sin verse, sale su chip en el borde, con la moneda y del color del pasivo; en grises no se confunde con el tuyo (AD-31, ≤ 0,80); antes de atacarlo, no', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await presetOptions(page, 'free'); // para ver el indicador propio
    const server = await startOwnServer(SCENARIO);
    try {
      await enterGame(page, server.url);
      const galleon = await toPost(page);
      const chips = async () => ((await page.evaluate(() => window.__SEA_BATTLE__!.runtime().chipRects())) as ChipRect[]).filter((c) => c.kind === 'attacker');
      await page.evaluate(() => window.__SEA_BATTLE__!.runtime().setZoomLevel(0)); // a 0,7× queda bajo el borde de abajo
      await page.waitForTimeout(6_000); // más de una recarga: en paz no dispara
      expect(await chips()).toHaveLength(0);

      // El indicador propio, con la vista libre lejos del barco, y de vuelta con C
      const own = (await me(page))!;
      await page.evaluate(([x, z]) => window.__SEA_BATTLE__!.runtime().freeView.centerOn({ x, z }, performance.now()), [own.x - 150, own.z + 60]);
      await expect(page.locator('[data-edge-chip][data-chip="self"]')).toBeVisible();
      await page.waitForTimeout(500); // su fundido
      await copyChip(page, own.id, 0);
      await page.keyboard.press('c');
      await waitFor(() => page.evaluate(() => window.__SEA_BATTLE__!.runtime().freeView.mode as string), (m) => m === 'follow', 5_000, 50);

      await page.keyboard.press('Tab');
      await waitFor(() => hud(page), (h) => h.selectedId === galleon.id, 5_000, 50);
      await page.keyboard.press('Space');
      const [chip] = await waitFor(chips, (l) => l.length > 0, 30_000, 100);
      const drawn = await page.locator(`[data-edge-chip][data-ship-id="${galleon.id}"]`).evaluate((el) => ({ relation: (el as HTMLElement).dataset.relation, icons: (el.querySelector('.wo-chip__icon') as HTMLElement).dataset.icons }));
      console.log(`AC-307 (e): ${JSON.stringify({ chip, drawn })}`);
      expect(chip.id).toBe(galleon.id);
      expect(drawn).toEqual({ relation: 'merchant', icons: '1' });
      await copyChip(page, galleon.id, 1);
      const corr = await chipCorrelation(page);
      console.log(`AD-31, el Galeón y el propio en grises: ${corr.toFixed(3)}`);
      expect(corr).toBeLessThanOrEqual(0.8);
    } finally {
      await server.kill();
    }
  });

  for (const size of ['1440×900', '390×844'] as const) {
    test(`AC-307 (c) sin marca y (g) en ${size}: con la Fragata a N3 el panel dice «Galeón del tesoro · pasivo»${size === '1440×900' ? '' : ' (en móvil, nada)'}; al escapar se van el barco y su placa en el mismo frame, se cierra el panel y lo dice una línea`, async ({ browser }) => {
      test.setTimeout(300_000);
      const server = await startOwnServer({ ...SCENARIO, SEA_BATTLE_SCENARIO: 'galleon-escape' });
      const ctx = await browser.newContext(SIZES[size]);
      try {
        const page = await ctx.newPage();
        await enterGame(page, server.url);
        const galleon = await toPost(page, GALLEON_ESCAPE.post);
        const { width, height } = page.viewportSize()!;
        // Dentro de la pantalla y lejos de los bloques del HUD
        await waitFor(() => galleonOf(page), (s) => !!s?.screen && s.screen.sx > 0.3 * width && s.screen.sx < 0.7 * width && s.screen.sy > 0.3 * height && s.screen.sy < 0.7 * height, 170_000, 200);
        await select(page, size, galleon.id);
        const type = page.getByTestId('target-type');
        if (size === '1440×900') await expect(type).toHaveText('Galeón del tesoro · pasivo');
        else await expect(type).toBeHidden();
        await expect(page.getByTestId('target-frame')).not.toHaveClass(/is-danger/);
        const seen = await page.evaluate(
          (id) =>
            new Promise<{ ship: boolean; plate: boolean }[]>((resolve) => {
              const out: { ship: boolean; plate: boolean }[] = [];
              const tick = () => {
                const rt = window.__SEA_BATTLE__!.runtime();
                out.push({ ship: !!rt.view(id), plate: rt.plateRects().some((r: { id: string }) => r.id === id) });
                if (out[out.length - 1].ship) requestAnimationFrame(tick);
                else resolve(out.slice(-2));
              };
              requestAnimationFrame(tick);
            }),
          galleon.id
        );
        console.log(`AC-307 (g) ${size}: ${JSON.stringify(seen)}`);
        expect(seen).toEqual([{ ship: true, plate: true }, { ship: false, plate: false }]);
        await expect(page.getByTestId('target-frame')).toHaveCount(0);
        const line = page.getByTestId(size === '1440×900' ? 'feed' : 'toasts').locator('[data-hud-block]', { hasText: 'El Galeón del tesoro ha escapado' });
        await expect(line).toBeVisible();
        if (size !== '1440×900') await expect(line).toHaveCSS('border-left-color', 'rgb(108, 195, 245)'); // --ui-info (QA178-4)
      } finally {
        await ctx.close();
        await server.kill();
      }
    });
  }

  test('AC-307 (f): su modelo se baja después de entrar, 1 vez el .glb y el .ktx2; hasta que llega se ve su versión sencilla, no una Balandra', async ({ page }) => {
    test.setTimeout(180_000);
    const seen: string[] = [];
    page.on('request', (r) => {
      const p = new URL(r.url()).pathname;
      if (FILES.includes(p)) seen.push(p);
    });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route(`**${GLB}`, async (route) => {
      await held;
      await route.continue();
    });
    const server = await startOwnServer(SCENARIO);
    try {
      await enterGame(page, server.url); // con su GLB retenido: la entrada no lo espera
      const model = () =>
        page.evaluate(() => {
          const rt = window.__SEA_BATTLE__!.runtime() as unknown as {
            views: Map<string, { ship: { classId: string }; model: { recipe: { assetId: string }; map?: { isCompressedTexture?: boolean } | null } }>;
            src: { welcome: { npcClasses: string[] } | null };
          };
          const v = [...rt.views.values()].find((x) => x.ship.classId === 'galleon');
          return { asset: v?.model.recipe.assetId ?? null, glb: v?.model.map?.isCompressedTexture === true, listed: rt.src.welcome?.npcClasses.includes('galleon') ?? null };
        });
      await waitFor(model, (m) => m.asset !== null, 10_000, 100);
      expect(await model()).toEqual({ asset: 'npc_merchant_galleon', glb: false, listed: true });
      release();
      await expect.poll(model, { timeout: 60_000 }).toEqual({ asset: 'npc_merchant_galleon', glb: true, listed: true });
      await page.waitForTimeout(1_000); // ninguna petición de más después
      console.log(`AC-307 (f): peticiones ${JSON.stringify(seen)}`);
      expect([...seen].sort()).toEqual([...FILES].sort());
    } finally {
      release();
      await server.kill();
    }
  });

  test('AC-307 (f): con SEA_BATTLE_GALLEON=0 no se anuncia ni se pide su modelo', async ({ page }) => {
    test.setTimeout(120_000);
    const seen: string[] = [];
    page.on('request', (r) => {
      if (FILES.includes(new URL(r.url()).pathname)) seen.push(r.url());
    });
    const server = await startOwnServer({ SEA_BATTLE_GALLEON: '0' });
    try {
      await enterGame(page, server.url);
      await page.waitForTimeout(3_000); // la precarga de los demás GLB arranca al entrar
      const classes = await page.evaluate(() => (window.__SEA_BATTLE__!.runtime() as unknown as { src: { welcome: { npcClasses: string[] } } }).src.welcome.npcClasses);
      expect(classes).not.toContain('galleon');
      expect(seen).toEqual([]);
    } finally {
      await server.kill();
    }
  });

  // El aviso vive 3,5 s: se mira en cada frame y se mide en el mismo en que sale
  for (const size of ['1440×900', '390×844'] as const) {
    test(`AC-166 (e) y AD-41 (c) en ${size}: al aparecer, el aviso con la región y la celda, en una línea y dentro de la pantalla${size === '1440×900' ? '; con el Astillero abierto, sigue en su columna (AC-307 g)' : ''}`, async ({ browser }) => {
      test.setTimeout(240_000);
      const server = await startOwnServer({ SEA_BATTLE_GALLEON: '90' });
      const ctx = await browser.newContext(SIZES[size]);
      try {
        const page = await ctx.newPage();
        await enterGame(page, server.url);
        if (size === '1440×900') {
          await page.getByTestId('btn-port').click();
          await expect(page.getByTestId('shop')).toBeVisible();
        }
        const toast = await (
          await page.waitForFunction(
            () => {
              const el = Array.from(document.querySelectorAll('[data-testid="toasts"] .toast')).find((t) => t.textContent?.includes('Galeón del tesoro'));
              if (!el) return null;
              const range = document.createRange();
              range.selectNodeContents(el);
              const lines = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 12).map((r) => Math.round(r.bottom)));
              const r = el.getBoundingClientRect();
              return { text: el.textContent, warn: el.classList.contains('toast--warn'), h: r.height, lines: lines.size, inside: r.left >= 0 && r.right <= window.innerWidth, shop: !!document.querySelector('[data-testid="shop-notice"]') };
            },
            null,
            { timeout: 150_000, polling: 'raf' }
          )
        ).jsonValue();
        const galleon = (await galleonOf(page))!;
        const region = (galleon.z < 0 ? 'nor' : 'sur') + (galleon.x > 0 ? 'este' : 'oeste');
        console.log(`AC-166 (e) ${size}: ${JSON.stringify(toast)} · en (${galleon.x.toFixed(0)}, ${galleon.z.toFixed(0)})`);
        expect(toast!.text).toMatch(new RegExp(`^¡Galeón del tesoro en el ${region}, sector [A-J]([1-9]|10)!$`));
        expect(toast).toMatchObject({ warn: true, inside: true, shop: false });
        expect(toast!.h).toBeLessThan(44); // una línea: con 2 pasa de 50
      } finally {
        await ctx.close();
        await server.kill();
      }
    });
  }
});
