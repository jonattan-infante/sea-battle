# Mutantes de control de la -v2 del #153 (O-283 b y O-295; docs/game/BACKLOG.md, «QA-112» y «O-295, punto 2»).
# Uso: python3 -I scripts/ci/o153v2_mutants.py <raíz de la copia> <nombre>
# Cada reemplazo tiene que casar exactamente 1 vez; si no, el mutante no se aplica y sale con 1. Cada línea mutada lleva
# «MUTANTE <nombre>».
import sys
from pathlib import Path

# O-295, punto 2 (decisión de producto «O-295, punto 2 (-v2 del #153)»): el timeout de Clerk a 20 s, para que caiga dentro de
# la vida del aviso de AC-127, y el repintado de GameApp que dispara la salida de Clerk de `loading` rearma, una sola vez, los
# temporizadores de los avisos visibles. Los 2 brazos llevan el mismo cambio de src/ y solo difieren en la llamada a
# clerkSettled de e2e/loop.spec.ts
G_SRC = [
    ('src/app/layout.tsx',
     '    <ClerkProvider appearance={CLERK_APPEARANCE}',
     '    <ClerkProvider {...({ scriptLoadTimeout: 20_000 /* MUTANTE g: el timeout de Clerk a 20 s */ } as {})} appearance={CLERK_APPEARANCE}'),
    ('src/components/GameApp.tsx',
     "import { useAuth, useUser } from '@clerk/nextjs';",
     "import { useAuth, useClerk, useUser } from '@clerk/nextjs'; // MUTANTE g"),
    ('src/components/GameApp.tsx',
     '  const { user } = useUser();\n',
     '  const { user } = useUser();\n'
     '  // MUTANTE g: el repintado que dispara la salida de Clerk de `loading` rearma una vez los avisos visibles\n'
     '  const clerkStatus = (useClerk() as unknown as { status?: string }).status; // MUTANTE g\n'
     '  const clerkWas = useRef(clerkStatus); // MUTANTE g\n'
     '  const rearmed = useRef(false); // MUTANTE g\n'
     '  useEffect(() => { // MUTANTE g\n'
     "    if (clerkWas.current === 'loading' && clerkStatus !== 'loading' && !rearmed.current) { // MUTANTE g\n"
     '      rearmed.current = true; // MUTANTE g\n'
     '      const hud = useHud.getState(); // MUTANTE g\n'
     '      for (const t of hud.toasts) hud.pushToast(t.kind, t.text, t.rank, { key: t.key, fire: t.fire, pw: t.pw }); // MUTANTE g\n'
     '      (window as unknown as { __mutanteG?: unknown }).__mutanteG = { at: performance.now(), from: clerkWas.current, to: clerkStatus, rearmed: hud.toasts.length }; // MUTANTE g\n'
     '    } // MUTANTE g\n'
     '    clerkWas.current = clerkStatus; // MUTANTE g\n'
     '  }, [clerkStatus]); // MUTANTE g\n'),
]
G_NO_LETRA = [
    ('e2e/loop.spec.ts',
     "    await clerkSettled(page, 'AC-127');\n",
     "    // MUTANTE g-sin-letra: sin clerkSettled\n"),
]

MUTANTS = {
    'g-con-letra': G_SRC,
    'g-sin-letra': G_SRC + G_NO_LETRA,
    # O-283 (b): el fundido de la vuelta de las placas a 400 ms (M1 de QA-112)
    'm1-fade-400': [('src/client/art.ts', 'hudFadeMs: 150,', 'hudFadeMs: 400, // MUTANTE m1-fade-400')],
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
