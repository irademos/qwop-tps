// Town's quest beats — Sword practice (the first day's sheriff, before the night's raid): the
// Showdown tutorial's sword lessons — hitting past a training swordsman's blocks, blocking his
// swings — run in Town by bootstrapGameApp.js (ctx.swordLesson → _startTownSwordLesson: its
// overlay, health kept full, no blood while it runs). `who` stands by, watching.
// Part of townQuests.js' registry (beats/index.js): each beat type's hooks get the runner's
// context `c` (src/quest/questRunner.js); `W` is Town's quest world (townQuests.js).

const CHEER_EVERY_S = [14, 22]; // s between `who`'s words of encouragement
const CHEERS = [
  'Watch his blade, {name} — not his eyes.',
  'Good! Again!',
  'That\'s it. The bandits won\'t be so polite.',
  'Steady… swing along his guard, not into it.',
  'Keep your feet under you!',
];

export const drillBeats = (W) => {
  const { T, ctx, roleNpc, control, stand, fill, pickOf } = W;
  return {
    // swordLesson { who } — done once the lessons are over (finished or skipped through); no
    // lesson to be had (it couldn't load) — on without it
    swordLesson: {
      start: (c) => {
        c.s.t = 0;
        c.s.state = 'loading';
        c.s.cheerAt = T.simT + CHEER_EVERY_S[0];
        Promise.resolve(ctx.swordLesson?.start()).then((ok) => { if (c.s.state === 'loading') c.s.state = ok ? 'on' : 'none'; })
          .catch(() => { c.s.state = 'none'; });
      },
      update: (c, dt) => {
        const { s } = c;
        s.t += dt;
        if (s.state === 'none') return true;
        if (s.state === 'loading') return false;
        const n = roleNpc(c.q, c.beat.who);
        if (n && n.qmode?.kind !== 'stand') control(n, 'stand');
        if (n?.alive && n.body && T.simT > s.cheerAt && T.distToPlayer(n) < 15) {
          s.cheerAt = T.simT + CHEER_EVERY_S[0] + Math.random() * (CHEER_EVERY_S[1] - CHEER_EVERY_S[0]);
          T.say(n, fill(pickOf(CHEERS), c.q));
        }
        return !ctx.swordLesson?.isActive();
      },
      // (`who`, standing by: facing the player)
      npc: (c, n, dt) => {
        if (n !== roleNpc(c.q, c.beat.who) || n.qmode?.kind !== 'stand') return false;
        const p = T.playerPos();
        stand(n, p.x, p.z, dt);
        return true;
      },
      end: (c) => { c.s.state = 'over'; if (ctx.swordLesson?.isActive()) ctx.swordLesson.stop(); },
      entry: () => 'Sword practice — follow the panel',
      icon: '⚔️',
    },
  };
};
