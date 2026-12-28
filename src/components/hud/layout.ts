'use client';
import { useSyncExternalStore } from 'react';

// Disposición del HUD: los mismos cortes que globals.css (§12.1–12.3). Decide los tamaños de las insignias (24 o 18 px en
// el panel, 16 o 12 en el objetivo) y dónde va el nivel. Solo cambia al girar o redimensionar la ventana
export type HudLayout = 'desktop' | 'portrait' | 'landscape';
const PORTRAIT = '(max-width: 699.98px)';
const LANDSCAPE = '(max-height: 499.98px) and (min-width: 700px)';

function readLayout(): HudLayout {
  if (window.matchMedia(PORTRAIT).matches) return 'portrait';
  return window.matchMedia(LANDSCAPE).matches ? 'landscape' : 'desktop';
}

function subscribeLayout(onChange: () => void): () => void {
  const lists = [PORTRAIT, LANDSCAPE].map((q) => window.matchMedia(q));
  lists.forEach((l) => l.addEventListener('change', onChange));
  return () => lists.forEach((l) => l.removeEventListener('change', onChange));
}

export function useHudLayout(): HudLayout {
  return useSyncExternalStore(subscribeLayout, readLayout, () => 'desktop');
}

// Los botones táctiles (D141, AC-274) se ven con esta media query, la de globals.css que da `display: flex` a
// .hud-mobile-btn. Sin ella no se montan (O-333): en escritorio sus pintores corrían en cada frame del ticker para 3 botones
// ocultos. El HUD se monta en el cliente, después de crear el runtime (GameApp), así que no hay hidratación: el primer render
// ya lee la media query del navegador y no parpadea. El valor del servidor (false) solo serviría si el HUD se renderizara allí
export const TOUCH_BUTTONS_QUERY = '(max-width: 699.98px), (max-height: 499.98px)';
let touchList: MediaQueryList | null = null;
const touchQuery = () => (touchList ??= window.matchMedia(TOUCH_BUTTONS_QUERY));

function subscribeTouch(onChange: () => void): () => void {
  const list = touchQuery();
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

export function useTouchButtons(): boolean {
  return useSyncExternalStore(subscribeTouch, () => touchQuery().matches, () => false);
}

// La hoja baja de Opciones (O-367; ART-DIRECTION §20.10, D154): en un móvil de menos de 700 px de alto va sin el rótulo
// «Cámara» y con las descripciones cortas, para no tapar el barco. La misma media query que baja sus tarjetas en globals.css
export const SHORT_SHEET_QUERY = '(max-width: 699.98px) and (max-height: 699.98px)';

function subscribeShort(onChange: () => void): () => void {
  const list = window.matchMedia(SHORT_SHEET_QUERY);
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

export function useShortSheet(): boolean {
  return useSyncExternalStore(subscribeShort, () => window.matchMedia(SHORT_SHEET_QUERY).matches, () => false);
}
