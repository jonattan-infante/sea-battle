// AC-235 (b), V2, el control positivo: el trabajo añadido en cada frame del hilo principal del renderer, solo en el brazo B
// (scripts/ci/ac90-relative.ts). Va como texto y no como función: ac90-relative.ts corre con tsx, que con keepNames envuelve
// las funciones con nombre en __name(…), y __name no existe en la página. Con la función, el init script fallaba en
// silencio y el freno no corría (el V2 del run 46336418416 dio OK en vez de FALLA). __AC90_BURN_FRAMES__ cuenta los frames
// frenados, para que el arnés compruebe que el freno corre
export const BURN_COUNTER = '__AC90_BURN_FRAMES__';
export function burnScript(ms: number): string {
  if (!(ms > 0)) throw new Error(`AC90_B_EXTRA_MS tiene que ser > 0 (${ms})`);
  return `(() => {
  const ms = ${Number(ms)};
  window.${BURN_COUNTER} = 0;
  const burn = () => {
    const t0 = performance.now();
    while (performance.now() - t0 < ms);
    window.${BURN_COUNTER} += 1;
    requestAnimationFrame(burn);
  };
  requestAnimationFrame(burn);
})();`;
}
