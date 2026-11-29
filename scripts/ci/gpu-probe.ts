// AC-235 (a): qué GPU da este runner a Chromium con los argumentos de playwright.config.ts (en macOS, los 3 flags de
// Metal de AC-204 d). Una línea JSON por navegador: su versión, UNMASKED_VENDOR_WEBGL y UNMASKED_RENDERER_WEBGL de WebGL2
// y WebGL1, y el estado de chrome://gpu («Graphics Feature Status» y GL_RENDERER). La clasificación (GPU real o no) la
// hace scripts/ci/gpu_probe.py, que tiene sus unitarios.
//   npx tsx scripts/ci/gpu-probe.ts            # chrome (el del sistema) y chromium (el de Playwright)
//   GPU_PROBE_CHANNELS=chrome npx tsx scripts/ci/gpu-probe.ts
import { chromium } from '@playwright/test';
import { chrome } from '../../playwright.config';

type GlInfo = { vendor: string; renderer: string; version: string } | null;

const CHANNELS = (process.env.GPU_PROBE_CHANNELS ?? 'chrome,chromium').split(',').map((c) => c.trim()).filter(Boolean);

async function probe(channel: string) {
  const args = chrome.launchOptions.args;
  const browser = await chromium.launch({ channel, args });
  try {
    const page = await browser.newPage();
    // El código del navegador va como texto: tsx compila con keepNames y envolvería las funciones con nombre en __name(),
    // que no existe en la página
    const gl = (await page.evaluate(`(() => {
      const read = (kind) => {
        const ctx = document.createElement('canvas').getContext(kind);
        if (!ctx) return null;
        const info = ctx.getExtension('WEBGL_debug_renderer_info');
        return {
          vendor: String(ctx.getParameter(info ? info.UNMASKED_VENDOR_WEBGL : ctx.VENDOR)),
          renderer: String(ctx.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : ctx.RENDERER)),
          version: String(ctx.getParameter(ctx.VERSION))
        };
      };
      return { webgl2: read('webgl2'), webgl: read('webgl') };
    })()`)) as { webgl2: GlInfo; webgl: GlInfo };
    // chrome://gpu pinta su contenido en shadow DOM anidados (<info-view>, sus tablas y sus filas): se recorre entero, con
    // un salto de línea tras cada bloque y un espacio tras cada celda
    let gpuPage = '';
    try {
      await page.goto('chrome://gpu', { waitUntil: 'load', timeout: 15_000 });
      await page.waitForTimeout(1500);
      gpuPage = (await page.evaluate(`(() => {
        const BLOCK = new Set(['LI', 'TR', 'DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'TABLE', 'UL', 'INFO-VIEW-TABLE-ROW']);
        const walk = (node) => {
          if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
          if (!(node instanceof Element) && !(node instanceof ShadowRoot) && !(node instanceof Document)) return '';
          if (node instanceof Element && ['STYLE', 'SCRIPT', 'TEMPLATE'].includes(node.tagName)) return '';
          let out = '';
          if (node instanceof Element && node.shadowRoot) out += walk(node.shadowRoot);
          node.childNodes.forEach((c) => (out += walk(c)));
          if (node instanceof Element) out += BLOCK.has(node.tagName) ? '\\n' : node.tagName === 'TD' ? ' ' : '';
          return out;
        };
        return walk(document);
      })()`)) as string;
    } catch (e) {
      gpuPage = `chrome://gpu no disponible: ${(e as Error).message.split('\n')[0]}`;
    }
    const lines = gpuPage.split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    // «Graphics Feature Status»: cada función con su estado (Hardware accelerated, Software only, Disabled…). El formato de
    // la página cambia entre versiones de Chrome: se toman las líneas que nombran un estado, con la anterior si va sola
    const STATE = /hardware accelerated|software only|disabled|unavailable|enabled/i;
    const status = lines
      .map((l, i) => (STATE.test(l) && l.length < 120 ? (/:\s*$/.test(lines[i - 1] ?? '') ? `${lines[i - 1]} ${l}` : l) : null))
      .filter((l): l is string => !!l)
      .slice(0, 24);
    const glRenderer = lines.find((l) => /^GL_RENDERER/.test(l)) ?? null;
    return { channel, ok: true, version: browser.version(), platform: process.platform, arch: process.arch, args, ...gl, featureStatus: status, glRenderer };
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const channel of CHANNELS) {
    try {
      console.log(JSON.stringify(await probe(channel)));
    } catch (e) {
      console.log(JSON.stringify({ channel, ok: false, error: (e as Error).message.split('\n')[0] }));
    }
  }
})();
