(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const canvas = $('field'), ctx = canvas.getContext('2d');
  const W = 480, H = 680, MAX_ALIVE = 40, THREAT_RATE = 30, BOSS_EVERY = 4;
  // Balance is authored through the 300s mark (threat 11). Past that, trash cadence eases
  // and the extra pressure comes from packs and specialists instead of a spawn-rate cliff.
  const LATE_THREAT = 12, LATE_SPAWN_FLOOR = .42, PACK_CHANCE = .35, PACK_ROOM = 18;
  const HIT_STOP_KILL = .035, HIT_STOP_BOSS = .09, SHAKE_HIT = 7, SHAKE_KILL = 2.4, SHAKE_BOSS = 10;
  const LANCER_DIVE_Y = 260, TANK_BREACH_Y = 540, WARDEN_STRIKE_RADIUS = 46, WARDEN_WINDUP = .7;
  const LANCER_WINDUP = .42, TANK_WINDUP = .5;
  const CARRIER_WINDUP = .45, CARRIER_LATE_WINDUP = .7;
  // Shots and strikes clip the defender at this reach. The strike ring uses the same number
  // so the mark covers every position that would take the hit.
  const PILOT_HIT_RADIUS = 13;
  // Contact clips the defender at a slightly wider body than shots and strikes.
  const PILOT_CONTACT_RADIUS = 15;
  // Rounds leave the barrel, not the defender's centre. Flight time uses that muzzle.
  const MUZZLE_REACH = 18;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  // Singularity's evolution bonuses, shared by the mechanics and the UI copy so the numbers
  // the player reads can never drift from the numbers the game uses.
  const SINGULARITY_PULL = 1.6, SINGULARITY_RANGE = 1.35;
  // The collapse well: every fourth volley opens a timed well that drags the pile into a
  // point and implodes. Pull and range are stronger multipliers on the magnet's own
  // constants, and the implosion scales with the radius² volume it swallowed.
  const SINGULARITY_WELL_EVERY = 4, SINGULARITY_WELL_LIFE = 1.2, SINGULARITY_WELL_RADIUS = 170;
  const SINGULARITY_WELL_PULL = 2.2, SINGULARITY_WELL_RANGE = 1.15;
  // Implosion: the crush scales with how many bodies were swallowed, so a full pile is
  // cleared instead of nudged. `CROWD` is how many extra bodies double the damage; `CORE`
  // is the radius saturated to max charge so the crush loop pays out immediately.
  const SINGULARITY_WELL_DAMAGE = 110, SINGULARITY_WELL_CROWD = 2, SINGULARITY_WELL_CORE = 60;
  // Absolute zero: a crawl plants a frost field. The field pulses slow stacks into every
  // body standing in it, then dumps a larger burst on expiry. The burst can finish a
  // shatter gap; it never deals damage of its own. The cap stops one volley from
  // wallpapering the lane, and a slot frees the moment a field expires.
  const ZERO_RADIUS = 130, ZERO_LIFE = 2.2, ZERO_PULSE = .45, ZERO_PULSE_STACKS = 2, ZERO_BURST_STACKS = 6, ZERO_CAP = 3;
  // Effects feed one master gain. Mute and the volume slider act there, never by tearing
  // the graph down. There is no music.
  const AUDIO_DEFAULTS = { volume: 1, sound: true };
  // One knob for how loud every effect is before the player's slider. The slider still
  // scales the master on top of this.
  const SFX_LEVEL = 80;
  // One voice per volley, so a rank-5 nine-round volley costs one sound rather than nine.
  const SHOT_TONES = {
    blaster: [650, .025, 'triangle', .009],
    gravity: [360, .05, 'sine', .008],
    cryo: [700, .04, 'sine', .01],
    rad: [620, .03, 'triangle', .008]
  };
  // Per-key rate limits in seconds. A mass kill or a belted field must not stack a dozen
  // voices into one frame.
  const SFX_GAP = { shot: .04, kill: .03, hit: .09, ui: .08, shatter: .05, mine: .05, blast: .07, zero: .08, heal: .2, dash: .1 };
  const SFX_KILL_PITCH = { drone: 150, runner: 220, tank: 110, lancer: 200, splitter: 130, medic: 140, howitzer: 120, mortar: 100, shard: 240, boss: 70 };
  const MEDIC_THREAT = 9, MEDIC_HEAL_RANGE = 92, MEDIC_HEAL = 10, MEDIC_HEAL_INTERVAL = 2.4, MEDIC_WINDUP = .5;
  const HOWITZER_THREAT = 12, HOWITZER_WINDUP = .55, HOWITZER_INTERVAL = 2.8, HOWITZER_SHOT_SPEED = 155, HOWITZER_SHOT_DAMAGE = 4, HOWITZER_MUZZLE = 18;
  // Mortars join after howitzers. The wind-up tracks the defender, then the blast locks so
  // a dash or a step out of the ring is a real dodge rather than a chase.
  const MORTAR_THREAT = 14, MORTAR_WINDUP = .7, MORTAR_LOCK = .45, MORTAR_INTERVAL = 3.2, MORTAR_RADIUS = 42, MORTAR_DAMAGE = 5;
  // One unified weapon system. A run locks exactly one of six weapons; its rank lives in
  // state.build[weaponId] and its evolution replaces the base at max rank plus one paired
  // passive. Passives are shared by every weapon, so the level-up pool is passives plus
  // the locked weapon's next rank plus its evolution once the gate is met.
  const upgrades = {
    pierce: { name: 'Phase rounds', icon: '➶', max: 3, description: 'Each projectile passes through one more enemy and asteroid-belt rocks grind faster. Exclusive with Volatile rounds.' },
    blast: { name: 'Volatile rounds', icon: '◈', max: 3, description: 'Projectiles explode on impact and asteroid-belt rocks detonate on contact. Each rank increases the blast radius. Exclusive with Phase rounds.' },
    repair: { name: 'Emergency repair', icon: '+', max: Infinity, description: 'Restore base integrity immediately, up to 100.' }
  };
  const oppositeRounds = { pierce: 'blast', blast: 'pierce' };
  const OVERDRIVE_SECONDS = 12, OVERDRIVE_RATE = 1.5;
  // These spend a level without adding a permanent rank to the build.
  const levelActions = {
    refit: { name: 'Refit rounds', icon: '⇄' },
    overdrive: { name: 'Overdrive', icon: '»' }
  };
  // After the locked weapon evolves, these fill any empty level-up slot. They never
  // replace the weapon track, rounds, repair, or Overdrive, so the authored early
  // pool stays the same and a late sheet still has a real choice.
  const BASE_MOVE_SPEED = 270, THRUSTER_STEP = .12, BULKHEAD_CUT = 1, BOUNTY_STEP = .1, CONTACT_DAMAGE = 3, DAMPER_CUT = 1, SCREEN_CUT = 1, STRIKE_DAMAGE = 8, BRACE_CUT = 1;
  const fieldSystems = {
    thrusters: { name: 'Thrusters', icon: '⇈', max: 3, description: 'The defender moves faster. Mines inherit the extra momentum.' },
    bulkheads: { name: 'Bulkheads', icon: '▣', max: 3, description: 'Ordinary leaks cost less integrity. A siege hull still hits for its full damage.' },
    bounty: { name: 'Bounty', icon: '✪', max: 3, description: 'Each kill pays more score. Replay targets count the boosted total.' },
    dampers: { name: 'Dampers', icon: '◇', max: 3, description: 'Contact hits cost less integrity, never below 1.' },
    screens: { name: 'Screens', icon: '▢', max: 3, description: 'Hostile shots cost less integrity, never below 1.' },
    braces: { name: 'Braces', icon: '⬡', max: 3, description: 'Warden strikes cost less integrity, never below 1.' }
  };
  const FIELD_SYSTEM_IDS = Object.keys(fieldSystems);
  // The dash is a base ability, so every weapon and the daily field share it. The guard
  // outlasts the burst slightly, so a landing beside a hull is not an instant hit.
  const DASH_SECONDS = .16, DASH_RATE = 3.5, DASH_GUARD = .3, DASH_COOLDOWN = 4;
  // A drag this close to the finger counts as caught up, so it no longer names a direction.
  const DASH_POINTER_SLACK = 6;
  // Sits outside the 28 px guard ring so both stay readable at once.
  const DASH_RING_RADIUS = 34;
  const DASH_KEYS = ['ShiftLeft', 'ShiftRight', 'KeyE'];
  const PILOT_BOUNDS = { left: 30, right: 450, top: 85, bottom: 593 };
  // `interval` is seconds between activations; `fire` mutates the world. Rank scaling is
  // read through weaponRank(), which treats an unranked weapon as rank 1 and lets an
  // evolved weapon inherit its base's maxed rank. Evolutions have the same shape and
  // delegate to the base weapon's fire; their unique effect lives in the shared mechanics.
  const weapons = {
    blaster: {
      name: 'Blaster', icon: '✦', tag: 'PHYSICAL', max: 5, interval: 1,
      blurb: 'Aimed bursts that widen each rank. Tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic. Evolves into the Arc laser.',
      description: 'Aimed bursts. Ranks 1→5 widen the volley 1×1, 1×2, 2×2, 2×3, 3×3. Rounds grow with threat. Tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic. Evolves into the Arc laser.',
      fire(weapon, target) {
        if (firePattern(weapon, target, 'blaster', fireInterval())) shotSound('blaster');
      }
    },
    gravity: {
      name: 'Gravity', icon: '◉', tag: 'GRAVITY', max: 5, interval: 1,
      blurb: 'Charged rounds pull enemies together until they crush. Tracks a siege hull so a charged carrier can gather lighter hulls.',
      description: 'Aimed rounds charge enemies; ranks widen the volley and add bursts. Charged enemies pull each other together, collide as solid bodies, and crush on contact. Pull and separation keep every body inside the lane, and sway stays on the portrait at that edge. A siege hull holds its lane when a charged hull or a collision would haul it toward the outpost. While a siege hull is on the field, aim stays on that hull so a charged carrier can gather lighter hulls. A medic comes next, then a howitzer, then a mortar, then the nearest hull.',
      fire(weapon, target) {
        if (!firePattern(weapon, target, 'gravity', 1)) return false;
        shotSound('gravity');
        return true;
      }
    },
    cryo: {
      name: 'Cryo', icon: '❆', tag: 'CRYO', max: 5, interval: .9,
      blurb: 'Frost stacks slow a target to a crawl, then shatter it. Tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic.',
      description: 'Aimed frost volleys (1×1, 1×2, 2×2, 2×3, 3×3 at ranks 1–5) that stack slow on impact and in a burst. Each stack slows less than the last. At speed 10 the target crawls; the shatter waits longer as threat and the volley grow. No direct damage. Tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic.',
      fire(weapon, target) {
        if (firePattern(weapon, target, 'cryo', .9)) shotSound('cryo');
      }
    },
    rad: {
      name: 'Rad', icon: '☣', tag: 'RAD', max: 5, interval: 1,
      blurb: 'Radiation stacks ramp damage. Aims at the leak risk, then a covering medic. Hunts a winding howitzer or a locking mortar when that shot or blast lands before the leak.',
      description: 'Aimed rounds add permanent radiation stacks; ranks widen the volley and add bursts. Damage ramps with every stack, and auto-aim targets the enemy about to leak. If a medic restore covers that burn, aim hunts the medic. A winding howitzer or a locking mortar takes the lock when that shot or blast lands before the leak.',
      fire(weapon, target) {
        if (firePattern(weapon, target, 'rad', 1)) shotSound('rad');
      }
    },
    orbit: {
      name: 'Asteroid belt', icon: '☄', tag: 'BELT', max: 5, interval: .25,
      blurb: 'Orbiting rocks grind anything they touch. No aim needed.',
      description: 'Rocks orbit your defender and grind enemies they touch. Ranks add rocks. Contact grows with threat. No aim required. Evolves into the Planetary ring.',
      fire(weapon) {
        const damage = orbitDamage(), rocks = orbitRockPositions(weapon);
        const interval = orbitHitInterval(), splash = orbitSplashRadius();
        for (const enemy of state.enemies) {
          if (enemy.hp <= 0 || enemy.y < 0 || (enemy.orbitClock || 0) > 0) continue;
          for (const rock of rocks) {
            if (Math.hypot(enemy.x - rock.x, enemy.y - rock.y) > ORBIT_ROCK_RADIUS + enemy.radius) continue;
            // Bigger bodies grind harder, so tanks and siege carriers stay relevant
            // without overkill on trash.
            hit(enemy, damage * (1 + enemy.radius / 20));
            enemy.orbitClock = interval;
            // Volatile rounds: the rock detonates on contact, chipping everything around it.
            if (splash) {
              state.effects.push({ x: rock.x, y: rock.y, radius: splash, life: .4, belt: true });
              for (const nearby of state.enemies) {
                if (nearby === enemy || nearby.hp <= 0 || distance(nearby, rock) > splash + nearby.radius) continue;
                hit(nearby, orbitSplashDamage() * (1 + nearby.radius / 20));
              }
            }
            state.particles.push({ x: rock.x, y: rock.y, vx: 0, vy: 0, life: .2, color: '#c9b6ff' });
            sfx('hit', 520, .02, 'square', .004);
            break;
          }
        }
      }
    },
    mines: {
      name: 'Mines', icon: '✸', tag: 'MINES', max: 5, interval: 1,
      blurb: 'Rear charges roll with you and blast on contact. Faces the lead, tracking a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic.',
      description: 'Drops armed charges behind you that roll with your momentum. The layer faces the lead, tracking a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic. Enemies that touch a charge take blast damage that grows with threat. Phase rounds reach out, Volatile rounds leave the ground hot.',
      fire(weapon) {
        if (weapon.cooldown > 1e-9) return;
        const pilot = state.pilot, rankNow = mineRank();
        // Spread drops across a rear arc so a stationary build covers the whole lane.
        weapon.phase = ((weapon.phase || 0) + 1) % 5;
        // From rank 4 the layer drops two charges per cycle into mirrored slots, so the arc
        // fills twice as fast without changing the cadence.
        const slots = rankNow >= 4 ? [weapon.phase, (weapon.phase + 3) % 5] : [weapon.phase];
        for (const slot of slots) dropMine(mineAt(pilot, (slot - 2) * MINE_LATERAL, rankNow));
        weapon.cooldown = weapons.mines.interval; mineDropSound();
      }
    }
  };
  const WEAPON_IDS = ['blaster', 'gravity', 'cryo', 'rad', 'orbit', 'mines'];
  const evolutionReady = (evoId, from, passive) => rank(evoId) === 0
    && rank(from) >= weapons[from].max && rank(passive) > 0;
  const evolutions = {
    arc: {
      name: 'Arc laser', icon: '⚡', tag: 'ARC', max: 1, interval: .2, from: 'blaster', requires: 'pierce',
      description: 'Replaces your blaster with a beam that pierces every enemy along the aim line. It tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic, grows with threat and fires five times a second before Overdrive.',
      ready: () => evolutionReady('arc', 'blaster', 'pierce'),
      fire(weapon, target) {
        if (weapon.cooldown > 1e-9 || !target) return;
        const pilot = state.pilot;
        const angle = Math.atan2(target.y - pilot.y, target.x - pilot.x);
        pilot.angle = angle;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        for (const enemy of state.enemies) {
          if (enemy.hp <= 0 || enemy.y < 0) continue;
          const dx = enemy.x - pilot.x, dy = enemy.y - pilot.y;
          const along = dx * cos + dy * sin;
          if (along < -enemy.radius || along > ARC_RANGE) continue;
          const across = Math.abs(-dx * sin + dy * cos);
          if (across > ARC_HALF_WIDTH + enemy.radius) continue;
          hit(enemy, arcDamage());
        }
        state.effects.push({ x: pilot.x, y: pilot.y, angle, length: ARC_RANGE, life: .12, beam: true, halfWidth: ARC_HALF_WIDTH });
        weapon.cooldown = ARC_INTERVAL; sfx('shot', 900, .02, 'sawtooth', .004);
      }
    },
    singularity: {
      name: 'Singularity', icon: '◉', tag: 'SINGULARITY', max: 1, interval: 1, from: 'gravity', requires: 'blast',
      description: 'Gravity rounds gain a ' + SINGULARITY_PULL + '× pull force over a ' + SINGULARITY_RANGE + '× wider range, and every ' + SINGULARITY_WELL_EVERY + 'th volley opens a collapse well that drags the pile into a point and implodes it. Tracks a siege hull, then a medic, then a howitzer, then a mortar.',
      ready: () => evolutionReady('singularity', 'gravity', 'blast'),
      fire(weapon, target) {
        // The volley counter lives on the weapon instance, which syncWeapons() recreates on
        // evolution, so it starts at zero without any reset code.
        if (!weapons.gravity.fire(weapon, target)) return;
        weapon.volleys = (weapon.volleys || 0) + 1;
        if (weapon.volleys % SINGULARITY_WELL_EVERY === 0) {
          // The well opens where the volley lands, not on the hull where it stands.
          const lead = aimLeadPoint(target) || target;
          openWell(lead.x, lead.y);
        }
      }
    },
    absolute: {
      name: 'Absolute zero', icon: '❄', tag: 'ABSOLUTE ZERO', max: 1, interval: .9, from: 'cryo', requires: 'blast',
      description: 'A crawl opens a ' + ZERO_RADIUS + ' px frost field for ' + ZERO_LIFE + 's. The field pulses '
        + ZERO_PULSE_STACKS + ' slow stacks every ' + ZERO_PULSE + 's, then dumps ' + ZERO_BURST_STACKS
        + ' when it expires. Up to ' + ZERO_CAP + ' fields at once. Tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic.',
      ready: () => evolutionReady('absolute', 'cryo', 'blast'),
      // The volley stays Cryo's. The evolution is the frost field planted when a crawl starts.
      fire(weapon, target) { weapons.cryo.fire(weapon, target); }
    },
    meltdown: {
      name: 'Meltdown', icon: '☢', tag: 'MELTDOWN', max: 1, interval: 1, from: 'rad', requires: 'pierce',
      description: 'Radiation ticks faster and spreads to nearby enemies when a host dies. Hunts a covering medic. A winding howitzer or a locking mortar takes the lock when that shot or blast lands before the leak.',
      ready: () => evolutionReady('meltdown', 'rad', 'pierce'),
      fire(weapon, target) { weapons.rad.fire(weapon, target); }
    },
    twin: {
      name: 'Planetary ring', icon: '◍', tag: 'RING', max: 1, interval: .25, from: 'orbit', requires: 'blast',
      description: 'A full belt of six rocks encircles the defender, spinning faster and grinding harder.',
      ready: () => evolutionReady('twin', 'orbit', 'blast'),
      fire(weapon) { weapons.orbit.fire(weapon); }
    },
    cluster: {
      name: 'Cluster mines', icon: '✹', tag: 'CLUSTER MINES', max: 1, interval: 1, from: 'mines', requires: 'blast',
      description: 'Detonating a charge scatters two smaller sub-charges around the blast. Faces the lead, tracking a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic.',
      ready: () => evolutionReady('cluster', 'mines', 'blast'),
      fire(weapon) { weapons.mines.fire(weapon); }
    }
  };
  const EVOLUTION_IDS = Object.keys(evolutions);
  const evolutionIdFor = weapon => EVOLUTION_IDS.find(id => evolutions[id].from === weapon);
  const upgradeData = id => upgrades[id] || fieldSystems[id] || weapons[id] || evolutions[id] || levelActions[id];
  const keys = new Set();
  let state, paused = false, pointer = null, last = 0, elapsed = 0, bannerTimer, copyFlashTimer;
  let manualHold = false;
  let soundEnabled = AUDIO_DEFAULTS.sound, volume = AUDIO_DEFAULTS.volume;
  const RESTART_CONFIRM = 2.5;
  let restartArmed = false, restartConfirm = 0;
  let replayArmed = null, replayConfirm = 0;
  let best = 0;
  try { best = Number(localStorage.getItem('skyhold-survivor-best')) || 0; } catch { /* Storage is optional. */ }
  const SETTINGS_KEY = 'skyhold-survivor-settings';
  // Retention lives in local storage only. Seeds replay the hostile stream. Records never
  // buff combat on their own; hangar doctrines are opt-in and stay off the daily field.
  const HISTORY_KEY = 'skyhold-survivor-history', RECORDS_KEY = 'skyhold-survivor-records';
  const HANGAR_KEY = 'skyhold-survivor-hangar';
  const HISTORY_LIMIT = 8;
  const SPAWN_SALT = 0x9e3779b9, OFFER_SALT = 0x85ebca6b;
  const SECOND_WIND_HEALTH = 10;
  const DOCTRINE_MAX = 4;
  const doctrines = {
    reroll: { name: 'Choice reroll', icon: '↻', cost: 50, description: 'Redraw offers when another upgrade is available. Each rank adds one redraw per run.' },
    scavenger: { name: 'Scavenger', icon: '✧', cost: 80, description: 'Kills grant extra XP. Each rank adds 5% more. Daily runs leave this in the hangar.' },
    secondWind: { name: 'Second wind', icon: '✚', cost: 120, description: 'A lethal hit leaves 10 integrity. Each rank holds one more lethal hit.' },
    spotter: { name: 'Spotter', icon: '⌖', cost: 160, description: 'Leak warnings start earlier. Each rank starts them sooner. Daily runs leave this in the hangar.' },
    fieldKit: { name: 'Field kit', icon: '✛', cost: 180, description: 'Emergency repair restores 50 integrity, then 8 more per extra rank. Daily runs leave this in the hangar.' },
    sealant: { name: 'Sealant', icon: '▤', cost: 220, description: 'Ordinary leaks cost half. Each rank covers one more leak. Siege hulls stay full. Daily runs leave this in the hangar.' }
  };
  const REPAIR_BASE = 35, REPAIR_KIT = 50, REPAIR_KIT_STEP = 8;
  const SPOTTER_WARN_SECONDS = 2.4, SPOTTER_WARN_Y = 520, SPOTTER_RANK_SECONDS = .4, SPOTTER_RANK_Y = 20;
  const DOCTRINE_IDS = Object.keys(doctrines);
  let autoFire = true;
  // null follows the OS reduced-motion preference. A toggle writes an explicit override.
  let motionOverride = null;
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    if (typeof saved.autoFire === 'boolean') autoFire = saved.autoFire;
    // Older saves may still carry `music`; it is ignored. Missing keys fall back to defaults.
    if (typeof saved.sound === 'boolean') soundEnabled = saved.sound;
    if (typeof saved.volume === 'number' && Number.isFinite(saved.volume)) volume = clamp(saved.volume, 0, 1);
    if (typeof saved.motion === 'boolean') motionOverride = saved.motion;
  } catch { /* Settings are optional. */ }
  function saveSettings() {
    const payload = { autoFire, sound: soundEnabled, volume };
    if (typeof motionOverride === 'boolean') payload.motion = motionOverride;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(payload)); } catch { /* Play without persistence. */ }
  }
  function osPrefersReducedMotion() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function motionOn() {
    if (typeof motionOverride === 'boolean') return motionOverride;
    return !osPrefersReducedMotion();
  }
  function hashSeed(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }
  function formatSeed(seed) { return (seed >>> 0).toString(16).toUpperCase().padStart(8, '0'); }
  function todayStamp(now) {
    const date = now || (typeof Date === 'function' ? new Date() : null);
    if (!date || typeof date.toISOString !== 'function') return '1970-01-01';
    return date.toISOString().slice(0, 10);
  }
  function dailySeed(day = todayStamp()) { return hashSeed('skyhold-daily-' + day); }
  function parseSeed(text) {
    const raw = String(text || '').trim();
    if (!raw) return null;
    if (/^daily$/i.test(raw)) return dailySeed();
    if (/^[0-9a-fA-F]{1,8}$/.test(raw)) return parseInt(raw, 16) >>> 0;
    if (/^\d{1,10}$/.test(raw)) return Number(raw) >>> 0;
    return hashSeed(raw);
  }
  // Mulberry32: a small deterministic stream. Spawn and offers get separate salts so a
  // faster kill rate, which only changes when level-up offers are drawn, cannot reshuffle
  // the hostile wave a seed is meant to replay.
  function makeRng(seed) {
    let cursor = seed >>> 0;
    return () => {
      cursor |= 0; cursor = cursor + 0x6D2B79F5 | 0;
      let next = Math.imul(cursor ^ cursor >>> 15, 1 | cursor);
      next = next + Math.imul(next ^ next >>> 7, 61 | next) ^ next;
      return ((next ^ next >>> 14) >>> 0) / 4294967296;
    };
  }
  function freshSeed() {
    // Tests stub Math.random, so a "random" seed stays deterministic inside the suite.
    return (Math.floor(Math.random() * 0x100000000) ^ hashSeed(String(Math.random()))) >>> 0;
  }
  let runSeed = 0, runMode = 'free', runDay = '';
  let spawnRng = Math.random, offerRng = Math.random;
  let pendingSeed = null, pendingMode = 'free';
  const LAST_KEY = 'skyhold-survivor-last';
  let lastRun = null, shareBooted = false, shareWeapon = null;
  function armRunRng(seed, mode, day) {
    runSeed = seed >>> 0; runMode = mode; runDay = day || '';
    spawnRng = makeRng(runSeed ^ SPAWN_SALT);
    offerRng = makeRng(runSeed ^ OFFER_SALT);
  }
  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch { return fallback; }
  }
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Play without persistence. */ }
  }
  function loadHistory() {
    const saved = readJson(HISTORY_KEY, []);
    return Array.isArray(saved) ? saved.filter(entry => entry && typeof entry === 'object').slice(0, HISTORY_LIMIT) : [];
  }
  function loadRecords() {
    const parsed = readJson(RECORDS_KEY, {});
    const saved = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    const weaponsSaved = saved.weapons && typeof saved.weapons === 'object' && !Array.isArray(saved.weapons) ? saved.weapons : {};
    const daily = saved.daily && typeof saved.daily === 'object' ? saved.daily : { day: '', best: 0 };
    return {
      runs: Number(saved.runs) || 0,
      weapons: weaponsSaved,
      daily: { day: typeof daily.day === 'string' ? daily.day : '', best: Number(daily.best) || 0 }
    };
  }
  function loadLastRun() {
    const saved = readJson(LAST_KEY, null);
    if (!saved || typeof saved !== 'object' || !weapons[saved.weapon]) return null;
    const seed = Number(saved.seed);
    if (!Number.isFinite(seed)) return null;
    return { seed: seed >>> 0, mode: saved.mode === 'daily' ? 'daily' : saved.mode === 'seeded' ? 'seeded' : 'free',
      weapon: saved.weapon, day: saved.day || '', score: saved.score };
  }
  function saveLastRun() {
    if (lastRun) writeJson(LAST_KEY, lastRun);
  }
  lastRun = loadLastRun();
  let sorties = loadHistory();
  let records = loadRecords();
  function weaponRecord(id) {
    const saved = records.weapons[id] || {};
    return { best: Number(saved.best) || 0, threat: Number(saved.threat) || 0, evolved: !!saved.evolved };
  }
  function dailyBest(day = todayStamp()) {
    return records.daily.day === day ? records.daily.best : 0;
  }
  function loadHangar() {
    const parsed = readJson(HANGAR_KEY, {});
    const saved = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    const owned = {}, equipped = {}, ranks = {};
    for (const id of DOCTRINE_IDS) {
      owned[id] = !!(saved.owned && saved.owned[id]);
      equipped[id] = owned[id] && !!(saved.equipped && saved.equipped[id]);
      // Older saves only stored owned flags. Those doctrines stay at rank 1.
      const savedRank = saved.ranks && saved.ranks[id];
      ranks[id] = owned[id] ? clamp(Math.floor(Number(savedRank) || 1), 1, DOCTRINE_MAX) : 0;
    }
    return { salvage: Math.max(0, Number(saved.salvage) || 0), owned, equipped, ranks };
  }
  let hangar = loadHangar();
  let lastSalvage = 0;
  function saveHangar() { writeJson(HANGAR_KEY, hangar); }
  function hangarRank(id) {
    if (!hangar.owned[id]) return 0;
    return clamp(Math.floor(Number(hangar.ranks && hangar.ranks[id]) || 1), 1, DOCTRINE_MAX);
  }
  function nextRankCost(id) {
    const data = doctrines[id];
    const rankNow = hangarRank(id);
    if (!data || rankNow <= 0 || rankNow >= DOCTRINE_MAX) return 0;
    return data.cost * (rankNow + 1);
  }
  function doctrineOn(id) {
    return doctrineRank(id) > 0;
  }
  function doctrineRank(id) {
    return state && state.kitRank ? state.kitRank[id] || 0 : 0;
  }
  function snapshotKit(mode) {
    const kit = {};
    // Daily is a shared field. Hangar doctrines stay equipped for the next free run,
    // but they do not change today's UTC sortie.
    for (const id of DOCTRINE_IDS) kit[id] = mode !== 'daily' && hangar.owned[id] && hangar.equipped[id];
    return kit;
  }
  function snapshotKitRank(mode) {
    const ranks = {};
    for (const id of DOCTRINE_IDS) {
      ranks[id] = mode !== 'daily' && hangar.owned[id] && hangar.equipped[id] ? hangarRank(id) : 0;
    }
    return ranks;
  }
  function salvageFor(entry) {
    return Math.max(8, Math.floor((entry.score || 0) / 10) + (entry.threat || 1) * 6 + (entry.evolved ? 30 : 0));
  }
  const stars = Array.from({ length: 65 }, (_, i) => ({ x: (i * 137.7) % W, y: (i * 83.3) % H, size: i % 4 === 0 ? 1.6 : .8 }));
  const rank = id => state.build[id] || 0;
  const nextLevelXP = level => 18 + (level - 1) * 12;
  const weaponDamage = () => 40;
  const fireInterval = () => 1;
  // Hull HP and weapon damage share this curve. Carrier speed does not, so flat late
  // damage could chip a siege hull and still watch it leak. Threat 1 stays on the
  // authored numbers.
  const hullScale = () => 1 + (Math.max(1, (state && state.threat) || 1) - 1) * .22;
  const blasterDamage = () => weaponDamage() * hullScale();
  // One blaster shot per tick, five ticks a second, scaled with threat so a focused beam
  // can burn a carrier down well before it reaches the outpost.
  const arcDamage = () => weaponDamage() * hullScale();
  const ARC_INTERVAL = .2, ARC_RANGE = 620, ARC_HALF_WIDTH = 12;
  const orbitDamage = () => (weaponDamage() * .9 + (weaponRank('orbit') - 1) * 12) * (rank('twin') > 0 ? 1.25 : 1) * hullScale();
  // The locked weapon is the run's only weapon; an owned evolution replaces it.
  function activeWeaponId() {
    for (const id of EVOLUTION_IDS) if (rank(id) > 0) return id;
    return state.weaponId;
  }
  // Base weapons scale off their rank. An evolved weapon inherits its base's maxed rank so
  // per-hit values and the rank-5 volley pattern survive the replace.
  function weaponRank(id) {
    const own = rank(id);
    if (own > 0) return own;
    const active = state && state.phase !== 'ready' ? activeWeaponId() : null;
    return active && evolutions[active] && evolutions[active].from === id ? weapons[id].max : 1;
  }
  // Bullet weapons rank their way through the same shot pattern:
  // 1×1, 1×2, 2×2, 2×3, 3×3 at ranks 1–5.
  const PATTERN_BY_RANK = [
    { bursts: 1, parallel: 1 },
    { bursts: 1, parallel: 2 },
    { bursts: 2, parallel: 2 },
    { bursts: 2, parallel: 3 },
    { bursts: 3, parallel: 3 }
  ];
  const patternBase = id => id === 'absolute' ? 'cryo'
    : id === 'singularity' ? 'gravity'
    : id === 'meltdown' ? 'rad' : id;
  const BULLET_WEAPONS = ['blaster', 'cryo', 'gravity', 'rad', 'absolute', 'singularity', 'meltdown'];
  const isBulletWeapon = id => BULLET_WEAPONS.includes(id);
  const shotPattern = (id = 'blaster') => {
    const base = patternBase(id);
    const rankNow = clamp(weaponRank(base), 1, weapons[base].max);
    return PATTERN_BY_RANK[rankNow - 1];
  };
  const moveSpeed = () => BASE_MOVE_SPEED * (1 + THRUSTER_STEP * rank('thrusters'));
  const leakIsSiege = enemy => !!(enemy && (enemy.type === 'boss' || enemy.role === 'carrier' || enemy.role === 'warden'));
  function leakCost(enemy) {
    const raw = enemy && enemy.damage || 0;
    if (leakIsSiege(enemy)) return raw;
    return Math.max(1, raw - BULKHEAD_CUT * rank('bulkheads'));
  }
  function sealedLeakCost(enemy) {
    const cost = leakCost(enemy);
    if (!(state.sealant > 0) || leakIsSiege(enemy)) return cost;
    state.sealant--;
    return Math.max(1, Math.ceil(cost / 2));
  }
  function killScore(enemy) {
    return Math.round((enemy.xp || 0) * 20 * (1 + BOUNTY_STEP * rank('bounty')));
  }
  const contactCost = () => Math.max(1, CONTACT_DAMAGE - DAMPER_CUT * rank('dampers'));
  const shotCost = damage => Math.max(1, (damage || 0) - SCREEN_CUT * rank('screens'));
  const strikeCost = () => Math.max(1, STRIKE_DAMAGE - BRACE_CUT * rank('braces'));
  function spawnDelay(threat) {
    const early = Math.max(.3, 1.2 - threat * .06);
    if (threat < LATE_THREAT) return early;
    // Threat 11 still uses the early curve. From threat 12 the interval falls slowly and
    // never reaches the old .3s floor, so a long run stays readable.
    const held = Math.max(.3, 1.2 - (LATE_THREAT - 1) * .06);
    return Math.max(LATE_SPAWN_FLOOR, held - (threat - (LATE_THREAT - 1)) * .02);
  }

  function reset() {
    if (state && (state.phase === 'combat' || state.phase === 'upgrade')) recordRun();
    state = { phase: 'ready', weaponId: null, health: 100, score: 0, kills: 0, level: 1, xp: 0, build: {},
      enemies: [], bullets: [], mines: [], burns: [], wells: [], zeros: [], particles: [], effects: [], spawnClock: .6,
      pendingShards: [], hitStop: 0, shake: 0, seed: null, mode: 'free', day: '', logged: false,
      replayScore: null, losses: { leak: 0, contact: 0, shot: 0, strike: 0 },
      kit: {}, kitRank: {}, rerolls: 0, secondWind: 0, sealant: 0, feed: [], eliteNoted: false,
      packNoted: false, shedNoted: false, shatterNoted: false, zeroNoted: false,
      zeroBurstNoted: false, wellNoted: false, wellImplodeNoted: false,
      mineCapNoted: false, zeroCapNoted: false, wardenMissNoted: false, fieldFullNoted: false,
      medicNoted: false, medicHealNoted: false, howitzerNoted: false, mortarNoted: false,
      pilot: { x: 240, y: 545, hitTimer: 0, hitWindow: 0, angle: -Math.PI / 2, vx: 0, vy: 0 },
      dash: { time: 0, cooldown: 0, x: 0, y: 0, heading: null },
      weapons: [], runTime: 0, threat: 1, choices: [], overdrive: 0, integrityWarned: false };
    paused = false; keys.clear(); pointer = null; manualHold = false; restartArmed = false; restartConfirm = 0;
    replayArmed = null; replayConfirm = 0;
    pendingSeed = null; pendingMode = 'free';
    if ($('seed-input')) $('seed-input').value = '';
    if (!shareBooted) { shareBooted = true; applyShareUrl(); }
    armRunRng(freshSeed(), 'free', '');
    clearTimeout(bannerTimer); $('banner').classList.remove('visible');
    $('auto-fire').checked = autoFire; closeUpgrade();
    overlay('ONE PILOT. SIX WEAPONS.', 'Choose your<br>weapon.',
      'Your weapon aims and fires automatically. Pick one of six — tap a card or press 1–6, including the numpad. Each card names the passive that weapon pairs with to evolve, and aimed cards name the siege, howitzer, mortar, and medic lock. It stays locked until you restart. Dodge, earn XP, rank it up, and evolve it. Keep the base alive.',
      'Start surviving', 'AUTO AIM · LOCKED WEAPON · EVOLUTIONS');
    renderWeaponPicker(); showWeaponPicker();
    message('Pick a weapon. It is locked for this run.');
    renderLoadout(); updateUI();
    renderAudioUI();
    renderMotionUI();
    renderHistory();
    renderHangar();
    if (shareWeapon && state.phase === 'ready') {
      const id = shareWeapon; shareWeapon = null;
      chooseWeapon(id);
    }
  }

  function setOverlayMode(mode) {
    const layer = $('overlay');
    if (!layer || !layer.classList) return;
    layer.classList.remove('picking');
    layer.classList.remove('paused-field');
    layer.classList.remove('lost-field');
    if (mode) layer.classList.add(mode);
  }
  function overlay(kicker, title, text, action, note) {
    $('overlay-kicker').textContent = kicker; $('overlay-title').innerHTML = title;
    $('overlay-text').textContent = text; $('overlay-action').innerHTML = action + ' <span>→</span>';
    $('overlay-note').textContent = note; $('overlay').hidden = false;
    $('overlay').scrollTop = 0;
    $('damage-report').hidden = true;
    $('replay-result').hidden = true;
    setOverlayMode('');
    if ($('overlay-replay')) $('overlay-replay').hidden = true;
    if ($('overlay-restart')) $('overlay-restart').hidden = true;
  }
  function renderWeaponPicker() {
    const picker = $('class-picker'); picker.replaceChildren();
    for (const [index, id] of WEAPON_IDS.entries()) {
      const data = weapons[id], card = document.createElement('button');
      card.className = 'class-card'; card.dataset.weaponId = id; card.type = 'button';
      card.title = data.description;
      if (state.weaponId === id) card.classList.add('selected');
      const slot = document.createElement('span'); slot.className = 'class-key'; slot.textContent = String(index + 1);
      const icon = document.createElement('span'); icon.className = 'class-icon'; icon.textContent = data.icon;
      const name = document.createElement('strong'); name.textContent = data.name;
      const tag = document.createElement('span'); tag.className = 'class-tag'; tag.textContent = data.tag;
      const description = document.createElement('span'); description.className = 'class-description';
      const evoId = evolutionIdFor(id);
      const pair = evoId ? upgrades[evolutions[evoId].requires] : null;
      description.textContent = (data.blurb || data.description) + (pair ? ' Pairs with ' + pair.name + '.' : '');
      const record = weaponRecord(id);
      const meta = document.createElement('span'); meta.className = 'class-record';
      meta.textContent = record.best
        ? 'BEST ' + record.best.toLocaleString() + ' · THREAT ' + record.threat + (record.evolved ? ' · EVOLVED' : '')
        : 'NO SORTIE YET';
      if (lastRun && lastRun.weapon === id) {
        card.classList.add('last');
        meta.textContent += ' · LAST';
      }
      if (shareWeapon === id) {
        card.classList.add('selected');
        meta.textContent += ' · SHARED';
      }
      card.append(slot, icon, tag, name, description, meta);
      card.addEventListener('click', () => chooseWeapon(id));
      picker.append(card);
    }
    picker.hidden = false;
    renderSeedPanel();
  }
  function showWeaponPicker() {
    const picker = $('class-picker'); picker.hidden = false; $('overlay-action').hidden = true;
    if ($('seed-panel')) $('seed-panel').hidden = false;
    if ($('overlay-replay')) {
      const canReplay = !!(lastRun && lastRun.weapon);
      $('overlay-replay').hidden = !canReplay;
      $('overlay-replay').textContent = 'Replay last sortie';
    }
    setOverlayMode('picking');
  }
  function hideWeaponPicker() {
    $('class-picker').hidden = true; $('overlay-action').hidden = false;
    if ($('seed-panel')) $('seed-panel').hidden = true;
    setOverlayMode('');
  }
  function renderSeedPanel() {
    const panel = $('seed-panel'), input = $('seed-input'), daily = $('daily-run'), note = $('seed-note');
    if (!panel) return;
    panel.hidden = state.phase !== 'ready';
    if (input && pendingMode !== 'daily' && pendingSeed == null && !input.value) input.placeholder = 'RANDOM';
    if (daily) {
      daily.setAttribute('aria-pressed', String(pendingMode === 'daily'));
      daily.textContent = pendingMode === 'daily' ? 'Daily armed' : 'Daily run';
    }
    if (note) {
      const day = todayStamp();
      const resetIn = dailyResetLabel();
      note.textContent = pendingMode === 'daily'
        ? 'DAILY ' + day + ' · SEED ' + formatSeed(dailySeed(day)) + ' · BEST ' + dailyBest(day).toLocaleString()
          + (resetIn ? ' · RESETS IN ' + resetIn : '')
        : 'Leave the seed blank for a new field. Daily uses the UTC date.';
    }
    renderRunHud();
    writeShareUrl();
  }
  function typedSeed() {
    const typed = $('seed-input') ? String($('seed-input').value || '').trim() : '';
    return typed ? parseSeed(typed) : null;
  }
  function visibleSeedLabel() {
    const seed = seedToCopy();
    if (state.mode !== 'daily' && pendingMode !== 'daily') return 'SEED ' + (seed || '—');
    const expired = state.day && state.day !== todayStamp();
    return 'DAILY ' + seed + ' · ' + (expired ? state.day : dailyResetLabel());
  }
  function sortieNote() {
    const id = state.weaponId ? activeWeaponId() : null;
    const name = id ? String(upgradeData(id).name || id).toUpperCase() : '';
    const seed = (state.mode === 'daily' ? 'DAILY ' : 'SEED ') + formatSeed(state.seed);
    return [name, seed, 'THREAT ' + (state.threat || 1), 'INTEGRITY ' + Math.ceil(state.health) + '%'].filter(Boolean).join(' · ');
  }
  function shareParams() {
    const search = typeof location !== 'undefined' ? String(location.search || '') : '';
    const params = {};
    try {
      for (const part of search.replace(/^\?/, '').split('&')) {
        if (!part) continue;
        const split = part.indexOf('=');
        const key = decodeURIComponent(split < 0 ? part : part.slice(0, split));
        const value = decodeURIComponent(split < 0 ? '' : part.slice(split + 1));
        params[key] = value;
      }
    } catch { return {}; }
    return params;
  }
  // Build from the field, not the address bar: replaceState can be unavailable
  // and a daily sortie can outlive the UTC date it started on.
  function shareQuery() {
    const seed = seedToCopy();
    if (!seed) return '';
    const daily = pendingMode === 'daily' || (state.mode === 'daily' && state.day === todayStamp());
    const weapon = state.weaponId || shareWeapon;
    return (daily ? '?daily=1' : '?seed=' + seed) + (weapon ? '&weapon=' + weapon : '');
  }
  let copyAttempt = 0, currentQuery = null;
  function writeShareUrl() {
    const query = shareQuery();
    if (query === currentQuery) return;
    currentQuery = query;
    copyAttempt++;
    clearTimeout(copyFlashTimer);
    restoreCopyLabel();
    $('share-fallback').hidden = true;
    if (typeof location === 'undefined' || location.protocol === 'file:' || typeof history === 'undefined') return;
    if (location.search === query) return;
    try { history.replaceState(null, '', location.pathname + query); } catch { /* Copy still works without history access. */ }
  }
  function applyShareUrl() {
    const params = shareParams();
    const requested = String(params.weapon || '').toLowerCase();
    shareWeapon = WEAPON_IDS.includes(requested) ? requested : null;
    if (params.daily === '1') { armDaily(); return; }
    if (!params.seed || !$('seed-input')) return;
    $('seed-input').value = params.seed;
    lockPendingSeed();
    renderSeedPanel();
  }
  function shareLink() {
    if (typeof location === 'undefined' || location.protocol === 'file:' || !location.origin || location.origin === 'null') return seedToCopy();
    return location.origin + location.pathname + shareQuery();
  }
  function dailyResetLabel() {
    if (typeof Date !== 'function') return '';
    const now = new Date();
    const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const minutes = Math.max(1, Math.ceil((next - now.getTime()) / 60000));
    const hours = Math.floor(minutes / 60);
    const remain = minutes % 60;
    return hours ? hours + 'h ' + remain + 'm' : remain + 'm';
  }
  function seedToCopy() {
    if (state.seed != null) return formatSeed(state.seed);
    if (pendingMode === 'daily') return formatSeed(dailySeed());
    const parsed = typedSeed();
    return parsed == null ? '' : formatSeed(parsed);
  }
  function threatEta(runTime = state.runTime) {
    const into = (runTime || 0) % THREAT_RATE;
    return Math.max(1, Math.ceil(THREAT_RATE - into));
  }
  function renderThreatHud() {
    const live = state.phase === 'combat' || state.phase === 'upgrade';
    const eta = live ? ' · ' + threatEta() + 's' : '';
    $('threat').innerHTML = '∞<span> THREAT ' + state.threat + eta + '</span>';
  }
  function liveSiege() {
    return (state.enemies || []).find(enemy => enemy.hp > 0 && enemy.type === 'boss');
  }
  function siegeLeakEta(siege) {
    if (!(siege && siege.hp > 0) || siege.y >= BASE_LINE) return 0;
    const seconds = leakSeconds(siege);
    return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : 0;
  }
  function siegeHint(threat = state.threat) {
    const siege = liveSiege();
    if (siege) {
      const name = siege.role === 'warden' ? 'WARDEN' : 'CARRIER';
      const label = siege.phase ? name + ' P' + siege.phase : name;
      const eta = siegeLeakEta(siege);
      const hint = eta ? label + ' · ' + eta + 's' : label;
      // A farther siege hull can share the field with a closer winding howitzer, locking
      // mortar, or restoring medic. Rad can also take that lock when the shot, blast, or
      // restore is the sooner integrity hit.
      const coming = comingIntegrityTarget();
      const restoring = restoringMedicTarget();
      const lock = state.phase === 'combat' ? weaponTarget() : null;
      if (coming && ((!leakingSoon(siege) && coming.y > siege.y) || lock === coming)) {
        return hint + (coming.type === 'mortar' ? ' · MORTAR' : ' · HOWITZER');
      }
      if (restoring && ((!leakingSoon(siege) && restoring.y > siege.y) || lock === restoring)) return hint + ' · MEDIC';
      return hint;
    }
    const coming = comingIntegrityTarget();
    if (coming) {
      const name = coming.type === 'mortar' ? 'MORTAR' : 'HOWITZER';
      const eta = siegeLeakEta(coming);
      return eta ? name + ' · ' + eta + 's' : name;
    }
    const medic = medicAimTarget();
    if (medic) {
      const eta = siegeLeakEta(medic);
      return eta ? 'MEDIC · ' + eta + 's' : 'MEDIC';
    }
    const next = (threat || 1) + 1;
    if (next % 8 === 0) return 'WARDEN NEXT';
    if (next % BOSS_EVERY === 0) return 'CARRIER NEXT';
    return '';
  }
  function renderRunHud() {
    if ($('run-score')) $('run-score').textContent = Number(state.score || 0).toLocaleString();
    if ($('run-kills')) $('run-kills').textContent = String(state.kills || 0);
    if ($('run-hostiles')) $('run-hostiles').textContent = hostilesLabel();
    if ($('hostiles')) $('hostiles').textContent = hostilesLabel() + ' ON FIELD';
    if ($('run-rank')) {
      const id = state.weaponId;
      const evolved = !!(id && EVOLUTION_IDS.some(evoId => rank(evoId) > 0));
      const evoId = id && evolutionIdFor(id);
      const evo = evoId ? evolutions[evoId] : null;
      const ready = !!(evo && evolutionReady(evoId, id, evo.requires));
      const shown = id ? upgradeData(evolved ? activeWeaponId() : id) : null;
      const name = shown && shown.name ? String(shown.name).toUpperCase() + ' ' : '';
      $('run-rank').textContent = !id ? '—' : name + (evolved ? 'EVO' : ready ? 'READY' : rank(id) + '/' + weapons[id].max);
    }
    const boost = $('run-overdrive');
    if (boost) {
      boost.hidden = state.overdrive <= 0 || state.phase === 'lost';
      if (!boost.hidden) boost.textContent = 'OVERDRIVE ×' + OVERDRIVE_RATE + ' · ' + Math.ceil(state.overdrive) + 's';
    }
    if ($('run-time')) $('run-time').textContent = formatTime(state.runTime || 0);
    if ($('run-siege')) {
      const live = state.phase === 'combat' || state.phase === 'upgrade';
      $('run-siege').textContent = live ? siegeHint() : '';
    }
    if ($('run-mines')) {
      const id = state.weaponId ? activeWeaponId() : null;
      const minesLive = id === 'mines' || id === 'cluster';
      $('run-mines').hidden = !minesLive;
      $('run-mines').innerHTML = minesLive ? 'CHARGES <strong>' + ((state.mines || []).length) + '/' + mineCap() + '</strong>' : '';
    }
    if ($('run-zeros')) {
      const zerosLive = (state.weaponId ? activeWeaponId() : null) === 'absolute';
      $('run-zeros').hidden = !zerosLive;
      const fields = state.zeros || [];
      // The soonest field is the next burst, and the next free slot when the cap is full.
      const soonest = fields.reduce((best, zero) => !best || zero.life < best.life ? zero : best, null);
      const life = soonest ? ' · ' + Math.max(1, Math.ceil(soonest.life)) + 's' : '';
      $('run-zeros').innerHTML = zerosLive ? 'FIELDS <strong>' + fields.length + '/' + ZERO_CAP + life + '</strong>' : '';
    }
    if ($('run-wells')) {
      const wellsLive = (state.weaponId ? activeWeaponId() : null) === 'singularity';
      const well = (state.wells || []).find(entry => entry.life > 0);
      // The strip counts the volleys still due before the next well. A live well
      // replaces that count with the remaining life.
      const weapon = (state.weapons || []).find(entry => entry.id === 'singularity');
      const fired = weapon ? (weapon.volleys || 0) : 0;
      const left = SINGULARITY_WELL_EVERY - (fired % SINGULARITY_WELL_EVERY);
      const idle = left === 1 ? 'WELL <strong>NEXT</strong>' : 'WELL <strong>IN ' + left + '</strong>';
      $('run-wells').hidden = !wellsLive;
      $('run-wells').innerHTML = !wellsLive ? ''
        : well ? 'WELL <strong>' + Math.max(1, Math.ceil(well.life)) + 's</strong>'
        : idle;
    }
    if ($('run-kit')) {
      const kit = liveKitLabel();
      $('run-kit').hidden = !kit;
      $('run-kit').textContent = kit;
    }
    if ($('run-seed')) $('run-seed').textContent = visibleSeedLabel();
    if ($('copy-seed')) $('copy-seed').disabled = !seedToCopy();
    const id = state.weaponId ? activeWeaponId() : null;
    if ($('shot-total') && (id === 'mines' || id === 'cluster')) $('shot-total').textContent = shotTotalLabel(id);
    renderDashUI();
    renderThreatHud();
  }
  function liveKitLabel() {
    const live = state.phase === 'combat' || state.phase === 'upgrade' || state.phase === 'lost';
    if (!live || state.mode === 'daily') return '';
    const bits = [];
    if (state.kit && state.kit.reroll) bits.push(state.rerolls > 0 ? 'REROLL' + (state.rerolls > 1 ? ' ' + state.rerolls : '') : 'REROLL USED');
    if (state.kit && state.kit.scavenger) bits.push(doctrineRank('scavenger') > 1 ? 'SCAVENGER ' + doctrineRank('scavenger') : 'SCAVENGER');
    if (state.kit && state.kit.secondWind) bits.push(state.secondWind > 0 ? 'WIND' + (state.secondWind > 1 ? ' ' + state.secondWind : '') : 'WIND USED');
    if (state.kit && state.kit.spotter) bits.push(doctrineRank('spotter') > 1 ? 'SPOTTER ' + doctrineRank('spotter') : 'SPOTTER');
    if (state.kit && state.kit.fieldKit) bits.push(doctrineRank('fieldKit') > 1 ? 'KIT ' + doctrineRank('fieldKit') : 'KIT');
    if (state.kit && state.kit.sealant) bits.push(state.sealant > 0 ? 'SEAL' + (state.sealant > 1 ? ' ' + state.sealant : '') : 'SEAL USED');
    return bits.join(' · ');
  }
  function restoreCopyLabel() {
    if ($('copy-seed')) $('copy-seed').textContent = 'Copy link';
  }
  async function copyCurrentSeed() {
    const seed = seedToCopy();
    if (!seed) { uiNote('No seed to copy yet.'); renderRunHud(); return ''; }
    const text = shareLink(), attempt = ++copyAttempt;
    const fallback = $('share-fallback');
    clearTimeout(copyFlashTimer);
    restoreCopyLabel();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if (attempt !== copyAttempt) return '';
      fallback.value = text;
      fallback.hidden = false;
      uiNote('Clipboard unavailable. Select and copy the ' + (text === seed ? 'seed' : 'link') + ' in the battle strip.');
      return '';
    }
    if (attempt !== copyAttempt) return '';
    fallback.hidden = true;
    uiNote(text === seed ? 'Copied seed ' + seed + '.' : 'Copied share link for seed ' + seed + '.');
    if ($('copy-seed')) {
      $('copy-seed').textContent = 'Copied';
      copyFlashTimer = setTimeout(restoreCopyLabel, 1400);
    }
    return text;
  }
  function weaponSlotFromCode(code) {
    const digit = /^Digit([1-6])$/.exec(code) || /^Numpad([1-6])$/.exec(code);
    return digit ? Number(digit[1]) - 1 : -1;
  }
  function upgradeSlotFromCode(code) {
    const digit = /^Digit([1-3])$/.exec(code) || /^Numpad([1-3])$/.exec(code);
    return digit ? Number(digit[1]) - 1 : -1;
  }
  function typingInField(target) {
    return !!(target && typeof target.closest === 'function' && target.closest('input, textarea'));
  }
  function typingText(target) {
    if (!(target && typeof target.closest === 'function')) return false;
    if (target.closest('textarea')) return true;
    const field = target.closest('input');
    if (!field) return false;
    const type = String(field.type || 'text').toLowerCase();
    return type === 'text' || type === 'search' || type === 'password' || type === '';
  }
  function evolutionNeedText(forLoadout) {
    if (!state.weaponId || evolutions[activeWeaponId()]) return '';
    const evo = evolutions[evolutionIdFor(state.weaponId)];
    if (!evo) return '';
    const other = oppositeRounds[evo.requires];
    if (rank(other)) {
      const max = weapons[state.weaponId].max;
      const when = rank(state.weaponId) < max ? 'At rank ' + max + ', refit' : 'Refit';
      return when + ' ' + upgrades[other].name + ' to ' + upgrades[evo.requires].name + ' to unlock ' + evo.name + '.';
    }
    const missing = [];
    if (rank(state.weaponId) < weapons[state.weaponId].max) missing.push('rank ' + weapons[state.weaponId].max);
    if (rank(evo.requires) <= 0) missing.push(upgrades[evo.requires].name);
    if (missing.length) {
      return forLoadout
        ? 'Evolves into ' + evo.name + ' · needs ' + missing.join(' and ') + '.'
        : evo.name + ' needs ' + missing.join(' and ') + '.';
    }
    return forLoadout ? evo.name + ' is ready. Take it on the next level-up.' : evo.name + ' is ready.';
  }
  function dailyHangarOff() {
    return pendingMode === 'daily' || (state.mode === 'daily' && (state.phase === 'combat' || state.phase === 'upgrade' || state.phase === 'lost'));
  }
  function armDaily() {
    if (pendingMode === 'daily' && state.phase === 'ready') {
      pendingMode = 'free'; pendingSeed = null;
      if ($('seed-input')) $('seed-input').value = '';
      renderSeedPanel(); renderHangar();
      uiNote('Daily run cancelled. Leave the seed blank for a new field.');
      return;
    }
    pendingMode = 'daily'; pendingSeed = dailySeed();
    if ($('seed-input')) $('seed-input').value = 'DAILY';
    renderSeedPanel();
    renderHangar();
    uiNote('Daily run armed. Pick a weapon to fly today\'s field.');
  }
  function lockPendingSeed() {
    if (pendingSeed != null) return;
    const typed = $('seed-input') ? $('seed-input').value : '';
    const parsed = parseSeed(typed);
    if (parsed == null) { pendingMode = 'free'; return; }
    pendingSeed = parsed;
    pendingMode = /^daily$/i.test(String(typed).trim()) ? 'daily' : 'seeded';
  }
  // Choosing a weapon is the real start of a run: it locks the only weapon and begins combat.
  function chooseWeapon(id) {
    if (state.phase !== 'ready' || !WEAPON_IDS.includes(id)) return;
    lockPendingSeed();
    state.weaponId = id; state.build[id] = 1;
    hideWeaponPicker(); beginRun();
  }
  // The live line stays in #status. Earlier notes stay on the feed so a later event cannot
  // hide a leak, a strike, or a named identity beat that just happened.
  const FEED_LIMIT = 5;
  function renderFeed() {
    const list = $('feed-log');
    if (!list) return;
    const notes = ((state && state.feed) || []);
    // A UI note can occupy the live line without becoming a combat entry. In that case
    // the last combat note stays in the log instead of disappearing behind Copy or Restart.
    const live = $('status') ? $('status').textContent : '';
    const previous = notes[0] === live ? notes.slice(1) : notes;
    list.replaceChildren();
    for (const line of previous) {
      const item = document.createElement('li');
      item.textContent = line;
      list.append(item);
    }
    list.hidden = previous.length === 0;
  }
  function message(text, options = {}) {
    $('status').textContent = text;
    if ($('battle-status')) $('battle-status').textContent = text;
    if (!state) return;
    if (!Array.isArray(state.feed)) state.feed = [];
    if (text && options.log !== false) {
      state.feed.unshift(text);
      if (state.feed.length > FEED_LIMIT) state.feed.length = FEED_LIMIT;
    }
    renderFeed();
  }
  function uiNote(text) { message(text, { log: false }); }
  // Frequent repeats teach once, then stay quiet so leak and strike notes remain readable.
  function noteOnce(flag, text) {
    if (!state || state[flag] || state.phase !== 'combat') return false;
    state[flag] = true;
    message(text);
    return true;
  }
  function announce(text) {
    $('banner').textContent = text; $('banner').classList.add('visible');
    clearTimeout(bannerTimer); bannerTimer = setTimeout(() => $('banner').classList.remove('visible'), 1500);
  }
  function beginRun() {
    hideWeaponPicker();
    // Combat start is a gesture-driven event, so it is the safe place to open the audio graph.
    unlockAudio();
    if (!state.weaponId) { state.weaponId = 'blaster'; if (!rank('blaster')) state.build.blaster = 1; }
    lockPendingSeed();
    const mode = pendingSeed != null ? pendingMode : 'free';
    const day = mode === 'daily' ? todayStamp() : '';
    const seed = day ? dailySeed(day) : pendingSeed ?? freshSeed();
    armRunRng(seed, mode, day);
    pendingSeed = null; pendingMode = 'free';
    state.seed = runSeed; state.mode = runMode; state.day = runDay;
    state.logged = false;
    state.kit = snapshotKit(runMode);
    state.kitRank = snapshotKitRank(runMode);
    state.rerolls = doctrineRank('reroll');
    state.secondWind = doctrineRank('secondWind');
    state.sealant = doctrineRank('sealant');
    lastRun = { seed: runSeed, mode: runMode, weapon: state.weaponId, day: runDay };
    saveLastRun();
    state.phase = 'combat'; state.spawnClock = .6; syncWeapons();
    $('overlay').hidden = true;
    if ($('overlay-restart')) $('overlay-restart').hidden = true;
    announce('HOSTILES INBOUND');
    message(upgradeData(activeWeaponId()).name + ' locked in · seed ' + formatSeed(runSeed) + '. Defeat enemies to earn XP and evolve it.');
    renderLoadout(); renderHangar(); updateUI(); writeShareUrl(); canvas.focus({ preventScroll: true });
  }
  function renderReplayScore() {
    const strip = $('run-target'), result = $('replay-result');
    strip.hidden = state.replayScore == null;
    if (strip.hidden) return;
    const target = state.replayScore.toLocaleString();
    const delta = state.score - state.replayScore;
    const gap = Math.abs(delta).toLocaleString();
    strip.textContent = delta > 0 ? 'AHEAD +' + gap : delta === 0 ? 'TIED ' + target : 'TO BEAT ' + target;
    if (state.phase !== 'lost' && !paused) return;
    result.hidden = false;
    result.textContent = 'Replay target ' + target + ' · ' + (delta > 0 ? gap + ' ahead' : delta < 0 ? gap + ' behind' : 'Tied');
  }
  function updateUI() {
    const lowIntegrity = state.health <= 30;
    $('health').innerHTML = Math.ceil(state.health) + '<span>%</span>' + (lowIntegrity ? '<span> LOW</span>' : '');
    $('health-bar').style.width = state.health + '%';
    $('health-bar').style.background = lowIntegrity ? '#ff7984' : '#65e5dd';
    if ($('health-bar').classList) {
      if (lowIntegrity) $('health-bar').classList.add('low');
      else $('health-bar').classList.remove('low');
    }
    renderThreatHud();
    $('level').textContent = 'LV ' + state.level;
    $('xp-label').textContent = 'XP ' + state.xp + ' / ' + nextLevelXP(state.level);
    $('xp-bar').style.width = Math.min(100, state.xp / nextLevelXP(state.level) * 100) + '%';
    $('next-level').textContent = Math.max(0, nextLevelXP(state.level) - state.xp) + ' XP';
    $('kills').textContent = state.kills;
    $('hostiles').textContent = hostilesLabel() + ' ON FIELD';
    $('score').textContent = 'SCORE ' + state.score; $('best').textContent = best;
    if ($('runs')) $('runs').textContent = String(records.runs);
    renderRunHud();
    renderReplayScore();
    if ($('seed-readout')) {
      $('seed-readout').textContent = state.seed != null
        ? (state.mode === 'daily' ? 'DAILY ' : 'SEED ') + formatSeed(state.seed)
        : 'SEED —';
    }
    if ($('daily-best')) $('daily-best').textContent = dailyBest().toLocaleString();
    $('phase').textContent = paused ? 'OPERATIONS PAUSED' : ({ ready: 'AWAITING PILOT', combat: 'SURVIVAL ACTIVE', upgrade: 'CHOOSE AN UPGRADE', lost: 'BASE LOST' })[state.phase];
    $('phase-tag').textContent = paused ? 'PAUSED' : ({ ready: 'READY', combat: 'LIVE', upgrade: 'LEVEL UP', lost: 'LOST' })[state.phase];
    $('pause').disabled = state.phase !== 'combat';
    $('pause').innerHTML = paused ? 'Resume <span>▷</span>' : 'Pause <span>Ⅱ</span>';
    // Everything on this panel describes the one locked weapon.
    const id = state.weaponId ? activeWeaponId() : null;
    const data = id ? upgradeData(id) : null;
    $('damage-stat').textContent = id ? damageLabel(id) : '—';
    $('shot-stat').textContent = id ? shotLabel(id) : '—';
    $('shot-total').textContent = id ? shotTotalLabel(id) : 'Pick a weapon to see its firing profile.';
    $('rate-stat').textContent = data ? rateLabel(data) : '—';
    $('auto-fire').disabled = state.phase === 'upgrade';
    renderAutoFireUI();
    renderRestartUI();
    const picks = state.level - 1 - (state.phase === 'upgrade' ? 1 : 0);
    $('build-count').textContent = picks + (picks === 1 ? ' UPGRADE' : ' UPGRADES');
    $('weapon-count').textContent = data ? '1 WEAPON · ' + data.tag : 'NO WEAPON';
  }
  function rateLabel(data) {
    const interval = data === weapons.orbit || data === evolutions.twin ? orbitHitInterval() : data.interval;
    const hz = (state.overdrive > 0 ? OVERDRIVE_RATE : 1) / interval;
    return (Math.abs(hz - Math.round(hz)) < 1e-9 ? Math.round(hz) : hz.toFixed(1)) + ' Hz';
  }
  function damageLabel(id) {
    switch (id) {
      case 'blaster': return blasterDamage().toFixed(0);
      case 'arc': return arcDamage().toFixed(0) + '/tick';
      case 'gravity': return gravityImpact().toFixed(0);
      case 'singularity': return 'PULL ×' + SINGULARITY_PULL + ' · RANGE ×' + SINGULARITY_RANGE;
      case 'cryo': return 'SLOW';
      case 'absolute': return 'FIELD ' + ZERO_RADIUS + 'px';
      case 'rad': case 'meltdown': return radDpsPerStack().toFixed(1) + '/stack';
      case 'orbit': case 'twin': return orbitDamage().toFixed(0) + '/hit';
      case 'mines': case 'cluster': return mineDamage().toFixed(0);
      default: return '—';
    }
  }
  function shotLabel(id) {
    if (isBulletWeapon(id)) {
      const pattern = shotPattern(id);
      const cadence = pattern.bursts + '×' + pattern.parallel;
      // Singularity's cadence is the well: the pattern only says what the volley carries.
      if (id === 'singularity') return cadence + ' · WELL / ' + SINGULARITY_WELL_EVERY + 'th';
      if (id === 'absolute') return cadence + ' · FIELD';
      return cadence;
    }
    return ({ arc: 'BEAM', orbit: 'BELT', twin: 'RING', mines: 'TRAP', cluster: 'TRAP' })[id] || '—';
  }
  function shotTotalLabel(id) {
    if (id === 'blaster') {
      const pattern = shotPattern(), bullets = pattern.bursts * pattern.parallel;
      return bullets + ' bullet' + (bullets === 1 ? '' : 's') + ' per cycle · bursts × parallel bullets · grows with threat · tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic';
    }
    if (isBulletWeapon(id)) {
      const pattern = shotPattern(id), bullets = pattern.bursts * pattern.parallel;
      const note = {
        cryo: 'frost rounds · crawl, then shatter · tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic',
        absolute: 'frost rounds · a crawl opens a ' + ZERO_RADIUS + ' px field for ' + ZERO_LIFE
          + 's · ' + ZERO_PULSE_STACKS + ' stacks every ' + ZERO_PULSE + 's, then ' + ZERO_BURST_STACKS + ' on expiry · tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic',
        gravity: 'gravity rounds · charged enemies magnetise and collide · tracks a siege hull, then a medic, then a howitzer, then a mortar',
        singularity: 'gravity rounds · ' + SINGULARITY_PULL + '× pull force over ' + SINGULARITY_RANGE
          + '× range · every ' + SINGULARITY_WELL_EVERY + 'th volley opens a ' + SINGULARITY_WELL_RADIUS
          + ' px well for ' + SINGULARITY_WELL_LIFE + 's, then implodes · tracks a siege hull, then a medic, then a howitzer, then a mortar',
        rad: 'radiation rounds · stacks scale the burn · hunts a covering medic · hunts a winding howitzer or a locking mortar when that shot or blast lands first',
        meltdown: 'radiation rounds · stacks scale the burn · hunts a covering medic · hunts a winding howitzer or a locking mortar when that shot or blast lands first'
      }[id];
      return bullets + ' round' + (bullets === 1 ? '' : 's') + ' per cycle · bursts × parallel; ' + note;
    }
    return ({
      arc: 'arc laser · pierces every enemy in the aim line, tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic, grows with threat',
      orbit: 'asteroid belt · ' + orbitRockCount() + ' rock' + (orbitRockCount() === 1 ? '' : 's') + ' in orbit, contact damage that grows with threat, no aiming',
      twin: 'planetary ring · ' + orbitRockCount() + ' rocks, faster spin, harder contact that grows with threat',
      mines: 'mine layer · ' + (mineRank() >= 4 ? '2 charges' : '1 charge') + ' per drop · live '
        + ((state.mines || []).length) + '/' + mineCap()
        + ' · charges roll with your momentum · blast grows with threat · faces the lead, tracking a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic'
        + (rank('pierce') > 0 ? ' · phase fuse' : rank('blast') > 0 ? ' · volatile burn' : ''),
      cluster: 'cluster mines · live ' + ((state.mines || []).length) + '/' + mineCap()
        + ' · detonations scatter sub-charges that inherit the blast · blast grows with threat · faces the lead, tracking a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic'
    })[id] || '';
  }
  function renderLoadout() {
    const loadout = $('loadout'); loadout.replaceChildren();
    // The locked weapon leads the list so the run's identity and rank are always visible.
    const id = state.weaponId ? activeWeaponId() : null;
    if (id) {
      const data = upgradeData(id), evolved = !!evolutions[id];
      const row = document.createElement('div'); row.className = 'loadout-item core';
      const icon = document.createElement('span'); icon.className = 'loadout-icon'; icon.textContent = data.icon;
      const name = document.createElement('strong'); name.textContent = data.name;
      const badge = document.createElement('span'); badge.className = 'loadout-rank';
      badge.textContent = evolved ? 'EVOLVED WEAPON' : 'LOCKED · RANK ' + rank(state.weaponId) + ' / ' + weapons[state.weaponId].max;
      row.append(icon, name, badge); loadout.append(row);
      const line = document.createElement('p'); line.className = 'loadout-detail';
      if (id === 'singularity' || id === 'absolute') {
        // A field evolution names its extra cadence on a second line, so the moment the run
        // evolves the build list itself says what changed.
        line.textContent = id === 'singularity'
          ? 'Collapse well every ' + SINGULARITY_WELL_EVERY + 'th volley · '
            + SINGULARITY_WELL_RADIUS + ' px · ' + SINGULARITY_WELL_LIFE + 's · implodes on expiry'
          : 'Frost field on crawl · ' + ZERO_RADIUS + ' px · ' + ZERO_LIFE + 's · '
            + ZERO_PULSE_STACKS + ' stacks / ' + ZERO_PULSE + 's · burst ' + ZERO_BURST_STACKS + ' · cap ' + ZERO_CAP;
      } else if (!evolved) {
        line.textContent = evolutionNeedText(true);
      } else {
        line.textContent = upgradeData(id).description;
      }
      if (line.textContent) loadout.append(line);
    }
    // Only passives live in the generic list; the weapon and its evolution are the core row.
    const owned = Object.entries(state.build).filter(([key, count]) => count > 0 && upgrades[key]);
    const ownedSystems = FIELD_SYSTEM_IDS.filter(key => rank(key) > 0);
    if (!owned.length && !ownedSystems.length) {
      if (id) return;
      const empty = document.createElement('p'); empty.className = 'empty-build';
      empty.textContent = 'Pick a weapon to lock in. Your upgrades will appear here.'; loadout.append(empty); return;
    }
    for (const [passiveId, count] of owned) {
      const data = upgrades[passiveId];
      const row = document.createElement('div'); row.className = 'loadout-item';
      const icon = document.createElement('span'); icon.className = 'loadout-icon'; icon.textContent = data.icon;
      const name = document.createElement('strong'); name.textContent = data.name;
      const badge = document.createElement('span'); badge.className = 'loadout-rank';
      badge.textContent = passiveId === 'repair' ? count + ' USED' : 'RANK ' + count + ' / ' + data.max;
      row.append(icon, name, badge); loadout.append(row);
      const hint = currentPassiveHint(passiveId);
      if (hint) {
        const line = document.createElement('p'); line.className = 'loadout-detail';
        line.textContent = hint; loadout.append(line);
      }
    }
    for (const systemId of ownedSystems) {
      const data = fieldSystems[systemId], count = rank(systemId);
      const row = document.createElement('div'); row.className = 'loadout-item';
      const icon = document.createElement('span'); icon.className = 'loadout-icon'; icon.textContent = data.icon;
      const name = document.createElement('strong'); name.textContent = data.name;
      const badge = document.createElement('span'); badge.className = 'loadout-rank';
      badge.textContent = 'RANK ' + count + ' / ' + data.max;
      row.append(icon, name, badge); loadout.append(row);
      const hint = currentPassiveHint(systemId);
      if (hint) {
        const line = document.createElement('p'); line.className = 'loadout-detail';
        line.textContent = hint; loadout.append(line);
      }
    }
  }

  function gainXP(amount) {
    const bonus = doctrineRank('scavenger') ? Math.ceil(amount * (.05 * (doctrineRank('scavenger') + 1))) : 0;
    state.xp += amount + bonus;
  }
  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(offerRng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
  function availableChoices() {
    const choices = Object.keys(upgrades).filter(id => {
      if (id === 'repair') return state.health < 100;
      // The Arc already pierces every hull; extra Phase ranks would do nothing.
      if (rank('arc') && id === 'pierce') return false;
      return !rank(oppositeRounds[id]) && rank(id) < upgrades[id].max;
    });
    const weapon = state.weaponId;
    if (!weapon) return choices;
    if (weaponRank(weapon) < weapons[weapon].max) {
      choices.push(weapon);
    } else {
      const evoId = evolutionIdFor(weapon), evo = evolutions[evoId];
      if (evo.ready()) choices.push(evoId);
      else if (!rank(evoId) && rank(oppositeRounds[evo.requires])) choices.push('refit');
      choices.push('overdrive');
    }
    return choices;
  }
  function evolvedNow() {
    return EVOLUTION_IDS.some(id => rank(id) > 0);
  }
  function openFieldSystems() {
    if (!evolvedNow()) return [];
    return FIELD_SYSTEM_IDS.filter(id => rank(id) < fieldSystems[id].max);
  }
  function rotateOffers(list) {
    if (list.length < 2) return list.slice();
    const offset = (state.level || 0) % list.length;
    return list.slice(offset).concat(list.slice(0, offset));
  }
  function fillFieldSystems(choices, previous) {
    if (choices.length >= 3) return choices;
    const open = openFieldSystems().filter(id => !choices.includes(id));
    if (!open.length) return choices;
    const fresh = previous ? open.filter(id => !previous.includes(id)) : open;
    const stale = previous ? open.filter(id => previous.includes(id)) : [];
    for (const id of rotateOffers(fresh).concat(rotateOffers(stale))) {
      if (choices.length >= 3) break;
      choices.push(id);
    }
    return choices;
  }
  function pickChoices(previous = null) {
    const pool = shuffle(availableChoices());
    let choices;
    if (pool.length <= 3) choices = pool.slice();
    else {
      // Never shuffle away the next weapon rank, a promised evolution, its refit, or a fresh reroll.
      const priority = id => id === state.weaponId || !!evolutions[id] || id === 'refit' || (previous && !previous.includes(id));
      const required = pool.filter(priority);
      choices = required.concat(pool.filter(id => !required.includes(id))).slice(0, 3);
    }
    return fillFieldSystems(choices, previous);
  }
  function canRerollChoices() {
    if (state.phase !== 'upgrade' || state.rerolls <= 0) return false;
    const shown = state.choices || [];
    const base = availableChoices();
    if (base.some(id => !shown.includes(id))) return true;
    // Systems only occupy leftover slots, so a full base sheet cannot reroll into them.
    if (base.length >= 3) return false;
    return openFieldSystems().some(id => !shown.includes(id));
  }
  function nextRankHint(id) {
    const next = rank(id) + 1;
    if (!weapons[id] || next > weapons[id].max) return '';
    if (isBulletWeapon(id)) {
      const pattern = PATTERN_BY_RANK[next - 1];
      return 'Next rank fires ' + pattern.bursts + '×' + pattern.parallel + '.';
    }
    if (id === 'orbit') return 'Next rank keeps ' + ORBIT_ROCKS_BY_RANK[next - 1] + ' rocks in orbit.';
    if (id === 'mines') {
      const drops = next >= 4 ? 2 : 1;
      const cap = next >= weapons.mines.max ? MINE_CAP_MAXED : MINE_CAP;
      return 'Next rank drops ' + drops + ' charge' + (drops === 1 ? '' : 's') + ' per cycle · cap ' + cap + '.';
    }
    return '';
  }
  function nextPassiveHint(id) {
    const next = rank(id) + 1;
    const weapon = state.weaponId;
    if (id === 'pierce') {
      if (weapon === 'mines') return 'Next rank arms a ' + (MINE_FUSE_BASE + next * MINE_FUSE_PER_RANK) + ' px fuse.';
      if (weapon === 'orbit') return 'Next rank shortens rock contact to ' + Math.max(.1, ORBIT_HIT_INTERVAL - next * .04).toFixed(2) + 's.';
      return 'Next rank passes through ' + next + ' enem' + (next === 1 ? 'y' : 'ies') + '.';
    }
    if (id === 'blast') {
      if (weapon === 'mines') return 'Next rank widens the blast by ' + (MINE_VOLATILE_RADIUS * next) + ' px and leaves a burn.';
      if (weapon === 'orbit') return 'Next rank detonates rock contacts in a ' + (30 + next * 14) + ' px radius.';
      if (weapon === 'cryo') return 'Next rank adds ' + (20 + next * 10) + ' px to the frost burst.';
      if (weapon === 'gravity') return 'Next rank adds ' + (28 + next * 12) + ' px to the charge burst.';
      return 'Next rank explodes in a ' + (28 + next * 12) + ' px radius.';
    }
    if (id === 'thrusters') return 'Next rank moves the defender at ' + Math.round(BASE_MOVE_SPEED * (1 + THRUSTER_STEP * next)) + ' px/s.';
    if (id === 'bulkheads') return 'Next rank cuts ordinary leaks by ' + (BULKHEAD_CUT * next) + ', never below 1. Siege hulls stay full.';
    if (id === 'bounty') return 'Next rank pays ' + Math.round((1 + BOUNTY_STEP * next) * 100) + '% kill score.';
    if (id === 'dampers') return 'Next rank cuts contact hits by ' + (DAMPER_CUT * next) + ', never below 1.';
    if (id === 'screens') return 'Next rank cuts hostile shots by ' + (SCREEN_CUT * next) + ', never below 1.';
    if (id === 'braces') return 'Next rank cuts warden strikes by ' + (BRACE_CUT * next) + ', never below 1.';
    return '';
  }
  function currentPassiveHint(id) {
    const owned = rank(id);
    const weapon = state.weaponId ? activeWeaponId() : state.weaponId;
    if (!owned) return '';
    if (id === 'pierce') {
      if (weapon === 'arc') return 'The Arc laser pierces every enemy in its path.';
      if (weapon === 'mines' || weapon === 'cluster') return 'Arms a ' + (MINE_FUSE_BASE + owned * MINE_FUSE_PER_RANK) + ' px fuse.';
      if (weapon === 'orbit' || weapon === 'twin') return 'Base rock contact every ' + orbitHitInterval().toFixed(2) + 's.';
      return 'Passes through ' + owned + ' enem' + (owned === 1 ? 'y' : 'ies') + '.';
    }
    if (id === 'blast') {
      if (weapon === 'mines' || weapon === 'cluster') return 'Widens the blast by ' + (MINE_VOLATILE_RADIUS * owned) + ' px and leaves a burn.';
      if (weapon === 'orbit' || weapon === 'twin') return 'Rock contacts detonate in a ' + (30 + owned * 14) + ' px radius.';
      if (weapon === 'cryo' || weapon === 'absolute') return 'Frost burst radius: ' + cryoSplashRadius() + ' px.';
      if (weapon === 'gravity' || weapon === 'singularity') return 'Charge burst radius: ' + gravitySplashRadius() + ' px.';
      return 'Explodes in a ' + (28 + owned * 12) + ' px radius.';
    }
    if (id === 'repair') return 'Restores ' + repairAmount() + ' integrity each use, up to 100.';
    if (id === 'thrusters') return 'Defender speed ' + Math.round(moveSpeed()) + ' px/s.';
    if (id === 'bulkheads') return 'Ordinary leaks cost ' + (BULKHEAD_CUT * owned) + ' less, never below 1. Siege hulls stay full.';
    if (id === 'bounty') return 'Kill score ×' + (1 + BOUNTY_STEP * owned).toFixed(1) + '.';
    if (id === 'dampers') return 'Contact hits cost ' + contactCost() + ' integrity.';
    if (id === 'screens') return 'Hostile shots cost ' + (SCREEN_CUT * owned) + ' less, never below 1.';
    if (id === 'braces') return 'Warden strikes cost ' + strikeCost() + ' integrity.';
    return '';
  }
  function renderUpgradeChoices() {
    const container = $('upgrade-choices'); container.replaceChildren();
    const evo = evolutions[evolutionIdFor(state.weaponId)];
    state.choices.forEach((id, index) => {
      const data = upgradeData(id), card = document.createElement('button'); card.className = 'upgrade-card'; card.dataset.upgrade = id;
      const icon = document.createElement('span'); icon.className = 'upgrade-icon'; icon.textContent = data.icon;
      const badge = document.createElement('span'); badge.className = 'upgrade-rank';
      badge.textContent = data.ready ? 'EVOLUTION · REPLACES ' + weapons[data.from].name.toUpperCase()
        : id === 'refit' ? 'SWAP · KEEP RANK'
        : id === 'overdrive' ? 'TEMPORARY · +' + OVERDRIVE_SECONDS + 's'
        : id === 'repair' ? 'INSTANT RECOVERY'
        : fieldSystems[id] ? 'SYSTEM · RANK ' + (rank(id) + 1) + ' / ' + data.max
        : id === state.weaponId ? 'WEAPON · RANK ' + (rank(id) + 1) + ' / ' + data.max
        : 'RANK ' + (rank(id) + 1) + ' / ' + data.max;
      const name = document.createElement('strong'); name.textContent = data.name;
      const hint = id === state.weaponId ? nextRankHint(id) : nextPassiveHint(id);
      const description = document.createElement('span'); description.className = 'upgrade-description';
      if (id === 'refit') {
        const other = oppositeRounds[evo.requires];
        description.textContent = 'Swap ' + upgrades[other].name + ' for rank ' + rank(other) + ' '
          + upgrades[evo.requires].name + '. Take ' + evo.name + ' on your next level-up.';
      } else if (id === 'overdrive') {
        const effect = state.weaponId === 'orbit' ? 'Belt spin and contact rate' : 'Weapon fire rate';
        description.textContent = effect + ' ×' + OVERDRIVE_RATE + ' for ' + OVERDRIVE_SECONDS
          + ' seconds of combat. Picking again adds time, not speed.';
      } else if (id === 'repair') {
        description.textContent = 'Restore ' + repairAmount() + ' base integrity immediately, up to 100.';
      } else if (oppositeRounds[id]) {
        const pairing = id === evo.requires ? 'Pairs with ' + evo.name + '.' : 'Requires a rank-5 refit for ' + evo.name + '.';
        description.textContent = rank(id) ? hint : hint + ' ' + pairing;
      } else {
        description.textContent = hint ? data.description + ' ' + hint : data.description;
      }
      const pick = document.createElement('span'); pick.className = 'upgrade-pick'; pick.textContent = '[' + (index + 1) + '] SELECT UPGRADE →';
      card.append(icon, badge, name, description, pick); onPress(card, () => chooseUpgrade(id)); container.append(card);
    });
    const reroll = $('upgrade-reroll');
    const canReroll = canRerollChoices();
    if (reroll) {
      reroll.hidden = !canReroll;
      reroll.disabled = !canReroll;
      reroll.textContent = canReroll ? 'Reroll offers · R' : 'Reroll offers';
    }
    renderUpgradeHint();
    container.children[0]?.focus({ preventScroll: true });
  }
  function renderUpgradeHint() {
    const hint = $('upgrade-hint');
    if (!hint) return;
    if (pointer && pointer.touch) {
      hint.textContent = 'KEEP YOUR DRAG · TAP A CARD WITH ANOTHER FINGER';
      return;
    }
    const shortcuts = state.choices.map((_, index) => index + 1).join(' / ');
    hint.textContent = 'CHOOSE WITH ' + shortcuts + ' OR THE NUMPAD' + (canRerollChoices() ? ' · REROLL WITH R' : ' OR TAP A CARD');
  }
  // A second finger beside a held drag never produces a click, so its lift counts as the
  // press. Sliding off the control before lifting cancels it, as it would for a click.
  function onPress(control, action) {
    control.addEventListener('click', () => action());
    control.addEventListener('pointerup', event => {
      if (event.isPrimary !== false) return;
      const box = control.getBoundingClientRect();
      const inside = event.clientX >= box.left && event.clientX <= box.left + box.width
        && event.clientY >= box.top && event.clientY <= box.top + box.height;
      if (inside) action();
    });
  }
  function requestUpgrade() {
    if (paused || state.phase !== 'combat' || state.xp < nextLevelXP(state.level)) return false;
    state.xp -= nextLevelXP(state.level); state.level++; state.phase = 'upgrade';
    // Held keys, a held drag, and Hold to fire stay live through the sheet. Their release
    // events still arrive while it is open, so only a control that is really held resumes.
    state.choices = pickChoices();
    $('upgrade-kicker').textContent = 'LEVEL ' + state.level + ' UNLOCKED';
    if ($('upgrade-description')) {
      const id = state.weaponId ? activeWeaponId() : null;
      const data = id ? upgradeData(id) : null;
      const rankLabel = !id ? '' : evolutions[id] ? 'evolved' : 'rank ' + rank(state.weaponId) + '/' + weapons[state.weaponId].max;
      const need = evolutionNeedText(false);
      const integrity = 'Integrity ' + Math.ceil(state.health) + '%.';
      const systems = evolvedNow() ? ' Field systems fill any empty slot.' : '';
      $('upgrade-description').textContent = data
        ? data.name + ' · ' + rankLabel + '. ' + integrity + ' ' + (need ? need + ' ' : '') + 'Pick one upgrade.' + systems + ' Combat resumes after your choice.'
        : integrity + ' Pick one upgrade. Combat resumes after your choice.';
    }
    $('upgrade-modal').hidden = false; document.body.classList.add('choosing-upgrade');
    renderUpgradeChoices();
    message('Level ' + state.level + '! Choose one upgrade to continue.'); updateUI();
    sfx('ui', 880, .16);
    return true;
  }
  function rerollChoices() {
    if (!canRerollChoices()) return false;
    state.rerolls--;
    state.choices = pickChoices(state.choices);
    renderUpgradeChoices();
    message('Offers redrawn. Choose one upgrade to continue.');
    sfx('ui', 640, .1);
    return true;
  }
  function closeUpgrade() {
    $('upgrade-modal').hidden = true; document.body.classList.remove('choosing-upgrade');
    if ($('upgrade-reroll')) $('upgrade-reroll').hidden = true;
  }
  function chooseUpgrade(id) {
    const data = upgradeData(id);
    if (state.phase !== 'upgrade' || !state.choices.includes(id) || !data) return;
    const evo = evolutions[evolutionIdFor(state.weaponId)];
    if (id === 'refit') {
      const other = oppositeRounds[evo.requires];
      state.build[evo.requires] = rank(other);
      delete state.build[other];
    } else if (id === 'overdrive') {
      state.overdrive += OVERDRIVE_SECONDS;
    } else {
      state.build[id] = rank(id) + 1;
    }
    let repaired = 0;
    if (id === 'repair') {
      const before = state.health;
      state.health = Math.min(100, state.health + repairAmount());
      repaired = Math.round(state.health - before);
    }
    if (data.ready) {
      // Evolution replace semantics: the base rank leaves the build and the evolved weapon
      // takes the slot with a fresh cooldown.
      delete state.build[data.from];
    } else if (id === state.weaponId) {
      // Taking a weapon rank resets its cooldown so the upgrade feels instant.
      const instance = state.weapons[0];
      if (instance) { instance.cooldown = 0; instance.pendingBursts = []; }
    }
    syncWeapons();
    state.choices = []; state.phase = 'combat'; closeUpgrade(); renderLoadout();
    if (id === 'repair') message('Emergency repair restored ' + repaired + ' integrity. Integrity ' + Math.ceil(state.health) + '%.');
    else if (id === 'overdrive') message('Overdrive ×' + OVERDRIVE_RATE + ' · ' + Math.ceil(state.overdrive) + 's remaining.');
    else if (id === 'refit') message(upgrades[evo.requires].name + ' fitted. ' + evo.name + ' is ready.');
    else if (fieldSystems[id]) message(data.name + ' rank ' + rank(id) + '. ' + currentPassiveHint(id));
    else message(data.name + ' acquired. ' + (evo.ready() ? evo.name + ' is ready.' : 'Keep moving and let your weapon work.'));
    updateUI();
    noteIntegrity();
    // Overflow XP can earn several levels. Each level still requires its own choice.
    if (!requestUpgrade()) canvas.focus({ preventScroll: true });
  }

  function threatFor(runTime) { return 1 + Math.floor(runTime / THREAT_RATE); }
  function spawnType(threat) {
    const roll = spawnRng();
    // New specialists only enter after the opening threats, so the first four threat
    // steps keep the original drone / runner / tank mix for the same roll.
    // Medics join after elites and take a slice of the leftover drones, so splitters
    // and lancers keep the share they already had.
    if (threat >= 6 && roll < .07) return 'splitter';
    if (threat >= 5 && roll < .16) return 'lancer';
    if (threat >= 3 && roll < Math.min(.22, .08 + (threat - 3) * .02)) return 'tank';
    const runnerCut = Math.min(.55, .32 + (threat - 2) * .04);
    if (threat >= 2 && roll < runnerCut) return 'runner';
    if (threat >= MEDIC_THREAT && roll < runnerCut + .06) return 'medic';
    // Howitzers join after the authored 300s window and take a leftover drone slice,
    // so earlier specialists keep the share they already had.
    if (threat >= HOWITZER_THREAT && roll < runnerCut + .11) return 'howitzer';
    // Mortars join after howitzers and take a leftover drone slice, so earlier specialists
    // keep the share they already had.
    if (threat >= MORTAR_THREAT && roll < runnerCut + .16) return 'mortar';
    return 'drone';
  }
  function aliveCount() {
    let alive = 0;
    for (const enemy of state.enemies) if (enemy.hp > 0) alive++;
    return alive;
  }
  function hostilesLabel() {
    const alive = aliveCount();
    // Spawn ticks wait at the cap, but carriers, escorts, and splitter shards can still enter.
    if (alive > MAX_ALIVE) return alive + '/' + MAX_ALIVE + ' OVER';
    return alive + '/' + MAX_ALIVE + (alive >= MAX_ALIVE ? ' FULL' : '');
  }
  function spawnOne() {
    state.spawnClock = spawnDelay(state.threat);
    if (aliveCount() >= MAX_ALIVE) {
      noteOnce('fieldFullNoted', 'The field is full. New hostiles wait until a slot frees.');
      return;
    }
    spawn(spawnType(state.threat));
    // Packs start after the 300s checkpoint and only while the field still has room, so a
    // late run gains bodies without pinning the alive cap on every tick.
    if (state.threat >= LATE_THREAT && aliveCount() < PACK_ROOM && spawnRng() < PACK_CHANCE) {
      spawn(spawnType(state.threat));
      noteOnce('packNoted', 'A pack entered the lane.');
    }
  }
  function spawn(type, at, options = {}) {
    const scale = hullScale();
    const warden = type === 'warden';
    const data = {
      drone: { hp: 46 * scale, speed: 31 + state.threat * 2.2, radius: 13, xp: 5, damage: 7, color: '#ef829b' },
      runner: { hp: 30 * scale, speed: 56 + state.threat * 3.1, radius: 10, xp: 6, damage: 5, color: '#ffbd78' },
      tank: { hp: 170 * scale, speed: 22 + state.threat * 1.1, radius: 19, xp: 12, damage: 14, color: '#b59dff' },
      lancer: { hp: 52 * scale, speed: 28 + state.threat * 1.6, radius: 12, xp: 8, damage: 9, color: '#f0e27a' },
      splitter: { hp: 78 * scale, speed: 26 + state.threat * 1.4, radius: 16, xp: 10, damage: 10, color: '#ff9ad5' },
      medic: { hp: 64 * scale, speed: 24 + state.threat * 1.2, radius: 14, xp: 11, damage: 8, color: '#7ee0c8' },
      howitzer: { hp: 88 * scale, speed: 20 + state.threat * 1.0, radius: 15, xp: 13, damage: 11, color: '#9ad0ff' },
      mortar: { hp: 96 * scale, speed: 18 + state.threat * .9, radius: 16, xp: 14, damage: 12, color: '#c4b48a' },
      shard: { hp: 16 * scale, speed: 64 + state.threat * 2.8, radius: 7, xp: 2, damage: 3, color: '#ffc0e0' },
      boss: { hp: 3200 * scale, speed: 16, radius: 40, xp: 80, damage: 100, color: '#ff687e' },
      warden: { hp: 2800 * scale, speed: 12, radius: 38, xp: 90, damage: 100, color: '#ff8f5a' }
    }[type];
    const hull = warden ? 'boss' : type;
    const x = at ? at.x : (hull === 'boss' ? 240 : 85 + spawnRng() * 310);
    const y = at ? at.y : -50;
    // status fields: cryoStacks/cryoFreezeStacks/chill/frozen drive Cryo, rad drives the stacking DoT,
    // charge/chargeTimer drive Gravity's magnet pull, driftX/driftY carry external forces
    // because x is recomputed from originX each frame. vx/vy are Gravity's collision
    // velocity, kept separate so drift semantics stay in place for the other weapons.
    const enemy = { ...data, type: hull, role: warden ? 'warden' : hull === 'boss' ? 'carrier' : hull,
      maxHp: data.hp, x, originX: x, y, time: 0, flash: 0, attackClock: 2,
      chill: 0, cryoStacks: 0, cryoFreezeStacks: 0, frozen: false, rad: 0, charge: 0, chargeTimer: 0, driftX: 0, driftY: 0, vx: 0, vy: 0, impactClock: 0, orbitClock: 0,
      telegraph: 0, diving: false, breach: false, phase: 1, summoned: false, strike: null, blast: null };
    // Elites keep the drone silhouette and only arrive once the early curve is behind us.
    // The extra roll is gated so threat-1 spawns consume the same random stream as before.
    // Escorts keep the ordinary drone hull. The elite roll still runs so a carrier call
    // does not shift the seeded spawn stream, but an escort is never promoted.
    if (type === 'drone' && state.threat >= 8) {
      const eliteRoll = spawnRng() < .14;
      if (eliteRoll && !options.escort) {
        enemy.elite = true; enemy.hp *= 1.55; enemy.maxHp = enemy.hp; enemy.xp += 3; enemy.damage += 2; enemy.radius += 2;
      }
    }
    if (options.escort) enemy.escort = true;
    if (type === 'shard') enemy.shed = SHARD_SHED_LIFE;
    state.enemies.push(enemy);
    // The first elite of a run names itself. Later elites keep the ticks and ring without
    // flooding the feed, because they share the drone silhouette.
    if (enemy.elite && state.phase === 'combat' && !state.eliteNoted) {
      state.eliteNoted = true;
      message('An elite drone entered the lane.');
    }
    if (enemy.type === 'medic' && state.phase === 'combat') {
      noteOnce('medicNoted', 'A medic entered the lane.');
    }
    if (enemy.type === 'howitzer' && state.phase === 'combat') {
      noteOnce('howitzerNoted', 'A howitzer entered the lane.');
    }
    if (enemy.type === 'mortar' && state.phase === 'combat') {
      noteOnce('mortarNoted', 'A mortar entered the lane.');
    }
    return enemy;
  }
  const medicHeal = () => MEDIC_HEAL * hullScale();
  const medicIgnores = enemy => leakIsSiege(enemy) || !!(enemy && (enemy.type === 'howitzer' || enemy.type === 'mortar'));
  function medicHealers(enemy) {
    // Siege hulls and howitzers stay on their own clock. A restore would undo a focused finish
    // or keep a gun firing at the defender.
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && enemy.hp < enemy.maxHp) || medicIgnores(enemy)) return [];
    return (state.enemies || []).filter(medic => medic !== enemy && medic.hp > 0 && medic.type === 'medic' && medic.y >= 0
      && distance(medic, enemy) <= MEDIC_HEAL_RANGE + enemy.radius);
  }
  function medicCatchNow(enemy) {
    return medicHealers(enemy).length > 0;
  }
  // A restore lands on the heal interval, so radiation reads that pace as a heal rate.
  function medicHealRate(enemy) {
    return medicHealers(enemy).length * medicHeal() / MEDIC_HEAL_INTERVAL;
  }
  function medicCanRestore(medic) {
    if (!(medic && medic.hp > 0 && medic.type === 'medic' && medic.y >= 0)) return false;
    return state.enemies.some(other => other !== medic && other.hp > 0 && other.y >= 0 && other.hp < other.maxHp
      && !medicIgnores(other) && distance(medic, other) <= MEDIC_HEAL_RANGE + other.radius);
  }
  function updateMedic(enemy, dt) {
    if (enemy.y <= 0) { enemy.telegraph = 0; return; }
    enemy.attackClock -= dt;
    const winding = enemy.attackClock > 0 && enemy.attackClock <= MEDIC_WINDUP && medicCanRestore(enemy);
    enemy.telegraph = winding ? enemy.attackClock : 0;
    if (enemy.attackClock > 0) return;
    enemy.telegraph = 0;
    enemy.attackClock = MEDIC_HEAL_INTERVAL;
    const heal = medicHeal();
    let restored = false;
    for (const other of state.enemies) {
      if (other === enemy || other.hp <= 0 || other.y < 0 || other.hp >= other.maxHp || medicIgnores(other)) continue;
      if (distance(enemy, other) > MEDIC_HEAL_RANGE + other.radius) continue;
      other.hp = Math.min(other.maxHp, other.hp + heal);
      restored = true;
    }
    if (!restored) return;
    state.effects.push({ x: enemy.x, y: enemy.y, radius: MEDIC_HEAL_RANGE, life: .4, medic: true });
    sfx('heal', 440, .09, 'sine', .016);
    noteOnce('medicHealNoted', 'A medic restored nearby hulls.');
  }
  function updateHowitzer(enemy, pilot, dt) {
    if (enemy.y <= 0) { enemy.telegraph = 0; return; }
    enemy.attackClock -= dt;
    enemy.telegraph = enemy.attackClock > 0 && enemy.attackClock <= HOWITZER_WINDUP ? enemy.attackClock : 0;
    if (enemy.attackClock > 0) return;
    const angle = Math.atan2(pilot.y - enemy.y, pilot.x - enemy.x);
    fireHostile(enemy.x, enemy.y + HOWITZER_MUZZLE, angle, HOWITZER_SHOT_SPEED, HOWITZER_SHOT_DAMAGE);
    enemy.attackClock = HOWITZER_INTERVAL;
    enemy.telegraph = 0;
  }
  function mortarReach() {
    return MORTAR_RADIUS + PILOT_HIT_RADIUS;
  }
  function updateMortar(enemy, pilot, dt) {
    if (enemy.y <= 0) { enemy.telegraph = 0; enemy.blast = null; return; }
    if (enemy.blast) {
      enemy.blast.life -= dt;
      enemy.telegraph = 0;
      if (enemy.blast.life > 0) return;
      const landed = enemy.blast;
      enemy.blast = null;
      enemy.attackClock = MORTAR_INTERVAL;
      if (distance(pilot, landed) < mortarReach() && pilot.hitTimer <= 0) {
        pilot.hitTimer = .6; pilot.hitWindow = .6;
        damageBase(shotCost(MORTAR_DAMAGE), 'shot', enemy);
        burst(landed.x, landed.y, '#ffd36a', 14);
        if (state.phase !== 'combat') return;
      } else {
        burst(landed.x, landed.y, '#c4b48a', 10);
      }
      return;
    }
    enemy.attackClock -= dt;
    const winding = enemy.attackClock > 0 && enemy.attackClock <= MORTAR_WINDUP;
    enemy.telegraph = winding ? enemy.attackClock : 0;
    if (enemy.attackClock > 0) return;
    enemy.blast = { x: pilot.x, y: pilot.y, life: MORTAR_LOCK };
    enemy.telegraph = 0;
  }
  function flushShards() {
    const shards = state.pendingShards || [];
    state.pendingShards = [];
    // Splitter shards are the kill's leftover, so a full field still lets them in.
    for (const at of shards) spawn('shard', at);
  }
  function swayOf(enemy) {
    // Original hulls keep the sway the rest of the sim already assumes.
    if (enemy.type === 'runner') return { rate: 2, amp: 16 };
    if (enemy.type === 'boss') return enemy.role === 'warden' ? { rate: .55, amp: 28 } : { rate: .8, amp: 45 };
    if (enemy.type === 'tank') return { rate: .8, amp: 16 };
    if (enemy.type === 'lancer') return { rate: 1.1, amp: 8 };
    if (enemy.type === 'splitter') return { rate: 1.3, amp: 22 };
    if (enemy.type === 'medic') return { rate: .9, amp: 14 };
    if (enemy.type === 'howitzer') return { rate: .7, amp: 10 };
    if (enemy.type === 'mortar') return { rate: .65, amp: 9 };
    if (enemy.type === 'shard') return { rate: 3.2, amp: 12 };
    return { rate: .8, amp: 16 };
  }
  function carrierSpreads(phase) {
    return phase === 1 ? [-.24, 0, .24]
      : phase === 2 ? [-.36, -.18, 0, .18, .36]
      : [-.48, -.32, -.16, 0, .16, .32, .48];
  }
  function fireHostile(x, y, angle, speed, damage) {
    state.bullets.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      enemy: true, radius: 6, color: '#ffd36a', life: 6, damage });
  }
  function updateBoss(enemy, pilot, dt) {
    if (enemy.y <= 0) return;
    const ratio = enemy.hp / Math.max(1, enemy.maxHp);
    const phase = ratio > .66 ? 1 : ratio > .33 ? 2 : 3;
    if (phase !== enemy.phase) {
      enemy.phase = phase;
      announce(enemy.role === 'warden' ? 'WARDEN PHASE ' + phase : 'CARRIER PHASE ' + phase);
      message(enemy.role === 'warden'
        ? 'The warden dropped to phase ' + phase + '.'
        : 'The carrier dropped to phase ' + phase + '.');
    }
    if (enemy.role === 'warden') {
      if (enemy.strike) {
        enemy.strike.life -= dt;
        enemy.telegraph = Math.max(0, enemy.strike.life);
        if (enemy.strike.life <= 0) {
          if (distance(pilot, enemy.strike) < WARDEN_STRIKE_RADIUS + PILOT_HIT_RADIUS && pilot.hitTimer <= 0) {
            pilot.hitTimer = .7; pilot.hitWindow = .7; damageBase(strikeCost(), 'strike'); burst(enemy.strike.x, enemy.strike.y, '#ffd36a', 16);
          } else {
            burst(enemy.strike.x, enemy.strike.y, '#ff8f5a', 10);
            noteOnce('wardenMissNoted', 'The warden strike missed.');
          }
          enemy.strike = null; enemy.attackClock = phase === 1 ? 2.4 : phase === 2 ? 1.9 : 1.5;
        }
        return;
      }
      enemy.attackClock -= dt;
      enemy.telegraph = enemy.attackClock < WARDEN_WINDUP ? WARDEN_WINDUP - enemy.attackClock : 0;
      if (enemy.attackClock <= 0) enemy.strike = { x: pilot.x, y: pilot.y, life: .75 };
      return;
    }
    // Escorts are the carrier's phase-2 call, so a packed field still lets them in.
    if (phase >= 2 && !enemy.summoned) {
      enemy.summoned = true;
      spawn('drone', { x: clamp(enemy.x - 36, 40, W - 40), y: enemy.y + 28 }, { escort: true });
      spawn('drone', { x: clamp(enemy.x + 36, 40, W - 40), y: enemy.y + 28 }, { escort: true });
      message('The carrier called two escorts.');
    }
    enemy.attackClock -= dt;
    const windup = phase === 3 ? CARRIER_LATE_WINDUP : CARRIER_WINDUP;
    enemy.telegraph = enemy.attackClock < windup ? windup - enemy.attackClock : 0;
    if (enemy.attackClock > 0) return;
    const angle = Math.atan2(pilot.y - enemy.y, pilot.x - enemy.x);
    const speed = phase === 3 ? 175 : 145;
    for (const spread of carrierSpreads(phase)) fireHostile(enemy.x, enemy.y + 25, angle + spread, speed, phase === 3 ? 5 : 4);
    enemy.attackClock = phase === 1 ? 2.3 : phase === 2 ? 1.7 : 1.35;
  }
  const BASE_LINE = 623, LEAK_WARN_Y = 560, LEAK_WARN_SECONDS = 1.6, SHARD_SHED_LIFE = .55;
  function repairAmount() {
    const kitRank = doctrineRank('fieldKit');
    return kitRank ? REPAIR_KIT + REPAIR_KIT_STEP * (kitRank - 1) : REPAIR_BASE;
  }
  function leakWarnY() {
    const spotterRank = doctrineRank('spotter');
    return spotterRank ? SPOTTER_WARN_Y - SPOTTER_RANK_Y * (spotterRank - 1) : LEAK_WARN_Y;
  }
  function leakWarnSeconds() {
    const spotterRank = doctrineRank('spotter');
    return spotterRank ? SPOTTER_WARN_SECONDS + SPOTTER_RANK_SECONDS * (spotterRank - 1) : LEAK_WARN_SECONDS;
  }
  function aimTarget() {
    return state.enemies.reduce((nearest, enemy) => enemy.hp > 0 && enemy.y >= 0 && enemy.y < BASE_LINE &&
      (!nearest || distance(state.pilot, enemy) < distance(state.pilot, nearest)) ? enemy : nearest, null);
  }
  function leakPace(enemy) {
    return enemy.breach === true ? 1.85 : enemy.diving === 'windup' ? .35 : 1;
  }
  // Magnet, well, and rebound rewrite y after the walk. A hauled hull can reach the
  // outpost sooner than its spawn speed, so leak warnings read that pace.
  function gravityHaulY(enemy) {
    if (!enemy || !(rank('gravity') > 0 || rank('singularity') > 0)) return 0;
    let haul = 0;
    const pullForce = gravityPullForce(), pullRange = gravityPullRange();
    for (const puller of state.enemies) {
      if (puller === enemy || puller.hp <= 0 || !(puller.charge > 0)) continue;
      const speed = pullForce * (0.55 + 0.45 * (puller.charge / GRAVITY_MAX));
      const dx = puller.x - enemy.x, dy = puller.y - enemy.y, span = Math.hypot(dx, dy);
      if (span > pullRange || span < 1e-6) continue;
      const grip = Math.min(1, (puller.radius * puller.radius) / (enemy.radius * enemy.radius));
      const step = speed * Math.sqrt(1 - span / pullRange) * grip;
      const drop = dy / span * step * .55;
      haul += leakIsSiege(enemy) ? Math.min(0, drop) : drop;
    }
    if (rank('singularity') > 0) {
      const force = wellPullForce(), range = wellPullRange();
      for (const well of state.wells || []) {
        if (!(well.life > 0)) continue;
        const dx = well.x - enemy.x, dy = well.y - enemy.y, span = Math.hypot(dx, dy);
        if (span > range || span < 1e-6) continue;
        const step = force * Math.sqrt(1 - span / range) * wellGrip(enemy);
        const drop = dy / span * step * .55;
        haul += leakIsSiege(enemy) ? Math.min(0, drop) : drop;
      }
    }
    return haul;
  }
  // Collision rebound damps within a fraction of a second. Count only the travel that
  // rebound still has left across the warning window, not the launch speed as a lasting pace.
  function reboundLeakPace(enemy) {
    let vy = enemy.vy || 0;
    if (!(vy) || !(rank('gravity') > 0 || rank('singularity') > 0)) return vy;
    if (leakIsSiege(enemy) && vy > 0) return 0;
    const window = Math.max(leakWarnSeconds(), 1e-6);
    return vy / COLLISION_DAMPING * (1 - Math.exp(-COLLISION_DAMPING * window)) / window;
  }
  function leakSpeed(enemy) {
    return advanceSpeed(enemy) * leakPace(enemy) + gravityHaulY(enemy) + reboundLeakPace(enemy);
  }
  // Time to the outpost along the coming path: a breach or a finished dive wind-up changes
  // pace while the hull is still above the slow warning line. Haul and damped rebound stay in.
  function leakSeconds(enemy) {
    if (!(enemy && enemy.hp > 0) || enemy.y >= BASE_LINE) return 0;
    const fields = frostSnapshot();
    const gravityOn = rank('gravity') > 0 || rank('singularity') > 0;
    const wellOn = rank('singularity') > 0 && (state.wells || []).some(well => well.life > 0);
    const frostOn = rank('absolute') > 0;
    const siege = leakIsSiege(enemy);
    let vy = enemy.vy || 0;
    const dt = 1 / 60;
    let elapsed = 0;
    // A Gravity pile keeps walking, so the haul that will reach the outpost is the one
    // along that path, not the pull frozen at the current spacing. A frost pile does the
    // same, so a crawl that plants a field during the walk can chill a hull that enters it.
    const pile = gravityOn || wellOn || frostOn;
    const bodies = pile ? state.enemies.filter(other => other.hp > 0).map(other => {
      const body = pathBody(other);
      body.enemy = other; body.charge = other.charge || 0; body.timer = other.chargeTimer || 0;
      body.vx = other.vx || 0; body.vy = other.vy || 0;
      return body;
    }) : null;
    const body = bodies ? bodies.find(entry => entry.enemy === enemy) : pathBody(enemy);
    if (!body) return Infinity;
    const wellLives = (state.wells || []).map(well => well.life);
    while (body.y < BASE_LINE && elapsed < 30) {
      if (frostOn && bodies) stepPathFrost(bodies, fields, dt);
      else pulsePathFrost(body, fields, dt);
      if (body.frozen && body.cryoStacks >= (body.cryoFreezeStacks || 0) + cryoShatterGap()) return Infinity;
      if (bodies) {
        // Live wells, magnets, and collisions run before the walk. The predicted pile
        // follows that order so a haul reads the spacing the frame actually uses.
        // Those passes still read the swayed x from the start of the frame.
        holdPathFrame(bodies);
        const sample = framePoint;
        if (wellOn) pullPathWells(bodies, wellLives, dt, sample, false);
        if (gravityOn) {
          const pullForce = gravityPullForce(), pullRange = gravityPullRange();
          for (const puller of bodies) {
            if (!(puller.charge > 0)) continue;
            const from = sample(puller);
            const speed = pullForce * (0.55 + 0.45 * (puller.charge / GRAVITY_MAX));
            for (const other of bodies) {
              if (other === puller) continue;
              const at = sample(other);
              const dx = from.x - at.x, dy = from.y - at.y, span = Math.hypot(dx, dy);
              if (span > pullRange || span < 1e-6) continue;
              const grip = Math.min(1, (puller.radius * puller.radius) / (other.radius * other.radius));
              const haul = speed * Math.sqrt(1 - span / pullRange) * dt * grip;
              other.originX = clamp(other.originX + dx / span * haul, other.radius, W - other.radius);
              const drop = dy / span * haul * .55;
              other.y += leakIsSiege(other.enemy) ? Math.min(0, drop) : drop;
            }
          }
        }
        for (const entry of bodies) {
          if (!(entry.charge > 0)) continue;
          entry.timer -= dt;
          if (entry.timer <= 0) { entry.charge = 0; entry.timer = 0; }
        }
        if (gravityOn) separatePath(bodies, dt);
        for (const entry of bodies) advancePath(entry, dt);
        if (gravityOn) for (const entry of bodies) reboundPath(entry, dt);
      } else advancePath(body, dt);
      if (vy && !(bodies && gravityOn)) {
        if (gravityOn) {
          vy *= Math.exp(-COLLISION_DAMPING * dt);
          if (siege && vy > 0) vy = 0;
        }
        body.y += vy * dt;
      }
      elapsed += dt;
    }
    return body.y >= BASE_LINE ? elapsed : Infinity;
  }
  function leakingSoon(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && enemy.y < BASE_LINE)) return false;
    // Slow hulls still warn once they cross the old line. Fast hulls warn earlier, when
    // the remaining time to the outpost is short enough that a late read would miss them.
    if (enemy.y >= leakWarnY()) return true;
    return leakSeconds(enemy) <= leakWarnSeconds();
  }
  function enteringSoon(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.y < 0);
  }
  function breachingNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.breach === true);
  }
  function divingNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.diving === true);
  }
  function splittingSoon(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.type === 'splitter' && enemy.hp <= enemy.maxHp * .45);
  }
  function shedNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.type === 'shard' && enemy.shed > 0);
  }
  function escortedNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.type === 'boss' && enemy.role !== 'warden' && enemy.summoned === true);
  }
  function escortHullNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.escort);
  }
  function wardenNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.type === 'boss' && enemy.role === 'warden');
  }
  function lateSiegeNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.type === 'boss' && enemy.phase >= 3);
  }
  function eliteNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.elite);
  }
  function guardedNow() {
    return !!(state && state.pilot && state.pilot.hitTimer > 0);
  }
  // The contact ring appears only when a hull is close enough that a ram is imminent.
  function contactNearNow(enemy) {
    return !!(state && state.phase === 'combat' && state.pilot && enemy && enemy.hp > 0 && enemy.y >= 0
      && distance(enemy, state.pilot) < enemy.radius + PILOT_CONTACT_RADIUS + 28);
  }
  function contactCloseNow() {
    return !!(state && state.enemies && state.enemies.some(contactNearNow));
  }
  function chargedNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.charge > 0);
  }
  function pullingNow(enemy) {
    return chargedNow(enemy) && (rank('gravity') > 0 || rank('singularity') > 0);
  }
  function chargeFading(enemy) {
    return chargedNow(enemy) && enemy.chargeTimer > 0 && enemy.chargeTimer < .8;
  }
  function chargeCappedNow(enemy) {
    return chargedNow(enemy) && enemy.charge >= GRAVITY_MAX;
  }
  function chilledNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.chill > 0 && !enemy.frozen);
  }
  function meltdownVentNow(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.rad > 0 && rank('meltdown') > 0);
  }
  function radCappedNow(enemy) {
    return !!(enemy && enemy.hp > 0 && (enemy.rad || 0) >= RAD_MAX_STACKS);
  }
  function advanceSpeed(enemy) {
    return enemy.speed * chillSpeedFactor(enemy);
  }
  // Radiation does not want the nearest enemy: it wants the enemy that will otherwise
  // reach the outpost. Risk is time-to-die minus time-to-reach. Positive means radiation
  // still has work to do; once it is on pace to kill before arrival the score goes negative
  // and the aim moves on. That spreads stacks instead of stacking one enemy into absurdity
  // while its neighbours walk through unopposed.
  function radRisk(enemy) {
    const reach = leakSeconds(enemy);
    // A nearby medic can still restore this hull. Radiation only finishes it on the
    // remaining burn after that heal, so aim and the finish ring stay honest.
    const dps = Math.max(0, radDps(enemy) - medicHealRate(enemy));
    // Capped rather than Infinity so risk stays comparable and tie-breaks work. Any enemy
    // with no radiation on it is maximally urgent: it will never die on its own.
    const die = dps > 0 ? Math.min(enemy.hp / dps, RISK_CAP) : RISK_CAP;
    return { risk: die - reach, reach, die };
  }
  function medicRestoring(enemy) {
    const healers = medicHealers(enemy);
    if (!healers.length) return null;
    return healers.reduce((best, medic) => !best || medic.y > best.y ? medic : best, null);
  }
  function radAimTarget() {
    let best = null, bestPick = null;
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0 || enemy.y < 0 || enemy.y >= BASE_LINE) continue;
      const pick = radRisk(enemy);
      // Highest risk wins; ties break toward the enemy closest to the outpost, then toward
      // the one with the fewest stacks so freshly spawned hostiles get seeded early.
      if (!bestPick || pick.risk > bestPick.risk + 1e-6
        || (Math.abs(pick.risk - bestPick.risk) <= 1e-6 && (pick.reach < bestPick.reach - 1e-6
          || (Math.abs(pick.reach - bestPick.reach) <= 1e-6 && radStacks(enemy) < radStacks(best))))) {
        best = enemy; bestPick = pick;
      }
    }
    // Seeded stacks that a medic still covers cannot finish the leak. Hunt that healer
    // until the burn outpaces the restore.
    const leak = best;
    if (best && radStacks(best) > 0 && radDps(best) <= medicHealRate(best)) {
      const healer = medicRestoring(best);
      if (healer) best = healer;
    }
    // A winding howitzer shot or a locking mortar blast can land before that leak. Hunt
    // the sooner of those guns while it is the sooner integrity hit, then return to the leak.
    const coming = comingIntegrityTarget();
    if (coming && coming !== leak) {
      const shotIn = comingIntegrityIn(coming);
      const leakIn = leak ? leakSeconds(leak) : Infinity;
      if (shotIn + 1e-6 < leakIn) return coming;
    }
    return best;
  }
  // A siege hull is the leak that ends a run. Prefer the one closest to the outpost so
  // aimed weapons keep working that hull after escorts or trash step nearer.
  function siegeAimTarget() {
    let best = null;
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0 || enemy.type !== 'boss' || enemy.y < 0 || enemy.y >= BASE_LINE) continue;
      if (!best || enemy.y > best.y) best = enemy;
    }
    return best;
  }
  // A medic sits behind the pack and restores wounded hulls. Prefer the one closest
  // to the outpost so aimed weapons keep working that healer after trash steps nearer.
  function medicAimTarget() {
    let best = null;
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0 || enemy.type !== 'medic' || enemy.y < 0 || enemy.y >= BASE_LINE) continue;
      if (!best || enemy.y > best.y) best = enemy;
    }
    return best;
  }
  function restoringMedicTarget() {
    const medic = medicAimTarget();
    return medic && medicCanRestore(medic) ? medic : null;
  }
  function howitzerAimTarget() {
    let best = null;
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0 || enemy.type !== 'howitzer' || enemy.y < 0 || enemy.y >= BASE_LINE) continue;
      if (!best || enemy.y > best.y) best = enemy;
    }
    return best;
  }
  function howitzerWinding(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.type === 'howitzer' && enemy.y >= 0 && enemy.y < BASE_LINE
      && (enemy.telegraph > 0 || (enemy.attackClock > 0 && enemy.attackClock <= HOWITZER_WINDUP)));
  }
  function windingHowitzerTarget() {
    let best = null;
    for (const enemy of state.enemies) {
      if (!howitzerWinding(enemy)) continue;
      if (!best || enemy.y > best.y) best = enemy;
    }
    return best;
  }
  function mortarAimTarget() {
    let best = null;
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0 || enemy.type !== 'mortar' || enemy.y < 0 || enemy.y >= BASE_LINE) continue;
      if (!best || enemy.y > best.y) best = enemy;
    }
    return best;
  }
  function mortarLocking(enemy) {
    return !!(enemy && enemy.hp > 0 && enemy.type === 'mortar' && enemy.y >= 0 && enemy.y < BASE_LINE
      && (enemy.blast || enemy.telegraph > 0 || (enemy.attackClock > 0 && enemy.attackClock <= MORTAR_WINDUP)));
  }
  function lockingMortarTarget() {
    let best = null;
    for (const enemy of state.enemies) {
      if (!mortarLocking(enemy)) continue;
      if (!best || enemy.y > best.y) best = enemy;
    }
    return best;
  }
  // The coming shot or blast closest to the outpost. Aimed weapons treat that hull like
  // a winding howitzer so a mortar cannot hide behind an idle gun.
  function comingIntegrityTarget() {
    const gun = windingHowitzerTarget();
    const mortar = lockingMortarTarget();
    if (gun && mortar) return gun.y >= mortar.y ? gun : mortar;
    return gun || mortar;
  }
  function comingIntegrityIn(enemy) {
    if (!enemy) return Infinity;
    if (enemy.type === 'mortar') {
      if (enemy.blast) return enemy.blast.life;
      const wind = enemy.telegraph > 0 ? enemy.telegraph : enemy.attackClock;
      return wind + MORTAR_LOCK;
    }
    return enemy.telegraph > 0 ? enemy.telegraph : enemy.attackClock;
  }
  // Aim is weapon-aware: Rad wants whoever is about to leak through. Gravity keeps the
  // siege lock for the whole fight, because crush needs that hull charged. Other aimed
  // weapons lock a siege hull once that leak is close, or once that hull is nearer the
  // outpost than a winding howitzer, a locking mortar, or a restoring medic. While the
  // siege hull is still farther away, a closer winding howitzer or locking mortar comes
  // first so the coming shot or blast can be stopped, then a closer restoring medic so
  // the pack cannot keep standing. A live siege hull otherwise outranks a medic, a medic
  // outranks an idle howitzer, a howitzer outranks an idle mortar, and a mortar outranks trash.
  // Area weapons ignore aim. The reticle follows the same choice.
  function closerToOutpost(siege, other) {
    return !!(siege && other && other.y > siege.y);
  }
  function weaponTarget() {
    const id = state.phase === 'ready' ? null : activeWeaponId();
    if (id === 'rad' || id === 'meltdown') return radAimTarget();
    if (id && weaponAims(id)) {
      const siege = siegeAimTarget();
      const gravityLock = id === 'gravity' || id === 'singularity';
      if (siege && (gravityLock || leakingSoon(siege))) return siege;
      if (gravityLock) return siege || medicAimTarget() || howitzerAimTarget() || mortarAimTarget() || aimTarget();
      const coming = comingIntegrityTarget();
      const restoring = restoringMedicTarget();
      if (siege) {
        if (closerToOutpost(siege, coming)) return coming;
        if (closerToOutpost(siege, restoring)) return restoring;
        return siege;
      }
      return coming || restoring || medicAimTarget() || howitzerAimTarget() || mortarAimTarget() || aimTarget();
    }
    return aimTarget();
  }
  // Area weapons ignore aim; the reticle and facing only move for aimed weapons.
  const weaponAims = id => !['orbit', 'twin'].includes(id);
  function arcCorridorNow() {
    return state.phase === 'combat' && activeWeaponId() === 'arc' && !!weaponTarget();
  }
  function mineDropNow() {
    const id = state.weaponId ? activeWeaponId() : null;
    // Mines drop on cadence even when the lane is clear, so the next charge stays marked.
    return state.phase === 'combat' && (id === 'mines' || id === 'cluster');
  }
  // The next drop uses the phase after the coming increment, matching the fire path.
  function nextMineDrops() {
    const weapon = state.weapons[0];
    const rankNow = mineRank();
    const phase = (((weapon && weapon.phase) || 0) + 1) % 5;
    const slots = rankNow >= 4 ? [phase, (phase + 3) % 5] : [phase];
    return slots.map(slot => mineAt(state.pilot, (slot - 2) * MINE_LATERAL, rankNow));
  }
  // A moving drop rolls before it arms. Walk that skid the same way the live charge does,
  // so the mark sits where the blast will actually land.
  function mineRest(drop) {
    let x = drop.x, y = drop.y, vx = drop.vx || 0, vy = drop.vy || 0;
    const dt = 1 / 60;
    for (let step = 0; step < 180; step++) {
      const speed = Math.hypot(vx, vy);
      if (!(speed > 0)) break;
      const next = Math.max(0, speed - MINE_ROLL_FRICTION * dt);
      const scale = next / speed;
      vx *= scale; vy *= scale;
      x = clamp(x + vx * dt, 18, W - 18);
      y = clamp(y + vy * dt, 64, H - 70);
      if (x <= 18 || x >= W - 18) vx = 0;
      if (y <= 64 || y >= H - 70) vy = 0;
    }
    return { x, y };
  }
  function blasterTarget() { return weaponTarget(); }
  const ORBIT_ROCK_RADIUS = 11;
  // Per-enemy contact cooldown: a rock resting on a body cannot tick every frame.
  const ORBIT_HIT_INTERVAL = .25;
  const ORBIT_ROCKS_BY_RANK = [1, 2, 3, 4, 5];
  const ORBIT_EVOLVED_ROCKS = 6;
  // The belt orbits wide enough to cover the defender's own position, and ranks add rocks
  // rather than widening the lane. Positions are derived from the weapon phase so the
  // damage path and the draw path can never disagree.
  const orbitRadius = () => 52 + weaponRank('orbit') * 8;
  const orbitRockCount = () => rank('twin') > 0
    ? ORBIT_EVOLVED_ROCKS
    : ORBIT_ROCKS_BY_RANK[clamp(weaponRank('orbit'), 1, ORBIT_ROCKS_BY_RANK.length) - 1];
  const orbitSpin = () => 2.2 + weaponRank('orbit') * .5 + (rank('twin') > 0 ? 1.2 : 0);
  // Phase rounds make a phased rock strike the same body again sooner, so the belt's
  // damage passive is a real grind-rate upgrade instead of a dead projectile modifier.
  const orbitHitInterval = () => Math.max(.1, ORBIT_HIT_INTERVAL - rank('pierce') * .04);
  // Volatile rounds turn each contact into a small detonation, so blast gives the belt
  // area coverage; it is also the evolution gate, and now the card does something.
  const orbitSplashRadius = () => rank('blast') ? 30 + rank('blast') * 14 : 0;
  const orbitSplashDamage = () => orbitDamage() * .45;
  function orbitSplashNow() {
    const id = state.weaponId ? activeWeaponId() : null;
    return state.phase === 'combat' && orbitSplashRadius() > 0 && (id === 'orbit' || id === 'twin');
  }
  const ORBIT_ELLIPSE_X = 1.16, ORBIT_ELLIPSE_Y = .84;
  function orbitRockSpecs() {
    if (rank('twin') > 0) {
      // Planetary ring: two trios on nested elliptical lanes, spinning opposite ways.
      const outer = orbitRadius() + 10, inner = orbitRadius() - 14, specs = [];
      for (let index = 0; index < 3; index++) {
        specs.push({ dir: 1, rx: outer * ORBIT_ELLIPSE_X, ry: outer * ORBIT_ELLIPSE_Y, offset: index * Math.PI * 2 / 3 });
        specs.push({ dir: -1, rx: inner * ORBIT_ELLIPSE_X, ry: inner * ORBIT_ELLIPSE_Y, offset: index * Math.PI * 2 / 3 + Math.PI / 3 });
      }
      return specs;
    }
    const radius = orbitRadius(), count = orbitRockCount();
    return Array.from({ length: count }, (_, index) => ({ dir: 1, rx: radius, ry: radius, offset: index * Math.PI * 2 / count }));
  }
  function orbitLanes() {
    const seen = new Set(), lanes = [];
    for (const spec of orbitRockSpecs()) {
      const key = spec.rx.toFixed(2) + ':' + spec.ry.toFixed(2);
      if (seen.has(key)) continue;
      seen.add(key); lanes.push({ rx: spec.rx, ry: spec.ry });
    }
    return lanes;
  }
  function orbitRockPositions(weapon, phaseDelta = 0) {
    const phase = (weapon.phase || 0) + phaseDelta;
    return orbitRockSpecs().map(spec => {
      const angle = spec.offset + spec.dir * phase;
      return { x: state.pilot.x + Math.cos(angle) * spec.rx, y: state.pilot.y + Math.sin(angle) * spec.ry, angle };
    });
  }
  // Every frost round carries two slow stacks; rank widens the five-step volley pattern
  // instead of inflating each round. Slow potency is per-enemy, from cryoSlowPerStack.
  const cryoStacksPerHit = () => 2;
  const cryoBurstRadius = () => 56 + weaponRank('cryo') * 8;
  const cryoSplashRadius = () => cryoBurstRadius() + (rank('blast') ? 20 + rank('blast') * 10 : 0);
  function cryoBurstNow() {
    const id = state.weaponId ? activeWeaponId() : null;
    return state.phase === 'combat' && (id === 'cryo' || id === 'absolute') && !!weaponTarget();
  }
  const mineRank = () => clamp(weaponRank('mines'), 1, MINE_RANKS.length);
  const mineStats = () => MINE_RANKS[mineRank() - 1];
  const mineDamage = () => mineStats().damage * hullScale();
  const mineRadius = () => mineStats().radius;
  // A dropped charge inherits the pilot's velocity, scaled by rank, so a moving drop travels.
  // The roll speed is capped at the read site so an edge snap or reset cannot fling a charge.
  function mineAt(pilot, lateral, rankNow) {
    const rollScale = 1 + (rankNow - 1) * MINE_ROLL_RANK_BONUS;
    const speed = Math.min(MINE_ROLL_CAP, Math.hypot(pilot.vx || 0, pilot.vy || 0) * rollScale);
    const heading = speed > 1e-6 ? Math.atan2(pilot.vy, pilot.vx) : pilot.angle;
    return { x: clamp(pilot.x - Math.cos(pilot.angle) * 24 - Math.sin(pilot.angle) * lateral, 18, W - 18),
      y: clamp(pilot.y - Math.sin(pilot.angle) * 24 + Math.cos(pilot.angle) * lateral, 64, H - 70),
      vx: Math.cos(heading) * speed, vy: Math.sin(heading) * speed,
      radius: mineRadius(), damage: mineDamage(), arm: MINE_ARM, sub: false };
  }
  // Crawl speed at which an enemy stops being a threat. Further stacks do not slow it
  // past this — they count toward the shatter instead, so the pile stays on the field.
  const CRYO_FREEZE_SPEED = 10;
  // Each stack removes this fraction of the speed the enemy still has, so the next stack
  // always cuts less than the last. High-HP bodies get a smaller fraction. The reference
  // is the base drone's 46 HP.
  const cryoSlowPerStack = enemy => Math.min(.5, .35 * Math.sqrt(46 / Math.max(1, enemy.maxHp)));
  // Stacks still owed once the crawl begins. The early game crawls for about four seconds.
  // Threat stretches that, and the volley only shortens it by its square root, so a wide
  // pattern cannot erase the pile in a single cycle. Every body in the pile shares the gap;
  // high HP still reaches the crawl later because each stack slows it less.
  function cryoShatterGap() {
    const threat = Math.max(1, state.threat || 1);
    const pattern = shotPattern('cryo');
    const rounds = pattern.bursts * pattern.parallel;
    const desiredSeconds = (4 + .35 * (threat - 1)) / Math.sqrt(rounds);
    const stacksPerSecond = rounds * cryoStacksPerHit() / weapons.cryo.interval;
    return Math.max(1, Math.round(desiredSeconds * stacksPerSecond));
  }
  function cryoReadyToShatter(enemy) {
    return !!enemy.frozen && (enemy.cryoStacks || 0) >= (enemy.cryoFreezeStacks || 0) + cryoShatterGap(enemy);
  }
  function cryoStacksRemaining(enemy) {
    if (!enemy.frozen) return 0;
    return Math.max(0, (enemy.cryoFreezeStacks || 0) + cryoShatterGap(enemy) - (enemy.cryoStacks || 0));
  }
  // Radiation has no expiry, so the cap keeps a single target from absorbing infinite damage.
  const RAD_MAX_STACKS = 40, MELTDOWN_SPREAD = 100;
  // Sentinel time-to-die for an enemy that carries no radiation yet. Large but finite so it
  // compares cleanly against real estimates and never wins a tie-break by being NaN.
  const RISK_CAP = 999;
  // Pull is a velocity in px/s, written into the enemy's lane so the displacement sticks.
  // A full charge closes a nearby gap in about a second; partial charge still gathers a cluster.
  const GRAVITY_MAX = 6, GRAVITY_LIFE = 3, GRAVITY_PULL = 260, GRAVITY_RANGE = 280;
  // Gravity bodies are solid. Separation removes a share of the overlap per second, so the
  // magnet's inward pull and this correction settle into a small residual squeeze instead of
  // collapsing every body onto one point. The squeeze is what deals the crush damage.
  const COLLISION_STIFFNESS = 45, COLLISION_BOUNCE = 7, COLLISION_DAMPING = 5;
  const COLLISION_MAX_SPEED = 320, COLLISION_SLOP = .5;
  // Mines are ground hazards. Every number the copy quotes lives here so tuning never
  // touches the mechanics: per-rank blast damage and radius, the drop arc width, the arming
  // delay, the live-charge cap, and the kinetic-roll constants.
  const MINE_RANKS = [
    { damage: 32, radius: 110 },
    { damage: 46, radius: 122 },
    { damage: 60, radius: 134 },
    { damage: 74, radius: 146 },
    { damage: 88, radius: 158 }
  ];
  const MINE_ARM = .45;
  const MINE_LATERAL = 40;
  // The cap rises once the five-rank track is complete, so a maxed layer keeps more traps live.
  const MINE_CAP = 6, MINE_CAP_MAXED = 9;
  // Kinetic roll: a charge dropped while moving inherits the pilot's velocity and skids to a
  // stop before it arms. Friction is a flat decel, and the cap keeps a full-sprint drop from
  // crossing the arena. Roll distance scales with rank so ranking the layer has a movement payoff.
  // At the 270 px/s base walk speed this carries a charge roughly 90 px before it stops. Thrusters raise that speed.
  const MINE_ROLL_FRICTION = 400, MINE_ROLL_CAP = 520, MINE_ROLL_RANK_BONUS = .18;
  // Phase rounds: a proximity fuse trips a charge before a body touches its core. Volatile
  // rounds: a wider blast plus a short burn patch left on the ground.
  const MINE_FUSE_BASE = 14, MINE_FUSE_PER_RANK = 10;
  const MINE_VOLATILE_RADIUS = 12;
  const MINE_BURN_SECONDS = 1.4, MINE_BURN_INTERVAL = .2;
  // Cluster mines: sub-charges inherit the parent's resolved blast instead of a fixed half.
  // Two per detonation, drawn smaller and hotter so a chained blast reads as a different object.
  const CLUSTER_SUBS = 2, CLUSTER_SCATTER = 34, CLUSTER_ARM = .2;
  const CLUSTER_RADIUS_FRACTION = .45, CLUSTER_DAMAGE_FRACTION = .5;
  // Slow stacks persist until the target shatters. `chill` is the derived 0→1 slow fraction
  // from the diminishing curve; `cryoStacks` is the stack count the player is building.
  // `cryoFreezeStacks` is the count at the moment the crawl began, so the shatter gap is
  // measured from there rather than from zero.
  function applyChill(enemy, stacks) {
    const wasFrozen = enemy.frozen;
    enemy.cryoStacks = (enemy.cryoStacks || 0) + stacks;
    const kept = 1 - cryoSlowPerStack(enemy);
    enemy.chill = 1 - Math.pow(kept, enemy.cryoStacks);
    // Freeze is the crawl, not the kill. Record the stack count once so later stacks
    // cannot move the finish line.
    if (!wasFrozen && enemy.speed * (1 - enemy.chill) <= CRYO_FREEZE_SPEED) {
      enemy.frozen = true;
      enemy.cryoFreezeStacks = enemy.cryoStacks;
      // Absolute zero plants the field here. Base Cryo reaches the same crawl and plants nothing.
      if (rank('absolute') > 0) openZero(enemy.x, enemy.y);
    }
  }
  // Shatter executes: it returns the target's remaining HP as the damage, so filling the
  // stack gap is a guaranteed kill rather than a damage bonus. Cryo has no other damage source.
  function shatter(enemy) {
    if (!cryoReadyToShatter(enemy)) return 0;
    const lethal = enemy.hp;
    enemy.frozen = false; enemy.chill = 0; enemy.cryoStacks = 0; enemy.cryoFreezeStacks = 0;
    burst(enemy.x, enemy.y, '#a6ceff', 20); sfx('shatter', 880, .08, 'triangle', .02);
    state.score += 30;
    noteOnce('shatterNoted', 'A frozen hull shattered.');
    return lethal;
  }
  // A frost field is a timed world entity, like a collapse well: effects decay in a
  // draw-only loop and cannot chill anything. It lives in state.zeros so a restart
  // clears it with the rest of the run.
  function openZero(x, y) {
    if (state.zeros.length >= ZERO_CAP) {
      noteOnce('zeroCapNoted', 'The frost field cap is full. That crawl planted no new field.');
      return;
    }
    state.zeros.push({ x, y, radius: ZERO_RADIUS, life: ZERO_LIFE, maxLife: ZERO_LIFE, clock: ZERO_PULSE });
    state.effects.push({ x, y, radius: ZERO_RADIUS, life: .4, cryo: true });
    sfx('zero', 220, .14, 'sine', .01);
    noteOnce('zeroNoted', 'A frost field opened.');
  }
  // Stacks only. hit(0) is the execute check, and only a crawler can be ready for it,
  // so a warm body inside the field gains slow and nothing else.
  function chillInZero(zero, stacks) {
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      if (distance(enemy, zero) > zero.radius + enemy.radius) continue;
      applyChill(enemy, stacks);
      if (enemy.frozen) hit(enemy, 0);
    }
  }
  function soonestZeroNow(zero) {
    const fields = state.zeros || [];
    if (!zero || fields.length < ZERO_CAP) return false;
    const soonest = fields.reduce((best, entry) => !best || entry.life < best.life ? entry : best, null);
    return soonest === zero;
  }
  function updateZeros(dt) {
    if (!state.zeros.length) return;
    // Fields chill only in an Absolute zero run. A stale field from another run still
    // expires, so it cannot sit on the lane forever, but it cannot pulse or burst.
    const owned = rank('absolute') > 0;
    for (const zero of state.zeros.slice()) {
      zero.life -= dt;
      if (zero.life > 0) {
        if (!owned) continue;
        zero.clock -= dt;
        if (zero.clock > 0) continue;
        zero.clock += ZERO_PULSE;
        chillInZero(zero, ZERO_PULSE_STACKS);
        continue;
      }
      // Free the slot before the burst. A body the burst itself crawls can plant the
      // next field immediately instead of waiting for a later crawl.
      state.zeros.splice(state.zeros.indexOf(zero), 1);
      if (!owned) continue;
      state.effects.push({ x: zero.x, y: zero.y, radius: zero.radius, life: .4, cryo: true });
      burst(zero.x, zero.y, '#e6faff', 18);
      sfx('shatter', 520, .12, 'triangle', .016);
      noteOnce('zeroBurstNoted', 'A frost field burst.');
      chillInZero(zero, ZERO_BURST_STACKS);
    }
  }
  // Chill multiplies movement. Once the crawl starts, speed floors at the threshold so
  // extra stacks do not stop the enemy.
  function chillSpeedFactor(enemy) {
    if (!enemy.chill) return 1;
    const factor = Math.max(0, 1 - enemy.chill);
    if (!enemy.frozen) return factor;
    const floor = Math.min(1, CRYO_FREEZE_SPEED / Math.max(enemy.speed, 1e-6));
    return Math.max(factor, floor);
  }
  function applyRad(enemy, stacks) {
    // Radiation never expires: every round is a permanent investment. The cap only stops a
    // single enemy from becoming an infinite damage sink.
    enemy.rad = Math.min(RAD_MAX_STACKS, (enemy.rad || 0) + stacks);
  }
  // Radiation is pure damage over time: no direct damage at all. Damage per second is
  // linear in stacks, so every round makes the next second hurt more. Meltdown raises the
  // per-stack value and makes stacks spread on death.
  // Radiation and Gravity share the hull curve with the Arc laser, so a focused late
  // carrier can still die before it leaks. Threat 1 stays on the authored numbers.
  const radDpsPerStack = () => weaponDamage() * (rank('meltdown') > 0 ? .15 : .1) * hullScale();
  const radStacks = enemy => enemy.rad || 0;
  const radDps = enemy => radStacks(enemy) * radDpsPerStack();
  // Gravity pays no direct damage and no burn. Charge only pulls; the damage is the
  // crush when a charged enemy overlaps another. A lone charged enemy is harmless.
  const gravityImpact = () => weaponDamage() * 1.4 * hullScale();
  const gravityCrush = () => weaponDamage() * .9 * hullScale();
  const gravitySplashRadius = () => {
    const rankNow = Math.min(weaponRank('gravity'), 3);
    return 34 + rankNow * 8 + (rank('blast') ? 28 + rank('blast') * 12 : 0);
  };
  function gravityBurstNow() {
    const id = state.weaponId ? activeWeaponId() : null;
    return state.phase === 'combat' && (id === 'gravity' || id === 'singularity') && !!weaponTarget();
  }
  // Singularity's evolution bonuses scale the pull; the constants live at the top of the IIFE
  // because the evolution registry above needs them too.
  const gravityPullForce = () => GRAVITY_PULL * (rank('singularity') > 0 ? SINGULARITY_PULL : 1);
  const gravityPullRange = () => GRAVITY_RANGE * (rank('singularity') > 0 ? SINGULARITY_RANGE : 1);
  const wellPullForce = () => gravityPullForce() * SINGULARITY_WELL_PULL;
  const wellPullRange = () => SINGULARITY_WELL_RADIUS * SINGULARITY_WELL_RANGE;
  // A well pulls with tank mass, matching the magnet rule: trash and tanks still gather
  // at full well speed, while a heavier carrier or warden moves slower.
  const WELL_PULL_RADIUS = 19;
  const wellGrip = enemy => Math.min(1, (WELL_PULL_RADIUS * WELL_PULL_RADIUS) / Math.max(1, (enemy && enemy.radius || WELL_PULL_RADIUS) ** 2));
  // A well is a timed world entity, not an effect: effects decay in a draw-only loop and
  // cannot affect the simulation. It is opened by the Singularity fire path and lives in
  // state.wells so a restart clears it with the rest of the run.
  function openWell(x, y) {
    state.wells.push({ x, y, radius: SINGULARITY_WELL_RADIUS, life: SINGULARITY_WELL_LIFE,
      maxLife: SINGULARITY_WELL_LIFE, swallowed: new Set() });
    state.effects.push({ x, y, radius: SINGULARITY_WELL_RADIUS, life: .4, well: true });
    sfx('ui', 120, .2, 'sine', .02);
    noteOnce('wellNoted', 'A collapse well opened.');
  }
  // While the well is alive it hauls every live body in on the sqrt falloff, harder and
  // wider than the ordinary magnet, and saturates the bodies it reaches so the crush loop
  // pays out at once. Expiry implodes through damageOverTime() so the single death guard
  // owns kill credit.
  function updateWells(dt) {
    if (!state.wells.length) return;
    // Wells exist only in a Singularity run, but the evolution is checked at the read site
    // so a stale well from another run can never pull or crush.
    const owned = rank('singularity') > 0;
    const force = wellPullForce(), range = wellPullRange();
    for (const well of state.wells.slice()) {
      well.life -= dt;
      if (well.life > 0) {
        if (!owned) continue;
        for (const enemy of state.enemies) {
          if (enemy.hp <= 0) continue;
          const dx = well.x - enemy.x, dy = well.y - enemy.y, span = Math.hypot(dx, dy);
          if (span > range) continue;
          well.swallowed.add(enemy);
          // Saturate the core so a swallowed body is already a magnet when the implosion lands.
          if (span <= SINGULARITY_WELL_CORE) { enemy.charge = GRAVITY_MAX; enemy.chargeTimer = GRAVITY_LIFE; }
          if (span < 1e-6) continue;
          const step = force * Math.sqrt(1 - span / range) * dt * wellGrip(enemy);
          enemy.originX = clamp(enemy.originX + dx / span * step, enemy.radius, W - enemy.radius);
          // A well still gathers trash. A siege hull keeps its lane when the well sits
          // below it, so a collapse cannot haul a carrier toward the outpost.
          const haul = dy / span * step * .55;
          enemy.y += leakIsSiege(enemy) ? Math.min(0, haul) : haul;
        }
        continue;
      }
      // Expiry is unconditional: the well leaves state.wells even with nobody inside it.
      state.wells.splice(state.wells.indexOf(well), 1);
      if (!owned) continue;
      state.effects.push({ x: well.x, y: well.y, radius: well.radius, life: .4, well: true });
      burst(well.x, well.y, '#c3a9ff', 24);
      sfx('ui', 90, .25, 'sawtooth', .03);
      noteOnce('wellImplodeNoted', 'The collapse well imploded.');
      // One radius pass, falling off with distance and scaled by the volume it swallowed,
      // so a full pile is cleared rather than nudged.
      const crush = SINGULARITY_WELL_DAMAGE * hullScale() * (1 + well.swallowed.size / SINGULARITY_WELL_CROWD);
      for (const enemy of state.enemies) {
        if (enemy.hp <= 0) continue;
        const span = distance(enemy, well), reach = well.radius + enemy.radius;
        if (span > reach) continue;
        damageOverTime(enemy, crush * (1 - span / reach) * (1 + enemy.radius / 20));
      }
    }
  }

  function applyGravity(enemy, charges) {
    enemy.charge = Math.min(GRAVITY_MAX, (enemy.charge || 0) + charges);
    enemy.chargeTimer = GRAVITY_LIFE;
  }
  // Gravity runs make every enemy a solid body. The pull keeps writing originX/y, so bodies
  // still gather; this pass stops them occupying one point by separating overlaps by mass
  // and turning a squeeze into a rebound. Damage keeps the old rule: at least one charged
  // participant, and only that participant's charge scales it.
  function resolveGravityCollisions(dt) {
    if (!(rank('gravity') > 0 || rank('singularity') > 0)) return;
    const approach = 1 - Math.exp(-COLLISION_STIFFNESS * dt);
    const damping = Math.exp(-COLLISION_DAMPING * dt);
    const enemies = state.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const a = enemies[i];
      if (a.hp <= 0) continue;
      for (let j = i + 1; j < enemies.length; j++) {
        const b = enemies[j];
        if (b.hp <= 0) continue;
        const dx = b.x - a.x, dy = b.y - a.y, span = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius;
        if (span > minDist) continue;
        // Exactly stacked bodies have no normal. Resolve deterministically, alternating by
        // index, because Math.random() ordering is part of the seeded test contract.
        const nx = span < 1e-6 ? ((i + j) & 1 ? 1 : -1) : dx / span;
        const ny = span < 1e-6 ? 0 : dy / span;
        const overlap = minDist - span;
        // Mass is an area proxy, so a boss shoves trash instead of being shoved by it.
        const ma = a.radius * a.radius, mb = b.radius * b.radius, total = ma + mb;
        if (overlap > COLLISION_SLOP) {
          const correction = Math.min(overlap - COLLISION_SLOP, 8) * approach;
          a.originX = clamp(a.originX - nx * correction * (mb / total), a.radius, W - a.radius);
          b.originX = clamp(b.originX + nx * correction * (ma / total), b.radius, W - b.radius);
          // A siege hull keeps its lane when separation would shove it toward the outpost.
          // Trash still takes its share, so the pile opens without accelerating the leak.
          const aY = a.y - ny * correction * (mb / total);
          const bY = b.y + ny * correction * (ma / total);
          a.y = leakIsSiege(a) ? Math.min(a.y, aY) : aY;
          b.y = leakIsSiege(b) ? Math.min(b.y, bY) : bY;
        }
        // Only a magnet squeezes: bounce and crush both need a charged participant.
        const strength = Math.max(a.charge || 0, b.charge || 0);
        if (strength <= 0) continue;
        // Solid bodies cap how many pairs one body can touch, so a low charge must still
        // hurt; otherwise the pile spreads and a single charged round does nothing. The
        // same partial-charge curve as the pull keeps contact damage useful from 1 charge.
        const scale = .55 + .45 * (strength / GRAVITY_MAX);
        damageOverTime(a, gravityCrush() * scale * dt);
        damageOverTime(b, gravityCrush() * scale * dt);
        // The rebound is proportional to the squeeze, so a charged contact knocks its
        // neighbour and a chain of bodies spreads instead of stacking. Impulse is
        // mass-weighted: trash cannot shove a siege carrier toward the base.
        const push = Math.min(overlap, 6) * COLLISION_BOUNCE * scale;
        a.vx -= nx * push * (mb / total); a.vy -= ny * push * (mb / total);
        b.vx += nx * push * (ma / total); b.vy += ny * push * (ma / total);
        if (leakIsSiege(a) && a.vy > 0) a.vy = 0;
        if (leakIsSiege(b) && b.vy > 0) b.vy = 0;
        if (overlap > 1 && a.impactClock <= 0 && b.impactClock <= 0) {
          const impact = gravityImpact() * scale;
          hit(a, impact); hit(b, impact);
          a.impactClock = .5; b.impactClock = .5;
          state.particles.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, vx: 0, vy: 0, life: .25, color: '#c3a9ff' });
        }
      }
    }
    for (const enemy of enemies) {
      enemy.vx = clamp((enemy.vx || 0) * damping, -COLLISION_MAX_SPEED, COLLISION_MAX_SPEED);
      enemy.vy = clamp((enemy.vy || 0) * damping, -COLLISION_MAX_SPEED, COLLISION_MAX_SPEED);
      if (leakIsSiege(enemy) && enemy.vy > 0) enemy.vy = 0;
    }
  }
  // Bullets carry their weapon id; the weapon decides what contact means.
  function applyBulletHit(enemy, bullet) {
    if (bullet.weaponId === 'rad') { applyRad(enemy, bullet.stacks || 1); enemy.flash = Math.max(enemy.flash, .05); }
    else if (bullet.weaponId === 'gravity') { applyGravity(enemy, bullet.charges || 1); enemy.flash = Math.max(enemy.flash, .05); }
    else if (bullet.weaponId === 'cryo') {
      // Frost rounds only add slow stacks. hit(0) is the execute check: it shatters only
      // when this round fills the stack gap past the crawl.
      applyChill(enemy, bullet.stacks || 1);
      hit(enemy, 0);
    }
    else hit(enemy, bullet.damage);
  }
  // One instance, created from the locked weapon (or its evolution) when combat starts.
  function syncWeapons() {
    if (!state.weaponId || state.phase === 'ready') { state.weapons = []; return; }
    const id = activeWeaponId();
    if (state.weapons.length === 1 && state.weapons[0].id === id) return;
    state.weapons = [{ id, cooldown: 0, pendingBursts: [], phase: 0 }];
  }
  function firePilot(target) {
    const weapon = state.weapons.find(entry => entry.id === 'blaster');
    if (weapon) weapons.blaster.fire(weapon, target);
  }
  function frostSnapshot() {
    return (state.zeros || []).map(zero => ({
      x: zero.x, y: zero.y, radius: zero.radius, life: zero.life, clock: zero.clock, burst: false
    }));
  }
  function chillPathBody(body, stacks, fields) {
    body.cryoStacks = (body.cryoStacks || 0) + stacks;
    const kept = 1 - cryoSlowPerStack(body);
    body.slow = 1 - Math.pow(kept, body.cryoStacks);
    if (!body.frozen && body.speed * (1 - body.slow) <= CRYO_FREEZE_SPEED) {
      body.frozen = true;
      body.cryoFreezeStacks = body.cryoStacks;
      // Absolute zero plants on the crawl. A field that opens during the flight or the
      // leak walk has to chill anyone who then stands in it.
      if (fields && rank('absolute') > 0) plantPathZero(body, fields);
    }
    body.chill = chillSpeedFactor({ speed: body.speed, chill: body.slow, frozen: body.frozen });
  }
  function plantPathZero(body, fields) {
    let live = 0;
    for (const zero of fields) if (!zero.burst) live++;
    if (live >= ZERO_CAP) return;
    const point = pathPoint(body);
    fields.push({ x: point.x, y: point.y, radius: ZERO_RADIUS, life: ZERO_LIFE, clock: ZERO_PULSE, burst: false });
  }
  function pathPoint(body) {
    const sway = swayOf(body.enemy || body);
    const weave = body.diving === true ? 0 : Math.sin((body.time || 0) * sway.rate) * sway.amp;
    return { x: clamp(body.originX + weave, body.radius, W - body.radius), y: body.y };
  }
  // Wells, magnets, and collisions read the swayed hull from the start of the frame.
  // A haul rewrites the lane at once, and the live x stays put until the walk.
  function holdPathFrame(bodies) {
    for (const body of bodies) body.heldX = pathPoint(body).x;
  }
  function framePoint(body) {
    return { x: body.heldX, y: body.y };
  }
  // Frost fields pulse before the lane walks, so a hull that will crawl during the flight
  // is led and warned at that slower pace. The live field reads the swayed hull, not the lane.
  function pulsePathFrost(body, fields, dt) {
    if (!(rank('absolute') > 0) || !fields.length) return;
    const point = pathPoint(body);
    const x = point.x, y = point.y;
    for (const zero of fields) {
      if (zero.burst) continue;
      zero.life -= dt;
      const inside = Math.hypot(x - zero.x, y - zero.y) <= zero.radius + body.radius;
      if (zero.life > 0) {
        zero.clock -= dt;
        if (zero.clock > 0) continue;
        zero.clock += ZERO_PULSE;
        if (inside) chillPathBody(body, ZERO_PULSE_STACKS, fields);
        continue;
      }
      zero.burst = true;
      if (inside) chillPathBody(body, ZERO_BURST_STACKS, fields);
    }
  }
  // Tick each field once, then chill the whole pile. A crawl frees its slot before the
  // expiry burst, matching the live field, and a new plant waits until the next step.
  function stepPathFrost(bodies, fields, dt) {
    if (!(rank('absolute') > 0) || !fields.length) return;
    const opening = fields.slice();
    for (const zero of opening) {
      if (zero.burst) continue;
      zero.life -= dt;
      let stacks = 0;
      if (zero.life > 0) {
        zero.clock -= dt;
        if (zero.clock > 0) continue;
        zero.clock += ZERO_PULSE;
        stacks = ZERO_PULSE_STACKS;
      } else {
        zero.burst = true;
        stacks = ZERO_BURST_STACKS;
      }
      for (const body of bodies) {
        const point = pathPoint(body);
        if (Math.hypot(point.x - zero.x, point.y - zero.y) > zero.radius + body.radius) continue;
        chillPathBody(body, stacks, fields);
      }
    }
  }
  function pathBody(target) {
    return {
      type: target.type, role: target.role, originX: target.originX, y: target.y, time: target.time || 0,
      speed: target.speed, radius: target.radius, maxHp: target.maxHp, breach: target.breach,
      diving: target.diving, telegraph: target.telegraph || 0, chill: chillSpeedFactor(target),
      cryoStacks: target.cryoStacks || 0, slow: target.chill || 0, frozen: !!target.frozen,
      cryoFreezeStacks: target.cryoFreezeStacks || 0
    };
  }
  // Walk the hull through the flight the same way the live lane does, so a breach or dive
  // that starts while the round is in the air is already in the lead.
  function predictPath(target, flightTime) {
    const body = pathBody(target);
    if (!(flightTime > 0)) return body;
    const steps = Math.max(1, Math.ceil(flightTime * 60));
    const dt = flightTime / steps;
    const fields = frostSnapshot();
    // Absolute zero walks the pile so a neighbour's crawl can plant a field the target
    // then enters. Other weapons keep the single-hull path.
    if (rank('absolute') > 0) {
      const bodies = state.enemies.filter(enemy => enemy.hp > 0).map(enemy => {
        const entry = pathBody(enemy);
        entry.enemy = enemy;
        return entry;
      });
      const held = bodies.find(entry => entry.enemy === target) || body;
      for (let stepIndex = 0; stepIndex < steps; stepIndex++) {
        stepPathFrost(bodies, fields, dt);
        for (const entry of bodies) advancePath(entry, dt);
      }
      return held;
    }
    for (let stepIndex = 0; stepIndex < steps; stepIndex++) {
      pulsePathFrost(body, fields, dt);
      advancePath(body, dt);
    }
    return body;
  }
  function advancePath(body, dt) {
    body.time += dt;
    const pace = body.breach === true ? 1.85 : body.diving === 'windup' ? .35 : 1;
    body.y += body.speed * pace * body.chill * dt;
    if (body.type === 'lancer') {
      if (!body.diving && body.y > LANCER_DIVE_Y) { body.diving = 'windup'; body.telegraph = LANCER_WINDUP; }
      if (body.diving === 'windup') {
        body.telegraph -= dt;
        if (body.telegraph <= 0) { body.diving = true; body.telegraph = 0; }
      } else if (body.diving === true) {
        const dir = Math.sign(state.pilot.x - body.originX) || 0;
        body.originX = clamp(body.originX + dir * 110 * body.chill * dt, body.radius, W - body.radius);
      }
    }
    if (body.type === 'tank' && !body.breach && body.y > TANK_BREACH_Y) { body.breach = 'windup'; body.telegraph = TANK_WINDUP; }
    if (body.breach === 'windup') {
      body.telegraph -= dt;
      if (body.telegraph <= 0) { body.breach = true; body.telegraph = 0; }
    }
  }
  // Collision rebound is damped every frame, and a siege hull drops any downward rebound.
  // Lead that decaying path so a Gravity volley meets the body instead of the launch speed.
  function collisionLead(target, flightTime) {
    if (!(flightTime > 0) || !target) return { x: 0, y: 0 };
    const vx0 = target.vx || 0, vy0 = target.vy || 0;
    if (!vx0 && !vy0) return { x: 0, y: 0 };
    const gravityOn = rank('gravity') > 0 || rank('singularity') > 0;
    if (!gravityOn) return { x: vx0 * flightTime, y: vy0 * flightTime };
    let vx = vx0, vy = vy0, x = 0, y = 0;
    let originX = target.originX;
    const steps = Math.max(1, Math.ceil(flightTime * 60));
    const dt = flightTime / steps;
    const damping = Math.exp(-COLLISION_DAMPING * dt);
    const siege = leakIsSiege(target);
    for (let stepIndex = 0; stepIndex < steps; stepIndex++) {
      vx = clamp(vx * damping, -COLLISION_MAX_SPEED, COLLISION_MAX_SPEED);
      vy = clamp(vy * damping, -COLLISION_MAX_SPEED, COLLISION_MAX_SPEED);
      if (siege && vy > 0) vy = 0;
      // The live lane stops a rebound at the portrait edge. The lead does the same.
      const nextX = clamp(originX + vx * dt, target.radius, W - target.radius);
      x += nextX - originX;
      originX = nextX;
      y += vy * dt;
    }
    return { x, y };
  }
  // Leftover rebound moves the lane after the walk. Magnets read that shifted pile, and a
  // siege hull still drops any downward rebound.
  function reboundPath(body, dt) {
    let vx = body.vx || 0, vy = body.vy || 0;
    if (!vx && !vy) return;
    const damping = Math.exp(-COLLISION_DAMPING * dt);
    vx = clamp(vx * damping, -COLLISION_MAX_SPEED, COLLISION_MAX_SPEED);
    vy = clamp(vy * damping, -COLLISION_MAX_SPEED, COLLISION_MAX_SPEED);
    if (leakIsSiege(body.enemy || body) && vy > 0) vy = 0;
    body.vx = vx; body.vy = vy;
    body.originX = clamp(body.originX + vx * dt, body.radius, W - body.radius);
    body.y += vy * dt;
  }
  // Overlapping Gravity bodies separate by mass while a round is in the air. A charged
  // squeeze also writes a fresh rebound. Damage stays on the live pile.
  function separatePath(bodies, dt) {
    const approach = 1 - Math.exp(-COLLISION_STIFFNESS * dt);
    const point = body => {
      // The live collision pass reads the x from the start of the frame, not the lane a
      // haul just wrote. Y has already moved with that haul.
      if (body.heldX != null) return { x: body.heldX, y: body.y };
      const sway = swayOf(body.enemy || body);
      const weave = body.diving === true ? 0 : Math.sin((body.time || 0) * sway.rate) * sway.amp;
      return { x: clamp(body.originX + weave, body.radius, W - body.radius), y: body.y };
    };
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        const from = point(a), to = point(b);
        const dx = to.x - from.x, dy = to.y - from.y, span = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius;
        if (span > minDist) continue;
        const nx = span < 1e-6 ? ((i + j) & 1 ? 1 : -1) : dx / span;
        const ny = span < 1e-6 ? 0 : dy / span;
        const overlap = minDist - span;
        const ma = a.radius * a.radius, mb = b.radius * b.radius, total = ma + mb;
        const siegeA = a.enemy || a, siegeB = b.enemy || b;
        if (overlap > COLLISION_SLOP) {
          const correction = Math.min(overlap - COLLISION_SLOP, 8) * approach;
          a.originX = clamp(a.originX - nx * correction * (mb / total), a.radius, W - a.radius);
          b.originX = clamp(b.originX + nx * correction * (ma / total), b.radius, W - b.radius);
          const aY = a.y - ny * correction * (mb / total);
          const bY = b.y + ny * correction * (ma / total);
          a.y = leakIsSiege(siegeA) ? Math.min(a.y, aY) : aY;
          b.y = leakIsSiege(siegeB) ? Math.min(b.y, bY) : bY;
        }
        const strength = Math.max(a.charge || 0, b.charge || 0);
        if (strength <= 0) continue;
        const scale = .55 + .45 * (strength / GRAVITY_MAX);
        const push = Math.min(overlap, 6) * COLLISION_BOUNCE * scale;
        a.vx = (a.vx || 0) - nx * push * (mb / total); a.vy = (a.vy || 0) - ny * push * (mb / total);
        b.vx = (b.vx || 0) + nx * push * (ma / total); b.vy = (b.vy || 0) + ny * push * (ma / total);
        if (leakIsSiege(siegeA) && a.vy > 0) a.vy = 0;
        if (leakIsSiege(siegeB) && b.vy > 0) b.vy = 0;
      }
    }
  }
  // A live well hauls the pile and saturates any hull in its core, so that hull is already
  // a magnet on the same step. Life ticks down before the pull, matching the live well.
  function pullPathWells(bodies, wellLives, dt, sample, trackHaul) {
    const force = wellPullForce(), range = wellPullRange();
    for (let i = 0; i < state.wells.length; i++) {
      const well = state.wells[i];
      wellLives[i] -= dt;
      if (!(wellLives[i] > 0)) continue;
      for (const other of bodies) {
        const at = sample(other);
        const dx = well.x - at.x, dy = well.y - at.y, span = Math.hypot(dx, dy);
        if (span > range) continue;
        if (span <= SINGULARITY_WELL_CORE) { other.charge = GRAVITY_MAX; other.timer = GRAVITY_LIFE; }
        if (span < 1e-6) continue;
        const haul = force * Math.sqrt(1 - span / range) * dt * wellGrip(other);
        other.originX = clamp(other.originX + dx / span * haul, other.radius, W - other.radius);
        const drop = dy / span * haul * .55;
        const heldDrop = leakIsSiege(other.enemy) ? Math.min(0, drop) : drop;
        other.y += heldDrop;
        if (trackHaul) other.haulY += heldDrop;
      }
    }
  }
  // Magnet and well haul rewrite originX and y while a round is in the air. Sample the
  // walking, swaying, separating, and rebounding pile during that flight, then return only
  // the haul so walk, sway, dive steering, and leftover rebound stay on their existing lead.
  function haulLead(target, flightTime) {
    if (!(flightTime > 0) || !target) return { x: 0, y: 0 };
    const magnetOn = rank('gravity') > 0 || rank('singularity') > 0;
    const wellOn = rank('singularity') > 0 && (state.wells || []).some(well => well.life > 0);
    if (!magnetOn && !wellOn) return { x: 0, y: 0 };
    const steps = Math.max(1, Math.ceil(flightTime * 60));
    const dt = flightTime / steps;
    const bodies = state.enemies.filter(enemy => enemy.hp > 0).map(enemy => ({
      enemy, type: enemy.type, originX: enemy.originX, y: enemy.y, time: enemy.time || 0,
      charge: enemy.charge || 0, timer: enemy.chargeTimer || 0, diving: enemy.diving,
      breach: enemy.breach, telegraph: enemy.telegraph || 0, speed: enemy.speed,
      radius: enemy.radius, chill: chillSpeedFactor(enemy), haulY: 0,
      vx: enemy.vx || 0, vy: enemy.vy || 0
    }));
    const held = bodies.find(body => body.enemy === target);
    if (!held) return { x: 0, y: 0 };
    const wellLives = (state.wells || []).map(well => well.life);
    const startOrigin = held.originX;
    let diveX = 0, reboundY = 0;
    for (let stepIndex = 0; stepIndex < steps; stepIndex++) {
      // Live wells, magnets, and collisions run before the walk. The predicted pile
      // follows that order so a haul reads the spacing the frame actually uses.
      // Those passes still read the swayed x from the start of the frame.
      holdPathFrame(bodies);
      const sample = framePoint;
      if (wellOn) pullPathWells(bodies, wellLives, dt, sample, true);
      if (magnetOn) {
        const pullForce = gravityPullForce(), pullRange = gravityPullRange();
        for (const puller of bodies) {
          if (!(puller.charge > 0)) continue;
          const from = sample(puller);
          const speed = pullForce * (0.55 + 0.45 * (puller.charge / GRAVITY_MAX));
          for (const other of bodies) {
            if (other === puller) continue;
            const at = sample(other);
            const dx = from.x - at.x, dy = from.y - at.y, span = Math.hypot(dx, dy);
            if (span > pullRange || span < 1e-6) continue;
            const grip = Math.min(1, (puller.radius * puller.radius) / (other.radius * other.radius));
            const haul = speed * Math.sqrt(1 - span / pullRange) * dt * grip;
            other.originX = clamp(other.originX + dx / span * haul, other.radius, W - other.radius);
            const drop = dy / span * haul * .55;
            const heldDrop = leakIsSiege(other.enemy) ? Math.min(0, drop) : drop;
            other.y += heldDrop;
            other.haulY += heldDrop;
          }
        }
      }
      for (const body of bodies) {
        if (!(body.charge > 0)) continue;
        body.timer -= dt;
        if (body.timer <= 0) { body.charge = 0; body.timer = 0; }
      }
      const beforeSeparate = held.y;
      separatePath(bodies, dt);
      held.haulY += held.y - beforeSeparate;
      for (const body of bodies) {
        const before = body.originX;
        advancePath(body, dt);
        if (body === held) diveX += body.originX - before;
      }
      for (const body of bodies) {
        const beforeY = body.y;
        reboundPath(body, dt);
        if (body === held) reboundY += body.y - beforeY;
      }
    }
    // Dive steering is applied above so magnet distances stay honest, then removed from
    // the returned haul because the path lead already adds that steer on its own.
    // The opening rebound is already on the lead. A squeeze during the flight writes a
    // fresh rebound, and that later travel stays in the haul.
    const opening = collisionLead(target, flightTime);
    return { x: held.originX - startOrigin - diveX - opening.x, y: held.haulY + reboundY - opening.y };
  }
  // Shared projectile constructor. The weapon id decides what contact means in
  // applyBulletHit(); passives decide shape and side effects.
  function leadPoint(target, flightTime) {
    const sway = swayOf(target);
    const path = predictPath(target, flightTime);
    let originX = path.originX;
    const rebound = collisionLead(target, flightTime);
    originX = clamp(originX + rebound.x, target.radius, W - target.radius);
    const haul = haulLead(target, flightTime);
    originX = clamp(originX + haul.x, target.radius, W - target.radius);
    const weave = path.diving === true ? 0 : Math.sin(((target.time || 0) + flightTime) * sway.rate) * sway.amp;
    return {
      // Sway can reach past a lane parked on the edge. Keep the aimed point on the portrait.
      x: clamp(originX + weave + (target.driftX || 0), target.radius, W - target.radius),
      // A hull that will leak during the flight is last hittable on the outpost line.
      y: Math.min(BASE_LINE, path.y + rebound.y + haul.y)
    };
  }
  // Flight time is the trip to the predicted point, not to the hull's current position.
  // A closing or diving hull changes that trip while the round is in the air.
  function interceptTime(target) {
    if (!target) return 0;
    const pilot = state.pilot;
    let flight = distance(pilot, target) / 560;
    for (let i = 0; i < 4; i++) {
      const lead = leadPoint(target, flight);
      const angle = Math.atan2(lead.y - pilot.y, lead.x - pilot.x);
      const muzzle = { x: pilot.x + Math.cos(angle) * MUZZLE_REACH, y: pilot.y + Math.sin(angle) * MUZZLE_REACH };
      const next = distance(muzzle, lead) / 560;
      if (Math.abs(next - flight) < 1e-4) return next;
      flight = next;
    }
    return flight;
  }
  // Burst rings mark where a bullet volley will land, not the hull's live position.
  function aimLeadPoint(target) {
    if (!target) return null;
    return leadPoint(target, interceptTime(target));
  }
  // Side barrels leave beside the centre muzzle and fan off the lead. Mark where those
  // rounds are after the centre flight, so a wide volley is not read as one landing point.
  function fanPoints(target) {
    if (!target || !state.weaponId) return [];
    const id = activeWeaponId();
    if (!isBulletWeapon(id)) return [];
    const parallel = shotPattern(id).parallel;
    if (parallel < 2) return [];
    const pilot = state.pilot;
    const flight = interceptTime(target);
    const lead = leadPoint(target, flight);
    const angle = Math.atan2(lead.y - pilot.y, lead.x - pilot.x);
    const points = [];
    for (let barrel = 0; barrel < parallel; barrel++) {
      const lane = barrel - (parallel - 1) / 2;
      if (Math.abs(lane) < 1e-9) continue;
      const offset = lane * 8;
      const launch = angle + lane * .03;
      const startX = pilot.x + Math.cos(angle) * MUZZLE_REACH - Math.sin(angle) * offset;
      const startY = pilot.y + Math.sin(angle) * MUZZLE_REACH + Math.cos(angle) * offset;
      points.push({
        x: startX + Math.cos(launch) * 560 * flight,
        y: startY + Math.sin(launch) * 560 * flight
      });
    }
    return points;
  }
  function fireRounds(target, options) {
    const pilot = state.pilot, speed = 560;
    const flightTime = interceptTime(target);
    // Lead the hull's live path: crawl and breach on Y, sway and dive steering on X,
    // including a breach or dive that starts while the round is in the air, plus damped
    // collision rebound, separation, and magnet or well haul along the walking, rebounding pile.
    // The predicted point stays on the lane up to the outpost line.
    const predicted = leadPoint(target, flightTime);
    const angle = Math.atan2(predicted.y - pilot.y, predicted.x - pilot.x);
    pilot.angle = angle;
    const parallel = options.parallel || 1;
    // Muzzles stay 8 px apart, but each lane launches at a slightly different angle, so a
    // multi-round volley fans out as it travels instead of staying a rigid column.
    for (let barrel = 0; barrel < parallel; barrel++) {
      const lane = barrel - (parallel - 1) / 2;
      const offset = lane * 8;
      const launch = angle + lane * .03;
      state.bullets.push({ x: pilot.x + Math.cos(angle) * MUZZLE_REACH - Math.sin(angle) * offset,
        y: pilot.y + Math.sin(angle) * MUZZLE_REACH + Math.cos(angle) * offset,
        vx: Math.cos(launch) * speed, vy: Math.sin(launch) * speed,
        weaponId: options.weaponId, damage: options.damage || 0, splash: options.splash || 0,
        stacks: options.stacks || 0, charges: options.charges || 0,
        chill: options.chill || 0, splashColor: options.splashColor || '#ffcb78',
        pierce: options.pierce || 0,
        hitEnemies: new Set(), color: options.color,
        radius: options.radius || 3, life: 2, enemy: false });
    }
  }
  // One sound per volley, owned by the weapon that fired it. The old shared tone here doubled
  // up with the per-weapon tones, so Gravity, Cryo, and Rad played twice on every shot.
  function shotSound(id) {
    const [frequency, duration, type, gain] = SHOT_TONES[id] || [650, .025, 'triangle', .009];
    sfx('shot', frequency, duration, type, gain);
  }
  // A drop is a clack, not a shot: one low thud and a short arming tick, even when rank 4
  // lays two charges. The boom is separate, so a blast is audible when it kills nothing.
  // A sub-charge pops higher and shorter than the parent.
  function mineDropSound() {
    if (!admit('mine')) return;
    tone(120, .07, 'square', .009);
    tone(480, .028, 'triangle', .004, .04);
  }
  function mineBlastSound(mine) {
    if (!admit('blast')) return;
    const sub = !!(mine && mine.sub);
    tone(sub ? 150 : 72, sub ? .09 : .2, sub ? 'square' : 'sawtooth', sub ? .005 : .009);
    noiseBurst(sub ? .07 : .16, sub ? .003 : .005, sub ? 1800 : 640);
  }
  const volatileSplashRadius = () => rank('blast') ? 28 + rank('blast') * 12 : 0;
  function volatileBurstNow() {
    const id = state.weaponId ? activeWeaponId() : null;
    return state.phase === 'combat' && volatileSplashRadius() > 0 && !!weaponTarget()
      && (id === 'blaster' || id === 'rad' || id === 'meltdown');
  }
  function fireVolley(target, parallel) {
    fireRounds(target, { weaponId: 'blaster', parallel, damage: blasterDamage(),
      splash: volatileSplashRadius(),
      pierce: rank('pierce'), color: '#9cfff1', radius: rank('blast') ? 4 : 3 });
  }
  function fireCryoVolley(target, parallel) {
    fireRounds(target, { weaponId: 'cryo', parallel, color: '#a6d4ff', radius: 4,
      stacks: cryoStacksPerHit(),
      splash: cryoSplashRadius(),
      splashColor: '#a6d4ff', pierce: rank('pierce') });
  }
  function fireGravityVolley(target, parallel) {
    const rankNow = Math.min(weaponRank('gravity'), 3);
    fireRounds(target, { weaponId: 'gravity', parallel, charges: 1 + rankNow, color: '#c3a9ff',
      radius: 4, pierce: rank('pierce'),
      splash: gravitySplashRadius() });
  }
  function fireRadVolley(target, parallel) {
    fireRounds(target, { weaponId: 'rad', parallel, stacks: 2 + Math.min(weaponRank('rad'), 3), color: '#a9e08a',
      radius: 4, pierce: rank('pierce'),
      splash: volatileSplashRadius() });
  }
  function weaponVolley(id, target, parallel) {
    const base = patternBase(id);
    if (base === 'cryo') fireCryoVolley(target, parallel);
    else if (base === 'gravity') fireGravityVolley(target, parallel);
    else if (base === 'rad') fireRadVolley(target, parallel);
    else fireVolley(target, parallel);
  }
  function firePattern(weapon, target, id, cooldown) {
    if (weapon.cooldown > 1e-9 || !target || weapon.pendingBursts.length) return false;
    const pattern = shotPattern(id);
    for (let burstIndex = 0; burstIndex < pattern.bursts; burstIndex++) {
      const delay = burstIndex * .20;
      if (delay === 0) weaponVolley(id, target, pattern.parallel);
      else weapon.pendingBursts.push({ delay, parallel: pattern.parallel });
    }
    weapon.cooldown = cooldown;
    return true;
  }
  // Mines are ground hazards. A charge rolls to a stop, then arms; only an armed charge can
  // detonate, and detonation routes through hit()/damageOverTime() so the death guard owns
  // kill credit. Phase adds a proximity fuse, Volatile adds blast and a burn patch, Cluster
  // scatters one generation of sub-charges through the same drop path.
  const mineCap = () => mineRank() >= weapons.mines.max ? MINE_CAP_MAXED : MINE_CAP;
  function oldestChargeNow(mine) {
    return !!(mine && state.mines.length >= mineCap() && state.mines[0] === mine);
  }
  // Subs land a fixed step from the parent, on the diagonals. A stopped cluster charge
  // can show those points before the blast, because the scatter does not roll.
  function clusterScatter(mine) {
    if (!mine || mine.sub || rank('cluster') <= 0) return [];
    const spots = [];
    for (let i = 0; i < CLUSTER_SUBS; i++) {
      const angle = i * Math.PI * 2 / CLUSTER_SUBS + Math.PI / 4;
      spots.push({
        x: mine.x + Math.cos(angle) * CLUSTER_SCATTER,
        y: mine.y + Math.sin(angle) * CLUSTER_SCATTER
      });
    }
    return spots;
  }
  // Subs inherit the parent's resolved blast, so the coming scatter already has a radius.
  function comingClusterRadius(mine) {
    return mineBlastRadius(mine) * CLUSTER_RADIUS_FRACTION;
  }
  const mineFuse = () => rank('pierce') > 0 ? MINE_FUSE_BASE + rank('pierce') * MINE_FUSE_PER_RANK : 0;
  function fuseNow(mine) {
    const rolling = !!(mine && Math.hypot(mine.vx || 0, mine.vy || 0) > 1e-6);
    return !!(mine && mineFuse() > 0 && !rolling && mine.arm <= 0);
  }
  function armedBlastNow(mine) {
    const rolling = !!(mine && Math.hypot(mine.vx || 0, mine.vy || 0) > 1e-6);
    return !!(mine && !rolling && mine.arm <= 0);
  }
  // A stopped charge is still arming, and the blast it will open is already fixed.
  function armingBlastNow(mine) {
    const rolling = !!(mine && Math.hypot(mine.vx || 0, mine.vy || 0) > 1e-6);
    return !!(mine && !rolling && mine.arm > 0);
  }
  // Blast and fuse catch a hull by its edge. An arming charge catches the same blast
  // it will open once the arm delay ends.
  function mineCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0)) return false;
    return (state.mines || []).some(mine => {
      const reach = fuseNow(mine) ? mineBlastRadius(mine) + mineFuse()
        : (armedBlastNow(mine) || armingBlastNow(mine)) ? mineBlastRadius(mine) : 0;
      return reach > 0 && distance(enemy, mine) < reach + enemy.radius;
    }) || comingMineCatchNow(enemy);
  }
  // The blast a fresh charge will open, including Volatile's wider burst.
  function comingMineRadius() {
    return mineRadius() + (rank('blast') > 0 ? MINE_VOLATILE_RADIUS * rank('blast') : 0);
  }
  // The next rear drop catches a hull by its edge once that charge stops and arms.
  function comingMineCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && mineDropNow())) return false;
    const reach = comingMineRadius();
    if (nextMineDrops().some(drop => distance(enemy, mineRest(drop)) < reach + enemy.radius)) return true;
    // A rolling charge arms where it stops, and that coming blast catches a hull by its edge.
    return (state.mines || []).some(mine => {
      const rolling = Math.hypot(mine.vx || 0, mine.vy || 0) > 1e-6;
      return rolling && distance(enemy, mineRest(mine)) < mineBlastRadius(mine) + enemy.radius;
    });
  }
  // A burn patch catches a hull by its edge.
  function burnCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0)) return false;
    return (state.burns || []).some(burn => burn.life > 0 && distance(enemy, burn) < burn.radius + enemy.radius);
  }
  // A frost field chills a hull by its edge.
  function zeroCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && rank('absolute') > 0)) return false;
    return (state.zeros || []).some(zero => zero.life > 0 && distance(enemy, zero) <= zero.radius + enemy.radius);
  }
  // The next Cryo hit on the aimed hull plants a frost field if that hit starts the crawl.
  function comingZeroAt() {
    const id = state.weaponId ? activeWeaponId() : null;
    if (!(state.phase === 'combat' && rank('absolute') > 0 && (id === 'cryo' || id === 'absolute'))) return null;
    if ((state.zeros || []).length >= ZERO_CAP) return null;
    const target = weaponTarget();
    if (!target || target.hp <= 0 || target.frozen || target.y < 0) return null;
    const kept = 1 - cryoSlowPerStack(target);
    const stacks = (target.cryoStacks || 0) + cryoStacksPerHit();
    const chill = 1 - Math.pow(kept, stacks);
    if (target.speed * (1 - chill) > CRYO_FREEZE_SPEED) return null;
    return aimLeadPoint(target);
  }
  // A coming frost field chills a hull by its edge, same as a live field.
  function comingZeroCatchNow(enemy) {
    const at = comingZeroAt();
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && at)) return false;
    return distance(enemy, at) <= ZERO_RADIUS + enemy.radius;
  }
  // A Meltdown death vents onto a nearby hull by that hull's edge.
  function ventCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && rank('meltdown') > 0)) return false;
    return (state.enemies || []).some(host => host !== enemy && meltdownVentNow(host)
      && distance(enemy, host) < MELTDOWN_SPREAD + enemy.radius);
  }
  // A collapse implosion crushes a hull by its edge.
  function wellCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && rank('singularity') > 0)) return false;
    const coming = comingWellAt();
    return (state.wells || []).some(well => well.life > 0 && distance(enemy, well) <= well.radius + enemy.radius)
      || !!(coming && distance(enemy, coming) <= SINGULARITY_WELL_RADIUS + enemy.radius);
  }
  // The well core charges a hull by its centre, matching the drawn core.
  function wellCoreCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && rank('singularity') > 0)) return false;
    const coming = comingWellAt();
    return (state.wells || []).some(well => well.life > 0 && distance(enemy, well) <= SINGULARITY_WELL_CORE)
      || !!(coming && distance(enemy, coming) <= SINGULARITY_WELL_CORE);
  }
  // The next Singularity volley opens a well on the lead when the strip reads NEXT.
  function comingWellAt() {
    if (!(state.phase === 'combat' && rank('singularity') > 0)) return null;
    const weapon = (state.weapons || []).find(entry => entry.id === 'singularity');
    if (!weapon) return null;
    const left = SINGULARITY_WELL_EVERY - ((weapon.volleys || 0) % SINGULARITY_WELL_EVERY);
    if (left !== 1) return null;
    const target = weaponTarget();
    if (!target) return null;
    return aimLeadPoint(target);
  }
  // A belt rock grinds a hull by its edge.
  function beltCatchNow(enemy) {
    const id = state.weaponId ? activeWeaponId() : null;
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && (id === 'orbit' || id === 'twin'))) return false;
    const weapon = state.weapons[0];
    if (!weapon) return false;
    return orbitRockPositions(weapon).some(rock => Math.hypot(enemy.x - rock.x, enemy.y - rock.y) <= ORBIT_ROCK_RADIUS + enemy.radius);
  }
  // A Volatile rock splash catches a nearby hull by its edge. The hull a rock is grinding
  // takes that contact instead of the same rock's splash.
  function beltSplashCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && orbitSplashNow())) return false;
    const weapon = state.weapons[0];
    if (!weapon) return false;
    const splash = orbitSplashRadius();
    return orbitRockPositions(weapon).some(rock => {
      const reach = Math.hypot(enemy.x - rock.x, enemy.y - rock.y);
      if (reach <= ORBIT_ROCK_RADIUS + enemy.radius) return false;
      return reach <= splash + enemy.radius;
    });
  }
  // The Arc beam catches a hull by its edge.
  function arcCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && arcCorridorNow())) return false;
    const target = weaponTarget();
    if (!target) return false;
    const pilot = state.pilot;
    const angle = Math.atan2(target.y - pilot.y, target.x - pilot.x);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const dx = enemy.x - pilot.x, dy = enemy.y - pilot.y;
    const along = dx * cos + dy * sin;
    if (along < -enemy.radius || along > ARC_RANGE) return false;
    return Math.abs(-dx * sin + dy * cos) <= ARC_HALF_WIDTH + enemy.radius;
  }
  // A Gravity crush hits both hulls once they overlap and at least one is charged.
  function crushCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && (rank('gravity') > 0 || rank('singularity') > 0))) return false;
    return (state.enemies || []).some(other => other !== enemy && other.hp > 0 && other.y >= 0
      && (chargedNow(enemy) || chargedNow(other))
      && distance(enemy, other) <= enemy.radius + other.radius);
  }
  // A splash catches a nearby hull by its edge. Aimed splashes land on the lead;
  // a live splash round splashes from the hull it is already touching.
  function splashCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0)) return false;
    const target = weaponTarget();
    if (target && enemy !== target) {
      const splash = cryoBurstNow() ? cryoSplashRadius()
        : gravityBurstNow() ? gravitySplashRadius()
        : volatileBurstNow() ? volatileSplashRadius() : 0;
      const burstAt = isBulletWeapon(activeWeaponId()) ? aimLeadPoint(target) : target;
      if (splash > 0 && burstAt && distance(enemy, burstAt) < splash + enemy.radius) return true;
      // Side rounds splash where they land, off the centre lead.
      if (splash > 0 && fanPoints(target).some(fan => distance(enemy, fan) < splash + enemy.radius)) return true;
    }
    return (state.bullets || []).some(bullet => bullet && !bullet.enemy && bullet.splash > 0 && bullet.life > 0
      && (state.enemies || []).some(struck => struck !== enemy && struck.hp > 0
        && !(bullet.hitEnemies && bullet.hitEnemies.has(struck))
        && distance(bullet, struck) < struck.radius + bullet.radius
        && distance(enemy, struck) < bullet.splash + enemy.radius));
  }
  // A radiated hull that will die before it reaches the outpost is already finished.
  function radFinishNow(enemy) {
    const id = state.weaponId ? activeWeaponId() : null;
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0 && (enemy.rad || 0) > 0 && (id === 'rad' || id === 'meltdown'))) return false;
    const pick = radRisk(enemy);
    return pick.die < pick.reach;
  }
  // The next Cryo hit shatters a frozen hull once two stacks close the gap.
  function shatterSoonNow(enemy) {
    const id = state.weaponId ? activeWeaponId() : null;
    if (!(enemy && enemy.hp > 0 && enemy.frozen && (id === 'cryo' || id === 'absolute'))) return false;
    return cryoStacksRemaining(enemy) <= cryoStacksPerHit();
  }
  // Stacks a live field still owes: pulses that fire while life remains, then the burst.
  function zeroStacksLeft(zero) {
    if (!(zero && zero.life > 0)) return 0;
    let stacks = ZERO_BURST_STACKS;
    // A pulse fires when its clock is still shorter than the life left.
    let fire = Math.max(0, zero.clock || 0);
    for (let step = 0; step < 16 && fire < zero.life; step++) {
      stacks += ZERO_PULSE_STACKS;
      fire += ZERO_PULSE;
    }
    return stacks;
  }
  // A frost field shatters a frozen hull that stays inside for the stacks it still owes.
  // The coming field owes a full life of pulses and the burst.
  function zeroFinishNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.frozen && enemy.y >= 0 && rank('absolute') > 0)) return false;
    const remaining = cryoStacksRemaining(enemy);
    if ((state.zeros || []).some(zero => zero.life > 0
      && distance(enemy, zero) <= zero.radius + enemy.radius
      && remaining <= zeroStacksLeft(zero))) return true;
    const at = comingZeroAt();
    if (!at) return false;
    return distance(enemy, at) <= ZERO_RADIUS + enemy.radius
      && remaining <= zeroStacksLeft({ life: ZERO_LIFE, clock: ZERO_PULSE });
  }
  // A live round catches a hull by its edge.
  function roundCatchNow(enemy) {
    if (!(enemy && enemy.hp > 0 && enemy.y >= 0)) return false;
    return (state.bullets || []).some(bullet => !bullet.enemy && bullet.life > 0
      && !(bullet.hitEnemies && bullet.hitEnemies.has(enemy))
      && distance(bullet, enemy) < enemy.radius + bullet.radius);
  }
  // Sub-charges carry their radius baked from the parent's resolved blast, so Volatile is
  // applied exactly once (at the parent) instead of being added again per sub.
  const mineBlastRadius = mine => mine.radius + (mine.sub || rank('blast') <= 0 ? 0 : MINE_VOLATILE_RADIUS * rank('blast'));
  function dropMine(mine) {
    if (state.mines.length >= mineCap()) {
      detonateMine(state.mines[0]);
      if (!mine.sub) noteOnce('mineCapNoted', 'The oldest charge detonated to stay under the cap.');
    }
    state.mines.push(mine);
  }
  function detonateMine(mine) {
    const index = state.mines.indexOf(mine);
    if (index >= 0) state.mines.splice(index, 1);
    const blast = mineBlastRadius(mine);
    state.effects.push({ x: mine.x, y: mine.y, radius: blast, life: .4, mine: !mine.cluster, cluster: !!mine.cluster });
    for (const enemy of state.enemies) {
      if (enemy.hp > 0 && distance(enemy, mine) < blast + enemy.radius) {
        // Bigger bodies take more of the blast, which keeps mines relevant against tanks
        // and siege carriers without overkill on trash.
        hit(enemy, mine.damage * (1 + enemy.radius / 10));
      }
    }
    // Volatile rounds leave the ground hot; the patch ticks through DoT so it never strobes.
    // Only a full charge seeds the patch — a cluster's subs would otherwise stack four of them.
    if (rank('blast') > 0 && !mine.sub) state.burns.push({ x: mine.x, y: mine.y, radius: blast * .8,
      damage: mine.damage * .2, life: MINE_BURN_SECONDS, clock: 0 });
    if (!mine.sub && rank('cluster') > 0) {
      for (let i = 0; i < CLUSTER_SUBS; i++) {
        const angle = i * Math.PI * 2 / CLUSTER_SUBS + Math.PI / 4;
        dropMine({ x: mine.x + Math.cos(angle) * CLUSTER_SCATTER, y: mine.y + Math.sin(angle) * CLUSTER_SCATTER,
          vx: 0, vy: 0, radius: blast * CLUSTER_RADIUS_FRACTION,
          damage: mine.damage * CLUSTER_DAMAGE_FRACTION, arm: CLUSTER_ARM, sub: true, cluster: true });
      }
    }
    mineBlastSound(mine);
  }
  // Ground hazards tick as world entities. Rolling charges spend their momentum before they
  // arm, so a charge is harmless (and inert) until it stops.
  function updateMines(dt) {
    for (const mine of state.mines.slice()) {
      // Roll to a stop before arming.
      const speed = Math.hypot(mine.vx || 0, mine.vy || 0);
      if (speed > 0) {
        const next = Math.max(0, speed - MINE_ROLL_FRICTION * dt);
        const scale = next / speed;
        mine.vx = (mine.vx || 0) * scale; mine.vy = (mine.vy || 0) * scale;
        mine.x = clamp(mine.x + (mine.vx || 0) * dt, 18, W - 18);
        mine.y = clamp(mine.y + (mine.vy || 0) * dt, 64, H - 70);
        if (mine.x <= 18 || mine.x >= W - 18) mine.vx = 0;
        if (mine.y <= 64 || mine.y >= H - 70) mine.vy = 0;
      }
      if (Math.hypot(mine.vx || 0, mine.vy || 0) > 1e-6) continue;
      mine.arm = Math.max(0, mine.arm - dt);
      if (mine.arm > 0) continue;
      // Phase: trip on a proximity fuse outside the body, spending the blast on the front rank.
      const reach = mineBlastRadius(mine) + mineFuse();
      for (const enemy of state.enemies) {
        if (enemy.hp > 0 && distance(enemy, mine) < reach + enemy.radius) { detonateMine(mine); break; }
      }
    }
    for (const burn of state.burns.slice()) {
      burn.life -= dt; burn.clock -= dt;
      if (burn.clock <= 0) {
        burn.clock = MINE_BURN_INTERVAL;
        for (const enemy of state.enemies) {
          if (enemy.hp > 0 && distance(enemy, burn) < burn.radius + enemy.radius) damageOverTime(enemy, burn.damage);
        }
      }
      if (burn.life <= 0) state.burns.splice(state.burns.indexOf(burn), 1);
    }
  }
  function burst(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, speed = 25 + Math.random() * 100;
      state.particles.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: .3 + Math.random() * .35, color });
    }
  }
  // Single death path. Everything that can kill routes through here so score, kills, XP,
  // particles, and the popup effect stay consistent no matter the damage source.
  function killEnemy(enemy) {
    // Meltdown: a dying host vents half its radiation onto nearby enemies.
    if (rank('meltdown') > 0 && enemy.rad > 0) {
      let vented = false;
      for (const other of state.enemies) {
        if (other !== enemy && other.hp > 0 && distance(other, enemy) < MELTDOWN_SPREAD + other.radius) {
          applyRad(other, Math.ceil(enemy.rad / 2));
          vented = true;
        }
      }
      if (vented) state.effects.push({ x: enemy.x, y: enemy.y, radius: MELTDOWN_SPREAD, life: .4, meltdown: true });
    }
    state.score += killScore(enemy); state.kills++; gainXP(enemy.xp);
    burst(enemy.x, enemy.y, enemy.color, enemy.type === 'boss' ? 50 : 12);
    state.effects.push({ x: enemy.x, y: enemy.y, life: .8, xp: enemy.xp });
    if (enemy.type === 'splitter') {
      state.pendingShards.push({ x: clamp(enemy.x - 16, 24, W - 24), y: enemy.y }, { x: clamp(enemy.x + 16, 24, W - 24), y: enemy.y });
      noteOnce('shedNoted', 'A splitter shed two shards.');
    }
    if (motionOn()) {
      state.hitStop = Math.max(state.hitStop, enemy.type === 'boss' ? HIT_STOP_BOSS : HIT_STOP_KILL);
      state.shake = Math.max(state.shake, enemy.type === 'boss' ? SHAKE_BOSS : SHAKE_KILL);
    }
    sfx('kill', SFX_KILL_PITCH[enemy.role] || SFX_KILL_PITCH[enemy.type] || 150, .06, 'triangle', .025); updateUI();
  }
  function hit(enemy, damage) {
    if (enemy.hp <= 0) return;
    // The crawl is not a kill. Shatter only when the stacks owed past the freeze are filled.
    if (cryoReadyToShatter(enemy)) damage += shatter(enemy);
    enemy.hp -= damage; enemy.flash = .09;
    if (enemy.hp <= 0) killEnemy(enemy);
  }
  // Damage over time bypasses flash so per-frame ticks do not strobe enemies.
  function damageOverTime(enemy, damage) {
    if (enemy.hp <= 0 || damage <= 0) return;
    enemy.hp -= damage;
    if (enemy.hp <= 0) killEnemy(enemy);
  }
  function noteIntegrity(options = {}) {
    if (state.phase !== 'combat' && state.phase !== 'upgrade') return;
    if (state.health > 30) { state.integrityWarned = false; return; }
    if (state.health <= 0 || state.integrityWarned) return;
    state.integrityWarned = true;
    if (options.announce !== false) announce('INTEGRITY LOW');
    message('Base integrity is low. Stop leaks and keep the outpost alive.');
  }
  function damageBase(amount, source, enemy) {
    // Count actual losses, not overkill. Repairs and Second wind can make the
    // sum exceed 100, but a carrier leaking at 7 integrity only costs 7.
    const lost = Math.min(amount, state.health);
    state.health -= lost;
    let hitNote = '';
    if (source) {
      state.losses[source] += lost;
      const hull = enemy && (enemy.escort ? 'escort' : enemy.elite ? 'elite drone' : enemy.role);
      const cost = lost + ' integrity.';
      if (source === 'leak') hitNote = 'The ' + hull + ' leaked for ' + cost;
      if (source === 'contact') hitNote = 'The defender took ' + lost + ' integrity damage from the ' + hull + '.';
      if (source === 'shot') hitNote = enemy && enemy.type === 'mortar' ? 'A mortar blast cost ' + cost : 'A hostile shot cost ' + cost;
      if (source === 'strike') hitNote = 'A warden strike cost ' + cost;
    }
    if (motionOn()) state.shake = Math.max(state.shake, SHAKE_HIT);
    burst(240, 636, '#ff687e', 15); sfx('hit', 70, .16, 'sawtooth', .04); updateUI();
    noteIntegrity();
    if (hitNote) message(hitNote + (state.health > 0 && state.health <= 30 ? ' Base integrity is low.' : ''));
    if (state.health <= 0 && state.secondWind > 0) {
      state.secondWind--;
      state.health = SECOND_WIND_HEALTH;
      announce('SECOND WIND');
      message('Second wind held the outpost at ' + SECOND_WIND_HEALTH + ' integrity.');
      updateUI();
      noteIntegrity({ announce: false });
      return;
    }
    if (state.health <= 0) finish(hitNote);
  }
  function saveBest() {
    best = Math.max(best, state.score);
    try { localStorage.setItem('skyhold-survivor-best', String(best)); } catch { /* Play without persistence. */ }
  }
  function recordRun() {
    if (!state || state.logged || !state.weaponId) return;
    state.logged = true;
    const evolved = EVOLUTION_IDS.some(id => rank(id) > 0);
    const entry = {
      seed: formatSeed(state.seed),
      mode: state.mode || runMode,
      day: state.day || '',
      weapon: state.weaponId,
      score: state.score,
      threat: state.threat,
      level: state.level,
      kills: state.kills,
      time: Math.floor(state.runTime),
      evolved
    };
    sorties = [entry, ...sorties].slice(0, HISTORY_LIMIT);
    writeJson(HISTORY_KEY, sorties);
    lastRun.score = entry.score;
    saveLastRun();
    records.runs += 1;
    const weaponId = state.weaponId;
    if (weaponId) {
      const current = weaponRecord(weaponId);
      records.weapons[weaponId] = {
        best: Math.max(current.best, state.score),
        threat: Math.max(current.threat, state.threat),
        evolved: current.evolved || evolved
      };
    }
    if (entry.mode === 'daily') {
      const day = entry.day || todayStamp();
      const previous = records.daily.day === day ? records.daily.best : 0;
      records.daily = { day, best: Math.max(previous, state.score) };
    }
    writeJson(RECORDS_KEY, records);
    lastSalvage = salvageFor(entry);
    hangar.salvage += lastSalvage;
    saveHangar();
    renderHistory();
    renderHangar();
  }
  function renderHistory() {
    const list = $('history');
    if (!list) return;
    list.replaceChildren();
    if (!sorties.length) {
      const empty = document.createElement('p'); empty.className = 'empty-build';
      empty.textContent = 'No sorties yet. Finish or restart a run to log the seed, weapon, threat, and score.';
      list.append(empty); return;
    }
    for (const [index, entry] of sorties.entries()) {
      const row = document.createElement('button');
      row.type = 'button'; row.className = 'history-item';
      const title = document.createElement('strong');
      const weapon = entry.weapon && weapons[entry.weapon] ? weapons[entry.weapon].name : 'Unknown';
      title.textContent = (entry.mode === 'daily' ? 'Daily · ' : '') + weapon + ' · ' + (entry.score || 0).toLocaleString()
        + (entry.evolved ? ' · EVOLVED' : '');
      const detail = document.createElement('span');
      detail.textContent = 'SEED ' + (entry.seed || '--------') + ' · THREAT ' + (entry.threat || 1)
        + ' · LV ' + (entry.level || 1) + ' · ' + formatTime(entry.time || 0)
        + (sameReplay(entry) ? ' · CONFIRM' : '');
      row.setAttribute('aria-label', 'Replay sortie ' + (index + 1) + ': ' + title.textContent + ', ' + detail.textContent);
      row.append(title, detail);
      row.addEventListener('click', () => replayEntry(entry));
      list.append(row);
    }
  }
  function liveSortie() {
    return state.phase === 'combat' || state.phase === 'upgrade';
  }
  function sameReplay(entry) {
    return !!(replayArmed && entry && replayArmed.seed === entry.seed && replayArmed.weapon === entry.weapon
      && replayArmed.mode === entry.mode && replayArmed.score === entry.score && (replayArmed.day || '') === (entry.day || ''));
  }
  function replayEntry(entry) {
    if (!entry || !weapons[entry.weapon]) return false;
    const seed = parseSeed(entry.seed);
    if (seed == null) return false;
    if (liveSortie() && !sameReplay(entry)) {
      replayArmed = entry;
      replayConfirm = RESTART_CONFIRM;
      uiNote('Tap that sortie again to abandon this run.');
      renderHistory();
      return false;
    }
    replayArmed = null; replayConfirm = 0;
    const sameDayDaily = entry.mode === 'daily' && (!entry.day || entry.day === todayStamp());
    reset();
    if (Number.isSafeInteger(entry.score) && entry.score >= 0) state.replayScore = entry.score;
    pendingSeed = seed;
    pendingMode = sameDayDaily ? 'daily' : 'seeded';
    if ($('seed-input')) $('seed-input').value = pendingMode === 'daily' ? 'DAILY' : formatSeed(seed);
    chooseWeapon(entry.weapon);
    return true;
  }
  function replayLast() {
    if (!lastRun || !lastRun.weapon) return;
    replayEntry({ ...lastRun, seed: formatSeed(lastRun.seed) });
  }
  function renderHangar() {
    const panel = $('hangar'), salvageLabel = $('salvage');
    if (salvageLabel) salvageLabel.textContent = String(hangar.salvage);
    if (!panel) return;
    panel.replaceChildren();
    for (const id of DOCTRINE_IDS) {
      const data = doctrines[id];
      const row = document.createElement('div'); row.className = 'hangar-item';
      const icon = document.createElement('span'); icon.className = 'loadout-icon'; icon.textContent = data.icon;
      const copy = document.createElement('div'); copy.className = 'hangar-copy';
      const name = document.createElement('strong'); name.textContent = data.name;
      const detail = document.createElement('span');
      detail.textContent = hangar.owned[id]
        ? data.description + ' Rank ' + hangarRank(id) + ' / ' + DOCTRINE_MAX + '.'
        : data.description;
      copy.append(name, detail);
      const actions = document.createElement('div'); actions.className = 'hangar-actions';
      const action = document.createElement('button');
      action.type = 'button'; action.className = 'quiet';
      if (!hangar.owned[id]) {
        action.textContent = data.cost + ' SALVAGE';
        action.setAttribute('aria-label', 'Buy ' + data.name + ' for ' + data.cost + ' salvage');
        action.disabled = hangar.salvage < data.cost;
        action.addEventListener('click', () => buyDoctrine(id));
        actions.append(action);
      } else {
        action.textContent = hangar.equipped[id] ? (dailyHangarOff() ? 'Daily off' : 'Equipped') : 'Equip';
        action.setAttribute('aria-pressed', String(!!hangar.equipped[id]));
        action.setAttribute('aria-label', (hangar.equipped[id] ? 'Unequip ' : 'Equip ') + data.name);
        action.addEventListener('click', () => toggleDoctrine(id));
        actions.append(action);
        const rankCost = nextRankCost(id);
        if (rankCost) {
          const raise = document.createElement('button');
          raise.type = 'button'; raise.className = 'quiet';
          raise.textContent = 'Rank ' + (hangarRank(id) + 1) + ' · ' + rankCost;
          raise.setAttribute('aria-label', 'Rank ' + data.name + ' to ' + (hangarRank(id) + 1) + ' for ' + rankCost + ' salvage');
          raise.disabled = hangar.salvage < rankCost;
          raise.addEventListener('click', () => rankDoctrine(id));
          actions.append(raise);
        }
      }
      row.append(icon, copy, actions); panel.append(row);
    }
  }
  function buyDoctrine(id) {
    const data = doctrines[id];
    if (!data || hangar.owned[id] || hangar.salvage < data.cost) return false;
    hangar.salvage -= data.cost;
    hangar.owned[id] = true;
    hangar.equipped[id] = true;
    hangar.ranks[id] = 1;
    saveHangar(); renderHangar();
    const live = state.phase === 'combat' || state.phase === 'upgrade';
    uiNote(data.name + (live ? ' unlocked. It applies on the next sortie.' : ' unlocked and equipped.'));
    return true;
  }
  function rankDoctrine(id) {
    const data = doctrines[id];
    const cost = nextRankCost(id);
    if (!data || !cost || hangar.salvage < cost) return false;
    hangar.salvage -= cost;
    hangar.ranks[id] = hangarRank(id) + 1;
    saveHangar(); renderHangar();
    const live = state.phase === 'combat' || state.phase === 'upgrade';
    uiNote(data.name + ' rank ' + hangarRank(id) + (live ? '. It applies on the next sortie.' : '.'));
    return true;
  }
  function toggleDoctrine(id) {
    if (!doctrines[id] || !hangar.owned[id]) return false;
    hangar.equipped[id] = !hangar.equipped[id];
    saveHangar(); renderHangar();
    if (state.phase === 'combat' || state.phase === 'upgrade') {
      uiNote('Hangar changes apply on the next sortie.');
    }
    return true;
  }
  function finish(hitNote) {
    if (state.phase === 'lost') return;
    state.phase = 'lost'; paused = false; keys.clear(); pointer = null; restartArmed = false; restartConfirm = 0;
    replayArmed = null; replayConfirm = 0; closeUpgrade();
    for (const weapon of state.weapons) weapon.pendingBursts = [];
    sfx('ui', 220, .5, 'triangle', .03);
    saveBest(); recordRun();
    message('The base has fallen. Replay this seed or try a new field.');
    overlay('BASE LOST · ' + formatTime(state.runTime) + ' · LV ' + state.level + ' · ' + state.kills + ' KILLS',
      state.score.toLocaleString() + ' points', hitNote || 'The base has fallen.',
      'Choose a weapon', sortieNote() + ' · PERSONAL BEST ' + best.toLocaleString()
        + ' · SALVAGE +' + lastSalvage);
    setOverlayMode('lost-field');
    $('damage-report').hidden = !hitNote;
    for (const [source, value] of Object.entries(state.losses)) $('loss-' + source).textContent = String(value);
    updateUI();
    if ($('overlay-replay')) {
      $('overlay-replay').hidden = false;
      $('overlay-replay').textContent = 'Replay · beat ' + state.score.toLocaleString();
    }
  }
  function formatTime(seconds) {
    const total = Math.floor(seconds);
    return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
  }

  function movePilot(dx, dy) {
    const pilot = state.pilot;
    pilot.x = clamp(pilot.x + dx, PILOT_BOUNDS.left, PILOT_BOUNDS.right);
    pilot.y = clamp(pilot.y + dy, PILOT_BOUNDS.top, PILOT_BOUNDS.bottom);
  }
  function heldDirection() {
    const x = (keys.has('ArrowRight') || keys.has('KeyD') ? 1 : 0) - (keys.has('ArrowLeft') || keys.has('KeyA') ? 1 : 0);
    const y = (keys.has('ArrowDown') || keys.has('KeyS') ? 1 : 0) - (keys.has('ArrowUp') || keys.has('KeyW') ? 1 : 0);
    const magnitude = Math.hypot(x, y) || 1;
    return { x: x / magnitude, y: y / magnitude };
  }
  // A dash can carry the defender past the finger. The drag then keeps that offset until
  // the finger lifts, so the held touch does not walk the dash straight back.
  function dragTarget() {
    if (!pointer.offset) return pointer;
    return {
      x: clamp(pointer.x + pointer.offset.x, PILOT_BOUNDS.left, PILOT_BOUNDS.right),
      y: clamp(pointer.y + pointer.offset.y, PILOT_BOUNDS.top, PILOT_BOUNDS.bottom)
    };
  }
  // Held keys win, then a drag that is still catching up, then the last way the defender moved.
  function dashDirection() {
    const held = heldDirection();
    if (held.x || held.y) return held;
    if (pointer) {
      const drag = dragTarget(), dx = drag.x - state.pilot.x, dy = drag.y - state.pilot.y;
      const span = Math.hypot(dx, dy);
      if (span > DASH_POINTER_SLACK) return { x: dx / span, y: dy / span };
    }
    return state.dash.heading;
  }
  function dashReady() {
    return state.phase === 'combat' && !paused && state.dash.cooldown <= 0;
  }
  function startDash() {
    if (!dashReady()) return false;
    const direction = dashDirection();
    // No direction yet means the defender has not moved this run. Keep the charge.
    if (!direction) { uiNote('Move first, then dash that way.'); return false; }
    const dash = state.dash, pilot = state.pilot;
    dash.x = direction.x; dash.y = direction.y;
    dash.time = DASH_SECONDS; dash.cooldown = DASH_COOLDOWN;
    // A longer guard from a hit stays; the dash never shortens it.
    if (pilot.hitTimer < DASH_GUARD) { pilot.hitTimer = DASH_GUARD; pilot.hitWindow = DASH_GUARD; }
    sfx('dash', 480, .1, 'triangle', .012);
    renderDashUI();
    return true;
  }
  // Returns the part of the frame the burst used.
  function updateDash(dt) {
    const dash = state.dash;
    dash.cooldown = Math.max(0, dash.cooldown - dt);
    const used = Math.min(dt, dash.time);
    if (used <= 0) return 0;
    dash.time -= used;
    const reach = moveSpeed() * DASH_RATE * used;
    movePilot(dash.x * reach, dash.y * reach);
    if (pointer) {
      const drag = dragTarget(), pilot = state.pilot;
      const passedFinger = (drag.x - pilot.x) * dash.x + (drag.y - pilot.y) * dash.y < 0;
      if (passedFinger) pointer.offset = { x: pilot.x - pointer.x, y: pilot.y - pointer.y };
    }
    return used;
  }

  function update(dt) {
    if (paused || state.phase !== 'combat') return;
    const pilot = state.pilot;
    const prevX = pilot.x, prevY = pilot.y;
    // The burst owns its share of the frame, and ordinary movement gets the rest. A dash
    // covers the same distance at any frame rate.
    const dashDt = updateDash(dt), moveDt = dt - dashDt;
    const held = heldDirection();
    movePilot(held.x * moveSpeed() * moveDt, held.y * moveSpeed() * moveDt);
    if (pointer) {
      const drag = dragTarget();
      const dx = drag.x - pilot.x, dy = drag.y - pilot.y;
      const step = Math.min(1, moveSpeed() * moveDt / Math.max(1, Math.hypot(dx, dy)));
      movePilot(dx * step, dy * step);
    }
    const movedX = pilot.x - prevX, movedY = pilot.y - prevY, moved = Math.hypot(movedX, movedY);
    if (moved > 1e-6) state.dash.heading = { x: movedX / moved, y: movedY / moved };
    // Derive momentum from the position delta rather than the input vector, so keyboard,
    // pointer drag, and clamped edges all produce the velocity a rolling charge inherits.
    pilot.vx = dt > 0 ? (pilot.x - prevX) / dt : 0;
    pilot.vy = dt > 0 ? (pilot.y - prevY) / dt : 0;
    pilot.hitTimer = Math.max(0, pilot.hitTimer - dt);
    state.particles.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; });
    state.particles = state.particles.filter(p => p.life > 0);
    state.effects.forEach(e => { e.life -= dt; }); state.effects = state.effects.filter(e => e.life > 0);
    state.runTime += dt;
    const threat = threatFor(state.runTime);
    if (threat > state.threat) {
      state.threat = threat;
      if (threat % BOSS_EVERY === 0) {
        const warden = threat % 8 === 0;
        spawn(warden ? 'warden' : 'boss');
        announce(warden ? 'THREAT ' + threat + ' · WARDEN' : 'THREAT ' + threat + ' · CARRIER');
        message(warden ? 'A warden carrier is locking strike marks on the lane. Keep moving.' : 'A siege carrier has entered the field. Protect the base.');
      } else {
        announce('THREAT ' + threat);
        message('Threat ' + threat + '. Hostiles thicken.');
      }
      updateUI();
    }
    state.spawnClock -= dt;
    if (state.spawnClock <= 0) spawnOne();
    // Ticking order is load-bearing: cooldown decrement precedes the fire gate, and the
    // burst queue decrements before it drains. Weapon ticks must stay ahead of the
    // bullet-integration loop below so new bullets advance on their birth frame.
    const weapon = state.weapons[0];
    const target = weaponTarget();
    // Only the weapon clock accelerates. Split the final frame at the exact expiry.
    const boostedTime = Math.min(dt, state.overdrive);
    const weaponDt = dt + boostedTime * (OVERDRIVE_RATE - 1);
    state.overdrive -= boostedTime;
    if (boostedTime > 0 && !state.overdrive) updateUI();
    if (weapon) {
      weapon.cooldown = Math.max(0, weapon.cooldown - weaponDt);
      const autoFireOn = $('auto-fire').checked || keys.has('Space') || manualHold;
      // Hold to fire owns the whole volley. Releasing Space drops the later bursts.
      if (!autoFireOn) weapon.pendingBursts.length = 0;
      else {
        weapon.pendingBursts.forEach(volley => { volley.delay -= weaponDt; });
        while (weapon.pendingBursts.length && weapon.pendingBursts[0].delay <= 1e-9) {
          const volley = weapon.pendingBursts.shift(), burstTarget = weaponTarget();
          if (!burstTarget) continue;
          weaponVolley(weapon.id, burstTarget, volley.parallel);
        }
      }
      if (weapon.id === 'orbit' || weapon.id === 'twin') weapon.phase = (weapon.phase || 0) + weaponDt * orbitSpin();
      // Area weapons ignore aim; the reticle and facing only move for aimed weapons.
      // Bullet weapons face the lead point so the barrel shows where the volley will land.
      // Mines face that same lead, because the rear drop follows facing. The Arc laser
      // keeps the live hull, because the beam hits on the frame it fires.
      if (target && weaponAims(weapon.id)) {
        if (isBulletWeapon(weapon.id) || weapon.id === 'mines' || weapon.id === 'cluster') {
          const lead = aimLeadPoint(target);
          pilot.angle = Math.atan2(lead.y - pilot.y, lead.x - pilot.x);
        } else pilot.angle = Math.atan2(target.y - pilot.y, target.x - pilot.x);
      }
      if (autoFireOn) upgradeData(weapon.id).fire(weapon, target);
    }
    // Ground hazards: charges roll, arm, and detonate; Volatile burn patches tick alongside.
    updateMines(dt);
    // Singularity: timed collapse wells pull the pile inward and implode on expiry. This
    // runs ahead of the gravity pull so a well's displacement is the last word on the frame.
    updateWells(dt);
    // Absolute zero: frost fields pulse slow stacks and dump a burst on expiry. This runs
    // ahead of movement so the body still standing in the field is the one that gets chilled.
    updateZeros(dt);
    // Gravity: charged enemies are magnets. Pull is a real velocity stored on originX
    // and y, so a cluster collapses and stays piled instead of springing back to its
    // spawn lane. Charge never burns the carrier; damage happens only when bodies crush.
    if (rank('gravity') > 0 || rank('singularity') > 0) {
      const pullForce = gravityPullForce(), pullRange = gravityPullRange();
      for (const puller of state.enemies) {
        if (puller.hp <= 0 || !(puller.charge > 0)) continue;
        // Even a fresh charge gathers neighbours. Extra charge pulls harder.
        const speed = pullForce * (0.55 + 0.45 * (puller.charge / GRAVITY_MAX));
        for (const other of state.enemies) {
          if (other === puller || other.hp <= 0) continue;
          const dx = puller.x - other.x, dy = puller.y - other.y, span = Math.hypot(dx, dy);
          if (span > pullRange || span < 1e-6) continue;
          // Sqrt falloff still reaches the far side of a cluster without snapping it.
          // Mass matches the collision pass: a light charged hull cannot drag a siege
          // carrier toward the base, while a charged carrier still gathers trash.
          const grip = Math.min(1, (puller.radius * puller.radius) / (other.radius * other.radius));
          const step = speed * Math.sqrt(1 - span / pullRange) * dt * grip;
          other.originX = clamp(other.originX + dx / span * step, other.radius, W - other.radius);
          // A magnet still gathers trash. A siege hull keeps its lane when the charged
          // hull sits below it, matching the well and collision hold.
          const haul = dy / span * step * .55;
          other.y += leakIsSiege(other) ? Math.min(0, haul) : haul;
        }
      }
    }
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      enemy.impactClock = Math.max(0, (enemy.impactClock || 0) - dt);
      // Slow stacks persist until the shatter; nothing decays here. Crawlers stay until
      // the stack gap is filled, so the field can bunch up behind them.
      if (enemy.rad > 0) damageOverTime(enemy, radDps(enemy) * dt);
      if (enemy.charge > 0) {
        // Charge is only a magnet. It expires, and it never burns the carrier on its own.
        enemy.chargeTimer -= dt;
        if (enemy.chargeTimer <= 0) { enemy.charge = 0; enemy.chargeTimer = 0; }
      }
    }
    // Gravity collisions: bodies are solid, a magnet's squeeze crushes, and the rebound
    // pushes neighbours apart. Other weapons skip this pass entirely.
    resolveGravityCollisions(dt);
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      // Frozen enemies keep swaying and creep at the crawl speed. They are a pile, not
      // statues: the shatter is a stack goal, so forward motion never hard-stops.
      enemy.time += dt;
      enemy.flash = Math.max(0, enemy.flash - dt);
      enemy.orbitClock = Math.max(0, (enemy.orbitClock || 0) - weaponDt);
      enemy.shed = Math.max(0, (enemy.shed || 0) - dt);
      const pace = enemy.breach === true ? 1.85 : enemy.diving === 'windup' ? .35 : 1;
      enemy.y += enemy.speed * pace * chillSpeedFactor(enemy) * dt;
      // Collision velocity is written by resolveGravityCollisions; non-gravity runs leave
      // it at zero, so this is a no-op for every other weapon. The x clamp keeps a rebound
      // from pushing a body out of the arena.
      if (enemy.vx) enemy.originX = clamp(enemy.originX + enemy.vx * dt, enemy.radius, W - enemy.radius);
      if (enemy.vy) enemy.y += enemy.vy * dt;
      if (enemy.type === 'lancer') {
        if (!enemy.diving && enemy.y > LANCER_DIVE_Y) { enemy.diving = 'windup'; enemy.telegraph = LANCER_WINDUP; }
        if (enemy.diving === 'windup') {
          enemy.telegraph -= dt;
          if (enemy.telegraph <= 0) { enemy.diving = true; enemy.telegraph = 0; }
        } else if (enemy.diving === true) {
          const dir = Math.sign(pilot.x - enemy.originX) || 0;
          enemy.originX = clamp(enemy.originX + dir * 110 * chillSpeedFactor(enemy) * dt, enemy.radius, W - enemy.radius);
        }
      }
      if (enemy.type === 'tank' && !enemy.breach && enemy.y > TANK_BREACH_Y) { enemy.breach = 'windup'; enemy.telegraph = TANK_WINDUP; }
      if (enemy.breach === 'windup') {
        enemy.telegraph -= dt;
        if (enemy.telegraph <= 0) { enemy.breach = true; enemy.telegraph = 0; }
      }
      const sway = swayOf(enemy);
      const weave = enemy.diving === true ? 0 : Math.sin(enemy.time * sway.rate) * sway.amp;
      // Origin can sit on the lane edge after a pull or rebound. Sway still has to keep
      // the hull on the portrait, or the body leaves the field while its lane stays inside.
      enemy.x = clamp(enemy.originX + weave + (enemy.driftX || 0), enemy.radius, W - enemy.radius);
      enemy.y += (enemy.driftY || 0) * dt;
      enemy.driftX = (enemy.driftX || 0) * .94;
      enemy.driftY = (enemy.driftY || 0) * .94;
      if (enemy.type === 'boss') {
        updateBoss(enemy, pilot, dt);
        if (state.phase !== 'combat') return;
      }
      if (enemy.type === 'medic') updateMedic(enemy, dt);
      if (enemy.type === 'howitzer') updateHowitzer(enemy, pilot, dt);
      if (enemy.type === 'mortar') {
        updateMortar(enemy, pilot, dt);
        if (state.phase !== 'combat') return;
      }
      if (distance(enemy, pilot) < enemy.radius + PILOT_CONTACT_RADIUS && pilot.hitTimer <= 0) {
        pilot.hitTimer = 1; pilot.hitWindow = 1; damageBase(contactCost(), 'contact', enemy);
        if (state.phase !== 'combat') return;
        hit(enemy, 30); burst(pilot.x, pilot.y, '#65e5dd', 12);
      }
      if (enemy.hp > 0 && enemy.y > BASE_LINE) {
        enemy.hp = 0; damageBase(sealedLeakCost(enemy), 'leak', enemy);
        if (state.phase !== 'combat') return;
      }
    }
    for (const bullet of state.bullets) {
      bullet.x += bullet.vx * dt; bullet.y += bullet.vy * dt; bullet.life -= dt;
      if (bullet.enemy) {
        if (distance(bullet, pilot) < bullet.radius + PILOT_HIT_RADIUS && pilot.hitTimer <= 0) {
          pilot.hitTimer = .6; pilot.hitWindow = .6; bullet.life = 0; damageBase(shotCost(bullet.damage), 'shot'); burst(pilot.x, pilot.y, '#ff687e');
          if (state.phase !== 'combat') return;
        }
        continue;
      }
      for (const enemy of state.enemies) {
        if (enemy.hp <= 0 || bullet.hitEnemies.has(enemy) || distance(bullet, enemy) >= enemy.radius + bullet.radius) continue;
        bullet.hitEnemies.add(enemy);
        if (bullet.splash) {
          burst(bullet.x, bullet.y, bullet.splashColor, 12);
          if (bullet.weaponId === 'cryo') state.effects.push({ x: enemy.x, y: enemy.y, radius: bullet.splash, life: .4, cryo: true });
          for (const nearby of state.enemies) if (nearby.hp > 0 && distance(nearby, enemy) < bullet.splash + nearby.radius) applyBulletHit(nearby, bullet);
        } else { applyBulletHit(enemy, bullet); burst(bullet.x, bullet.y, bullet.color, 3); }
        if (bullet.pierce > 0) bullet.pierce--; else { bullet.life = 0; break; }
      }
    }
    state.bullets = state.bullets.filter(b => b.life > 0 && b.y > -60 && b.y < H + 40 && b.x > -30 && b.x < W + 30);
    flushShards();
    state.enemies = state.enemies.filter(e => e.hp > 0);
    if (state.phase === 'combat') requestUpgrade();
    renderRunHud();
  }

  function roundedRect(x, y, w, h, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); }
  function drawArcCorridor(x, y, angle, length, halfWidth, alpha) {
    // Dashed edges mark the beam's hit width without relying on the centre stroke alone.
    const nx = Math.cos(angle + Math.PI / 2) * halfWidth, ny = Math.sin(angle + Math.PI / 2) * halfWidth;
    const endX = x + Math.cos(angle) * length, endY = y + Math.sin(angle) * length;
    ctx.save();
    ctx.globalAlpha = alpha; ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(x + nx, y + ny); ctx.lineTo(endX + nx, endY + ny); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - nx, y - ny); ctx.lineTo(endX - nx, endY - ny); ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
  function drawArmedBlast(mine) {
    // Dashed ring marks the armed blast so the charge stays readable after the arming grow.
    ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 5]);
    ctx.beginPath(); ctx.arc(mine.x, mine.y, mineBlastRadius(mine), 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  function drawArmingBlast(mine) {
    // A lighter ring marks the blast an arming charge will open.
    ctx.strokeStyle = '#fff6d866'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 6]);
    ctx.beginPath(); ctx.arc(mine.x, mine.y, mineBlastRadius(mine), 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  function drawMineFuse(mine) {
    // A dashed trip ring shows the Phase fuse without relying on hue.
    ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.arc(mine.x, mine.y, mineBlastRadius(mine) + mineFuse(), 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  function drawOldestCharge(mine) {
    // Ticks mark the charge that will detonate next if the cap overflows, without hue.
    ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(mine.x - 9, mine.y); ctx.lineTo(mine.x - 5, mine.y);
    ctx.moveTo(mine.x + 5, mine.y); ctx.lineTo(mine.x + 9, mine.y);
    ctx.moveTo(mine.x, mine.y - 9); ctx.lineTo(mine.x, mine.y - 5);
    ctx.moveTo(mine.x, mine.y + 5); ctx.lineTo(mine.x, mine.y + 9);
    ctx.stroke();
  }
  function drawEnemy(enemy) {
    ctx.save(); ctx.translate(enemy.x, enemy.y);
    // Status tints are layered so the most dangerous state wins: frozen reads as ice,
    // then irradiated enemies glow acid green, then charged ones violet.
    ctx.fillStyle = enemy.flash > 0 ? '#fff'
      : enemy.frozen ? '#d8f3ff'
      : enemy.chill > 0 ? '#a6d4ff'
      : enemy.rad > 0 ? '#a9e08a'
      : enemy.charge > 0 ? '#c3a9ff'
      : enemy.color;
    if (enemy.type === 'boss') {
      ctx.beginPath(); ctx.moveTo(0, 38); ctx.lineTo(-43, 11); ctx.lineTo(-36, -23); ctx.lineTo(-17, -34); ctx.lineTo(17, -34); ctx.lineTo(36, -23); ctx.lineTo(43, 11); ctx.closePath(); ctx.fill();
      roundedRect(-26, -16, 52, 30, 6, '#381f37'); roundedRect(-9, -8, 18, 20, 4, enemy.role === 'warden' ? '#ffd36a' : '#ff687e');
      ctx.fillStyle = '#ffba78'; ctx.fillRect(-35, 11, 9, 13); ctx.fillRect(26, 11, 9, 13);
      // Warden reads as a ringed carrier even when the hull tint is washed out by status.
      if (enemy.role === 'warden') {
        ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, enemy.radius + 4, 0, Math.PI * 2); ctx.stroke();
      }
      if (escortedNow(enemy)) {
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.strokeRect(-40, 16, 8, 8);
        ctx.strokeRect(32, 16, 8, 8);
      }
      if (lateSiegeNow(enemy)) {
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-18, -28); ctx.lineTo(-10, -20);
        ctx.moveTo(18, -28); ctx.lineTo(10, -20);
        ctx.moveTo(-8, 28); ctx.lineTo(0, 36);
        ctx.moveTo(8, 28); ctx.lineTo(0, 36);
        ctx.stroke();
      }
    } else if (enemy.type === 'tank') {
      ctx.beginPath(); ctx.moveTo(-17, -16); ctx.lineTo(17, -16); ctx.lineTo(22, 7); ctx.lineTo(0, 23); ctx.lineTo(-22, 7); ctx.closePath(); ctx.fill();
      roundedRect(-10, -7, 20, 17, 3, '#292039'); roundedRect(-4, -2, 8, 8, 2, enemy.color);
      ctx.strokeStyle = '#efe7ff'; ctx.lineWidth = 1.5; ctx.strokeRect(-8, -14, 16, 6);
      if (breachingNow(enemy)) {
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        for (let x = -12; x <= 12; x += 8) {
          ctx.beginPath(); ctx.moveTo(x, 8); ctx.lineTo(x + 5, 16); ctx.stroke();
        }
      }
    } else if (enemy.type === 'lancer') {
      ctx.beginPath(); ctx.moveTo(0, 16); ctx.lineTo(-11, -12); ctx.lineTo(0, -6); ctx.lineTo(11, -12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#3a3420'; ctx.fillRect(-2, -4, 4, 14);
      if (divingNow(enemy)) {
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-10, 4); ctx.lineTo(-4, 12);
        ctx.moveTo(10, 4); ctx.lineTo(4, 12);
        ctx.stroke();
      }
    } else if (enemy.type === 'medic') {
      ctx.beginPath(); ctx.arc(0, 0, enemy.radius, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#e8fff8'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(0, 8); ctx.moveTo(-8, 0); ctx.lineTo(8, 0); ctx.stroke();
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(0, 0, MEDIC_HEAL_RANGE, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    } else if (enemy.type === 'howitzer') {
      ctx.beginPath(); ctx.moveTo(-16, -8); ctx.lineTo(16, -8); ctx.lineTo(12, 10); ctx.lineTo(-12, 10); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#1a2438'; ctx.fillRect(-4, 6, 8, 14);
      ctx.strokeStyle = '#e8f6ff'; ctx.lineWidth = 1.5; ctx.strokeRect(-10, -12, 20, 6);
    } else if (enemy.type === 'mortar') {
      ctx.beginPath(); ctx.moveTo(-15, -6); ctx.lineTo(15, -6); ctx.lineTo(18, 12); ctx.lineTo(-18, 12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#2a2418'; ctx.fillRect(-5, -16, 10, 14);
      ctx.strokeStyle = '#f4ead4'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, -16, 5, Math.PI, 0); ctx.stroke();
    } else if (enemy.type === 'splitter') {
      ctx.beginPath(); ctx.arc(-5, 0, 11, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(6, 1, 9, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff0f8'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(0, 12); ctx.stroke();
      if (splittingSoon(enemy)) {
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-14, -4); ctx.lineTo(-8, 6);
        ctx.moveTo(14, -4); ctx.lineTo(8, 6);
        ctx.stroke();
      }
    } else if (enemy.type === 'shard') {
      ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(-7, -5); ctx.lineTo(7, -5); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-3, 1); ctx.lineTo(3, 1); ctx.stroke();
      if (shedNow(enemy)) {
        // A dashed ring marks a just-shed shard so leftover debris reads in a crowded pile.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.arc(0, 0, enemy.radius + 6, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
    } else {
      const r = enemy.radius;
      ctx.beginPath(); ctx.moveTo(0, r + 4); ctx.lineTo(-r - 5, -r + 3); ctx.lineTo(-5, -r / 2); ctx.lineTo(0, -r); ctx.lineTo(5, -r / 2); ctx.lineTo(r + 5, -r + 3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#30253b'; ctx.beginPath(); ctx.moveTo(0, r - 3); ctx.lineTo(-5, -4); ctx.lineTo(5, -4); ctx.closePath(); ctx.fill();
      if (enemy.type === 'runner') {
        ctx.strokeStyle = '#fff4e4'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(-8, 2); ctx.lineTo(-3, 8); ctx.moveTo(8, 2); ctx.lineTo(3, 8); ctx.stroke();
      }
      if (eliteNow(enemy)) {
        ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, enemy.radius + 4, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-enemy.radius - 8, 0); ctx.lineTo(-enemy.radius - 2, 0);
        ctx.moveTo(enemy.radius + 2, 0); ctx.lineTo(enemy.radius + 8, 0);
        ctx.moveTo(0, -enemy.radius - 8); ctx.lineTo(0, -enemy.radius - 2);
        ctx.moveTo(0, enemy.radius + 2); ctx.lineTo(0, enemy.radius + 8);
        ctx.stroke();
      }
      if (escortHullNow(enemy)) {
        // Side bars mark a carrier escort so it does not read as ordinary trash.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.strokeRect(-enemy.radius - 8, -4, 4, 8);
        ctx.strokeRect(enemy.radius + 4, -4, 4, 8);
      }
    }
    // Wind-up marks use a dashed ring and a chevron, so a telegraph is readable without hue.
    if (enemy.telegraph > 0) {
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 2; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.arc(0, 0, enemy.radius + 9, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(-6, enemy.radius + 12); ctx.lineTo(0, enemy.radius + 18); ctx.lineTo(6, enemy.radius + 12); ctx.stroke();
      // A tank, lancer, medic, howitzer, or mortar wind-up also marks the time left before the breach, dive, restore, shot, or blast starts.
      const windup = enemy.breach === 'windup' ? TANK_WINDUP : enemy.diving === 'windup' ? LANCER_WINDUP : enemy.type === 'medic' ? MEDIC_WINDUP : enemy.type === 'howitzer' ? HOWITZER_WINDUP : enemy.type === 'mortar' ? MORTAR_WINDUP : 0;
      if (windup) {
        const left = Math.max(0, Math.min(1, enemy.telegraph / windup));
        ctx.beginPath(); ctx.arc(0, 0, enemy.radius + 10 + 14 * left, 0, Math.PI * 2); ctx.stroke();
      }
    }
    if (enemy.hp < enemy.maxHp || enemy.type === 'boss') {
      const width = enemy.type === 'boss' ? 78 : 30;
      ctx.fillStyle = '#060d1a'; ctx.fillRect(-width / 2, -enemy.radius - 12, width, 4);
      ctx.fillStyle = enemy.color; ctx.fillRect(-width / 2, -enemy.radius - 12, width * Math.max(0, enemy.hp / enemy.maxHp), 4);
    }
    // Frozen crawlers get a crystalline outline and the stacks still owed, so the
    // shatter grind is readable at a glance.
    if (enemy.frozen) {
      ctx.strokeStyle = '#e6faff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, enemy.radius + 5, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#e6faff'; ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(String(cryoStacksRemaining(enemy)), 0, -enemy.radius - 16);
    }
    // A chilled hull shows the stacks already on it, so the crawl is readable before the freeze.
    if (chilledNow(enemy)) {
      ctx.strokeStyle = '#a6d4ff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, enemy.radius + 5, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-enemy.radius - 7, -2); ctx.lineTo(-enemy.radius - 3, 2);
      ctx.moveTo(enemy.radius + 3, -2); ctx.lineTo(enemy.radius + 7, 2);
      ctx.stroke();
      ctx.fillStyle = '#d8f3ff'; ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(String(enemy.cryoStacks || 0), 0, -enemy.radius - 16);
    }
    // Charged enemies show their pull strength as a violet halo plus the charge count.
    // A fading charge dashes the halo so the magnet's remaining life reads without hue.
    if (chargedNow(enemy)) {
      ctx.strokeStyle = '#c3a9ff'; ctx.globalAlpha = .35 + (enemy.charge / GRAVITY_MAX) * .45; ctx.lineWidth = 1.5;
      if (chargeFading(enemy)) ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.arc(0, 0, enemy.radius + 6, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      // A shrinking ring shows how much pull life the magnet still has.
      const chargeLeft = Math.max(0, Math.min(1, (enemy.chargeTimer || 0) / GRAVITY_LIFE));
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, (enemy.radius + 10) * chargeLeft, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
      // Frozen hulls already show shatter stacks above the body, so the charge count sits below.
      ctx.fillStyle = '#c3a9ff'; ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(String(enemy.charge), 0, enemy.frozen ? enemy.radius + 18 : -enemy.radius - 16);
      if (chargeCappedNow(enemy)) {
        // Ticks mark a saturated magnet so further charge is not mistaken for more pull.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-enemy.radius - 10, 0); ctx.lineTo(-enemy.radius - 4, 0);
        ctx.moveTo(enemy.radius + 4, 0); ctx.lineTo(enemy.radius + 10, 0);
        ctx.moveTo(0, -enemy.radius - 10); ctx.lineTo(0, -enemy.radius - 4);
        ctx.moveTo(0, enemy.radius + 4); ctx.lineTo(0, enemy.radius + 10);
        ctx.stroke();
      }
      // A charged magnet shows its pull range so nearby hulls that will gather stay readable.
      if (pullingNow(enemy)) {
        ctx.strokeStyle = '#c3a9ff66'; ctx.lineWidth = 1; ctx.setLineDash([2, 6]);
        ctx.beginPath(); ctx.arc(0, 0, gravityPullRange(), 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    // Radiation stacks read as tick marks around the rim plus the stack count, so the ramp
    // is legible: a boss with 30 stacks should look as dangerous to itself as it feels.
    if (enemy.rad > 0) {
      const ratio = Math.min(1, enemy.rad / RAD_MAX_STACKS);
      ctx.strokeStyle = '#a9e08a'; ctx.globalAlpha = .3 + ratio * .6; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, enemy.radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#c9f5ab'; ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(String(enemy.rad), 0, enemy.frozen ? enemy.radius + 18 : -enemy.radius - 16);
      if (radCappedNow(enemy)) {
        // Ticks mark a saturated host so further stacks are not mistaken for more damage.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-enemy.radius - 10, 0); ctx.lineTo(-enemy.radius - 4, 0);
        ctx.moveTo(enemy.radius + 4, 0); ctx.lineTo(enemy.radius + 10, 0);
        ctx.moveTo(0, -enemy.radius - 10); ctx.lineTo(0, -enemy.radius - 4);
        ctx.moveTo(0, enemy.radius + 4); ctx.lineTo(0, enemy.radius + 10);
        ctx.stroke();
      }
    }
    // A live Meltdown host shows the vent reach so nearby hulls that will catch radiation stay readable.
    if (meltdownVentNow(enemy)) {
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(0, 0, MELTDOWN_SPREAD, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (motionOn() && state.shake > 0) {
      ctx.translate(Math.sin(elapsed * 62) * state.shake, Math.cos(elapsed * 51) * state.shake * .6);
    }
    const gradient = ctx.createLinearGradient(0, 0, 0, H); gradient.addColorStop(0, '#17223a'); gradient.addColorStop(1, '#0b1a29');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#27375055'; ctx.lineWidth = 1;
    for (let y = -40 + (elapsed * 14) % 40; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    for (let x = 0; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (const star of stars) { ctx.fillStyle = '#9ab6d43a'; ctx.fillRect(star.x, (star.y + elapsed * 8) % H, star.size, star.size); }
    for (let y = 28; y < 600; y += 44) { ctx.fillStyle = '#65e5dd40'; ctx.fillRect(12, y, 3, 12); ctx.fillRect(465, y, 3, 12); }
    ctx.textAlign = 'center'; ctx.font = '9px system-ui'; ctx.fillStyle = '#93a6c066'; ctx.fillText('INCOMING HOSTILES', 240, 29);
    // Ground hazards draw under the enemies so the field reads correctly.
    for (const burn of state.burns) {
      ctx.globalAlpha = Math.max(0, Math.min(1, burn.life / MINE_BURN_SECONDS)) * .5;
      ctx.fillStyle = '#ff9a4d'; ctx.beginPath(); ctx.arc(burn.x, burn.y, burn.radius, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.arc(burn.x, burn.y, burn.radius, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      // A shrinking ring shows how much of the patch is left.
      const left = Math.max(0, Math.min(1, burn.life / MINE_BURN_SECONDS));
      ctx.beginPath(); ctx.arc(burn.x, burn.y, burn.radius * left, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // A live collapse well draws as a violet ring spiralling inward, so the swallow is
    // legible: the spiral tightens as the well nears its implosion.
    for (const well of state.wells) {
      const progress = 1 - well.life / well.maxLife;
      ctx.globalAlpha = .25 + progress * .55;
      // Fixed rings keep the haul, implosion, and core readable after the spiral tightens.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 5]);
      ctx.beginPath(); ctx.arc(well.x, well.y, wellPullRange(), 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = '#c3a9ff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(well.x, well.y, well.radius, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1.5; ctx.setLineDash([2, 4]);
      ctx.beginPath(); ctx.arc(well.x, well.y, SINGULARITY_WELL_CORE, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(well.x, well.y, well.radius * (1 - progress * .55), 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1;
      const turns = 3, arms = 4;
      for (let arm = 0; arm < arms; arm++) {
        ctx.beginPath();
        for (let step = 0; step <= 24; step++) {
          const t = step / 24, angle = arm * Math.PI * 2 / arms + t * turns * Math.PI * 2 + elapsed;
          const radius = well.radius * (1 - t) * (1 - progress * .4);
          const pointX = well.x + Math.cos(angle) * radius, pointY = well.y + Math.sin(angle) * radius;
          if (step === 0) ctx.moveTo(pointX, pointY); else ctx.lineTo(pointX, pointY);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    // A live frost field draws as a crystal: a fixed ring and six spokes that grow as the
    // burst approaches, so it reads apart from the violet collapse spiral.
    for (const zero of state.zeros) {
      const progress = 1 - zero.life / zero.maxLife;
      ctx.globalAlpha = .22 + progress * .55;
      ctx.strokeStyle = '#e6faff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(zero.x, zero.y, zero.radius, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1;
      for (let spoke = 0; spoke < 6; spoke++) {
        const angle = spoke * Math.PI / 3 + elapsed * .4;
        const reach = zero.radius * (.35 + progress * .65);
        ctx.beginPath();
        ctx.moveTo(zero.x, zero.y);
        ctx.lineTo(zero.x + Math.cos(angle) * reach, zero.y + Math.sin(angle) * reach);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // A shrinking ring marks the next pulse, unless the field bursts first.
      if (zero.life > zero.clock) {
        const pulse = Math.max(0, zero.clock) / ZERO_PULSE;
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.arc(zero.x, zero.y, zero.radius * pulse, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (soonestZeroNow(zero)) {
        // Ticks mark the field that frees the next slot when the cap is full.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(zero.x - 9, zero.y); ctx.lineTo(zero.x - 5, zero.y);
        ctx.moveTo(zero.x + 5, zero.y); ctx.lineTo(zero.x + 9, zero.y);
        ctx.moveTo(zero.x, zero.y - 9); ctx.lineTo(zero.x, zero.y - 5);
        ctx.moveTo(zero.x, zero.y + 5); ctx.lineTo(zero.x, zero.y + 9);
        ctx.stroke();
      }
    }
    for (const mine of state.mines) {
      const rolling = Math.hypot(mine.vx || 0, mine.vy || 0) > 1e-6;
      const armed = !rolling && mine.arm <= 0;
      // A rolling charge drags a short trail so the momentum is visible.
      if (rolling) {
        ctx.strokeStyle = '#ffcb7855'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(mine.x - mine.vx * .06, mine.y - mine.vy * .06); ctx.lineTo(mine.x, mine.y); ctx.stroke();
        // The charge arms only after it stops, so the rest point stays marked while it rolls.
        const rest = mineRest(mine);
        if (Math.hypot(rest.x - mine.x, rest.y - mine.y) > 2) {
          ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
          ctx.beginPath(); ctx.moveTo(mine.x, mine.y); ctx.lineTo(rest.x, rest.y); ctx.stroke();
          ctx.beginPath(); ctx.arc(rest.x, rest.y, 8, 0, Math.PI * 2); ctx.stroke();
          // The rolling charge marks the blast it will open where it stops.
          ctx.beginPath(); ctx.arc(rest.x, rest.y, mineBlastRadius(mine), 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      if (mine.sub) {
        // Sub-charges read as a different object: smaller, diamond-shaped, and hotter.
        ctx.strokeStyle = armed ? '#ff7a3d' : '#ff7a3d66'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(mine.x, mine.y - 4); ctx.lineTo(mine.x + 4, mine.y);
        ctx.lineTo(mine.x, mine.y + 4); ctx.lineTo(mine.x - 4, mine.y); ctx.closePath(); ctx.stroke();
        if (armed) {
          ctx.fillStyle = '#ffb066'; ctx.beginPath();
          ctx.moveTo(mine.x, mine.y - 2); ctx.lineTo(mine.x + 2, mine.y);
          ctx.lineTo(mine.x, mine.y + 2); ctx.lineTo(mine.x - 2, mine.y); ctx.closePath(); ctx.fill();
        } else if (!rolling) {
          // The growing ring shows how far the sub-charge is through its arm delay.
          ctx.strokeStyle = '#ff7a3d66';
          ctx.beginPath(); ctx.arc(mine.x, mine.y, mine.radius * (1 - Math.min(1, mine.arm / CLUSTER_ARM)), 0, Math.PI * 2); ctx.stroke();
        }
        if (armedBlastNow(mine)) drawArmedBlast(mine);
        if (armingBlastNow(mine)) drawArmingBlast(mine);
        if (fuseNow(mine)) drawMineFuse(mine);
        if (oldestChargeNow(mine)) drawOldestCharge(mine);
        continue;
      }
      ctx.strokeStyle = armed ? '#ffcb78' : '#ffcb7866'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(mine.x, mine.y, 6, 0, Math.PI * 2); ctx.stroke();
      if (armed) {
        ctx.fillStyle = '#ffcb78'; ctx.beginPath(); ctx.arc(mine.x, mine.y, 2.5, 0, Math.PI * 2); ctx.fill();
      } else if (!rolling) {
        ctx.strokeStyle = '#ffcb7855';
        ctx.beginPath(); ctx.arc(mine.x, mine.y, mine.radius * (1 - Math.min(1, mine.arm / MINE_ARM)), 0, Math.PI * 2); ctx.stroke();
      }
      if (armedBlastNow(mine)) drawArmedBlast(mine);
      if (armingBlastNow(mine)) drawArmingBlast(mine);
      if (fuseNow(mine)) drawMineFuse(mine);
      if (oldestChargeNow(mine)) drawOldestCharge(mine);
      // A stopped cluster charge marks where the two subs will land, and the blast each will open.
      if (!rolling && rank('cluster') > 0) {
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 3]);
        for (const spot of clusterScatter(mine)) {
          ctx.beginPath(); ctx.arc(spot.x, spot.y, 5, 0, Math.PI * 2); ctx.stroke();
          ctx.beginPath(); ctx.arc(spot.x, spot.y, comingClusterRadius(mine), 0, Math.PI * 2); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }
    for (const enemy of state.enemies) {
      if (enemy.hp <= 0) continue;
      if (enteringSoon(enemy)) {
        const markX = clamp(enemy.x, 16, W - 16);
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = enemy.type === 'boss' ? 2 : 1.5;
        ctx.beginPath();
        ctx.moveTo(markX - 6, 6);
        ctx.lineTo(markX, 14);
        ctx.lineTo(markX + 6, 6);
        ctx.stroke();
        if (enemy.type === 'boss') {
          ctx.beginPath(); ctx.moveTo(markX - 10, 4); ctx.lineTo(markX + 10, 4); ctx.stroke();
          if (wardenNow(enemy)) {
            ctx.beginPath(); ctx.moveTo(markX, 2); ctx.lineTo(markX, 16); ctx.stroke();
          }
        }
        if (enemy.type === 'howitzer') {
          // Twin ticks mark an incoming gun so it does not read as ordinary trash.
          ctx.beginPath();
          ctx.moveTo(markX - 3, 16); ctx.lineTo(markX - 3, 22);
          ctx.moveTo(markX + 3, 16); ctx.lineTo(markX + 3, 22);
          ctx.stroke();
        }
        if (enemy.type === 'medic') {
          // A plus marks an incoming medic so the restore hull is readable before it enters.
          ctx.beginPath();
          ctx.moveTo(markX, 16); ctx.lineTo(markX, 22);
          ctx.moveTo(markX - 3, 19); ctx.lineTo(markX + 3, 19);
          ctx.stroke();
        }
        if (enemy.type === 'mortar') {
          // A diamond marks an incoming mortar so the blast hull is readable before it enters.
          ctx.beginPath();
          ctx.moveTo(markX, 16); ctx.lineTo(markX + 4, 19); ctx.lineTo(markX, 22); ctx.lineTo(markX - 4, 19); ctx.closePath();
          ctx.stroke();
        }
      }
      if (!enemy.strike && enemy.role === 'warden' && enemy.telegraph > 0 && enemy.y > 0) {
        // The wind-up still tracks the defender. The strike locks onto this reach when it ends.
        const reach = WARDEN_STRIKE_RADIUS + PILOT_HIT_RADIUS;
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.arc(state.pilot.x, state.pilot.y, reach, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        // A shrinking ring shows how much of the wind-up is left before the strike locks.
        const left = Math.max(0, Math.min(1, 1 - enemy.telegraph / WARDEN_WINDUP));
        ctx.beginPath(); ctx.arc(state.pilot.x, state.pilot.y, reach * left, 0, Math.PI * 2); ctx.stroke();
      }
      if (enemy.strike) {
        const pulse = 1 - enemy.strike.life / .75;
        // The ring is the reach that hits the defender, not the blast core alone.
        const reach = WARDEN_STRIKE_RADIUS + PILOT_HIT_RADIUS;
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.arc(enemy.strike.x, enemy.strike.y, reach, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(enemy.strike.x - 8, enemy.strike.y); ctx.lineTo(enemy.strike.x + 8, enemy.strike.y);
        ctx.moveTo(enemy.strike.x, enemy.strike.y - 8); ctx.lineTo(enemy.strike.x, enemy.strike.y + 8); ctx.stroke();
        ctx.globalAlpha = .2 + pulse * .35; ctx.fillStyle = '#ffd36a';
        ctx.beginPath(); ctx.arc(enemy.strike.x, enemy.strike.y, reach * pulse, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (enemy.type === 'howitzer' && enemy.telegraph > 0 && enemy.y > 0) {
        const angle = Math.atan2(state.pilot.y - enemy.y, state.pilot.x - enemy.x);
        const muzzleY = enemy.y + HOWITZER_MUZZLE;
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.moveTo(enemy.x, muzzleY);
        ctx.lineTo(enemy.x + Math.cos(angle) * 220, muzzleY + Math.sin(angle) * 220); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (enemy.type === 'mortar' && enemy.y > 0 && (enemy.telegraph > 0 || enemy.blast)) {
        // The wind-up still tracks the defender. The blast locks onto this reach when it ends.
        const reach = mortarReach();
        const at = enemy.blast || state.pilot;
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.arc(at.x, at.y, reach, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        const window = enemy.blast ? MORTAR_LOCK : MORTAR_WINDUP;
        const left = Math.max(0, Math.min(1, (enemy.blast ? enemy.blast.life : enemy.telegraph) / window));
        ctx.beginPath(); ctx.arc(at.x, at.y, reach * left, 0, Math.PI * 2); ctx.stroke();
        if (enemy.blast) {
          ctx.beginPath(); ctx.moveTo(at.x - 8, at.y); ctx.lineTo(at.x + 8, at.y);
          ctx.moveTo(at.x, at.y - 8); ctx.lineTo(at.x, at.y + 8); ctx.stroke();
        }
      }
      if (enemy.type === 'boss' && enemy.telegraph > 0 && enemy.role !== 'warden' && enemy.y > 0) {
        const angle = Math.atan2(state.pilot.y - enemy.y, state.pilot.x - enemy.x);
        // Shots leave from below the hull. Every lane starts at that muzzle.
        const muzzleY = enemy.y + 25;
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]);
        for (const spread of carrierSpreads(enemy.phase)) {
          const shot = angle + spread;
          ctx.beginPath(); ctx.moveTo(enemy.x, muzzleY);
          ctx.lineTo(enemy.x + Math.cos(shot) * 220, muzzleY + Math.sin(shot) * 220); ctx.stroke();
        }
        ctx.setLineDash([]);
        // A shrinking ring shows how much of the volley wind-up is left.
        const windup = enemy.phase === 3 ? CARRIER_LATE_WINDUP : CARRIER_WINDUP;
        const left = Math.max(0, Math.min(1, 1 - enemy.telegraph / windup));
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 10 + 14 * left, 0, Math.PI * 2); ctx.stroke();
      }
      drawEnemy(enemy);
      if (contactNearNow(enemy)) {
        // The ring is the reach that rams the defender.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + PILOT_CONTACT_RADIUS, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (mineCatchNow(enemy)) {
        // A hull inside an armed mine's catch keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 4]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 5, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (burnCatchNow(enemy)) {
        // A hull inside a burn patch keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 3]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 8, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (zeroCatchNow(enemy) || comingZeroCatchNow(enemy)) {
        // A hull inside a frost field, or one the next crawl will open, keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 5]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 11, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (medicCatchNow(enemy)) {
        // A wounded hull a medic can restore keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 50, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (ventCatchNow(enemy)) {
        // A hull a Meltdown host will vent onto keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 14, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (wellCatchNow(enemy)) {
        // A hull a collapse well will crush keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 17, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (wellCoreCatchNow(enemy)) {
        // A hull a well core will charge keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 2]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 47, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (crushCatchNow(enemy)) {
        // A hull a Gravity crush is hitting keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 2]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 35, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (beltCatchNow(enemy)) {
        // A hull a belt rock is grinding keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 3]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 20, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (beltSplashCatchNow(enemy)) {
        // A hull a Volatile rock splash will catch keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([7, 3]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 29, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (arcCatchNow(enemy)) {
        // A hull the Arc beam will catch keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 23, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (splashCatchNow(enemy)) {
        // A hull a splash volley will catch keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 26, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (roundCatchNow(enemy)) {
        // A hull a live round will catch keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([1, 3]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 32, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (radFinishNow(enemy)) {
        // A radiated hull that will die before it leaks keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 2]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 38, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (shatterSoonNow(enemy)) {
        // A frozen hull the next Cryo hit will shatter keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([1, 2]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 41, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (zeroFinishNow(enemy)) {
        // A frozen hull a frost field, or the coming field, will shatter keeps a ring.
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 2]);
        ctx.beginPath(); ctx.arc(enemy.x, enemy.y, enemy.radius + 44, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (leakingSoon(enemy)) {
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(enemy.x - 5, enemy.y + enemy.radius + 4);
        ctx.lineTo(enemy.x, enemy.y + enemy.radius + 10);
        ctx.lineTo(enemy.x + 5, enemy.y + enemy.radius + 4);
        ctx.stroke();
      }
    }
    const target = weaponTarget();
    const aimedId = state.weaponId ? activeWeaponId() : null;
    if (target && state.phase === 'combat' && aimedId && weaponAims(aimedId)) {
      ctx.strokeStyle = '#ffcb7880'; ctx.lineWidth = 1; ctx.setLineDash([4, 6]);
      ctx.beginPath(); ctx.arc(target.x, target.y, target.radius + 8, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    if (arcCorridorNow() && target) {
      const angle = Math.atan2(target.y - state.pilot.y, target.x - state.pilot.x);
      drawArcCorridor(state.pilot.x, state.pilot.y, angle, ARC_RANGE, ARC_HALF_WIDTH, .55);
    }
    const burstAt = target && isBulletWeapon(aimedId) ? aimLeadPoint(target) : target;
    const comingZero = comingZeroAt();
    if (comingZero) {
      // Dashed ring marks the frost field the next crawl will plant.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(comingZero.x, comingZero.y, ZERO_RADIUS, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (cryoBurstNow() && burstAt) {
      // Dashed burst ring shows who a frost volley will chill where the round will land.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(burstAt.x, burstAt.y, cryoSplashRadius(), 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    const comingWell = comingWellAt();
    if (comingWell) {
      // Dashed rings mark the well the next volley will open on the lead.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 5]);
      ctx.beginPath(); ctx.arc(comingWell.x, comingWell.y, wellPullRange(), 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(comingWell.x, comingWell.y, SINGULARITY_WELL_RADIUS, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([2, 4]);
      ctx.beginPath(); ctx.arc(comingWell.x, comingWell.y, SINGULARITY_WELL_CORE, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (gravityBurstNow() && burstAt) {
      // Dashed charge burst shows who a gravity volley will magnetize where the round will land.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(burstAt.x, burstAt.y, gravitySplashRadius(), 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (volatileBurstNow() && burstAt) {
      // Dashed blast ring shows who a Volatile round will catch where the round will land.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(burstAt.x, burstAt.y, volatileSplashRadius(), 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    const fanSplash = cryoBurstNow() ? cryoSplashRadius()
      : gravityBurstNow() ? gravitySplashRadius()
      : volatileBurstNow() ? volatileSplashRadius() : 0;
    if (fanSplash > 0 && target) {
      // Side rounds carry the same splash, drawn where those rounds land.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
      for (const fan of fanPoints(target)) {
        ctx.beginPath(); ctx.arc(fan.x, fan.y, fanSplash, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if (target && state.phase === 'combat' && isBulletWeapon(aimedId)) {
      // The centre round lands on the lead. A small mark shows that intercept even when
      // no splash ring sits there.
      const lead = aimLeadPoint(target);
      if (lead) {
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.arc(lead.x, lead.y, 5, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      // Side lanes fan off the lead. Small marks show where those rounds are when the centre arrives.
      const fans = fanPoints(target);
      if (fans.length) {
        ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([2, 3]);
        for (const fan of fans) {
          ctx.beginPath(); ctx.arc(fan.x, fan.y, 4, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }
    if (mineDropNow()) {
      // Dashed marks show where the next rear drop will land, along the lead facing.
      // A moving drop rolls first, so the mark sits where that charge will stop and arm.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
      for (const drop of nextMineDrops()) {
        const rest = mineRest(drop);
        if (Math.hypot(rest.x - drop.x, rest.y - drop.y) > 2) {
          ctx.beginPath(); ctx.moveTo(drop.x, drop.y); ctx.lineTo(rest.x, rest.y); ctx.stroke();
        }
        ctx.beginPath(); ctx.arc(rest.x, rest.y, 8, 0, Math.PI * 2); ctx.stroke();
        // The coming charge marks the blast it will open where it stops.
        ctx.beginPath(); ctx.arc(rest.x, rest.y, comingMineRadius(), 0, Math.PI * 2); ctx.stroke();
        // A ring outside the drop mark tightens as the next charge comes due.
        const weapon = state.weapons[0];
        const left = Math.max(0, Math.min(1, ((weapon && weapon.cooldown) || 0) / weapons.mines.interval));
        ctx.beginPath(); ctx.arc(rest.x, rest.y, 8 + 10 * left, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    for (const bullet of state.bullets) {
      ctx.fillStyle = bullet.color; ctx.shadowColor = bullet.color; ctx.shadowBlur = 7;
      if (bullet.enemy) {
        // Hostile fire is a diamond with a light rim, distinct from the defender's long shot.
        ctx.beginPath();
        ctx.moveTo(bullet.x, bullet.y - 7); ctx.lineTo(bullet.x + 6, bullet.y);
        ctx.lineTo(bullet.x, bullet.y + 7); ctx.lineTo(bullet.x - 6, bullet.y); ctx.closePath(); ctx.fill();
        ctx.shadowBlur = 0; ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.stroke();
        // The dashed ring is the reach that hits the defender, wider than the diamond.
        ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.arc(bullet.x, bullet.y, bullet.radius + PILOT_HIT_RADIUS, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.beginPath(); ctx.ellipse(bullet.x, bullet.y, bullet.radius, 7, Math.atan2(bullet.vy, bullet.vx) + Math.PI / 2, 0, Math.PI * 2); ctx.fill();
        if (bullet.pierce > 0) {
          // One pip per hull the round can still pass through.
          ctx.shadowBlur = 0; ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
          const side = Math.atan2(bullet.vy, bullet.vx) + Math.PI / 2;
          for (let pip = 0; pip < bullet.pierce; pip++) {
            const along = (pip - (bullet.pierce - 1) / 2) * 5;
            const px = bullet.x + Math.cos(side) * 8 + Math.cos(side - Math.PI / 2) * along;
            const py = bullet.y + Math.sin(side) * 8 + Math.sin(side - Math.PI / 2) * along;
            ctx.beginPath(); ctx.arc(px, py, 2, 0, Math.PI * 2); ctx.stroke();
          }
        }
      }
    }
    ctx.shadowBlur = 0;
    const pilot = state.pilot;
    if (contactCloseNow()) {
      // Dashed ring marks the defender's contact body while a close hull is in ram range.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.arc(pilot.x, pilot.y, PILOT_CONTACT_RADIUS, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    const queued = state.weapons[0] && state.weapons[0].pendingBursts;
    if (state.phase === 'combat' && queued && queued.length) {
      // Pips above the defender count the later bursts still waiting in this volley.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
      for (let burst = 0; burst < queued.length; burst++) {
        const px = pilot.x + (burst - (queued.length - 1) / 2) * 8;
        ctx.beginPath(); ctx.arc(px, pilot.y - 32, 3, 0, Math.PI * 2); ctx.stroke();
      }
    }
    const dash = state.dash;
    if (dash.time > 0 && motionOn()) {
      // Hull outlines trail the burst. Reduced motion keeps only the guard and recharge rings.
      ctx.strokeStyle = '#65e5dd'; ctx.lineWidth = 1.5;
      for (let ghost = 1; ghost <= 3; ghost++) {
        ctx.save(); ctx.globalAlpha = .5 - ghost * .12;
        ctx.translate(pilot.x - dash.x * ghost * 18, pilot.y - dash.y * ghost * 18); ctx.rotate(pilot.angle + Math.PI / 2);
        ctx.beginPath(); ctx.moveTo(0, -24); ctx.lineTo(22, 15); ctx.lineTo(0, 17); ctx.lineTo(-22, 15); ctx.closePath(); ctx.stroke();
        ctx.restore();
      }
    }
    if (dash.cooldown > 0) {
      // An arc closes into a full ring as the dash recharges, then disappears when it is ready.
      const charged = 1 - dash.cooldown / DASH_COOLDOWN;
      ctx.strokeStyle = '#65e5dd99'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(pilot.x, pilot.y, DASH_RING_RADIUS, -Math.PI / 2, -Math.PI / 2 + charged * Math.PI * 2); ctx.stroke();
    }
    ctx.save(); ctx.translate(pilot.x, pilot.y); ctx.rotate(pilot.angle + Math.PI / 2);
    if (guardedNow()) {
      // Dashed ring marks the invulnerable window so a blink is not the only tell.
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      // A shrinking ring shows how much of the guard window is left.
      const window = pilot.hitWindow > 0 ? pilot.hitWindow : pilot.hitTimer;
      const left = Math.max(0, Math.min(1, pilot.hitTimer / window));
      ctx.beginPath(); ctx.arc(0, 0, 28 * left, 0, Math.PI * 2); ctx.stroke();
    }
    if (pilot.hitTimer > 0 && Math.floor(elapsed * 14) % 2) ctx.globalAlpha = .45;
    ctx.fillStyle = '#65e5dd55'; ctx.beginPath(); ctx.moveTo(-6, 14); ctx.lineTo(0, 23 + Math.sin(elapsed * 35) * 4); ctx.lineTo(6, 14); ctx.fill();
    ctx.fillStyle = '#65e5dd'; ctx.beginPath(); ctx.moveTo(0, -24); ctx.lineTo(10, -3); ctx.lineTo(22, 15); ctx.lineTo(7, 12); ctx.lineTo(0, 17); ctx.lineTo(-7, 12); ctx.lineTo(-22, 15); ctx.lineTo(-10, -3); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#cafff7'; ctx.beginPath(); ctx.moveTo(0, -15); ctx.lineTo(5, 3); ctx.lineTo(-5, 3); ctx.closePath(); ctx.fill();
    // Volley weapons draw one barrel per parallel round; other weapons use the plain hull.
    const barrelWeapon = isBulletWeapon(aimedId) ? aimedId : null;
    const barrels = barrelWeapon ? shotPattern(barrelWeapon).parallel : 1;
    for (let barrel = 0; barrel < barrels; barrel++) roundedRect((barrel - (barrels - 1) / 2) * 8 - 2, -20, 4, 17, 1, '#defffa');
    ctx.restore();
    for (const weapon of state.weapons) {
      if (weapon.id !== 'orbit' && weapon.id !== 'twin') continue;
      const evolved = rank('twin') > 0, rocks = orbitRockPositions(weapon);
      // Base belt lanes are circles; the Planetary ring draws two broken ellipses.
      ctx.strokeStyle = evolved ? '#cbbcff40' : '#b59dff2e'; ctx.lineWidth = 1; ctx.setLineDash([3, 7]);
      for (const lane of orbitLanes()) { ctx.beginPath(); ctx.ellipse(pilot.x, pilot.y, lane.rx, lane.ry, 0, 0, Math.PI * 2); ctx.stroke(); }
      ctx.setLineDash([]);
      // Two ghost samples behind each rock sell the sweep without extra simulation.
      const trails = [orbitRockPositions(weapon, -.12), orbitRockPositions(weapon, -.24)];
      for (const [index, rock] of rocks.entries()) {
        trails.forEach((trail, trailIndex) => {
          const ghost = trail[index];
          ctx.globalAlpha = trailIndex === 0 ? .11 : .06; ctx.fillStyle = '#b59dff';
          ctx.beginPath(); ctx.arc(ghost.x, ghost.y, ORBIT_ROCK_RADIUS * .7, 0, Math.PI * 2); ctx.fill();
        });
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#b59dff26'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(rock.x, rock.y, ORBIT_ROCK_RADIUS, 0, Math.PI * 2); ctx.stroke();
        if (orbitSplashNow()) {
          // Dashed ring marks the Volatile detonation around each rock.
          ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]);
          ctx.beginPath(); ctx.arc(rock.x, rock.y, orbitSplashRadius(), 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
        }
        // An irregular asteroid, rotated by its orbit angle. Vertices are derived from the
        // index rather than Math.random() so draw never disturbs the seeded RNG stream.
        ctx.save(); ctx.translate(rock.x, rock.y); ctx.rotate(rock.angle * 2 + index);
        ctx.fillStyle = evolved ? '#cbbcff' : '#b59dff';
        ctx.shadowColor = '#b59dff'; ctx.shadowBlur = 8;
        ctx.beginPath();
        const facets = 7;
        for (let vertex = 0; vertex < facets; vertex++) {
          const spread = ORBIT_ROCK_RADIUS * (vertex % 2 === 0 ? 1 : .76);
          const angle = vertex / facets * Math.PI * 2;
          if (vertex === 0) ctx.moveTo(Math.cos(angle) * spread, Math.sin(angle) * spread);
          else ctx.lineTo(Math.cos(angle) * spread, Math.sin(angle) * spread);
        }
        ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0; ctx.restore();
      }
    }
    for (const p of state.particles) { ctx.globalAlpha = Math.max(0, p.life / .65); ctx.fillStyle = p.color; ctx.fillRect(p.x - 2, p.y - 2, 3, 3); }
    ctx.globalAlpha = 1;
    for (const effect of state.effects) {
      // The effect union is tagged: the beam carries its own geometry instead of a radius.
      if (effect.beam) {
        ctx.globalAlpha = Math.max(0, effect.life / .12);
        drawArcCorridor(effect.x, effect.y, effect.angle, effect.length, effect.halfWidth || ARC_HALF_WIDTH, 1);
        ctx.strokeStyle = '#b9fff9'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(effect.x, effect.y);
        ctx.lineTo(effect.x + Math.cos(effect.angle) * effect.length, effect.y + Math.sin(effect.angle) * effect.length); ctx.stroke();
        continue;
      }
      ctx.globalAlpha = Math.min(1, effect.life * 2);
      if (effect.xp) { ctx.fillStyle = '#ffcb78'; ctx.font = 'bold 11px system-ui'; ctx.fillText('+' + effect.xp + ' XP', effect.x, effect.y - (1 - effect.life / .8) * 28); }
      else { ctx.strokeStyle = effect.cluster ? '#ff9a4d' : effect.mine ? '#ffcb78' : effect.cryo ? '#a6d4ff' : effect.belt ? '#b59dff' : effect.well ? '#c3a9ff' : effect.meltdown ? '#a9e08a' : effect.medic ? '#7ee0c8' : '#65e5dd'; ctx.lineWidth = 2; if (effect.meltdown || effect.medic) ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(effect.x, effect.y, effect.radius * (1 - effect.life / .4), 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
    }
    ctx.globalAlpha = 1; ctx.lineWidth = 1;
    roundedRect(32, 622, 416, 46, 6, '#132c39');
    // Dashed line marks the lip a hull crosses when it leaks through the outpost.
    ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(32, BASE_LINE); ctx.lineTo(448, BASE_LINE); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = state.health <= 30 ? '#ff687e90' : '#65e5dd90'; ctx.fillRect(38, 622, 404, 3);
    for (let x = 44; x < 437; x += 24) roundedRect(x, 634, 16, 9, 2, '#65e5dd22');
    ctx.fillStyle = '#9eb9c6'; ctx.font = '8px system-ui'; ctx.fillText('S K Y H O L D   /   L A S T   O U T P O S T', 240, 659);
    // Low integrity adds hatch marks on the outpost bar so the warning is not colour alone.
    if (state.health <= 30) {
      ctx.strokeStyle = '#fff6d8'; ctx.lineWidth = 1.5;
      for (let x = 46; x < 430; x += 18) { ctx.beginPath(); ctx.moveTo(x, 622); ctx.lineTo(x + 8, 628); ctx.stroke(); }
    }
    ctx.restore();
  }

  function togglePause() {
    if (state.phase !== 'combat') return;
    // A key still held on resume keeps steering. A pause can be a long break, so it lets go
    // of a drag and Hold to fire.
    paused = !paused; pointer = null;
    manualHold = false;
    if (paused) {
      overlay('TAKE A BREATHER', 'Holding<br>position.', 'The field is frozen. Read the telegraphs, then resume when you are ready.', 'Resume game', sortieNote() + ' · P OR ESC TO RESUME');
      setOverlayMode('paused-field');
      if ($('overlay-restart')) $('overlay-restart').hidden = false;
    } else {
      $('overlay').hidden = true;
      setOverlayMode('');
      if ($('overlay-restart')) $('overlay-restart').hidden = true;
      canvas.focus({ preventScroll: true });
    }
    updateUI();
  }
  // ---- Audio ------------------------------------------------------------------------------
  // One graph, built lazily on the first user gesture: effect voices -> masterGain.
  // Muting ramps the master to zero instead of tearing the graph down, so toggling during
  // a run never re-creates an oscillator graph.
  const audio = { ctx: null, master: null, noise: null };
  const sfxClock = { shot: -1e9, kill: -1e9, hit: -1e9, ui: -1e9, shatter: -1e9, mine: -1e9, blast: -1e9, zero: -1e9, heal: -1e9, dash: -1e9 };
  // Effects stay silent until a gesture creates the context; the sandbox has no AudioContext,
  // so every entry point below is a no-op there.
  function ensureAudio() {
    if (audio.ctx) return true;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return false;
    try {
      const ctx = new Audio();
      const master = ctx.createGain();
      master.gain.value = 0; master.connect(ctx.destination);
      audio.ctx = ctx; audio.master = master;
      applyAudioGain();
      return true;
    } catch { return false; }
  }
  // Master is mute × volume. The ramp keeps a toggle mid-run from clicking.
  function applyAudioGain() {
    if (!audio.ctx) return;
    audio.master.gain.setTargetAtTime(soundEnabled ? volume : 0, audio.ctx.currentTime, .02);
  }
  // Effects share one destination and one per-key rate limit. `key` is required so a mass
  // kill cannot stack a wall of voices.
  function admit(key) {
    if (!audio.ctx) return false;
    const now = audio.ctx.currentTime, gap = SFX_GAP[key] ?? .05;
    if (now - sfxClock[key] < gap) return false;
    sfxClock[key] = now;
    return true;
  }
  function sfx(key, frequency, duration, type = 'sine', gain = .03) {
    if (!admit(key)) return;
    tone(frequency, duration, type, gain);
  }
  function tone(frequency, duration, type = 'sine', gain = .03, delay = 0) {
    if (!soundEnabled || !audio.ctx || audio.ctx.state !== 'running') return;
    const ctx = audio.ctx, oscillator = ctx.createOscillator(), envelope = ctx.createGain(), now = ctx.currentTime + delay;
    const peak = Math.min(1, gain * SFX_LEVEL);
    oscillator.type = type; oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, frequency / 2), now + duration);
    // Set the live value as well as the scheduled one. A setValueAtTime exactly at
    // currentTime can be dropped, which left every effect decaying from full scale
    // and made level changes inaudible.
    envelope.gain.value = peak;
    envelope.gain.setValueAtTime(peak, now);
    envelope.gain.exponentialRampToValueAtTime(.001, now + duration);
    oscillator.connect(envelope); envelope.connect(audio.master);
    oscillator.start(now); oscillator.stop(now + duration);
  }
  // One cached crackle buffer. A private mixer fills it so the run's random sequence
  // is never advanced by a blast.
  function noiseBuffer() {
    if (audio.noise) return audio.noise;
    const ctx = audio.ctx;
    const length = Math.max(1, Math.floor(ctx.sampleRate * .2));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let n = 0x9e3779b9;
    for (let i = 0; i < length; i++) {
      n = Math.imul(n ^ (n >>> 15), 0x85ebca6b);
      n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
      data[i] = ((n >>> 0) / 4294967296) * 2 - 1;
    }
    audio.noise = buffer;
    return buffer;
  }
  function noiseBurst(duration, gain, cutoff) {
    if (!soundEnabled || !audio.ctx || audio.ctx.state !== 'running') return;
    const ctx = audio.ctx, now = ctx.currentTime, source = ctx.createBufferSource();
    source.buffer = noiseBuffer();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.setValueAtTime(cutoff, now);
    const envelope = ctx.createGain(), peak = Math.min(1, gain * SFX_LEVEL);
    envelope.gain.value = peak;
    envelope.gain.setValueAtTime(peak, now);
    envelope.gain.exponentialRampToValueAtTime(.001, now + duration);
    source.connect(filter); filter.connect(envelope); envelope.connect(audio.master);
    source.start(now); source.stop(now + duration);
  }
  // Audio must be created inside a user gesture, and must be resumed if the tab was hidden.
  function unlockAudio() {
    if (!ensureAudio()) return;
    if (audio.ctx.state !== 'running') audio.ctx.resume().catch(() => {});
  }
  // The markup and the JS disagree until this runs, so it runs on boot and on every change.
  // `Sound` is the mute for effects. The slider is their volume.
  function renderAudioUI() {
    const soundButton = $('sound'), slider = $('volume');
    if (soundButton) {
      const label = soundEnabled ? 'Sound on' : 'Sound off';
      const word = typeof soundButton.querySelector === 'function' ? soundButton.querySelector('.audio-word') : null;
      if (word) word.textContent = label;
      else soundButton.textContent = label;
      soundButton.setAttribute('aria-pressed', String(soundEnabled));
    }
    if (slider) slider.value = String(Math.round(volume * 100));
  }
  const bindAudioToggles = () => {
    if ($('volume')) {
      $('volume').addEventListener('input', event => {
        volume = clamp(Number(event.target.value) / 100 || 0, 0, 1); applyAudioGain(); saveSettings();
      });
    }
    if ($('sound')) $('sound').addEventListener('click', () => {
      unlockAudio(); soundEnabled = !soundEnabled; applyAudioGain(); saveSettings(); renderAudioUI(); sfx('ui', 500, .08);
    });
  };
  bindAudioToggles(); renderAudioUI();
  if ($('motion')) $('motion').addEventListener('click', () => {
    motionOverride = !motionOn();
    if (!motionOn()) { state.hitStop = 0; state.shake = 0; }
    saveSettings(); renderMotionUI();
  });
  renderMotionUI();
  function renderAutoFireUI() {
    const on = !!$('auto-fire').checked;
    const toggle = $('auto-fire-toggle');
    if (!toggle) return;
    toggle.setAttribute('aria-pressed', String(on));
    toggle.textContent = on ? 'Auto-fire on' : 'Auto-fire off';
    toggle.disabled = state.phase === 'upgrade';
    const fire = $('manual-fire');
    if (fire) {
      const show = !on && (state.phase === 'combat' || state.phase === 'upgrade');
      fire.hidden = !show;
      // A disabled button can miss the release, so it stays enabled behind the level-up sheet.
      fire.disabled = !show || paused;
      fire.setAttribute('aria-pressed', String(manualHold));
    }
  }
  function renderDashUI() {
    const button = $('dash');
    if (!button) return;
    const cooldown = state.dash.cooldown;
    button.disabled = state.phase !== 'combat' || paused;
    // Recharging keeps the button enabled, so keyboard focus is not dropped mid-fight.
    button.setAttribute('aria-disabled', String(cooldown > 0));
    button.textContent = cooldown > 0 ? 'Dash · ' + Math.ceil(cooldown) + 's' : 'Dash ready';
  }
  function setManualHold(on) {
    // A press during the level-up sheet must not drop a hold that is still down.
    // Only a release, pause, or auto-fire change ends it.
    if (on) {
      if (!$('auto-fire').checked && state.phase === 'combat' && !paused) manualHold = true;
    } else manualHold = false;
    renderAutoFireUI();
  }
  function setAutoFire(on) {
    autoFire = !!on;
    if (autoFire) manualHold = false;
    $('auto-fire').checked = autoFire;
    saveSettings();
    renderAutoFireUI();
    if (state.phase === 'combat' && canvas.focus) canvas.focus({ preventScroll: true });
  }
  function tickRestartConfirm(dt) {
    if (replayArmed) {
      replayConfirm = Math.max(0, replayConfirm - dt);
      if (replayConfirm <= 0) {
        replayArmed = null;
        renderHistory();
      }
    }
    if (!restartArmed) return;
    restartConfirm = Math.max(0, restartConfirm - dt);
    if (restartConfirm > 0) return;
    restartArmed = false;
    renderRestartUI();
  }
  function renderRestartUI() {
    const label = restartArmed ? 'Confirm restart' : 'Restart run ↻';
    for (const id of ['restart', 'restart-battle', 'overlay-restart', 'upgrade-restart']) {
      if ($(id)) $(id).textContent = label;
    }
  }
  function requestRestart() {
    const live = state.phase === 'combat' || state.phase === 'upgrade';
    if (live && !restartArmed) {
      restartArmed = true;
      restartConfirm = RESTART_CONFIRM;
      renderRestartUI();
      uiNote('Tap restart again to abandon this sortie.');
      return false;
    }
    reset();
    return true;
  }
  $('auto-fire').addEventListener('change', () => { autoFire = $('auto-fire').checked; saveSettings(); renderAutoFireUI(); });
  if ($('auto-fire-toggle')) $('auto-fire-toggle').addEventListener('click', () => setAutoFire(!$('auto-fire').checked));
  if ($('manual-fire')) {
    const fire = $('manual-fire');
    fire.addEventListener('pointerdown', event => {
      event.preventDefault();
      if (typeof fire.setPointerCapture === 'function' && event.pointerId != null) fire.setPointerCapture(event.pointerId);
      setManualHold(true);
    });
    // A release behind the level-up sheet leaves focus on the cards.
    const releaseFire = () => { setManualHold(false); if (state.phase === 'combat' && canvas.focus) canvas.focus({ preventScroll: true }); };
    fire.addEventListener('pointerup', event => { event.preventDefault(); releaseFire(); });
    fire.addEventListener('pointercancel', releaseFire);
  }
  if ($('dash')) {
    const button = $('dash');
    // The press dashes, not the click: a second finger beside a drag never produces a click.
    button.addEventListener('pointerdown', event => { event.preventDefault(); startDash(); });
    button.addEventListener('pointerup', event => { event.preventDefault(); if (state.phase === 'combat' && canvas.focus) canvas.focus({ preventScroll: true }); });
    // A click with no pointer detail came from the keyboard or assistive tech.
    button.addEventListener('click', event => { if (!event.detail) startDash(); });
  }
  $('overlay-action').addEventListener('click', () => {
    if (paused) togglePause();
    else if (state.phase === 'lost') reset();
    else beginRun();
  });
  if ($('overlay-replay')) $('overlay-replay').addEventListener('click', replayLast);
  if ($('upgrade-reroll')) onPress($('upgrade-reroll'), rerollChoices);
  if ($('daily-run')) $('daily-run').addEventListener('click', armDaily);
  if ($('seed-input')) $('seed-input').addEventListener('input', () => {
    pendingSeed = null; pendingMode = 'free'; lockPendingSeed(); renderSeedPanel(); renderHangar();
  });
  if ($('copy-seed')) $('copy-seed').addEventListener('click', copyCurrentSeed);
  $('share-fallback').addEventListener('focus', event => event.target.select());
  $('pause').addEventListener('click', togglePause);
  $('restart').addEventListener('click', requestRestart);
  if ($('restart-battle')) $('restart-battle').addEventListener('click', requestRestart);
  if ($('overlay-restart')) $('overlay-restart').addEventListener('click', requestRestart);
  if ($('upgrade-restart')) $('upgrade-restart').addEventListener('click', requestRestart);
  const moveKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
  const gameKeys = [...moveKeys, 'Space', 'KeyP', 'Escape'];
  function onGameKeyDown(event) {
    if (event.code === 'KeyC' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey
      && !typingInField(event.target) && seedToCopy()) {
      event.preventDefault();
      copyCurrentSeed();
      return;
    }
    if (state.phase === 'upgrade') {
      const index = upgradeSlotFromCode(event.code);
      if (index >= 0) { event.preventDefault(); if (!event.repeat) chooseUpgrade(state.choices[index]); }
      if (event.code === 'KeyR' && !event.repeat) { event.preventDefault(); rerollChoices(); }
      if (event.code === 'Tab') {
        const cards = Array.from($('upgrade-choices').children), current = cards.indexOf(document.activeElement);
        event.preventDefault(); cards[(current + (event.shiftKey ? -1 : 1) + cards.length) % cards.length]?.focus();
      }
      // A fresh Space presses the focused card. A repeat is still the fire hold from combat,
      // so it must not take a card the player has not read.
      const pressesCard = event.code === 'Space' && !event.repeat && event.target.closest('.upgrade-card');
      if (gameKeys.includes(event.code) && !pressesCard) event.preventDefault();
      // A direction pressed on the sheet steers as soon as combat resumes.
      if (moveKeys.includes(event.code)) keys.add(event.code);
      return;
    }
    if (state.phase === 'ready') {
      if (typingInField(event.target)) return;
      // The picker isn't modal. Native Tab also reaches the seed, replay and hangar controls.
      const slot = weaponSlotFromCode(event.code);
      if (slot < 0) return;
      event.preventDefault();
      if (!event.repeat) chooseWeapon(WEAPON_IDS[slot]);
      return;
    }
    const dashKey = DASH_KEYS.includes(event.code) && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (!(dashKey || gameKeys.includes(event.code)) || state.phase !== 'combat') return;
    // Footer buttons and the volume slider keep combat movement live. A text field still owns typing.
    if (typingText(event.target)) return;
    event.preventDefault();
    if (dashKey) { if (!event.repeat) startDash(); return; }
    if (event.code === 'KeyP' || event.code === 'Escape') { if (!event.repeat) togglePause(); }
    else keys.add(event.code);
  }
  window.addEventListener('keydown', onGameKeyDown);
  window.addEventListener('keyup', event => keys.delete(event.code));
  // Losing focus must not pause the run. Only held inputs are released so the defender
  // does not keep drifting on a key that was never lifted. The simulation keeps running:
  // browsers already throttle requestAnimationFrame in a hidden tab, and the frame loop
  // clamps dt, so time away costs you without silently freezing the fight.
  const dropDrag = () => { pointer = null; if (state.phase === 'upgrade') renderUpgradeHint(); };
  const releaseInputs = () => { keys.clear(); dropDrag(); manualHold = false; renderAutoFireUI(); };
  window.addEventListener('blur', releaseInputs);
  // Hiding the tab releases held inputs. Coming back resumes the audio context so effects
  // can play again after the browser suspended it.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseInputs();
    else if (audio.ctx && audio.ctx.state === 'suspended') audio.ctx.resume().catch(() => {});
  });
  function canvasPoint(event) { const rect = canvas.getBoundingClientRect(); return { x: (event.clientX - rect.left) / rect.width * W, y: (event.clientY - rect.top) / rect.height * H }; }
  // Audio can only be created inside a gesture, so the first interaction anywhere on the page
  // opens the graph. Both handlers are idempotent once the context exists.
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio);
  canvas.addEventListener('pointerdown', event => {
    if (paused || state.phase !== 'combat' || pointer) return;
    event.preventDefault(); canvas.focus({ preventScroll: true }); pointer = { ...canvasPoint(event), id: event.pointerId, touch: event.pointerType === 'touch' }; canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => { if (pointer && pointer.id === event.pointerId) Object.assign(pointer, canvasPoint(event)); });
  const release = event => { if (pointer && pointer.id === event.pointerId) dropDrag(); };
  canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release); canvas.addEventListener('lostpointercapture', release);
  // Back the canvas with physical pixels so vector art stays crisp on high-DPI screens.
  // Drawing code keeps using the fixed 480x680 logical coordinate system, so the backing
  // size is derived from the element's real CSS size and scaled back down via setTransform.
  function resizeCanvas() {
    const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
    const cssWidth = (rect && rect.width) || W;
    const ratio = Math.min(3, (cssWidth / W) * (window.devicePixelRatio || 1));
    canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio);
    if (typeof ctx.setTransform === 'function') ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  let dailyMinute = -1;
  function refreshDailyClock() {
    if (state.mode !== 'daily' && pendingMode !== 'daily') return;
    const minute = Math.floor(Date.now() / 60000);
    if (minute === dailyMinute) return;
    dailyMinute = minute;
    if (pendingMode === 'daily') renderSeedPanel();
    else {
      renderRunHud();
      if (state.day !== todayStamp()) writeShareUrl();
    }
    $('daily-best').textContent = dailyBest().toLocaleString();
  }
  function frame(now) {
    refreshDailyClock();
    const dt = Math.min(.033, Math.max(0, (now - (last || now)) / 1000)); last = now;
    tickRestartConfirm(dt);
    if (!paused && state.phase !== 'upgrade') elapsed += dt;
    const feel = motionOn();
    if (feel && state.hitStop > 0 && state.phase === 'combat' && !paused) {
      state.hitStop = Math.max(0, state.hitStop - dt);
    } else {
      if (!feel) state.hitStop = 0;
      update(dt);
    }
    if (feel) state.shake = Math.max(0, (state.shake || 0) - dt * 22);
    else state.shake = 0;
    draw(); requestAnimationFrame(frame);
  }
  function renderMotionUI() {
    const button = $('motion');
    if (!button) return;
    const on = motionOn();
    button.setAttribute('aria-pressed', String(on));
    button.textContent = on ? 'Motion on' : 'Motion off';
  }
  resizeCanvas(); window.addEventListener('resize', resizeCanvas);
  reset(); requestAnimationFrame(frame);
})();
