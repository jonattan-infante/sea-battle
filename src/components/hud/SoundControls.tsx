'use client';
// El sonido en el panel de Opciones (E22, AC-300, lámina D153; ART-DIRECTION §20.9): el interruptor y el volumen, de 10 a 100,
// con − y +. Lo elegido vive en src/client/sound/sound-store.ts. No envía nada. Medidas y colores: globals.css («Opciones: sonido»)
import React, { useRef } from 'react';
import { useOptions } from '../../client/options-store';
import { stepVolume, volumeForKey, VOLUMES } from '../../client/sound/settings';
import { useSound } from '../../client/sound/sound-store';
import { Minus, Plus, VolumeOff, VolumeOn } from './icons';

export function SoundControls() {
  const on = useSound((s) => s.on);
  const volume = useSound((s) => s.volume);
  const setOn = useSound((s) => s.setOn);
  const setVolume = useSound((s) => s.setVolume);
  const testSound = useSound((s) => s.testSound);
  const touch = useOptions((s) => s.touch);
  const level = useRef<HTMLDivElement>(null);
  const heldFrom = useRef<number | null>(null); // el volumen al pulsar una de sus teclas; null: ninguna pulsada

  const step = (dir: 1 | -1) => {
    const next = stepVolume(volume, dir);
    if (next === volume) return;
    setVolume(next);
    testSound();
  };
  // Las teclas del volumen no llegan al juego (GameApp escucha en window): ni mueven la vista ni hacen otra acción. Las demás,
  // y todos los keyup, sí. Con Ctrl, Alt o Cmd son atajos del navegador
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const next = volumeForKey(e.key, volume);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    heldFrom.current ??= volume;
    setVolume(next);
  };
  // El cañonazo de prueba, al soltar y solo si el volumen cambió
  const onKeyUp = (e: React.KeyboardEvent) => {
    if (heldFrom.current === null || volumeForKey(e.key, volume) === null) return;
    if (heldFrom.current !== volume) testSound();
    heldFrom.current = null;
  };

  return (
    <div className="options__sound" role="group" aria-label="Sonido" data-muted={on ? undefined : ''} onClick={touch} data-testid="options-sound">
      <button type="button" role="switch" aria-checked={on} className="options__mute" onClick={() => setOn(!on)} data-testid="sound-switch">
        <span className="options__mute-icon">{on ? <VolumeOn /> : <VolumeOff />}</span>
        <span className="options__mute-name">Sonido</span>
        <span className="options__switch" aria-hidden="true" />
      </button>
      {/* El foco va siempre a «Volumen», y a mano: Safari no enfoca un botón al pulsarlo, y Tab es Objetivo */}
      <div className="options__volume" onMouseDown={(e) => e.preventDefault()} onClick={() => level.current?.focus()}>
        <button
          type="button"
          tabIndex={-1}
          className="options__step"
          aria-label="Bajar el volumen"
          aria-disabled={volume === VOLUMES[0] || undefined}
          onClick={() => step(-1)}
          data-testid="volume-down"
        >
          <Minus />
        </button>
        <div
          ref={level}
          className="options__level"
          role="slider"
          tabIndex={0}
          aria-label="Volumen"
          aria-valuemin={VOLUMES[0]}
          aria-valuemax={VOLUMES[VOLUMES.length - 1]}
          aria-valuenow={volume}
          aria-valuetext={on ? undefined : `${volume}, silenciado`}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onBlur={() => (heldFrom.current = null)}
          data-testid="volume"
        >
          <span className="options__level-value">{volume}</span>
          <span className="options__bars" aria-hidden="true">
            {VOLUMES.map((v, i) => (
              <i key={v} className="options__bar" style={{ '--k': i + 1 } as React.CSSProperties} data-on={v <= volume ? '' : undefined} />
            ))}
          </span>
        </div>
        <button
          type="button"
          tabIndex={-1}
          className="options__step"
          aria-label="Subir el volumen"
          aria-disabled={volume === VOLUMES[VOLUMES.length - 1] || undefined}
          onClick={() => step(1)}
          data-testid="volume-up"
        >
          <Plus />
        </button>
      </div>
    </div>
  );
}
