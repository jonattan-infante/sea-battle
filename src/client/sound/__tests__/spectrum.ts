// Medidas de los sonidos para los tests y para la tabla que se entrega a QA: FFT de base 2 y lo que sale de ella.
// El centro del espectro se da de 2 maneras, porque GDD §18 no dice cuál: con la energía (|X|²) y con la amplitud (|X|, la
// de librosa). Los 5 sonidos cumplen su intervalo con las 2
export interface Measured {
  seconds: number; // lo que dura el búfer
  audible: number; // s hasta la última muestra por encima de −50 dB del pico
  peak: number;
  rms: number;
  centroidEnergy: number; // Hz
  centroidAmplitude: number; // Hz
  above400: number; // fracción de la energía por encima de 400 Hz
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(a * k);
      const wi = Math.sin(a * k);
      for (let i = k; i < n; i += len) {
        const j = i + len / 2;
        const xr = re[j] * wr - im[j] * wi;
        const xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr;
        im[j] = im[i] - xi;
        re[i] += xr;
        im[i] += xi;
      }
    }
  }
}

// |X| de 0 a rate/2, con relleno de ceros hasta la potencia de 2 siguiente
export function magnitudes(samples: Float32Array): { mag: Float64Array; size: number } {
  let size = 1;
  while (size < samples.length) size <<= 1;
  const re = new Float64Array(size);
  re.set(samples);
  const im = new Float64Array(size);
  fft(re, im);
  const mag = new Float64Array(size / 2 + 1);
  for (let k = 0; k < mag.length; k++) mag[k] = Math.hypot(re[k], im[k]);
  return { mag, size };
}

// La frecuencia con más amplitud de un tramo (las 2 notas del botín)
export function loudestHz(samples: Float32Array, rate: number): number {
  const { mag, size } = magnitudes(samples);
  let best = 1;
  for (let k = 2; k < mag.length; k++) if (mag[k] > mag[best]) best = k;
  return (best * rate) / size;
}

export function measure(samples: Float32Array, rate: number): Measured {
  let peak = 0;
  let sum = 0;
  for (const s of samples) {
    peak = Math.max(peak, Math.abs(s));
    sum += s * s;
  }
  let last = samples.length - 1;
  while (last > 0 && Math.abs(samples[last]) < peak * 10 ** (-50 / 20)) last--;
  const { mag, size } = magnitudes(samples);
  let e = 0;
  let ef = 0;
  let a = 0;
  let af = 0;
  let high = 0;
  for (let k = 0; k < mag.length; k++) {
    const f = (k * rate) / size;
    const p = mag[k] * mag[k];
    e += p;
    ef += p * f;
    a += mag[k];
    af += mag[k] * f;
    if (f > 400) high += p;
  }
  return {
    seconds: samples.length / rate,
    audible: (last + 1) / rate,
    peak,
    rms: Math.sqrt(sum / samples.length),
    centroidEnergy: ef / e,
    centroidAmplitude: af / a,
    above400: high / e
  };
}
