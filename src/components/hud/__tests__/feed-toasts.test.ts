/** @jest-environment jsdom */
// QA178-4 (AC-307 g; ART-DIRECTION §12.2): en móvil las líneas del feed salen como avisos. Cada una con el borde de su tono: las
// `info` («ha caído» y «ha escapado», del Galeón y del Capitán), con el de información, no con el verde de los éxitos
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { GameClient } from '../../../client/game-client';
import { FeedLine, useHud } from '../../../client/hud-store';
import { Toasts } from '../Hud';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test.each<[FeedLine['tone'], string]>([
  ['info', 'toast--info'],
  ['ok', 'toast--ok'],
  ['gold', 'toast--warn'],
  ['danger', 'toast--danger']
])('una línea «%s» sale como aviso %s', (tone, kind) => {
  useHud.setState({ me: null, toasts: [], feed: [{ id: 1, tone, text: 'El Galeón del tesoro ha escapado' }] });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  act(() => root.render(createElement(Toasts, { client: {} as GameClient })));
  const classes = [...host.querySelector('.feed-as-toast')!.classList].filter((c) => c.startsWith('toast--'));
  act(() => root.unmount());
  host.remove();
  expect(classes).toEqual([kind]);
});
