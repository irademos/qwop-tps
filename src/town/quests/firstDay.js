// Town's first day — DATA only (was townIntro.js' STEPS): a few townsfolk show a newcomer how
// Brindlewick lives, one small goal at a time, each paying a few coins. Run by the quest runner
// with Town's beats (townQuests.js) before the jobs (quests/jobs.js) — the same beats, plus:
//   goal { kind, n, at, guide, progress, tips, allowPick?, guideBuys? } — do something n times
//        (T.questNote(kind) from fishing 'fish' / cooking 'cook' / picking 'pick' / selling 'sell' /
//        splitting a log 'wood') — or kind 'there': just get there (the dock's end, the practice
//        ground 'drill'); the guide leads the way to `at` (townGuide.js) and the player is
//        walked along behind them while `walk:on` (a talk choice), its button ringed
//   the dive beats (beats/dive.js) with from: 'dock' — the harpoon lesson, in off the dock's end
//   swordLesson { who } — the sheriff's sword practice (beats/drill.js)
//   unless { has } — the quest's skipped if the player has that already ('sword')
//   banner { title, sub, feed }
// A talk choice's `then` can also: 'give:<item>' (a rod / sword / 'gun' — the bow and arrows — if they've none), 'walk:on' /
// 'walk:off' (walked to the goal or not), 'skipDay' (a rod + sword, on to the jobs), 'buySword'.
// pay's `say`: the guide's done line (said aloud near them, else in the feed).
// {price} = what the sword costs them ({swordPrice} the number), {<role>} = that townsperson's name.

const LATER = { label: 'Later', then: ['later'] };

export const FIRST_DAY = [
  {
    id: 'welcome', tag: 'First day', title: 'Say hello at the shop',
    beats: [
      { do: 'seek', who: 'merchant', ifGone: 'done' },
      {
        do: 'talk', who: 'merchant', onLeave: 'later', reward: 'Reward: 🪙 3',
        lines: [['merchant', 'Welcome to Brindlewick, {name}! New in town, and not a coin to your name, by the look of you. Here — a few to start. I\'m the weaponsmith; food\'s at the stalls outside, sold by whoever made it. Folk around here will show you how we live: the sea, the market, the sword. Shall I send someone round?']],
        choices: [{ label: 'Show me around' }, { label: 'I know my way around', then: ['skipDay'] }],
      },
      { do: 'pay', from: 'merchant', coins: 3, memory: 'Your first day', say: '{fisher} the fisher will come and find you — they\'ll show you the ropes.' },
    ],
  },
  {
    // (the harpoon lesson: a bow and arrows, out to the end of the dock, then down under the water
    // with the fisher — the wizard's potion gives them both air — to spear a fish; beats/dive.js'
    // beats with from: 'dock', the spot under water out past its end — townGuide.js dockDive)
    id: 'harpoon', tag: 'First day', title: 'Spear a fish', failWaitS: 30, restartAt: 'do',
    downText: 'You went down — {fisher} got you back onto the dock. {fisher.He}\'ll want another go.',
    beats: [
      { do: 'seek', who: 'fisher', ifGone: 'done' },
      {
        do: 'talk', who: 'fisher', reward: 'Reward: 🪙 4',
        lines: [
          ['fisher', 'Come fishing, {name}! Not with a rod — the best of the catch round here is down under the water.'],
          ['fisher', 'Here — my old bow, and a few arrows. Each one\'s on a string: spear a fish and wind it in. Walk out to the end of the dock with me.'],
        ],
        choices: [{ label: 'Let\'s go', then: ['give:gun', 'walk:on'] }, LATER],
      },
      {
        do: 'goal', label: 'do', checkpoint: true, kind: 'there', at: 'dock', guide: 'fisher',
        progress: 'Walk out to the end of the dock with {fisher}',
        tips: [
          'Out to the far end of the dock — that\'s where the water gets deep.',
          'Bring the bow. Under the water it\'s the only thing that\'ll catch you a fish.',
        ],
      },
      // (picked up here from a save without the bow: handed over again)
      { do: 'giveItem', who: 'fisher', item: 'gun' },
      {
        do: 'say', who: 'fisher',
        lines: [
          'Now — a drop each of this. The wizard\'s potion: a bubble of air round our heads under water, till we\'re done.',
          'In you jump, then hold Dive to go under. Follow me!',
        ],
      },
      { do: 'potion', on: true },
      { do: 'diveOut', who: 'fisher', from: 'dock' },
      { do: 'diveLead', who: 'fisher', from: 'dock', to: 'dockFish', r: 5, text: 'Follow {fisher} under water' },
      {
        do: 'say', who: 'fisher',
        lines: [
          'See them? Hold the Bow to aim — let go and the arrow flies on its string.',
          'Spear one, then wind it in on the reel. Go on — try it.',
        ],
      },
      { do: 'diveFish', who: 'fisher', from: 'dock', at: 'dockFish', count: 2, text: 'Spear a fish with the bow — hold Bow to aim, let go to shoot' },
      { do: 'say', who: 'fisher', lines: ['That\'s it! A natural.', 'Back up we go.'] },
      { do: 'surface', who: 'fisher', from: 'dock', text: 'Swim back up to the surface' },
      { do: 'potion', on: false },
      { do: 'pay', from: 'fisher', coins: 4, memory: 'Our fishing' },
    ],
  },
  {
    id: 'cook', tag: 'First day', title: 'Cook your catch',
    beats: [
      { do: 'seek', who: 'fisher', ifGone: 'goto:do' },
      {
        do: 'talk', who: 'fisher', onLeave: 'next',
        lines: [['fisher', 'Ha, a fine catch! You\'re a natural, {name}. Now let\'s cook it. Raw fish won\'t do you much good — grilled over the town campfire it heals far more, and sells for more too. Follow me to the fire, then press Cook by the pot, pick the fish and stay close while it grills.']],
        choices: [{ label: 'Lead the way', then: ['walk:on'] }, { label: 'I\'ll find my own way', then: ['walk:off'] }],
      },
      {
        do: 'goal', label: 'do', checkpoint: true, kind: 'cook', n: 1, at: 'fire', guide: 'fisher',
        progress: 'Grill a fish at the campfire',
        tips: [
          'Walk up to the fire with your fish, press Cook and pick the Koi to grill it.',
          'Stay by the pot a few seconds while it cooks — wander off and it\'s ruined.',
          'Two veg make a stew, if you\'ve no fish — and a drumstick or an egg cooks too.',
        ],
      },
      { do: 'pay', from: 'fisher', coins: 3, memory: 'Our fishing', say: 'Smells good! Cooked food heals more, and the merchant pays more for it too.' },
    ],
  },
  {
    id: 'sell', tag: 'First day', title: 'Sell at the market',
    beats: [
      { do: 'seek', who: 'fisher', ifGone: 'goto:do' },
      {
        do: 'talk', who: 'fisher', onLeave: 'next',
        lines: [['fisher', 'Now let\'s turn your catch into coin. Come to the market stalls outside the shop: stand behind a free one, press Sell here, and folk come to you. I\'ll be your first customer.']],
        choices: [{ label: 'Lead the way', then: ['walk:on'] }, { label: 'I\'ll find my own way', then: ['walk:off'] }],
      },
      {
        do: 'goal', label: 'do', checkpoint: true, kind: 'sell', n: 1, at: 'stall', guide: 'fisher', guideBuys: true,
        progress: 'Stand behind a free market stall, press Sell here, then sell to me',
        tips: [
          'Walk round behind a free stall — the sign says so — and press Sell here. There are spots inside the shop too, along the side counters.',
          'Cooked food fetches more than raw.',
          'You can sell to us sellers too: talk to me and press Sell. We pay less than folk at a stall, mind.',
        ],
      },
      { do: 'pay', from: 'fisher', coins: 3, memory: 'Our fishing', say: 'There — coins in your pocket! Fish sells in the morning, veg in the afternoon. Stay at your stall and folk keep coming — you say yes or no to each.' },
    ],
  },
  {
    // (the merchant, from behind his counter: a sword, at a discount if the player's short)
    id: 'sword', tag: 'First day', title: 'Buy a sword',
    beats: [
      { do: 'unless', has: 'sword' },
      { do: 'seek', who: 'merchant', talkFrom: 6, ifGone: 'done' },
      {
        do: 'talk', who: 'merchant', reach: 7.5,
        lines: [['merchant', 'Coins in your pocket already, {name}! Now — you\'ll want a sword. It chops wood, keeps the bandits honest. {price}']],
        choices: [{ label: 'Buy the sword ({swordPrice} 🪙)', act: true, then: ['buySword'] }, LATER],
      },
      { do: 'pay', from: 'merchant', coins: 0, say: 'Mind where you swing it!' },
    ],
  },
  {
    // (the sheriff's sword practice before the night's raid: the Showdown tutorial's sword lessons
    // on the edge of town — beats/drill.js swordLesson; no blood while it runs)
    id: 'drill', tag: 'First day', title: 'Sword practice',
    beats: [
      { do: 'seek', who: 'sheriff', ifGone: 'done' },
      {
        do: 'talk', who: 'sheriff', reward: 'Reward: 🪙 5',
        lines: [
          ['sheriff', 'A word, {name}. I keep the law in Brindlewick. And there are raids here every night — bandits, out of the woods from their camp.'],
          ['sheriff', 'So let\'s see you with a sword. Come with me to the edge of town — we\'ll practise sword fighting.'],
        ],
        choices: [{ label: 'Let\'s practise', then: ['give:sword', 'walk:on'] }, LATER],
      },
      {
        do: 'goal', label: 'do', checkpoint: true, kind: 'there', at: 'drill', guide: 'sheriff',
        progress: 'Follow {sheriff} to the practice ground',
        tips: [
          'Out on the edge of town — the way the raids come in.',
          'Bring your sword.',
        ],
      },
      { do: 'say', who: 'sheriff', lines: ['Here\'ll do. Here\'s your sparring partner — blunted blades, nobody gets hurt.', 'Watch his guard, and mind his swings!'] },
      { do: 'swordLesson', who: 'sheriff' },
      {
        do: 'talk', who: 'sheriff', reach: 14,
        lines: [
          ['sheriff', 'Not bad, {name}! When the bandits come tonight, I\'ll come and find you — we\'ll hold them off together.'],
          ['sheriff', 'Mind — keep your blade sheathed in town, and the guards won\'t trouble you. And stay away from the bandit camp, way out past the edge of town. They\'ll warn you once. Then it\'s swords.'],
        ],
        choices: [{ label: 'Understood' }],
      },
      { do: 'pay', from: 'sheriff', coins: 5, memory: 'Your first day', say: 'Good. And {woodcutter} the woodcutter was asking after you — something about firewood.' },
    ],
  },
  {
    id: 'chop', tag: 'First day', title: 'Chop some wood',
    beats: [
      { do: 'seek', who: 'woodcutter', ifGone: 'goto:do' },
      {
        do: 'talk', who: 'woodcutter', reward: 'Reward: 🪙 5',
        lines: [['woodcutter', 'There you are, {name}! Ever felled a tree? Come on, I\'ll find you a good one. Sword out, swing at the trunk till it comes down — then hack a log in two for your wood.']],
        choices: [{ label: 'Show me', then: ['give:sword', 'walk:on'] }, LATER],
      },
      {
        do: 'goal', label: 'do', checkpoint: true, kind: 'wood', n: 1, at: 'tree', guide: 'woodcutter',
        progress: 'Chop down the tree, then split a log for wood',
        tips: [
          'Take your sword out and swing it at the trunk.',
          'Keep at it — a few good hits and over she goes.',
          'Once it\'s down, swing at a log to split it. Each one\'s a piece of wood.',
        ],
      },
      { do: 'pay', from: 'woodcutter', coins: 5, memory: 'Your first day', say: 'Ha! Timber! That\'s a woodcutter\'s work — wood always sells.' },
      {
        do: 'banner', title: 'SETTLED IN!', sub: 'You know your way around Brindlewick now',
        feed: 'That\'s your first day done. The town\'s yours to make a living in — or trouble. Someone will have work for you soon.',
      },
    ],
  },
];

// (old saves kept the first day's step by its index: the steps as they were then)
export const OLD_STEP_IDS = ['welcome', 'fish', 'cook', 'harvest', 'sell', 'camp', 'chop'];
// First-day quests since taken out (the rod fishing, the harvest, the sheriff's word) → a save at
// one goes on at the quest in its place (RENAMED), a save just after one at the quest after it (AFTER)
export const FIRST_DAY_RENAMED = { fish: 'harpoon', harvest: 'sell', camp: 'drill' };
export const FIRST_DAY_AFTER = { fish: 'harpoon', harvest: 'cook', camp: 'drill' };
