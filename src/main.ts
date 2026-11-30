import './styles.css';
import { VirtualClock } from './game/clock.ts';
import { DEMO_DEFAULTS, type DemoOptions } from './game/demo.ts';
import { Game } from './game/game.ts';
import { Hud } from './game/hud.ts';
import { RUNTIME_STAGES } from './game/progress.ts';
import { createShots } from './game/shots.ts';
import { pickStage, stageIdOf } from './game/stageSelect.ts';
import { isOpenLevel } from './open/levels/index.ts';
import revision from './revision.json';
import tunables from './stages/tunables.json';
import type { Tunables } from './core/tunables.ts';
import type { StageFile } from './core/types.ts';

declare const __BUILD__: string;

// Every stage file of src/stages (tunables.json is not one). `?stage=<name>` picks one by its file's name; area1 is the game.
const stageFiles = import.meta.glob<StageFile>(['./stages/*.json', '!./stages/tunables.json'], { eager: true, import: 'default' });

const canvas = document.getElementById('game') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud')!;
const params = new URLSearchParams(location.search);
// the third area is played by a runtime of its own (src/open), loaded only when `?stage=` names one of its levels (levels/index.ts)
const openLevel = params.get('stage');
const picked = isOpenLevel(openLevel) ? null : pickStage(stageFiles, params.get('stage'));
if (picked?.warning) console.warn(picked.warning);
// the stages the way on from one area to the next can lead to: the files above, and the ones that are played by another runtime
const available: ReadonlySet<string> = new Set([...Object.keys(stageFiles).map(stageIdOf), ...RUNTIME_STAGES]);
const isTouchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;

// ?demo=1 plays by itself (timings: &title= &establish= &browse= &hold= &end= in seconds);
// ?capture=1 additionally hands the clock to tools/video/capture.ts; ?hud=0 hides the on-screen UI.
// ?shots=1 is the review mode (src/game/shots.ts): the virtual clock too, but no demo and no telemetry;
// with &ui=1 it also lists the HUD states for UI review, with &char=1 the two close views of the character.
const shots = params.has('shots');
const capture = params.has('capture') && !shots;
const clock = capture || shots ? new VirtualClock() : null;
clock?.install();
const sec = (name: string, fallback: number) => {
  const v = Number(params.get(name));
  return params.has(name) && Number.isFinite(v) ? v : fallback;
};
const demo: DemoOptions | undefined =
  !shots && (params.has('demo') || capture)
    ? {
        titleSec: sec('title', DEMO_DEFAULTS.titleSec),
        establishSec: sec('establish', DEMO_DEFAULTS.establishSec),
        browseSec: sec('browse', DEMO_DEFAULTS.browseSec),
        holdSec: sec('hold', DEMO_DEFAULTS.holdSec),
        endSec: sec('end', DEMO_DEFAULTS.endSec),
      }
    : undefined;

if (picked === null) {
  if (isTouchOnly) new Hud(hudRoot).mobileNotice(hudRoot);
  else
    void import('./open/main.ts')
      .then((m) => m.startOpen(canvas, hudRoot, { levelId: openLevel!, debug: params.has('debug') }))
      .catch((e) => console.error('the open level could not be started:', e));
} else if (isTouchOnly && !demo && !shots) {
  new Hud(hudRoot).mobileNotice(hudRoot);
} else {
  const game = new Game(
    canvas,
    hudRoot,
    {
      stage: picked.stage, tunables: tunables as Tunables, revision, build: __BUILD__,
      area: { id: picked.id, from: params.get('from'), available },
    },
    { demo, capture: capture || shots, shots },
  );
  if (demo) document.body.classList.add('demo');
  if (params.get('hud') === '0') hudRoot.style.display = 'none';
  if (params.has('debug')) (window as unknown as { __fold: unknown }).__fold = game.debugApi();
  if (clock && shots)
    (window as unknown as { __shots: unknown }).__shots = createShots(
      game,
      (dt, render) => {
        clock.advance(dt);
        game.advance(dt, render);
      },
      { ui: params.has('ui'), char: params.has('char') },
    );
  else if (clock)
    (window as unknown as { __capture: unknown }).__capture = {
      ready: () => game.ready,
      advance: (dt: number, render = true) => {
        clock.advance(dt);
        game.advance(dt, render);
        return { done: game.director!.done, t: clock.now };
      },
      cues: () => game.director!.cues,
    };
}
