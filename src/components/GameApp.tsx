'use client';
// Orquesta el cliente de red, el runtime de render, el HUD y la entrada (GDD §5).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth, useUser } from '@clerk/nextjs';
import { FamilyChoice, PlayerShipClass, POWER_COOLDOWN, PowerId, ShipFamily, SpecialAmmoId } from '../game/constants';
import { effectiveRange } from '../game/stats';
import { GameEvent, Welcome } from '../game/types';
import { probeServerOnce } from '../client/exit-probe';
import type { Arrow } from '../client/free-view';
import { GameClient } from '../client/game-client';
import {
  canAttackClient,
  cannonFor,
  captainDownText,
  captainSpawnText,
  classLabel,
  cycleTarget,
  GALLEON_GONE_TEXT,
  galleonDownText,
  galleonSpawnText,
  hudSignals,
  inCannonRange,
  inSafeZone,
  isPortUnderFireText,
  levelUpOf,
  levelUpText,
  PORT_FIRE_TOAST_KEY,
  portBlock,
  pushGoldReward,
  pushKillReward,
  pushXpReward,
  relationOf,
  RewardDraft,
  rewardLines,
  rewardText,
  targetDanger,
  targetDistance,
  underFireSeconds
} from '../client/hud-logic';
import { dismissPwWelcome, familyArrived, MeHud, noticeArrived, pwWelcomeArrived, resetSaveWarning, sameShallow, showPortBlock, startFamilyIntent, syncUnsaved, TargetHud, useHud } from '../client/hud-store';
import { actionOf, isArrowCode, routeKey, ViewAction } from '../client/key-bindings';
import { closeOnOtherWindows, useOptions } from '../client/options-store';
import { predictedShip, rememberShip } from '../client/own-ship-memory';
import { ammoForKey, ammoOutText, ammoRanOut, loadedAmmo, nextAmmo, powerBlock, powerFacts, powerRefusal, serverPwRefusal } from '../client/pertrechos';
import { NO_SPECIAL_AMMO_TEXT, noChargesText, powerSeconds } from '../game/pertrechos-texts';
import { glbKey } from '../client/models/ship-glb';
import type { SoundEngine } from '../client/sound/engine';
import { startSound } from '../client/sound/sound-store';
import { attachOverlays, createRuntime, disposeRuntime, GameRuntime } from '../client/runtime';
import GameCanvas from './game/GameCanvas';
import Hud, { HudActions } from './hud/Hud';
import { ConnectionOverlay, Connecting } from './hud/Overlays';

const GUEST_KEY = 'sea-battle-guest-id';
const HINTS_KEY = 'sea-battle-hints';
const HINT_COUNT = 3;
const HUD_SYNC_MS = 100; // ≤ 10 Hz
const UNDER_FIRE_MS = 3000; // GDD §8
const DESELECT_SUNK_MS = 1200;
// Los avisos de los pertrechos (D139): un rechazo nuevo sustituye al visible en lugar de apilarse, como el del puerto (D125)
const PW_TOAST_KEY = 'pertrechos';
const AMMO_OUT_TOAST_KEY = 'ammo-out';
// Vista libre (E13, GDD §5): las teclas de la vista (por defecto, las flechas; E18 deja elegirlas) la mueven mientras
// estén pulsadas (AC-118); no son intenciones
const VIEW_DIR: Record<ViewAction, Arrow> = { viewUp: 'up', viewDown: 'down', viewLeft: 'left', viewRight: 'right' };
const viewDir = (action: string | null) => (action && action in VIEW_DIR ? VIEW_DIR[action as ViewAction] : null);

function randomId(): string {
  return Math.random().toString(36).slice(2, 12).padEnd(10, '0');
}

function guestId(): string {
  try {
    let id = localStorage.getItem(GUEST_KEY);
    if (!id) {
      id = randomId();
      localStorage.setItem(GUEST_KEY, id);
    }
    return id;
  } catch {
    return randomId();
  }
}

// Usuario de prueba de los e2e de persistencia (?testUser=, AC-97): solo en modo invitado; fuera de ese modo el servidor
// lo ignora y sigue por Clerk, que pide la sesión (server/auth.ts:30-38)
function testUserParam(): string | null {
  try {
    return new URLSearchParams(window.location.search).get('testUser');
  } catch {
    return null;
  }
}

// El almacenamiento del navegador, si se deja leer (en modo privado o con cookies bloqueadas, acceder ya lanza)
function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

// La distribución del teclado, para que el panel de opciones diga la letra del jugador (AC-208). Solo la da Chromium; en
// los demás, la etiqueta sale de la tecla pulsada al asignarla o, sin ella, del QWERTY
function learnKeyboardLayout(): void {
  const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Iterable<[string, string]>> } }).keyboard;
  kb?.getLayoutMap?.()
    .then((map) => useOptions.getState().learnLayout(map))
    .catch(() => {});
}

function readHints(): number {
  try {
    return Number(localStorage.getItem(HINTS_KEY) ?? 0) || 0;
  } catch {
    return HINT_COUNT;
  }
}

// Avanza la pista de primera sesión si la acción hecha es la que pedía (AC-79)
function completeHint(step: number) {
  const { hint } = useHud.getState();
  if (hint !== step) return;
  const next = step + 1;
  try {
    localStorage.setItem(HINTS_KEY, String(next));
  } catch {
    /* sin almacenamiento: la pista no persiste */
  }
  useHud.setState({ hint: next < HINT_COUNT ? next : null });
}

interface SeaBattleDebug {
  ready: () => boolean;
  serverTime: () => number;
  me: () => unknown;
  ships: () => unknown[];
  player: () => unknown;
  hud: () => unknown;
  renderInfo: () => unknown;
  runtime: () => GameRuntime;
  sound: () => SoundEngine | null; // E22: stats() es el registro de sonidos
  select: (id: string | null) => void; // un objetivo elegido sin teclado ni ratón (e2e de O-54, bajo la portada)
}

declare global {
  interface Window {
    __SEA_BATTLE__?: SeaBattleDebug;
  }
}

export default function GameApp({ guest }: { guest: boolean }) {
  const router = useRouter();
  const { getToken, isLoaded } = useAuth();
  const { user } = useUser();
  const [runtime, setRuntime] = useState<GameRuntime | null>(null);
  const [welcome, setWelcome] = useState<Welcome | null>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const floatingRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLDivElement>(null);
  const getTokenRef = useRef(getToken);
  // Sincroniza el HUD en el acto tras una intención del jugador (AC-125: refleja la pulsación en ≤ 50 ms)
  const syncRef = useRef<() => void>(() => {});
  getTokenRef.current = getToken;

  // El invitado no depende de Clerk: si el efecto dependiera de isLoaded, al cargar Clerk se recrearía el
  // cliente, el socket viejo se desconectaría y el servidor borraría el destino recién pedido
  const identityReady = guest || isLoaded;

  // Cliente y runtime: se crean una sola vez, cuando la identidad está lista
  useEffect(() => {
    if (!identityReady) return;
    const id = guest ? guestId() : null;
    const testUser = guest ? testUserParam() : null;
    const name = testUser ? `Prueba ${testUser}` : guest ? `Invitado ${id!.slice(0, 4).toUpperCase()}` : user?.username ?? user?.firstName ?? null;
    const client = new GameClient({
      url: window.location.origin,
      name,
      auth: async () => (testUser ? { testUser } : guest ? { guest: true, guestId: id } : { token: (await getTokenRef.current()) ?? undefined })
    });
    // Opción A de AC-193 c: el GLB propio se pide antes de la bienvenida, con la última clase de este jugador en el
    // navegador o, si es nuevo, la de salida (own-ship-memory.ts)
    const playerKey = testUser ? `test:${testUser}` : guest ? `guest:${id}` : `user:${user?.id ?? ''}`;
    const own = predictedShip(playerKey);
    const rt = createRuntime(client, own && glbKey(own.classId, own.family));
    // Opciones de cámara y teclas (E18, AC-207): del navegador, antes de la primera entrada del jugador
    useOptions.getState().hydrate(browserStorage());
    rt.freeView.setCentered(useOptions.getState().camera === 'centered', performance.now());
    learnKeyboardLayout();
    const hud = useHud.getState();
    // Recompensas de esta pasada de eventos (AC-152; GDD §14, «XP ganada»). El hundimiento, el oro y la XP de un barco
    // llegan en el mismo frame y se reproducen en la misma llamada a update() (game-client.ts): se juntan aquí y salen
    // como una sola línea del feed en una microtarea, al acabar la pasada
    let rewards: RewardDraft[] = [];
    let flushQueued = false;
    const flushRewards = () => {
      flushQueued = false;
      for (const r of rewardLines(rewards)) hud.pushFeed('gold', rewardText(r), r);
      rewards = [];
    };
    const queueFlush = () => {
      if (flushQueued) return;
      flushQueued = true;
      queueMicrotask(flushRewards);
    };
    const hints = readHints();
    useHud.setState({ hint: hints < HINT_COUNT ? hints : null });

    const onEvent = (e: GameEvent) => {
      const myId = client.myShipId;
      const myPlayer = client.player?.id ?? client.welcome?.playerId;
      const now = performance.now();
      switch (e.type) {
        case 'volley':
          if (e.shipId === myId) hudSignals.lastVolleyAt = now;
          break;
        case 'impact':
          if (e.shipId === myId && e.damage > 0) hudSignals.lastHitAt = now;
          break;
        case 'sunk': {
          const victim = client.getShip(e.shipId);
          if (e.shipId === myId) {
            const killer = client.getShip(e.byShipId);
            const killerName = killer?.name ?? client.player?.death?.by ?? null;
            useHud.setState({ killedBy: killerName ? { name: killerName, relation: killer ? relationOf(killer, myId) : 'player' } : null, shopOpen: false });
            hud.pushFeed('danger', killerName ? `${killerName} te hundió` : 'Tu barco se hundió');
          } else if (e.byShipId === myId) {
            pushKillReward(rewards, victim?.kind === 'player' ? 'pvp' : 'kill', victim?.name ?? 'un barco', e.pos);
            queueFlush();
          }
          break;
        }
        case 'loot': {
          if (e.playerId !== myPlayer) break;
          useHud.setState({ goldGain: { id: now, amount: e.gold } });
          pushGoldReward(rewards, e.source, e.gold, e.pos);
          queueFlush();
          break;
        }
        // Solo llega al dueño y nunca con 0 (xp.ts): sin XP no sale nada de XP (GDD §14)
        case 'xp': {
          if (e.playerId !== myPlayer) break;
          pushXpReward(rewards, e.source, e.xp, e.pos);
          queueFlush();
          break;
        }
        case 'respawn':
          if (e.shipId === myId) useHud.setState({ killedBy: null });
          break;
        // Capitán pirata (AC-111): aviso a todos al aparecer y feed de todos al hundirse
        case 'captain':
          hud.pushToast('warn', captainSpawnText(e.sector, e.pos));
          break;
        case 'captainDown':
          hud.pushFeed('info', captainDownText(e.names, e.more));
          break;
        // Galeón del tesoro (AC-166 e): el aviso al aparecer, y en el feed de todos si escapa o se hunde
        case 'galleon':
          hud.pushToast('warn', galleonSpawnText(e.sector, e.pos));
          break;
        case 'galleonGone':
          hud.pushFeed('info', GALLEON_GONE_TEXT);
          break;
        case 'galleonDown':
          hud.pushFeed('info', galleonDownText(e.names, e.more));
          break;
      }
    };

    // Sincroniza el HUD a ≤ 10 Hz y solo si cambian los datos (AC-83/85)
    const sync = () => {
      const st = useHud.getState();
      const myId = client.myShipId;
      const mine = client.getShip(myId);
      const player = client.player;
      const cannon = cannonFor(player);
      hudSignals.reloadMs = cannon.reload * 1000;
      // «En alcance» y «Atacando», con el alcance efectivo de la munición cargada (AC-279; GDD §7b): +15 m con la Bala ligera
      const ammo = loadedAmmo(client.myAmmo(), player);
      const range = effectiveRange(cannon.range, ammo);
      let me: MeHud | null = null;
      if (mine) {
        // Atacando / reparando según la última intención del jugador, no el estado interpolado (DT-01)
        const targetId = client.myTargetId();
        const repairing = client.myRepairing();
        const attacked = targetId ? client.getShip(targetId) : undefined;
        const inRange = !!attacked && inCannonRange(Math.hypot(attacked.x - mine.x, attacked.z - mine.z), range);
        me = {
          shipId: mine.id,
          name: mine.name,
          classId: mine.classId,
          classLabel: classLabel(mine.classId),
          hp: mine.hp,
          maxHp: mine.maxHp,
          state: mine.state,
          inSafeZone: inSafeZone(mine.x, mine.z),
          protectedUntil: mine.protectedUntil,
          action: repairing ? 'repairing' : targetId ? (inRange ? 'firing' : 'armed') : 'idle',
          underFire: performance.now() - hudSignals.lastHitAt < UNDER_FIRE_MS,
          // La marca de la zona (E20), con el reloj del cliente: al caducar no llega ningún snapshot (O-150). La apaga antes
          // el ticker del hueco de aviso (Hud.tsx, ZoneSlot) en el primer frame tras uf; aquí, como mucho 100 ms después,
          // da lo mismo y no hay commit (AC-254 pide ≤ 200 ms)
          underFireUntil: mine.underFireUntil,
          underFireMark: mine.underFireUntil > client.serverTime()
        };
      } else if (st.me && player?.death) {
        // El barco hundido del todo ya no viene en los frames: el HUD sigue en estado "Hundido"
        me = st.me.state === 'dead' ? st.me : { ...st.me, state: 'dead', action: 'idle', hp: 0 };
      }

      let selectedId = st.selectedId;
      const sel = selectedId ? client.getShip(selectedId) : undefined;
      if (selectedId && (!sel || (sel.state !== 'alive' && performance.now() - sel.sinkingSince > DESELECT_SUNK_MS))) selectedId = null;
      let target: TargetHud | null = null;
      if (sel && selectedId) {
        // AC-31 (1.1): se compara sin redondear, como el servidor, y se muestra redondeada hacia arriba
        const dist = targetDistance(mine ? Math.hypot(sel.x - mine.x, sel.z - mine.z) : 0, range);
        target = {
          id: sel.id,
          name: sel.name,
          kind: sel.kind,
          relation: relationOf(sel, myId),
          classId: sel.classId,
          classLabel: classLabel(sel.classId),
          hp: sel.hp,
          maxHp: sel.maxHp,
          state: sel.state,
          distance: dist.shown,
          inRange: dist.inRange,
          attackable: canAttackClient(client, mine, sel),
          level: sel.level,
          danger: targetDanger(sel, player),
          rangeAmmo: ammo === 'light' ? 'light' : null
        };
      }

      const patch: Partial<ReturnType<typeof useHud.getState>> = {};
      if (!sameShallow(me, st.me)) patch.me = me;
      if (!sameShallow(target, st.target)) patch.target = target;
      if (selectedId !== st.selectedId) patch.selectedId = selectedId;
      if (Object.keys(patch).length > 0) useHud.setState(patch);
    };

    const unsubs = [
      client.onState((connection) => {
        useHud.setState({ connection });
        if (connection === 'connected') useHud.setState({ reconnectAttempt: 0 });
        if (connection === 'full') router.replace('/?full=1');
      }),
      client.onPlayer((p) => rememberShip(playerKey, p.activeShip, p.family)),
      client.onPlayer((player) => {
        // AC-151: la subida de nivel sale en el mismo commit que el panel con el nivel nuevo, al llegar el frame que la
        // trae. Un solo aviso con el nivel final aunque el hundimiento dé varios niveles
        const before = useHud.getState().player;
        const up = levelUpOf(before?.xp, player.xp);
        // AC-271: la munición especial se acabó con la última andanada y vuelve la rasa. El aviso sale en la misma llamada en
        // que llega el estado, con el HUD ya en la rasa (D139)
        const ranOut = ammoRanOut(before, player);
        useHud.setState({ player });
        if (up) hud.pushToast('achievement', levelUpText(up), up.rank);
        if (ranOut) hud.pushToast('warn', ammoOutText(ranOut), undefined, { key: AMMO_OUT_TOAST_KEY, pw: ranOut });
        // AC-132: el aviso llega en el mismo commit que el estado del servidor. Lo decide el servidor (autoritativo): a un
        // invitado nunca le marca unsaved, porque no escribe en la BD; si lo hiciera por error, el e2e lo vería
        syncUnsaved(player.unsaved === true);
      }),
      client.onPlayer(familyArrived), // después de guardar el estado: el cambio de familia se resuelve con él (D101)
      // Con el Astillero abierto, los avisos salen dentro (O-48); la compra de una familia, con su propio aviso (D101). El rechazo
      // del servidor bajo fuego es el aviso del puerto, con la llama, y sustituye al de la pulsación en lugar de apilarse (D125):
      // va a la columna del HUD porque bajo fuego el Astillero se cierra (AC-253), y al cerrarse se olvida la familia en curso.
      // El rechazo de un pertrecho (una carrera) se pinta como el del cliente: aviso con su icono que sustituye al anterior (D146)
      client.onNotice((n) => {
        const pw = n.kind === 'error' ? serverPwRefusal(n.text) : null;
        if (pw) hud.pushToast('warn', n.text, undefined, { key: PW_TOAST_KEY, pw });
        else if (isPortUnderFireText(n.text)) hud.pushToast('danger', n.text, undefined, { key: PORT_FIRE_TOAST_KEY, fire: true });
        else noticeArrived(n);
      }),
      client.onEvent(onEvent),
      client.onWelcome((w) => {
        setWelcome(w);
        pwWelcomeArrived(w.starter === true); // los pertrechos de bienvenida (AC-261 f, D143)
      })
    ];
    const onAttempt = (n: number) => useHud.setState({ reconnectAttempt: n });
    client.socket.io.on('reconnect_attempt', onAttempt);
    const syncId = setInterval(sync, HUD_SYNC_MS);
    syncRef.current = sync;
    client.connect();
    rt.sound = startSound(browserStorage()); // E22: prepara los sonidos mientras conecta; los cierra rt.dispose()
    setRuntime(rt);

    return () => {
      clearInterval(syncId);
      syncRef.current = () => {};
      unsubs.forEach((u) => u());
      client.socket.io.off('reconnect_attempt', onAttempt);
      disposeRuntime(rt);
      client.dispose();
      setRuntime(null);
      setWelcome(null);
      resetSaveWarning();
      useHud.setState({ me: null, target: null, player: null, selectedId: null, shopOpen: false, levelsOpen: false, shopNotice: null, familyIntent: null, killedBy: null, toasts: [], feed: [] });
      useOptions.getState().setOpen(false);
    };
    // El nombre se fija al conectar; getToken se lee por ref en cada intento
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guest, identityReady]);

  // Opciones (E18): el modo de cámara pasa a la vista en el acto (AC-207: a «Centrada», vuelve al barco con su
  // viewAt(null)). Con otra tabla de teclas, una tecla de la vista pulsada ya no tendría su keyup: se sueltan todas. La
  // tienda, la muerte o la desconexión cierran el panel (AC-205: nunca 2 ventanas a la vez), y las 2 últimas, la pantalla de niveles (AC-190)
  useEffect(() => {
    if (!runtime) return;
    const stopWindows = closeOnOtherWindows();
    const stopOptions = useOptions.subscribe((s, prev) => {
      if (s.camera !== prev.camera) runtime.freeView.setCentered(s.camera === 'centered', performance.now());
      if (s.keys !== prev.keys) runtime.freeView.clearArrows();
    });
    return () => {
      stopWindows();
      stopOptions();
    };
  }, [runtime]);

  // Capas DOM de placas, números de daño e indicadores de borde, y la portada de la entrada (dueño: runtime)
  useEffect(() => {
    if (!runtime || !welcome || !labelsRef.current || !floatingRef.current || !chipsRef.current || !coverRef.current) return;
    const detach = attachOverlays(runtime, labelsRef.current, floatingRef.current, chipsRef.current);
    runtime.attachEntryCover(coverRef.current);
    return () => {
      detach();
      runtime.attachEntryCover(null);
    };
  }, [runtime, welcome]);

  // ---- Acciones compartidas por teclado, HUD y botones táctiles ----
  const actions: HudActions | null = useMemo(() => {
    if (!runtime) return null;
    const { client } = runtime;
    const mine = () => client.getShip(client.myShipId);
    return {
      toggleAttack: () => {
        const me = mine();
        if (!me || me.state !== 'alive') return;
        const { selectedId } = useHud.getState();
        // Alterna sobre el objetivo seleccionado (GDD §7): si ya lo ataca, cancela. «Ya lo ataca» es la última
        // intención del jugador (GDD §5, regla de entrada; DT-01)
        const current = client.myTargetId();
        if (current && (!selectedId || selectedId === current)) {
          client.cancelAttack();
          syncRef.current();
          return;
        }
        const target = client.getShip(selectedId);
        if (target && canAttackClient(client, me, target)) {
          client.attack(target.id);
          syncRef.current();
          completeHint(2);
        } else if (target) {
          useHud.getState().pushToast('warn', 'No puedes atacar ese objetivo');
        }
      },
      cycleTarget: (backwards = false) => {
        const next = cycleTarget(client, useHud.getState().selectedId, backwards);
        if (next) {
          useHud.getState().select(next);
          completeHint(1);
        }
      },
      toggleRepair: () => {
        const me = mine();
        if (!me || me.state !== 'alive') return;
        client.repair(!client.myRepairing());
        syncRef.current();
      },
      stop: () => {
        client.stop();
        runtime.clearClickMarker(); // S quita el marcador de destino al instante (VFX-SPEC §10)
      },
      togglePort: () => {
        const st = useHud.getState();
        if (st.shopOpen) return st.setShopOpen(false);
        // Fuera de la zona (AC-66), con la BD caída (AC-132) o bajo fuego (AC-253) no abre: el aviso explica por qué (en
        // móvil no hay title). Bajo fuego, con los segundos del momento, y sustituye al anterior de su tipo (D125). Con la
        // pantalla de niveles abierta sale dentro de ella, que sigue abierta (O-361)
        const seconds = st.me ? underFireSeconds(st.me.underFireUntil, client.serverTime()) : undefined;
        const block = portBlock(st.me, st.saveWarning, seconds);
        if (block) showPortBlock(block.toast);
        else st.setShopOpen(true);
      },
      toggleLevels: () => {
        const st = useHud.getState();
        st.setLevelsOpen(!st.levelsOpen);
      },
      deselect: () => useHud.getState().select(null),
      respawn: () => {
        // Cero tráfico inútil: antes de que acabe la cuenta atrás el servidor lo rechazaría
        const death = useHud.getState().player?.death;
        if (!death || client.serverTime() < death.respawnAt) return;
        client.respawn();
      },
      buy: (itemId: string, ship?: PlayerShipClass) => client.buy(itemId, ship),
      selectShip: (classId: PlayerShipClass) => client.selectShip(classId),
      buyFamily: (family: ShipFamily) => {
        startFamilyIntent({ kind: 'buy', family });
        client.buy(`family:${family}`);
      },
      selectFamily: (family: FamilyChoice) => {
        startFamilyIntent({ kind: 'select', family });
        client.selectFamily(family);
      },
      usePower: (power: PowerId) => {
        const me = mine();
        if (!me || me.state !== 'alive') return;
        const now = client.serverTime();
        // Ya va de camino: otra pulsación sería un rechazo seguro del servidor (AC-273 c)
        const facts = powerFacts(power, client.player, client.ownPowers(), true, now);
        const block = client.powerPending(power) ? 'active' : powerBlock(facts);
        if (block === 'dead') return;
        if (block) {
          const seconds = block === 'cooldown' ? powerSeconds(facts.cooldownEnd, now, POWER_COOLDOWN) : 0;
          useHud.getState().pushToast('warn', powerRefusal(power, block, seconds), undefined, { key: PW_TOAST_KEY, pw: power });
          return;
        }
        client.usePower(power);
        dismissPwWelcome(); // el primer uso de un pertrecho cierra la bienvenida (D143)
      },
      pressAmmo: (ammo: SpecialAmmoId) => {
        const me = mine();
        const player = client.player;
        if (!me || me.state !== 'alive' || !player) return;
        const next = ammoForKey(ammo, client.myAmmo());
        if (next !== 'normal' && player.stock[next] < 1) {
          useHud.getState().pushToast('warn', noChargesText(next), undefined, { key: PW_TOAST_KEY, pw: next });
          return;
        }
        client.selectAmmo(next);
        dismissPwWelcome();
        syncRef.current();
      },
      cycleAmmo: () => {
        const me = mine();
        const player = client.player;
        if (!me || me.state !== 'alive' || !player) return;
        const current = client.myAmmo();
        const next = nextAmmo(current, player.stock);
        if (next === current) {
          useHud.getState().pushToast('warn', NO_SPECIAL_AMMO_TEXT, undefined, { key: PW_TOAST_KEY, pw: 'normal' });
          return;
        }
        client.selectAmmo(next);
        dismissPwWelcome();
        syncRef.current();
      },
      retry: () => client.retry(),
      retryLoad: () => client.retryLoad(),
      // AC-126 (DT-03): con el servidor caído, router.push acabaría en la página de error del navegador; antes se sondea
      // /healthz (exit-probe.ts): si responde, se navega; si no, el overlay lo explica y sigue Reintentar
      exit: async () => {
        const ok = await probeServerOnce('/healthz');
        if (ok) router.push('/');
        return ok;
      }
    };
  }, [runtime, router]);

  // ---- Entrada por canvas ----
  const onWaterClick = useCallback(
    (x: number, z: number) => {
      runtime?.client.moveTo(x, z);
      syncRef.current(); // navegar deja de reparar (H-21): el HUD lo refleja ya, como con Reparar y Atacar
      completeHint(0);
    },
    [runtime]
  );
  const onShipClick = useCallback((id: string) => {
    useHud.getState().select(id);
    completeHint(1);
  }, []);
  const onShipDoubleClick = useCallback(
    (id: string) => {
      useHud.getState().select(id);
      completeHint(1);
      actions?.toggleAttack();
    },
    [actions]
  );

  // ---- Teclado (GDD §5): solo las teclas del juego ----
  useEffect(() => {
    if (!actions) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Sin partida que mandar (AC-131, AC-133): las teclas no generan intenciones y Enter y Espacio quedan para el overlay
      const { connection } = useHud.getState();
      if (connection === 'load-failed' || connection === 'kicked') return;
      // Con la portada de la entrada puesta, ninguna tecla hace nada (O-54). Tab y las flechas tampoco hacen lo suyo, para
      // que el foco no baje a un botón del HUD que hay debajo; Espacio y Enter, solo sobre un botón del aviso de conexión
      if (runtime?.entryCovered()) {
        const overlay = !!el?.closest('[data-testid="connection-overlay"]');
        const press = e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter';
        if (e.code === 'Tab' || isArrowCode(e.code) || (press && !overlay)) e.preventDefault();
        return;
      }
      const opts = useOptions.getState();
      const route = routeKey(e.code, { waiting: !!opts.waiting, open: opts.open, bindings: opts.keys });
      // El panel de opciones espera una tecla (AC-208): esa pulsación solo sirve para asignarla, y Esc la cancela. Con
      // Cmd o Ctrl no se le quita al navegador su atajo; el panel dice que no vale
      if (route.kind === 'panel') {
        if (!e.metaKey && !e.ctrlKey) e.preventDefault();
        if (!e.repeat) opts.press(e.code, { shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey }, e.key);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Una pulsación, como mucho una intención (GDD §5): la autorrepetición de una tecla mantenida no cuenta
      if (e.repeat) {
        if (e.code === 'Space' || e.code === 'Tab' || isArrowCode(e.code) || route.kind === 'action') e.preventDefault();
        return;
      }
      const st = useHud.getState();
      if (route.kind === 'closePanel') {
        opts.setOpen(false); // con el panel abierto, Esc solo lo cierra (AC-205)
        return;
      }
      if (route.kind === 'action') {
        e.preventDefault();
        const dir = viewDir(route.action);
        if (dir) runtime?.freeView.setArrow(dir, true);
        else if (route.action === 'center') runtime?.freeView.returnToFollow(performance.now()); // vuelve al seguimiento (AC-119)
        else actions.stop(); // Detener (S por defecto), en los 2 modos
        return;
      }
      if (isArrowCode(e.code)) e.preventDefault(); // una flecha sin acción tampoco desplaza nada de la página
      switch (e.code) {
        case 'Space':
          e.preventDefault();
          if (st.player?.death) actions.respawn(); // hundido: Espacio zarpa (Enter, con el foco en Zarpar)
          else actions.toggleAttack();
          break;
        case 'Tab':
          e.preventDefault();
          actions.cycleTarget(e.shiftKey);
          break;
        case 'Escape': {
          // 1.ª pulsación: cierra la tienda o la pantalla de niveles, o cancela el ataque; 2.ª: deselecciona (sin red: AC-28,
          // AC-125, AC-190 a)
          if (st.shopOpen) st.setShopOpen(false);
          else if (st.levelsOpen) st.setLevelsOpen(false);
          else if (runtime?.client.myTargetId()) {
            runtime.client.cancelAttack();
            syncRef.current();
          } else st.select(null);
          break;
        }
        case 'KeyR':
          actions.toggleRepair();
          break;
        case 'KeyP':
          actions.togglePort();
          break;
        case 'KeyN':
          actions.toggleLevels();
          break;
        // Pertrechos (1.4; AC-273): teclas fijas, también con la tienda o el panel de Opciones abiertos (AC-205)
        case 'Digit1':
          actions.usePower('wind');
          break;
        case 'Digit2':
          actions.usePower('powder');
          break;
        case 'Digit3':
          actions.pressAmmo('calibrated');
          break;
        case 'Digit4':
          actions.pressAmmo('light');
          break;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const dir = viewDir(actionOf(useOptions.getState().keys, e.code));
      if (dir) runtime?.freeView.setArrow(dir, false);
    };
    const onBlur = () => runtime?.freeView.clearArrows(); // una tecla soltada fuera de la ventana no deja la vista moviéndose
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [actions, runtime]);

  // ---- Puerta de pruebas del navegador para los arneses e2e, de rendimiento y remotos ----
  // No es de solo lectura: además de leer el estado, select marca un objetivo en el HUD y runtime() da el runtime entero, con el
  // cliente (un guion manda con él las mismas órdenes que un jugador, que el servidor valida) y las escenas sintéticas
  // (startScene, que solo se ven en la pantalla de quien las abre). Va en el juego de producción; si se queda es la propuesta E-3
  // de AC-210, pendiente del dueño
  useEffect(() => {
    if (!runtime) return;
    const { client } = runtime;
    const view = (s: ReturnType<typeof client.getShip>) =>
      s && {
        id: s.id,
        kind: s.kind,
        classId: s.classId,
        name: s.name,
        x: s.x,
        z: s.z,
        heading: s.heading,
        hp: s.hp,
        maxHp: s.maxHp,
        state: s.state,
        targetId: s.targetId,
        repairing: s.repairing,
        protectedUntil: s.protectedUntil,
        underFireUntil: s.underFireUntil, // marca de bajo fuego (E20): el reloj de los e2e de AC-253 a AC-255
        screen: runtime.project(s.x, s.z)
      };
    window.__SEA_BATTLE__ = {
      ready: () => client.state === 'connected' && !!client.welcome && runtime.renderInfo.calls > 0 && runtime.entry.shownAt > 0,
      serverTime: () => client.serverTime(),
      me: () => view(client.getShip(client.myShipId)) ?? null,
      ships: () => [...client.getShips()].map((s) => view(s)),
      player: () => client.player,
      hud: () => {
        const { me, target, selectedId, shopOpen, levelsOpen, connection, hint, feed, toasts, saveWarning } = useHud.getState();
        return { me, target, selectedId, shopOpen, levelsOpen, connection, hint, feed, toasts, saveWarning };
      },
      renderInfo: () => ({ ...runtime.renderInfo }),
      select: (id) => useHud.getState().select(id),
      sound: () => runtime.sound,
      runtime: () => runtime
    };
    return () => {
      delete window.__SEA_BATTLE__;
    };
  }, [runtime]);

  const dead = useHud((s) => !!s.player?.death);
  // AC-131: sin progreso no se entra al mundo. El overlay va sobre el fondo de «Conectando»; si queda el mundo de una
  // sesión anterior, el CSS lo oculta (.is-load-failed)
  const loadFailed = useHud((s) => s.connection === 'load-failed');

  return (
    <main className={`game-root ${dead ? 'is-dead' : ''} ${loadFailed ? 'is-load-failed' : ''}`}>
      {runtime && welcome && actions ? (
        <>
          <GameCanvas runtime={runtime} onWaterClick={onWaterClick} onShipClick={onShipClick} onShipDoubleClick={onShipDoubleClick} />
          <div ref={labelsRef} className="layer-labels" aria-hidden />
          <div ref={floatingRef} className="layer-floating" aria-hidden />
          <div ref={chipsRef} className="layer-chips" />
          <Hud
            client={runtime.client}
            actions={actions}
            islands={welcome.islands}
            viewRect={() => runtime.viewRect()}
            onMinimapView={(x, z) => runtime.freeView.centerOn({ x, z }, performance.now())}
            onRecenter={() => runtime.freeView.returnToFollow(performance.now())}
          />
          {/* AC-193 c: tapa el juego hasta que la entrada se abre (el GLB propio llegó, falló o pasó el tope); la oculta el runtime */}
          <Connecting ref={coverRef} />
        </>
      ) : (
        !loadFailed && <Connecting />
      )}
      {actions && (welcome || loadFailed) && <ConnectionOverlay actions={actions} />}
    </main>
  );
}
