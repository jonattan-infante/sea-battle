# Mutantes de control de O-301 y O-302 (QA-105; adenda «Aceptación de QA-105» de docs/game/BACKLOG.md): devuelven cada test a
# su medida de antes del arreglo, con el control de frames lentos (E2E_MIN_FRAME_MS) que el arreglo añadió.
# Uso: python3 -I mutants-o301-o302.py <raíz de la copia> <nombre>
# Cada reemplazo tiene que casar exactamente 1 vez; si no, el mutante no se aplica y sale con 1. La línea mutada lleva
# «MUTANTE <nombre>».
import sys
from pathlib import Path

MUTANTS = {
    # O-301: shownAt otra vez al montarse el panel (el MutationObserver), no en el primer frame. Con el primer frame retenido
    # ≥ 1 s, tiene que caer el aserto de los 20 s ± 0,5
    'o301-m1-desde-montaje': [
        ('e2e/pertrechos.spec.ts',
         "          w.mountedAt = performance.now();\n          requestAnimationFrame((t) => Object.assign(w, { frameAt: t, shownAt: performance.now() }));",
         "          w.mountedAt = performance.now();\n          Object.assign(w, { frameAt: w.mountedAt, shownAt: w.mountedAt }); // MUTANTE o301-m1-desde-montaje"),
    ],
    # O-302: otra vez los 600 ms fijos antes de leer. Con frames lentos, tiene que caer la precondición de los 3 «Fallo» de B
    'o302-m1-600ms': [
        ('e2e/gameplay.spec.ts',
         "      await expect.poll(missesB, { message: 'B: los 3 «Fallo» de sus 3 impactos', timeout: 5_000, intervals: [100] }).toBeGreaterThanOrEqual(3);",
         "      await a.waitForTimeout(600); void missesB; // MUTANTE o302-m1-600ms"),
    ],
}


def main() -> int:
    root, name = Path(sys.argv[1]), sys.argv[2]
    if name not in MUTANTS:
        print(f'mutante desconocido: {name}; hay {", ".join(MUTANTS)}')
        return 1
    for rel, old, new in MUTANTS[name]:
        path = root / rel
        text = path.read_text(encoding='utf-8')
        n = text.count(old)
        if n != 1:
            print(f'{name}: el reemplazo casa {n} veces en {rel} (tiene que ser 1)')
            return 1
        path.write_text(text.replace(old, new), encoding='utf-8')
    print(f'{name}: aplicado')
    return 0


if __name__ == '__main__':
    sys.exit(main())
