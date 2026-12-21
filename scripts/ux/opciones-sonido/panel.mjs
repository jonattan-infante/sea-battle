// El panel de Opciones tal como lo pinta el juego, para la lámina D153: el marcado de src/components/hud/OptionsPanel.tsx,
// los iconos de icons.tsx y el globals.css del repo, más las reglas nuevas de opciones-sonido.css. No es código del juego.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../../..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

// Un icono de icons.tsx como SVG de texto, con los nombres de atributo de HTML
const TSX = read('src/components/hud/icons.tsx');
const svg = (body, size) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
function icon(name, size, turn = 0) {
  const m = new RegExp(`export const ${name} = [\\s\\S]*?<Svg \\{\\.\\.\\.p\\}>([\\s\\S]*?)</Svg>`).exec(TSX);
  if (!m) throw new Error(`icons.tsx no tiene ${name}`);
  const body = m[1]
    .replace(/strokeWidth=\{([\d.]+)\}/g, 'stroke-width="$1"')
    .replace(/transform=\{`rotate\([^`]*`\}/g, `transform="rotate(${turn} 12 12)"`);
  return svg(body, size);
}
// Los 4 iconos nuevos: «volume-2», «volume-x», «minus» y «plus» de Lucide (ISC, 0.469.0)
const SPEAKER = '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/>';
export const NEW_ICONS = {
  volumeOn: `${SPEAKER}<path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>`,
  volumeOff: `${SPEAKER}<path d="m22 9-6 6"/><path d="m16 9 6 6"/>`,
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>'
};

const RESET = `*, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; animation: none !important; transition: none !important; }
html { line-height: 1.5; -webkit-text-size-adjust: 100%; } button { font: inherit; color: inherit; background: transparent; border-radius: 0; }
h1, h2, h3, h4 { font-size: inherit; font-weight: inherit; } svg, img { display: block; vertical-align: middle; } i { font-style: normal; }
body { overflow: hidden; -webkit-font-smoothing: antialiased; }`;
const face = (dir, w, f) => `@font-face { font-family: Barlow; font-weight: ${w}; src: url(${pathToFileURL(resolve(dir, f))}); }`;
export const fontCss = (dir) => [[500, 'Barlow-Medium.woff2'], [600, 'Barlow-SemiBold.woff2'], [700, 'Barlow-Bold.woff2']].map(([w, f]) => face(dir, w, f)).join('\n');

const TEXT = {
  desktop: ['La cámara sigue siempre a tu barco, como antes.', 'Mueve la vista arrastrando o con las teclas de la vista. Centrar vuelve al barco.'],
  portrait: ['La cámara sigue siempre a tu barco, como antes.', 'Arrastra para mover la vista. Centrar vuelve al barco.'],
  landscape: ['La cámara sigue siempre a tu barco.', 'Arrastra para mover la vista.']
};
const layoutOf = (w, h) => (w < 700 ? 'portrait' : h < 500 ? 'landscape' : 'desktop');

const KEYS = [['Vista arriba', 0], ['Vista abajo', 180], ['Vista izquierda', 270], ['Vista derecha', 90], ['Centrar', 'C']];
const row = ([name, k]) =>
  `<div class="options__row" data-state="idle"><span class="options__action">${name}</span><button type="button" class="options__key">${typeof k === 'number' ? icon('ArrowUp', 16, k) : k}</button></div>`;
const NOTICE = '<p class="options__note" role="status" data-kind="fixed">Esa tecla es de Reparar.</p>';
const keysBlock = (notice) => `<div class="options__keys"><h3 class="options__heading options__heading--keys">Teclas</h3>
<p class="options__hint">Haz clic en una tecla para cambiarla.</p>
<div class="options__group"><h4 class="options__group-name">Vista</h4><span class="options__group-note">Solo con la cámara Libre</span></div>
${KEYS.map(row).join('')}<div class="options__group options__group--ship"><h4 class="options__group-name">Barco</h4></div>${row(['Detener', 'S'])}${notice ? NOTICE : ''}
<button type="button" class="options__reset">Restablecer</button></div>`;

export function soundBlock({ on = true, volume = 60 } = {}) {
  const bars = Array.from({ length: 10 }, (_, i) => `<i class="options__bar" style="--k:${i + 1}"${(i + 1) * 10 <= volume ? ' data-on=""' : ''}></i>`).join('');
  return `<div class="options__sound" role="group" aria-label="Sonido" data-testid="options-sound"${on ? '' : ' data-muted=""'}>
<button type="button" role="switch" aria-checked="${on}" class="options__mute" data-testid="sound-switch"><span class="options__mute-icon">${svg(on ? NEW_ICONS.volumeOn : NEW_ICONS.volumeOff, 24)}</span><span class="options__mute-name">Sonido</span><span class="options__switch" aria-hidden="true"></span></button>
<div class="options__volume"><button type="button" tabindex="-1" class="options__step" aria-label="Bajar el volumen"${volume <= 10 ? ' aria-disabled="true"' : ''} data-testid="volume-down">${svg(NEW_ICONS.minus, 22)}</button>
<div class="options__level" role="slider" tabindex="0" aria-label="Volumen" aria-valuemin="10" aria-valuemax="100" aria-valuenow="${volume}"${on ? '' : ` aria-valuetext="${volume}, silenciado"`} data-testid="volume"><span class="options__level-value">${volume}</span><span class="options__bars" aria-hidden="true">${bars}</span></div>
<button type="button" tabindex="-1" class="options__step" aria-label="Subir el volumen"${volume >= 100 ? ' aria-disabled="true"' : ''} data-testid="volume-up">${svg(NEW_ICONS.plus, 22)}</button></div></div>`;
}

// opts: w, h, bg (captura del juego), sound (null = el panel de hoy; si no, { on, volume }), notice, fonts, keys
export function pageHtml({ w, h, bg, sound, notice = false, fonts, keys = true, panel = true }) {
  const lay = layoutOf(w, h);
  const desk = lay === 'desktop';
  const css = read('src/app/globals.css').replace('@import "tailwindcss";', '').replace(/@theme inline \{[^}]*\}/, '');
  const [centered, free] = sound ? TEXT[lay] : TEXT[lay === 'landscape' ? 'portrait' : lay];
  const cam = (name, text, Icon, on) =>
    `<button type="button" role="radio" aria-checked="${on}" class="options__camera"><span class="options__camera-icon">${icon(Icon, desk ? 24 : 26)}</span><span class="options__camera-name">${name}</span><span class="options__radio"></span><span class="options__camera-text">${text}</span></button>`;
  const title = lay === 'landscape' && !sound ? 'Opciones · Cámara' : 'Opciones';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>${RESET}\n${fontCss(fonts)}\n:root { --font-ui: Barlow; --font-label: Barlow; --font-pirate: serif; }\n${css}\n${sound ? read('scripts/ux/opciones-sonido/opciones-sonido.css') : ''}
.game-root { height: 100vh; } .bg { position: absolute; inset: 0; width: 100%; height: 100%; }</style></head><body><div class="game-root">${bg ? `<img class="bg" src="${pathToFileURL(bg)}">` : ''}
${panel ? `<div class="hud"><button type="button" class="panel hud-options is-active">${icon('Settings', 20)}<span class="hud-options__label">Opciones</span></button></div>
<div class="options-scrim"><section class="options" role="dialog" aria-label="Opciones"><header class="options__head"><h2 class="options__title">${title}</h2><button type="button" class="options__close" aria-label="Cerrar (Esc)">${icon('Close', desk ? 18 : 22)}</button></header>
${lay === 'landscape' ? '' : '<h3 class="options__heading">Cámara</h3>'}<div class="options__cameras" role="radiogroup" aria-label="Cámara">${cam('Centrada', centered, 'Recenter', true)}${cam('Libre', free, 'Move', false)}</div>
${sound ? soundBlock(sound) : ''}${desk && keys ? keysBlock(notice) : ''}</section></div>` : ''}</div></body></html>`;
}
