// Contraste (WCAG 2.x) y daltonismo (Machado 2009, severidad 1,0; ΔE76) de la sección Sonido (D153, ART-DIRECTION §20.9). Son
// las fórmulas de scripts/ux/pal.py sin numpy; antes de medir nada nuevo, reproduce cifras ya publicadas en §20.7.
const M = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]]
};
const XYZ = [[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]];
const hx = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const toHex = (c) => '#' + c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
const lin = (c) => c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
const enc = (c) => c.map((v) => Math.min(1, Math.max(0, v))).map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
const mul = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const lum = (h) => mul(XYZ, lin(hx(h)))[1];
const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const over = (rgb, a, under) => toHex(hx(under).map((v, i) => (rgb[i] / 255) * a + v * (1 - a)));
const lab = (c) => {
  const f = mul(XYZ, lin(c)).map((v, i) => v / [0.95047, 1, 1.08883][i]).map((t) => (t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29));
  return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])];
};
const sim = (h, k) => (k === 'normal' ? hx(h) : enc(mul(M[k], lin(hx(h)))));
const dE = (a, b, k) => { const [x, y] = [lab(sim(a, k)), lab(sim(b, k))]; return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };

const UNDER = { espuma: '#EAF6FA', oceano: '#1A5F86', arena: '#E6CF9A' };
const [TEXT, DIM, GOLD, GOLDHI, KNOB] = ['#F5F1E6', '#A9B8C2', '#F2C14E', '#FFD166', '#0B1A24'];
const ON = [[242, 193, 78], 0.12], OFF = [[255, 255, 255], 0.03];
const bg = (under, alpha, fill) => { const p = over([11, 26, 36], alpha, under); return fill ? over(fill[0], fill[1], p) : p; };
const r1 = (v) => Math.round(v * 10) / 10;
const row = (col, fill, alpha) => Object.values(UNDER).map((u) => r1(cr(col, bg(u, alpha, fill))));
const de = (a, b) => ['normal', 'protan', 'deutan', 'tritan'].map((k) => Math.round(dE(a, b, k)));

export function medidasColor() {
  const same = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${got} y §20.7 dice ${want}`); };
  same(row(TEXT, null, 0.94), [13.5, 15.1, 13.9], 'Título');
  same(row(GOLDHI, ON, 0.94), [8.2, 9.2, 8.4], 'Nombre elegido');
  same(row(DIM, OFF, 0.94), [6.9, 7.7, 7.1], 'Descripción sin elegir');
  same(de(GOLDHI, TEXT), [53, 55, 53, 24], 'ΔE del nombre elegido y sin elegir');
  const rows = [ // pieza, color, relleno, mínimo
    ['Encendido: icono y «Sonido»', GOLDHI, ON, 4.5], ['Apagado: icono tachado y «Sonido»', TEXT, OFF, 4.5], ['Volumen: número, − y +', TEXT, OFF, 4.5],
    ['Volumen silenciado: número', DIM, OFF, 4.5], ['Interruptor encendido', GOLD, ON, 3], ['Interruptor apagado', DIM, OFF, 3],
    ['Barras llenas', GOLD, OFF, 3], ['Barras huecas y puntos', DIM, OFF, 3], ['Anillo del foco', TEXT, null, 3]
  ];
  const contraste = {};
  for (const [name, col, fill, min] of rows) {
    contraste[name] = { escritorio: row(col, fill, 0.94), tactil: row(col, fill, 0.96), minimo: min };
    if (Math.min(...contraste[name].escritorio, ...contraste[name].tactil) < min) throw new Error(`Contraste bajo: ${name}`);
  }
  return {
    fondos: Object.keys(UNDER), contraste, bola_sobre_el_oro: r1(cr(KNOB, GOLD)),
    dE76: { visiones: ['normal', 'protan', 'deutan', 'tritan'], 'encendido y apagado (texto)': de(GOLDHI, TEXT), 'barras llenas y huecas': de(GOLD, DIM), 'foco y borde de elegido': de(TEXT, GOLD) }
  };
}
