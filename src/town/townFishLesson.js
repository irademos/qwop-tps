// Town: the first day's fishing lesson (T.fishLesson — set by the first day's fishing goal,
// `lesson: true` in quests/firstDay.js → beats/goal.js). Shown like the Showdown tutorial
// (src/tutorial/tutorialOverlay.js): a panel saying what to do now — brief and collapsed on a phone
// (More shows the rest) — and, with the phone's gyro, arrows drawn over the scene for how to swing
// it: forward to cast, up to hook a bite, the other way to a running fish.
//
// The bite (townFishing.js): while the lesson's on, a bite doesn't time out, and for
// FISH_LESSON_HOLD_S the rod's swings (and the Pull button) count for nothing — the bobber keeps
// bobbing under, the panel says what it means (a fish has the bait: pull up to hook it); then the
// gyro counts again and the PULL UP arrow shows.
//
// createFishLesson(ctx) → { update(state), hide() }; state = { on, gyro, phone, rodOut, atWater,
// f (T.fishing), bobber (world position | null) } every frame from updateFishing.

import * as THREE from 'three';
import { createTutorialOverlay } from '../tutorial/tutorialOverlay.js';

const COLORS = { guide: '#facc15', fish: '#ef4444' };
const PROGRESS = 'FIRST DAY · FISHING';
const WAY_WORD = { left: 'LEFT', right: 'RIGHT', out: 'AWAY' };
const COUNTER = { left: 'right', right: 'left', out: 'up' };

const _v = new THREE.Vector3();

export function createFishLesson(ctx) {
  let overlay = null;
  let shown = false;
  let stepKey = '';

  const ui = () => (overlay ??= createTutorialOverlay({ id: null, className: 'tutorial-root--town' }));
  const hide = () => {
    if (!shown) return;
    shown = false;
    stepKey = '';
    overlay?.hide();
  };
  const step = (key, titleText, bodyText, briefText) => {
    if (key === stepKey) return;
    stepKey = key;
    ui().setStep({ progressText: PROGRESS, titleText, bodyText, briefText });
    overlay.setSkipHandler(null);
  };
  const toScreen = (world) => {
    const cam = ctx.camera;
    if (!world || !cam) return null;
    _v.copy(world).project(cam);
    if (_v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) return null;
    return { x: (_v.x * 0.5 + 0.5) * window.innerWidth, y: (-_v.y * 0.5 + 0.5) * window.innerHeight };
  };
  // (an arrow up from just under the bobber — or the middle of the screen with it out of view)
  const upArrow = (bobber, label) => {
    const at = toScreen(bobber) ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.55 };
    return { key: 'up', type: 'arrow', x: at.x, y: at.y + 70, angle: -Math.PI / 2, length: 170, color: COLORS.guide, label };
  };

  const update = ({ on, gyro, phone, rodOut, atWater, f, bobber }) => {
    if (!on) { hide(); return; }
    // (not there yet — the guide's leading the way, the goal's own ring on the Rod button)
    if (!f && (!rodOut || !atWater)) {
      if (!rodOut && atWater) step('rod', 'TAKE OUT THE ROD', 'Tap the Rod button to take your fishing rod out.', 'Tap the Rod button.');
      else { hide(); return; }
    } else if (!f) {
      if (gyro) {
        step('cast', 'CAST', 'Face the water and swing your phone forward, like a fishing rod — the harder you swing, the farther the bobber flies.', 'Swing your phone forward.');
      } else {
        step('cast', 'CAST', 'Face the water and tap Cast to throw the line out.', 'Tap Cast.');
      }
    } else if (f.phase === 'cast') {
      step('flying', 'CAST', 'There it goes! Now watch the bobber.', 'Watch the bobber.');
    } else if (f.phase === 'wait') {
      step('wait', 'WAIT FOR A BITE', 'Watch the bobber. A little twitch is just a nibble — keep still, or you\'ll scare it off. When the bobber goes right under, a fish has bitten.', 'Keep still — watch the bobber.');
    } else if (f.phase === 'bite' && f.hold > 0) {
      step('biteHold', 'IT\'S BITING!',
        gyro
          ? 'The bobber went under — that means a fish has the bait! To hook it you pull the rod UP: a quick, sharp flick of your phone up and back toward you. Hold still… get ready…'
          : 'The bobber went under — that means a fish has the bait! To hook it you pull the rod up with the Pull button. Get ready…',
        'A fish is biting! Get ready to pull up.');
    } else if (f.phase === 'bite') {
      step('bite', 'PULL UP NOW!',
        gyro ? 'Now! Flick your phone up and back toward you, sharp, to set the hook.' : 'Now! Tap Pull to set the hook.',
        gyro ? 'Flick your phone up!' : 'Tap Pull!');
    } else if (f.phase === 'fight') {
      const fish = f.fish;
      if (fish.mode === 'swim') {
        const counter = COUNTER[fish.way];
        const how = counter === 'up' ? 'UP' : WAY_WORD[counter];
        step(`swim:${fish.way}`, 'IT\'S RUNNING!',
          `The fish is swimming ${WAY_WORD[fish.way]}. ${gyro ? 'Swipe your phone' : 'Tap'} ${how}${gyro ? '' : ` (${counter === 'up' ? '⬆' : counter === 'left' ? '⬅' : '➡'})`} — the other way — to turn it. Each good one tires it and brings it closer; the wrong way strains the line.`,
          `${gyro ? 'Swipe' : 'Tap'} ${how}!`);
      } else if (fish.mode === 'turn') {
        step('turn', 'HOOKED!', 'Got it! Hold steady — when it runs again, swipe the other way.', 'Hold steady…');
      } else {
        step('reel', 'REEL IT IN',
          phone ? 'It\'s worn out! Turn the reel on your phone to wind it in — don\'t stop, or it gets its breath back.'
            : 'It\'s worn out! Crank the reel on the screen (or hold R) to wind it in — don\'t stop, or it gets its breath back.',
          'Reel it in!');
      }
    } else {
      hide();
      return;
    }
    if (!shown) { shown = true; ui().show(); }

    // The arrows: how to swing the phone (only with a gyro — the buttons glow without one)
    const guides = [];
    if (gyro) {
      if (!f && rodOut) {
        guides.push({ key: 'cast', type: 'arrow', x: window.innerWidth / 2, y: window.innerHeight * 0.6, angle: -Math.PI / 2, length: 200, color: COLORS.guide, label: 'SWING FORWARD' });
      } else if (f?.phase === 'bite' && !(f.hold > 0)) {
        guides.push(upArrow(bobber, 'PULL UP'));
      } else if (f?.phase === 'fight' && f.fish.mode === 'swim') {
        const way = f.fish.way;
        if (way === 'out') guides.push(upArrow(bobber, 'PULL UP'));
        else {
          const at = toScreen(bobber) ?? { x: window.innerWidth / 2, y: window.innerHeight * 0.5 };
          const dir = way === 'left' ? -1 : 1;
          // (where it's going: dashed red; the swipe: the other way, gold)
          guides.push({ key: 'fish', type: 'arrow', x: at.x + dir * 70, y: at.y - 40, angle: way === 'left' ? Math.PI : 0, length: 120, color: COLORS.fish, dashed: true, label: 'FISH' });
          guides.push({ key: 'swipe', type: 'arrow', x: at.x - dir * 20, y: at.y + 60, angle: way === 'left' ? 0 : Math.PI, length: 200, color: COLORS.guide, label: way === 'left' ? 'SWIPE RIGHT' : 'SWIPE LEFT' });
        }
      }
    }
    overlay.setGuides(guides);
  };

  return { update, hide };
}
