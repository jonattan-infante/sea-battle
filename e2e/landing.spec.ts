// AC-305 (c) y (e) (D152, ART-DIRECTION §16.1): la portada de prod (el servidor sin invitado, con solo «Zarpar») en 1440×900,
// 390×844 y 844×390. (c) el logo y el lema se leen sobre el fondo con su velo; (e) textos, botón y tarjetas siguen en su sitio, y
// /sign-in y /sign-up llevan el mismo fondo. Que la tarjeta de Clerk se lee encima lo comprueba auth-pages.spec.ts (AD-35, @clerk)
import { expect, Page, test } from '@playwright/test';
import { PORTS } from '../playwright.config';

const AUTH = `http://localhost:${PORTS.auth}`;
type Box = readonly [x: number, y: number, w: number, h: number]; // px CSS, en coordenadas de la página
interface Layout { logo: Box; tagline: Box; cta: Box; cards: readonly Box[]; strip: Box; scrollHeight: number }

// Las cajas medidas el 2026-12-25 en 38ebf8c (la 1.4.2, antes de D152) y con D152, idénticas: el fondo no mueve nada (D149 y D150)
const SIZES: { w: number; h: number; hero: string; layout: Layout }[] = [
  {
    w: 1440, h: 900, hero: '/landing-hero.webp',
    layout: {
      logo: [120, 325, 520, 88], tagline: [120, 433, 520, 66], cta: [120, 519, 240, 56],
      cards: [[216, 948, 320, 254], [560, 948, 320, 254], [904, 948, 320, 254]], strip: [0, 900, 1440, 350], scrollHeight: 1250
    }
  },
  {
    w: 390, h: 844, hero: '/landing-hero-mobile.webp',
    layout: {
      logo: [108.8, 253.2, 172.4, 52], tagline: [24, 325.2, 342, 51], cta: [16, 772, 358, 56],
      cards: [[16, 892, 358, 254], [16, 1170, 358, 254], [16, 1448, 358, 254]], strip: [0, 844, 390, 954], scrollHeight: 1798
    }
  },
  {
    // Más ancho que 699,98 px: la disposición y la imagen de escritorio
    w: 844, h: 390, hero: '/landing-hero.webp',
    layout: {
      logo: [120, 70, 520, 88], tagline: [120, 178, 520, 66], cta: [120, 264, 240, 56],
      cards: [[90, 438, 320, 254], [434, 438, 320, 254], [262, 716, 320, 254]], strip: [0, 390, 844, 628], scrollHeight: 1018
    }
  }
];

async function open(page: Page, route: string) {
  await page.goto(`${AUTH}${route}`);
  // La imagen que se ve, cargada y decodificada (next/image pinta con decoding="async", O-63), y las fuentes
  return page.evaluate(async () => {
    const shown = [...document.querySelectorAll<HTMLImageElement>('.landing__bg img')].filter((i) => i.checkVisibility());
    await Promise.all(shown.map((i) => i.decode()));
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return shown.map((i) => new URL(i.currentSrc).searchParams.get('url'));
  });
}

const measure = (page: Page): Promise<Layout> =>
  page.evaluate(() => {
    const box = (e: Element) => {
      const r = e.getBoundingClientRect();
      return [r.left, r.top + scrollY, r.width, r.height] as const;
    };
    const one = (sel: string) => box(document.querySelector(sel)!);
    return {
      logo: one('.landing__logo'), tagline: one('.landing__tagline'), cta: one('.cta'),
      cards: [...document.querySelectorAll('.feature')].map(box), strip: one('.landing__strip'), scrollHeight: document.documentElement.scrollHeight
    };
  });

// La parte de los píxeles del fondo (con velo y sin el texto) de las líneas de un texto que da al menos `need`:1 con su color
async function readable(page: Page, texts: { sel: string; need: number }[]) {
  const rects = await page.evaluate((sels) => sels.map((sel) => {
    const el = document.querySelector(sel)!;
    const range = document.createRange();
    range.selectNodeContents(el);
    return { color: getComputedStyle(el).color, lines: [...range.getClientRects()].map((r) => [r.x, r.y, r.width, r.height]) };
  }), texts.map((t) => t.sel));
  await page.addStyleTag({ content: '.landing__content { visibility: hidden !important; }' });
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async ([data, items]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const k = img.width / innerWidth; // DPR de la captura
    const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    const lum = (rgb: ArrayLike<number>) => {
      const [r, g, b] = [rgb[0], rgb[1], rgb[2]].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return items.map(({ color, lines, need }) => {
      const ink = lum(color.match(/\d+(\.\d+)?/g)!.map(Number));
      const ratios: number[] = [];
      for (const [x, y, w, h] of lines) {
        const { data: px } = ctx.getImageData(Math.floor(x * k), Math.floor(y * k), Math.ceil(w * k), Math.ceil(h * k));
        for (let i = 0; i < px.length; i += 4) {
          const bg = lum(px.subarray(i, i + 3));
          ratios.push((Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05));
        }
      }
      ratios.sort((a, b) => a - b);
      return { pixels: ratios.length, share: ratios.filter((r) => r >= need).length / ratios.length, p5: ratios[Math.floor(ratios.length * 0.05)] };
    });
  }, [png, rects.map((r, i) => ({ ...r, need: texts[i].need }))] as const);
}

for (const { w, h, hero, layout } of SIZES) {
  const size = `${w}×${h}`;
  const tags = `${w === 1440 ? '' : '@mobile '}@clerk`;
  test.describe(`AC-305: la portada en ${size} ${tags}`, () => {
    test.beforeEach(({ page }) => page.setViewportSize({ width: w, height: h }));

    test(`(c) ${size}: el logo da ≥ 3:1 y el lema ≥ 4,5:1 en el 95 % del fondo de su caja`, async ({ page }) => {
      expect(await open(page, '/')).toEqual([hero]);
      const [logo, tagline] = await readable(page, [{ sel: '.landing__logo', need: 3 }, { sel: '.landing__tagline', need: 4.5 }]);
      console.log(`AC-305 c (${size}): ${JSON.stringify({ logo, tagline })}`);
      for (const [name, r] of Object.entries({ logo, tagline })) {
        expect(r.pixels, `${name}: hay píxeles que medir`).toBeGreaterThan(1000);
        expect(r.share, `${name}: parte del fondo con el contraste pedido (p5 ${r.p5.toFixed(2)})`).toBeGreaterThanOrEqual(0.95);
      }
    });

    test(`(e) ${size}: textos, botón y tarjetas, en su sitio ±1 px, y /sign-in y /sign-up con el mismo fondo`, async ({ page }) => {
      expect(await open(page, '/')).toEqual([hero]);
      const now = await measure(page);
      console.log(`AC-305 e (${size}): ${JSON.stringify(now)}`);
      expect(now.cards).toHaveLength(layout.cards.length);
      for (const key of Object.keys(layout) as (keyof Layout)[]) {
        const [a, b] = [now[key], layout[key]].map((v) => [v].flat(2) as number[]);
        a.forEach((v, i) => expect(Math.abs(v - b[i]), `${key}[${i}]: ${v}, y su sitio es ${b[i]}`).toBeLessThanOrEqual(1));
      }
      for (const route of ['/sign-in', '/sign-up']) expect(await open(page, route), route).toEqual([hero]);
    });
  });
}
