// Run with: node --test game/game.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// A recording WebAudio stub. Every created voice is logged at start(), which is how the tests
// count what the mixer actually played without a real audio device.
function makeAudioClass(log) {
  return function FakeAudioContext() {
    const ctx = {
      state: 'running', currentTime: 0, sampleRate: 8000,
      destination: { connect() {} },
      resume() { ctx.state = 'running'; return Promise.resolve(); },
      createGain() {
        const node = { gain: {
          value: 1,
          setValueAtTime(value) { node.gain.value = value; },
          setTargetAtTime(value) { node.gain.value = value; },
          linearRampToValueAtTime(value) { node.gain.value = value; },
          exponentialRampToValueAtTime(value) { node.gain.value = value; }
        }, connect() {} };
        return node;
      },
      createOscillator() {
        const node = {
          type: 'sine',
          frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
          start(at) { log.push({ kind: 'osc', type: node.type, layer: node.layer, at: at ?? ctx.currentTime }); },
          stop() {}
        };
        return node;
      },
      createBuffer(channels, length) { return { length, getChannelData: () => new Float32Array(length) }; },
      createBufferSource() {
        const node = { buffer: null, connect() {}, start(at) { log.push({ kind: 'noise', layer: node.layer, at: at ?? ctx.currentTime }); }, stop() {} };
        return node;
      },
      createBiquadFilter() {
        const frequency = {
          value: 0,
          setValueAtTime(value) { frequency.value = value; },
          setTargetAtTime(value) { frequency.value = value; },
          linearRampToValueAtTime(value) { frequency.value = value; },
          exponentialRampToValueAtTime(value) { frequency.value = value; }
        };
        const Q = { value: 1, setValueAtTime(value) { Q.value = value; }, setTargetAtTime(value) { Q.value = value; } };
        return { type: 'lowpass', frequency, Q, connect() {} };
      },
      createDelay() { return { delayTime: { value: 0 }, connect() {} }; }
    };
    return ctx;
  };
}

function createGame(initialSeed = 19, options = {}) {
  const elements = new Map();
  // A draw-capable 2D context stub: every method is a no-op and every property is
  // assignable, so draw() can be exercised in tests without a browser.
  function makeContext() {
    const calls = [];
    return new Proxy({ calls }, {
      get(target, key) {
        if (key in target) return target[key];
        if (key === 'canvas') return { width: 480, height: 680 };
        return (...args) => {
          calls.push({ key, args });
          if (key === 'createLinearGradient') return { addColorStop() {} };
          if (key === 'measureText') return { width: String(args[0] ?? '').length * 6 };
          return undefined;
        };
      },
      set(target, key, value) { target[key] = value; return true; }
    });
  }
  function makeElement() {
    const context = makeContext();
    const classes = new Set();
    return { checked: false, hidden: false, disabled: false, style: {}, dataset: {}, attrs: {}, listeners: {}, children: [],
      classList: {
        add(...names) { names.forEach(name => classes.add(name)); },
        remove(...names) { names.forEach(name => classes.delete(name)); },
        toggle(name) { if (classes.has(name)) classes.delete(name); else classes.add(name); },
        contains(name) { return classes.has(name); }
      },
      addEventListener(name, handler) { this.listeners[name] = handler; },
      setAttribute(name, value) { this.attrs[name] = String(value); },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
      focus() {},
      append(...nodes) { this.children.push(...nodes); }, replaceChildren(...nodes) { this.children = nodes; },
      getContext() { return context; },
      getBoundingClientRect() { return { width: 480, height: 680, left: 0, top: 0 }; } };
  }
  const element = id => { if (!elements.has(id)) elements.set(id, makeElement()); return elements.get(id); };
  let seed = initialSeed;
  const math = Object.create(Math);
  math.random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  // Audio is opt-in: without this option the sandbox has no AudioContext at all, which is the
  // state every pre-existing test runs in.
  const audioLog = [];
  const storage = new Map(Object.entries(options.storage || {}));
  const documentListeners = {};
  const documentStub = {
    hidden: false,
    getElementById: element, createElement: makeElement, body: makeElement(),
    addEventListener(name, handler) { documentListeners[name] = handler; }
  };
  const windowStub = { addEventListener() {}, devicePixelRatio: 1 };
  if (options.audio) windowStub.AudioContext = makeAudioClass(audioLog);
  const locationStub = { origin: options.origin ?? 'https://example.com', protocol: options.protocol || 'https:', search: options.search || '', pathname: '/game/' };
  const copied = [];
  const clipboard = options.clipboard ?? { async writeText(text) { copied.push(text); } };
  const historyStub = { replaceState(_state, _title, url) {
    if (options.historyBlocked) throw new Error('History unavailable');
    const text = String(url || '');
    const mark = text.indexOf('?');
    locationStub.search = mark >= 0 ? text.slice(mark) : '';
  } };
  const sandbox = { Math: math, Date: options.clock || Date, document: documentStub, window: windowStub,
    location: locationStub, history: historyStub, navigator: { clipboard },
    localStorage: { getItem: key => (storage.has(key) ? storage.get(key) : null), setItem: (key, value) => storage.set(key, String(value)) },
    setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame() {} };
  // Handed to the injected harness through the sandbox, because that code runs inside the VM
  // context and cannot see this function's locals.
  sandbox.__documentListeners = documentListeners;
  sandbox.__storage = storage;
  vm.createContext(sandbox);
  const source = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8'), anchor = 'reset(); requestAnimationFrame(frame);';
  assert.ok(source.includes(anchor), 'test instrumentation anchor exists');
  vm.runInContext(source.replace(anchor, `
    globalThis.game = { reset, beginRun, update, spawn, hit, damageBase, togglePause,
      aimTarget, firePilot, shotPattern, updateUI, gainXP, requestUpgrade, chooseUpgrade, nextLevelXP, upgrades,
      applyChill, applyRad, applyGravity, applyBulletHit, damageOverTime, chillSpeedFactor, cryoShatterGap, cryoBurstRadius, cryoSplashRadius, cryoBurstNow, resolveGravityCollisions, MELTDOWN_SPREAD, RAD_MAX_STACKS, GRAVITY_MAX,
      openWell, updateWells, wellPullRange, wellGrip, WELL_PULL_RADIUS, SINGULARITY_WELL_EVERY, SINGULARITY_WELL_LIFE, SINGULARITY_WELL_RADIUS, SINGULARITY_WELL_CORE, SINGULARITY_WELL_RANGE,
      openZero, updateZeros, soonestZeroNow, ZERO_RADIUS, ZERO_LIFE, ZERO_PULSE, ZERO_PULSE_STACKS, ZERO_BURST_STACKS, ZERO_CAP,
      weapons, WEAPON_IDS, evolutions, EVOLUTION_IDS, upgradeData, fieldSystems, chooseWeapon, activeWeaponId, weaponRank,
      moveSpeed, leakCost, killScore, contactCost, shotCost, strikeCost,
      startDash, DASH_SECONDS, DASH_RATE, DASH_GUARD, DASH_COOLDOWN, DASH_RING_RADIUS, PILOT_BOUNDS,
      getPointer: () => pointer,
      fireVolley, fireRounds, radDps, radRisk, radAimTarget, radStacks, radDpsPerStack, blasterTarget, weaponTarget, arcDamage, blasterDamage, hullScale, leadPoint, haulLead, collisionLead, aimLeadPoint, interceptTime,
      weaponAims, fanPoints, dropMine, detonateMine, mineDamage, mineRadius, mineRank, mineCap, mineFuse, fuseNow, armedBlastNow, oldestChargeNow,
      mineBlastRadius, mineAt, updateMines, MINE_RANKS, MINE_ARM, MINE_CAP, MINE_CAP_MAXED, MINE_ROLL_CAP,
      CLUSTER_SUBS, CLUSTER_RADIUS_FRACTION, CLUSTER_ARM, clusterScatter,
      syncWeapons, pickChoices, draw, spawnType, spawnDelay, spawnOne, threatFor, motionOn, flushShards,
      medicHeal, medicCatchNow, medicHealRate, medicCanRestore, MEDIC_HEAL_RANGE, MEDIC_THREAT, MEDIC_HEAL_INTERVAL, MEDIC_WINDUP,
      HOWITZER_WINDUP, HOWITZER_THREAT, HOWITZER_SHOT_DAMAGE,
      mortarReach, mortarLocking, comingIntegrityTarget, comingIntegrityIn, MORTAR_THREAT, MORTAR_WINDUP, MORTAR_LOCK, MORTAR_RADIUS, MORTAR_DAMAGE,
      setMotion: value => { motionOverride = value; },
      orbitRockCount, orbitRadius, orbitRockPositions, orbitDamage,
      orbitHitInterval, orbitSplashRadius, orbitSplashNow, orbitSplashDamage, orbitRockSpecs, orbitLanes,
      ensureAudio, applyAudioGain, unlockAudio, sfx, tone, renderAudioUI, saveSettings,
      audio, getVolume: () => volume, setVolume: value => { volume = value; },
      getSound: () => soundEnabled, setSound: value => { soundEnabled = value; },
      AUDIO_DEFAULTS, SFX_GAP,
      setHidden: value => { document.hidden = value; }, documentListeners: __documentListeners, storage: __storage,
      getState: () => state, move: (x, y) => { pointer = { x, y }; }, keys, isPaused: () => paused, releaseInputs,
      formatSeed, parseSeed, dailySeed, todayStamp, armDaily, refreshDailyClock, replayLast, replayEntry, weaponRecord,
      buyDoctrine, rankDoctrine, toggleDoctrine, rerollChoices, doctrines, hangarRank, doctrineRank, salvageFor, repairAmount, sealedLeakCost,
      onGameKeyDown, copyCurrentSeed, seedToCopy, weaponSlotFromCode, upgradeSlotFromCode,
      threatEta, requestRestart, setAutoFire, setManualHold, siegeHint, tickRestartConfirm, leakingSoon, leakSpeed, enteringSoon, breachingNow, divingNow, splittingSoon, shedNow, escortedNow, escortHullNow, wardenNow, lateSiegeNow, eliteNow, guardedNow, contactCloseNow, chargedNow, chargeFading, chargeCappedNow, pullingNow, gravityPullRange, gravitySplashRadius, gravityBurstNow, volatileSplashRadius, volatileBurstNow, chilledNow, meltdownVentNow, radCappedNow, arcCorridorNow, mineDropNow, nextMineDrops, mineRest, carrierSpreads, ARC_HALF_WIDTH, hostilesLabel, MAX_ALIVE, FEED_LIMIT, currentPassiveHint, renderLoadout,
      renderUpgradeChoices, nextRankHint,
      getHistory: () => sorties, getRecords: () => records, getLastRun: () => lastRun, getHangar: () => hangar };
    reset();
  `), sandbox);
  return { ...sandbox.game, element, audioLog, location: locationStub, copied,
    arcs: () => element('field').getContext().calls.filter(call => call.key === 'arc').map(call => call.args),
    lineEnds: () => element('field').getContext().calls.filter(call => call.key === 'lineTo').map(call => call.args) };
}
function visibleEnemy(game, type, x, y) {
  game.spawn(type);
  const enemy = game.getState().enemies.at(-1);
  enemy.x = enemy.originX = x; enemy.y = y;
  return enemy;
}

test('kills grant XP once and offer three distinct upgrades while combat freezes', () => {
  const game = createGame(); game.beginRun();
  const enemy = visibleEnemy(game, 'drone', 200, 250);
  game.hit(enemy, 1000); game.hit(enemy, 1000);
  assert.equal(game.getState().xp, 5); assert.equal(game.getState().kills, 1);
  game.gainXP(13); assert.equal(game.requestUpgrade(), true);
  const state = game.getState();
  assert.equal(state.level, 2); assert.equal(state.xp, 0); assert.equal(new Set(state.choices).size, 3);
  assert.equal(game.element('upgrade-modal').hidden, false);
  const before = JSON.stringify(state);
  for (let i = 0; i < 120; i++) game.update(1 / 60);
  assert.equal(JSON.stringify(state), before);
  const choice = state.choices[0]; game.chooseUpgrade(choice);
  assert.equal(state.phase, 'combat'); assert.equal(state.build[choice], 1);
  assert.equal(game.element('upgrade-modal').hidden, true);
});

test('overflow XP requires separate choices and ignores upgrades not offered', () => {
  const game = createGame(); game.beginRun(); game.gainXP(48); game.requestUpgrade();
  const state = game.getState(), invalid = Object.keys(game.upgrades).find(id => !state.choices.includes(id));
  game.chooseUpgrade(invalid); assert.equal(state.phase, 'upgrade'); assert.equal(state.build[invalid], undefined);
  game.chooseUpgrade(state.choices[0]); assert.equal(state.level, 3); assert.equal(state.phase, 'upgrade');
  game.chooseUpgrade(state.choices[0]); assert.equal(state.xp, 0); assert.equal(state.phase, 'combat');
  // The starting weapon already occupies rank 1, plus the two chosen ranks.
  assert.equal(Object.values(state.build).reduce((sum, count) => sum + count, 0), 3);
});

test('a hurt sheet still offers the next weapon rank', () => {
  const game = createGame(); game.chooseWeapon('blaster');
  const state = game.getState();
  state.build.blaster = 2;
  state.health = 70;
  for (let i = 0; i < 40; i++) {
    const choices = game.pickChoices();
    assert.ok(choices.includes('blaster'), 'repair and passives must not crowd out the next weapon rank');
    assert.equal(choices.length, 3);
    assert.equal(new Set(choices).size, 3);
  }
});

test('capped and exclusive upgrades are excluded from choices', () => {
  const game = createGame(); game.beginRun();
  const state = game.getState();
  // Max the weapon rank and the piercing passive: both are capped, and Volatile rounds is
  // blocked by the pierce/blast exclusion, so none of the three may reappear.
  state.build.blaster = game.weapons.blaster.max;
  state.build.pierce = game.upgrades.pierce.max;
  for (let i = 0; i < 40; i++) {
    const choices = game.pickChoices();
    assert.ok(!choices.includes('blaster'), 'a maxed weapon is never offered');
    assert.ok(!choices.includes('pierce'), 'a capped passive is never offered');
    assert.ok(!choices.includes('blast'), 'the exclusive passive stays blocked');
    assert.deepEqual([...choices].sort(), ['arc', 'overdrive']);
  }
  // Full health hides repair; a hurt base brings it back.
  assert.ok(Array.from({ length: 40 }, () => game.pickChoices()).every(choices => !choices.includes('repair')));
  state.health = 40;
  assert.ok(Array.from({ length: 40 }, () => game.pickChoices()).some(choices => choices.includes('repair')));
});

test('all six weapons can refit the wrong rounds at max rank and evolve on the next pick', () => {
  const game = createGame();
  for (const [evoId, evo] of Object.entries(game.evolutions)) {
    game.reset();
    game.chooseWeapon(evo.from);
    const state = game.getState();
    const other = evo.requires === 'blast' ? 'pierce' : 'blast';
    game.gainXP(18); game.requestUpgrade();
    const cards = game.element('upgrade-choices').children;
    const description = id => cards.find(card => card.dataset.upgrade === id).children[3].textContent;
    assert.ok(description(evo.requires).includes('Pairs with ' + evo.name));
    assert.ok(description(other).includes('rank-5 refit for ' + evo.name));
    game.chooseUpgrade(other);
    assert.match(game.element('loadout').children[1].textContent, /At rank 5, refit/);
    assert.ok(!game.pickChoices().includes('refit'));
    assert.ok(!game.pickChoices().includes('overdrive'));

    state.build[other] = 2;
    state.build[evo.from] = 5;
    state.health = 70; // Four eligible cards must not crowd out refit or evolution.
    game.gainXP(game.nextLevelXP(state.level)); game.requestUpgrade();
    assert.ok(state.choices.includes('refit'));
    assert.ok(!state.choices.includes(evoId));
    assert.match(game.element('upgrade-description').textContent, /Refit /);
    const refit = game.element('upgrade-choices').children.find(card => card.dataset.upgrade === 'refit');
    assert.ok(refit.children[3].textContent.includes('rank 2 ' + game.upgrades[evo.requires].name));
    refit.listeners.click();
    assert.equal(state.build[other], undefined);
    assert.equal(state.build[evo.requires], 2);
    assert.equal(state.build.refit, undefined);
    assert.equal(game.activeWeaponId(), evo.from);
    assert.ok(game.element('status').textContent.includes(evo.name + ' is ready'));
    game.gainXP(game.nextLevelXP(state.level)); game.requestUpgrade();
    assert.ok(state.choices.includes(evoId));
    assert.ok(!state.choices.includes('refit'));
    game.chooseUpgrade(evoId);
    assert.equal(game.activeWeaponId(), evoId);
    assert.equal(state.build[evo.requires], 2);
    assert.equal(game.element('build-count').textContent, '3 UPGRADES');
  }
});

test('a healthy capped build offers Overdrive, not empty repairs or redundant beam pierce', () => {
  const game = createGame(); game.chooseWeapon('blaster');
  const state = game.getState();
  state.build = { arc: 1, pierce: 1 };
  game.syncWeapons();
  game.gainXP(48); game.requestUpgrade();
  assert.equal(state.choices.includes('overdrive'), true);
  assert.equal(state.choices.includes('repair'), false);
  assert.equal(state.choices.includes('pierce'), false);
  assert.equal(state.choices.length, 3);
  assert.ok(state.choices.every(id => id === 'overdrive' || game.fieldSystems[id]));
  assert.equal(game.element('upgrade-hint').textContent, 'CHOOSE WITH 1 / 2 / 3 OR THE NUMPAD OR TAP A CARD');
  const overdriveKey = 'Digit' + (state.choices.indexOf('overdrive') + 1);
  game.onGameKeyDown({ code: overdriveKey, preventDefault() {} });
  assert.equal(state.phase, 'upgrade');
  game.update(.5);
  assert.equal(state.overdrive, 12);
  game.chooseUpgrade('overdrive');
  assert.equal(state.overdrive, 24);
  assert.equal(state.build.overdrive, undefined);
  assert.equal(game.element('rate-stat').textContent, '7.5 Hz');
  assert.match(game.element('run-overdrive').textContent, /×1\.5 · 24s/);
  game.togglePause(); game.update(.5);
  assert.equal(state.overdrive, 24);
  game.togglePause();
  game.damageBase(5);
  const hurt = game.pickChoices();
  assert.equal(hurt.includes('overdrive'), true);
  assert.equal(hurt.includes('repair'), true);
  assert.equal(hurt.length, 3);
  game.reset();
  assert.equal(game.getState().overdrive, 0);
  assert.equal(game.element('run-overdrive').hidden, true);
});

test('Overdrive advances weapon clocks only, including a partial final frame', () => {
  const game = createGame(); game.chooseWeapon('blaster');
  const state = game.getState(), weapon = state.weapons[0];
  state.build.blaster = 5;
  game.gainXP(18); game.requestUpgrade(); game.chooseUpgrade('overdrive');
  game.firePilot(visibleEnemy(game, 'tank', 240, 120));
  assert.equal(weapon.pendingBursts.length, 2);
  game.update(.15);
  assert.equal(weapon.pendingBursts.length, 1);
  assert.ok(Math.abs(weapon.cooldown - .775) < 1e-9);
  assert.equal(state.runTime, .15);
  assert.ok(Math.abs(state.spawnClock - .45) < 1e-9);
  assert.equal(game.element('rate-stat').textContent, '1.5 Hz');
  state.overdrive = .01;
  game.update(.03);
  assert.ok(Math.abs(weapon.cooldown - .74) < 1e-9);
  assert.equal(game.element('rate-stat').textContent, '1 Hz');
  assert.equal(game.element('run-overdrive').hidden, true);
});

test('Overdrive speeds up belt spin, contact recovery and mine drops, not mine arming', () => {
  const belt = createGame(); belt.chooseWeapon('orbit');
  const state = belt.getState();
  state.build.orbit = 5;
  belt.gainXP(18); belt.requestUpgrade(); belt.chooseUpgrade('overdrive');
  const enemy = visibleEnemy(belt, 'tank', 240, 100);
  enemy.orbitClock = .25;
  belt.update(.1);
  assert.ok(Math.abs(state.weapons[0].phase - 4.7 * .15) < 1e-9);
  assert.ok(Math.abs(enemy.orbitClock - .1) < 1e-9);
  assert.equal(belt.element('rate-stat').textContent, '6 Hz');

  const mines = createGame(); mines.chooseWeapon('mines');
  const field = mines.getState();
  field.build.mines = 5;
  mines.gainXP(18); mines.requestUpgrade(); mines.chooseUpgrade('overdrive');
  mines.update(0); mines.update(.1);
  assert.equal(field.mines.length, 2);
  assert.ok(Math.abs(field.weapons[0].cooldown - .85) < 1e-9);
  assert.ok(Math.abs(field.mines[0].arm - (mines.MINE_ARM - .1)) < 1e-9);
});

test('auto aim chooses the nearest live visible enemy and retargets after death', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  const far = visibleEnemy(game, 'tank', 100, 120), near = visibleEnemy(game, 'tank', 340, 430);
  visibleEnemy(game, 'drone', 240, -10);
  assert.equal(game.aimTarget(), near);
  game.firePilot(near); const bullet = state.bullets[0];
  assert.ok(bullet.vx > 0); assert.ok(bullet.vy < 0);
  game.hit(near, 1000); assert.equal(game.aimTarget(), far);
  game.hit(far, 1000); assert.equal(game.aimTarget(), null);
});

test('combat movement stays live while a footer button holds focus', () => {
  const game = createGame(); game.beginRun();
  const state = game.getState();
  const startX = state.pilot.x;
  game.onGameKeyDown({ code: 'KeyD', preventDefault() {}, target: { closest: sel => sel.includes('button') ? {} : null } });
  game.update(1 / 60);
  assert.ok(state.pilot.x > startX, 'WASD still moves after a HUD button is focused');
  game.keys.delete('KeyD');
  game.element('auto-fire').checked = false;
  game.onGameKeyDown({ code: 'Space', preventDefault() {}, target: { closest: sel => sel.includes('button') ? {} : null } });
  visibleEnemy(game, 'tank', 300, 300);
  game.update(1 / 60);
  assert.ok(state.bullets.length > 0, 'Space still fires while a HUD button is focused');
  game.keys.delete('Space');
  const slider = game.element('volume'); slider.type = 'range';
  const afterFooter = state.pilot.x;
  game.onGameKeyDown({ code: 'KeyA', preventDefault() {}, target: { closest: sel => sel.includes('input') ? slider : null } });
  game.update(1 / 60);
  assert.ok(state.pilot.x < afterFooter, 'WASD still moves after the volume slider is focused');
});

test('queued later bursts are marked above the defender', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = true;
  state.build.blaster = 5;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 240, 160);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  game.weapons.blaster.fire(state.weapons[0], tank);
  assert.equal(state.weapons[0].pendingBursts.length, 2, 'rank 5 queues two later bursts');
  const drawn = game.arcs().length;
  game.draw();
  const marks = game.arcs().slice(drawn).filter(arc => Math.abs(arc[2] - 3) < .01 && Math.abs(arc[1] - (state.pilot.y - 32)) < 1);
  assert.equal(marks.length, 2, 'each queued burst is marked above the defender');
});

test('releasing hold to fire drops the rest of a multi-burst volley', () => {
  const game = createGame(); game.beginRun();
  const state = game.getState();
  state.build.blaster = game.weapons.blaster.max;
  game.element('auto-fire').checked = false;
  state.spawnClock = 1e9;
  state.enemies.length = 0;
  visibleEnemy(game, 'tank', 240, 200).speed = 0;
  game.keys.add('Space'); game.update(1 / 60);
  assert.equal(state.bullets.length, 3, 'the first burst still fires');
  assert.ok(state.weapons[0].pendingBursts.length > 0, 'later bursts are queued while held');
  game.keys.delete('Space'); game.update(1 / 60);
  assert.equal(state.weapons[0].pendingBursts.length, 0, 'release drops the queued bursts');
  const fired = state.bullets.length;
  for (let i = 0; i < 30; i++) game.update(1 / 60);
  assert.equal(state.bullets.length, fired, 'released fire does not dump the rest of the cycle');
});

test('manual fire uses auto aim and movement remains inside the battlefield', () => {
  const game = createGame(); game.beginRun(); game.element('auto-fire').checked = false;
  visibleEnemy(game, 'tank', 300, 300); game.move(-100, 1000);
  for (let i = 0; i < 150; i++) game.update(1 / 60);
  assert.equal(game.getState().pilot.x, 30); assert.equal(game.getState().pilot.y, 593);
  assert.equal(game.getState().bullets.length, 0);
  game.keys.add('Space'); game.update(1 / 60);
  assert.equal(game.getState().bullets.length, 1); assert.ok(game.getState().bullets[0].vx > 0);
});

test('a hull a live round will catch keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 240, 220);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  state.bullets.push({ x: tank.x + tank.radius + 2, y: tank.y, vx: 0, vy: -560, life: 2, damage: 10, splash: 0,
    pierce: 0, hitEnemies: new Set(), radius: 3, color: '#9cfff1', weaponId: 'blaster', enemy: false });
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 32)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside a live round keeps a catch ring');
});

test('a piercing round marks how many hulls it can still pass through', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const first = visibleEnemy(game, 'tank', 240, 240);
  first.speed = 0; first.hp = first.maxHp = 100000;
  state.bullets.push({ x: 80, y: 400, vx: 0, vy: -560, life: 2, damage: 10, splash: 0,
    pierce: 2, hitEnemies: new Set(), radius: 3, color: '#9cfff1', weaponId: 'blaster' });
  let drawn = game.arcs().length;
  game.draw();
  assert.equal(game.arcs().slice(drawn).filter(arc => Math.abs(arc[2] - 2) < .01).length, 2, 'rank 2 pierce shows two remaining passes');
  const second = visibleEnemy(game, 'tank', 80, 400);
  second.speed = 0; second.hp = second.maxHp = 100000;
  game.update(1 / 60);
  assert.equal(state.bullets[0].pierce, 1, 'one hit spends one pass');
  drawn = game.arcs().length;
  game.draw();
  assert.equal(game.arcs().slice(drawn).filter(arc => Math.abs(arc[2] - 2) < .01).length, 1, 'the round shows the pass it still has');
});

test('piercing hits each enemy once; explosions affect nearby enemies', () => {
  const game = createGame(); game.beginRun(); game.element('auto-fire').checked = false;
  const state = game.getState();
  const first = visibleEnemy(game, 'tank', 230, 250), second = visibleEnemy(game, 'tank', 245, 250);
  state.bullets.push({ x: 230, y: 250, vx: 0, vy: 0, life: 2, damage: 10, splash: 0,
    pierce: 1, hitEnemies: new Set(), radius: 3, color: '#9cfff1' });
  game.update(1 / 60);
  assert.equal(first.hp, first.maxHp - 10); assert.equal(second.hp, second.maxHp - 10);
  const hp = first.hp, y = first.y;
  game.update(1 / 60);
  assert.equal(first.hp, hp); assert.ok(first.y - y > 0);
  assert.equal(second.hp, second.maxHp - 10);
  state.bullets.push({ x: first.x, y: first.y, vx: 0, vy: 0, life: 2, damage: 15, splash: 40,
    pierce: 0, hitEnemies: new Set(), radius: 3, color: '#9cfff1' });
  game.update(1 / 60);
  assert.equal(first.hp, first.maxHp - 25); assert.equal(second.hp, second.maxHp - 25);
});

test('pause freezes combat and repair caps at full health', () => {
  const game = createGame(); game.beginRun(); game.togglePause();
  const before = JSON.stringify(game.getState()); game.update(1);
  assert.equal(JSON.stringify(game.getState()), before); game.togglePause();
  const state = game.getState(); game.damageBase(10);
  assert.equal(state.health, 90);
  game.gainXP(18); game.requestUpgrade(); state.choices = ['repair']; game.chooseUpgrade('repair');
  assert.equal(state.health, 100); assert.equal(state.build.repair, 1);
  assert.match(game.element('status').textContent, /restored 10 integrity/);
  assert.match(game.element('status').textContent, /Integrity 100%/);
});

test('losing focus does not pause the run', () => {
  // The simulation must keep running when the tab or window loses focus; only held inputs
  // are released. The handler is wired on window blur and document visibilitychange.
  const game = createGame(); game.beginRun(); const state = game.getState();
  assert.equal(state.phase, 'combat');
  game.releaseInputs();
  game.update(1);
  assert.equal(state.phase, 'combat', 'blur must not stop combat');
  assert.equal(game.isPaused(), false, 'blur must not set the pause flag');
  assert.ok(state.runTime > 0, 'the simulation keeps advancing after losing focus');
});

test('upgrade choices freeze spawning, threat, and combat', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  game.gainXP(18); game.requestUpgrade();
  const snapshot = () => JSON.stringify({ runTime: state.runTime, spawnClock: state.spawnClock, threat: state.threat, enemies: state.enemies.length });
  const before = snapshot(); game.update(10);
  assert.equal(snapshot(), before);
  game.chooseUpgrade(state.choices[0]);
  assert.equal(state.phase, 'combat'); game.update(1);
  assert.ok(state.runTime > 0);
});

test('clearing the field does not end the run or repair the base', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  state.enemies = []; state.spawnClock = 1e9; state.health = 70;
  game.update(1 / 60);
  assert.equal(state.phase, 'combat'); assert.equal(state.health, 70);
  assert.ok(state.runTime > 0); assert.equal('spawnQueue' in state, false); assert.equal('wave' in state, false);
});

test('leaks award no XP; defeat and restart clear the run and upgrade dialog', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  visibleEnemy(game, 'boss', 240, 624); game.update(1 / 60);
  assert.equal(state.phase, 'lost'); assert.equal(state.health, 0); assert.equal(state.xp, 0);
  game.reset(); game.beginRun(); game.gainXP(18); game.requestUpgrade(); game.reset();
  assert.equal(game.getState().phase, 'ready'); assert.equal(game.getState().level, 1);
  assert.equal(Object.keys(game.getState().build).length, 0); assert.equal(game.element('upgrade-modal').hidden, true);
});

test('defeat reports the lethal hull and actual losses through repairs and Second wind', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ owned: { secondWind: true }, equipped: { secondWind: true } })
  } });
  game.chooseWeapon('blaster');
  game.setAutoFire(false);
  const state = game.getState();
  const leak = type => { visibleEnemy(game, type, 100, 624); game.update(1 / 60); };
  leak('drone');
  state.choices = ['repair']; state.phase = 'upgrade';
  game.chooseUpgrade('repair');
  assert.equal(state.health, 100);
  leak('boss');
  assert.equal(state.health, 10);
  assert.equal(game.element('damage-report').hidden, true);
  leak('tank');
  assert.equal(state.phase, 'lost');
  assert.equal(game.element('damage-report').hidden, false);
  assert.equal(game.element('loss-leak').textContent, '117');
  assert.equal(game.element('loss-shot').textContent, '0');
  assert.match(game.element('overlay-text').textContent, /tank leaked for 10 integrity/);
  assert.ok(state.feed.includes(game.element('overlay-text').textContent));
  assert.equal(game.getHistory().length, 1);
  game.element('overlay-replay').listeners.click();
  assert.equal(game.getState().losses.leak, 0);
  assert.equal(game.element('damage-report').hidden, true);
});

test('automatic and manual firing stay at one cycle per second', () => {
  for (const manual of [false, true]) {
    const game = createGame(); game.beginRun(); const state = game.getState();
    const enemy = visibleEnemy(game, 'tank', 240, 100); enemy.hp = enemy.maxHp = 100000; enemy.speed = 0;
    game.element('auto-fire').checked = !manual;
    if (manual) game.keys.add('Space');
    const firedAt = [];
    for (let tick = 0; tick < 180; tick++) {
      game.update(1 / 60);
      if (state.bullets.length) firedAt.push(tick / 60);
      state.bullets = [];
    }
    assert.equal(firedAt.length, 3);
    assert.equal(firedAt[1] - firedAt[0], 1); assert.equal(firedAt[2] - firedAt[1], 1);
    assert.equal('rapid' in game.upgrades, false); assert.equal(game.element('rate-stat').textContent, '1 Hz');
  }
});

test('blaster ranks widen the volley through 1×1, 1×2, 2×2, 2×3, 3×3', () => {
  const expected = [[1, 1], [1, 2], [2, 2], [2, 3], [3, 3]];
  for (let rank = 1; rank <= 5; rank++) {
    const game = createGame(); game.beginRun(); const state = game.getState();
    game.element('auto-fire').checked = false;
    state.build.blaster = rank;
    const enemy = visibleEnemy(game, 'tank', 240, 100); enemy.hp = enemy.maxHp = 100000; enemy.speed = 0;
    game.firePilot(enemy);
    const [bursts, parallel] = expected[rank - 1];
    assert.equal(game.shotPattern().bursts, bursts);
    assert.equal(game.shotPattern().parallel, parallel);
    assert.equal(state.bullets.length, parallel);
    assert.equal(state.weapons[0].pendingBursts.length, bursts - 1);
    const volley = state.bullets;
    for (let index = 1; index < volley.length; index++) {
      const dx = volley[index].x - volley[index - 1].x, dy = volley[index].y - volley[index - 1].y;
      assert.ok(Math.abs(Math.hypot(dx, dy) - 8) < 1e-9);
    }
    // Parallel rounds fan out: the centre lane flies straight and the outer lanes diverge
    // in opposite directions.
    if (parallel > 1) {
      assert.ok(volley[0].vx < 0 && volley[volley.length - 1].vx > 0, 'outer lanes should fan out');
      if (parallel % 2 === 1) assert.ok(Math.abs(volley[(parallel - 1) / 2].vx) < 1e-9);
    }
    let emitted = parallel; state.bullets = [];
    for (let tick = 0; tick < 60; tick++) {
      game.update(1 / 60);
      if (state.bullets.length) assert.equal(state.bullets.length, parallel);
      emitted += state.bullets.length; state.bullets = [];
    }
    assert.equal(emitted, bursts * parallel);
    assert.equal(state.weapons[0].pendingBursts.length, 0);
  }
});

test('3×3 fires three bursts of three parallel bullets every second', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  state.build.blaster = game.weapons.blaster.max;
  game.updateUI();
  const enemy = visibleEnemy(game, 'tank', 240, 100); enemy.hp = enemy.maxHp = 100000; enemy.speed = 0;
  const emittedAt = []; let total = 0;
  for (let tick = 0; tick < 180; tick++) {
    game.update(1 / 60);
    const count = state.bullets.filter(bullet => Math.abs(bullet.life - (2 - 1 / 60)) < 1e-9).length;
    if (count) { assert.equal(count, 3); total += count; emittedAt.push(tick / 60); }
  }
  assert.equal(total, 27); assert.equal(emittedAt.length, 9);
  const schedule = [0, .20, .40];
  emittedAt.forEach((time, index) => {
    const expected = Math.floor(index / 3) + schedule[index % 3];
    assert.ok(Math.abs(time - expected) <= 1 / 60 + 1e-9, time + ' vs ' + expected);
  });
  assert.equal(game.element('shot-stat').textContent, '3×3');
  assert.equal(game.element('shot-total').textContent, '9 bullets per cycle · bursts × parallel bullets · grows with threat · tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic');
  assert.equal(game.element('rate-stat').textContent, '1 Hz');
});

test('blaster rank is capped at five', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  state.build.blaster = 10;
  const enemy = visibleEnemy(game, 'tank', 240, 100);
  game.firePilot(enemy); assert.equal(state.bullets.length, 3);
  assert.equal(state.weapons[0].pendingBursts.length, 2);
  assert.equal(game.shotPattern().bursts, 3); assert.equal(game.shotPattern().parallel, 3);
  assert.equal(game.weapons.blaster.max, 5);
  assert.equal('multishot' in game.upgrades, false);
  assert.equal('burst' in game.upgrades, false);
});

test('scheduled bursts freeze during pause and upgrade selection and retarget after a kill', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  state.build.blaster = game.weapons.blaster.max;
  const weapon = state.weapons[0];
  const near = visibleEnemy(game, 'tank', 340, 430), far = visibleEnemy(game, 'tank', 100, 120);
  game.firePilot(near); assert.ok(state.bullets[0].vx > 0);
  const pending = JSON.stringify(weapon.pendingBursts), cooldown = weapon.cooldown;
  game.togglePause(); game.update(1);
  assert.equal(JSON.stringify(weapon.pendingBursts), pending); assert.equal(weapon.cooldown, cooldown);
  game.togglePause(); game.gainXP(18); game.requestUpgrade(); game.update(1);
  assert.equal(JSON.stringify(weapon.pendingBursts), pending); assert.equal(weapon.cooldown, cooldown);
  // Pick a passive, not a weapon rank: a rank would reset the burst queue by design.
  const passive = state.choices.find(id => game.upgrades[id] && id !== 'repair');
  assert.ok(passive, 'a passive card should be offered: ' + state.choices);
  game.chooseUpgrade(passive);
  game.hit(near, 1000); state.bullets = [];
  for (let tick = 0; tick < 18; tick++) game.update(1 / 60);
  assert.equal(state.bullets.length, 3); assert.ok(state.bullets.every(bullet => bullet.vx < 0));
  assert.equal(game.aimTarget(), far);
});

test('defeat and restart cancel scheduled bursts', () => {
  for (const action of ['defeat', 'restart']) {
    const game = createGame(); game.beginRun(); const state = game.getState();
    state.build.blaster = game.weapons.blaster.max;
    const enemy = visibleEnemy(game, 'tank', 240, 100); game.firePilot(enemy);
    assert.equal(state.weapons[0].pendingBursts.length, 2);
    if (action === 'defeat') game.damageBase(100);
    else game.reset();
    assert.equal((game.getState().weapons[0]?.pendingBursts || []).length, 0);
  }
});

test('enemies have more health, speed, and damage and scale up with threat', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  const originals = {
    drone: { hp: 46, speed: 33.2, damage: 7 },
    runner: { hp: 30, speed: 59.1, damage: 5 },
    tank: { hp: 170, speed: 23.1, damage: 14 },
    boss: { hp: 3200, speed: 16, damage: 100 }
  };
  for (const [type, original] of Object.entries(originals)) {
    const first = visibleEnemy(game, type, 240, 100);
    assert.equal(first.hp, original.hp); assert.equal(first.speed, original.speed); assert.equal(first.damage, original.damage);
    state.threat = 10; const late = visibleEnemy(game, type, 240, 100);
    assert.equal(late.hp, original.hp * game.hullScale());
    if (type !== 'boss') { assert.ok(late.speed > first.speed); }
    else assert.equal(late.speed, first.speed, 'a carrier keeps its authored walk');
    state.threat = 1;
  }
});

test('threat rises over time and siege carriers appear every four threats', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  state.spawnClock = 1e9;
  let bosses = 0;
  for (const step of [31, 29, 30, 30, 30]) {
    game.update(step);
    bosses += state.enemies.filter(enemy => enemy.type === 'boss').length;
    state.enemies = [];
  }
  assert.equal(state.phase, 'combat');
  assert.equal(state.threat, 6);
  assert.equal(bosses, 1);
  assert.equal(game.element('threat').innerHTML, '∞<span> THREAT 6 · 30s</span>');
  assert.match(game.element('status').textContent, /Threat 6/);
});

test('a run locks exactly one weapon with its own cooldown', () => {
  for (const id of ['blaster', 'gravity', 'cryo', 'rad', 'orbit', 'mines']) {
    const game = createGame(); game.chooseWeapon(id); const state = game.getState(); state.spawnClock = 1e9;
    assert.equal(state.weaponId, id);
    assert.equal(state.weapons.length, 1, id + ' must have exactly one instance');
    assert.equal(state.weapons[0].id, id);
    assert.equal(state.weapons[0].cooldown, 0, id + ' starts ready');
    const data = game.upgradeData(id);
    const hz = 1 / data.interval;
    assert.equal(game.element('rate-stat').textContent, (Number.isInteger(hz) ? hz : hz.toFixed(1)) + ' Hz');
    assert.equal(game.element('weapon-count').textContent, '1 WEAPON · ' + data.tag);
  }
});

test('dropping past the mine cap detonates the oldest charge and names it', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState();
  state.enemies.length = 0; state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  for (let i = 0; i < game.mineCap(); i++) {
    game.dropMine({ x: 120 + i, y: 400, vx: 0, vy: 0, radius: 80, damage: 20, arm: 0, sub: false });
  }
  const oldest = state.mines[0];
  game.dropMine({ x: 300, y: 420, vx: 0, vy: 0, radius: 80, damage: 20, arm: 0, sub: false });
  assert.equal(state.mines.length, game.mineCap());
  assert.equal(state.mines.includes(oldest), false);
  assert.match(game.element('status').textContent, /oldest charge detonated/);
  visibleEnemy(game, 'drone', 200, 624);
  game.update(1 / 60);
  assert.match(game.element('status').textContent, /leaked for/);
  game.dropMine({ x: 310, y: 430, vx: 0, vy: 0, radius: 80, damage: 20, arm: 0, sub: false });
  assert.equal(state.mines.length, game.mineCap());
  assert.match(game.element('status').textContent, /leaked for/, 'a later overflow does not hide the leak');
  assert.equal(game.oldestChargeNow(state.mines[0]), true);
  assert.equal(game.oldestChargeNow(state.mines[1]), false);
  assert.doesNotThrow(() => game.draw());
});

test('mines arm before detonating and damage enemies in range', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', 240, 505); enemy.hp = enemy.maxHp = 100000; enemy.speed = 0; enemy.attackClock = 1e9;
  game.keys.add('Space'); game.update(1 / 60);
  assert.equal(state.mines.length, 1, 'a charge should be dropped');
  const mine = state.mines[0];
  assert.ok(mine.arm > 0, 'the charge must arm before it can detonate');
  const before = enemy.hp;
  for (let tick = 0; tick < 60 && state.mines.includes(mine); tick++) game.update(1 / 60);
  assert.equal(state.mines.includes(mine), false, 'the charge detonates on contact');
  assert.ok(enemy.hp < before, 'the blast damages the enemy');
});

test('mines rank to five and drop two charges per cycle from rank four', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = true; state.enemies.length = 0;
  assert.equal(game.weapons.mines.max, 5, 'mines now rank 1 to 5');
  game.update(1 / 60);
  assert.equal(state.mines.length, 1, 'rank 1 drops one charge');
  state.mines.length = 0; state.weapons[0].cooldown = 0; state.build.mines = 4;
  game.update(1 / 60);
  assert.equal(state.mines.length, 2, 'rank 4 drops two charges per cycle');
  assert.equal(new Set(state.mines.map(mine => mine.x)).size, 2, 'the two charges land on distinct slots');
});

test('mines drop one cycle per second and report 1 Hz', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = true; state.enemies.length = 0;
  assert.equal(game.weapons.mines.interval, 1, 'mines fire at 1 Hz');
  assert.equal(game.element('rate-stat').textContent, '1 Hz');
  const droppedAt = [];
  for (let tick = 0; tick < 180; tick++) {
    game.update(1 / 60);
    if (state.mines.length) { droppedAt.push(tick / 60); state.mines.length = 0; }
  }
  assert.equal(droppedAt.length, 3, 'three drops in three seconds');
  assert.equal(droppedAt[1] - droppedAt[0], 1, 'one second between drops');
  assert.equal(droppedAt[2] - droppedAt[1], 1);
});

test('a rolling charge travels a readable distance before it stops', () => {
  const game = createGame(); game.chooseWeapon('mines');
  // Walk speed is 270 px/s; the charge should carry several body-lengths, not a nudge.
  const mine = game.mineAt({ x: 240, y: 400, angle: 0, vx: 270, vy: 0 }, 0, 1);
  assert.ok(Math.abs(mine.vx - 270) < 1e-6, 'a walking drop inherits walk speed');
  // Integrate the roll the way updateMines does and measure the total skid.
  let x = mine.x, vx = mine.vx, travelled = 0;
  for (let tick = 0; tick < 600 && vx > 1e-6; tick++) {
    const next = Math.max(0, vx - 400 * (1 / 60)), scale = next / vx;
    vx *= scale; const step = vx * (1 / 60);
    x += step; travelled += step;
  }
  assert.ok(travelled > 80, 'the charge skids more than 80 px, found ' + travelled.toFixed(1));
});

test('a charge dropped in motion rolls; a stationary drop stays put', () => {
  const measure = moving => {
    const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
    game.element('auto-fire').checked = true; state.enemies.length = 0;
    if (moving) game.move(240, 100);
    game.update(1 / 60);
    const mine = state.mines[0];
    const startX = mine.x, startY = mine.y;
    for (let tick = 0; tick < 120; tick++) game.update(1 / 60);
    return Math.hypot(mine.x - startX, mine.y - startY);
  };
  assert.ok(measure(false) < 1e-6, 'a stationary drop does not move');
  assert.ok(measure(true) > 5, 'a moving drop inherits momentum and rolls');
});

test('pilot momentum tracks movement and falls to zero when stopped', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.move(240, 100); game.update(1 / 60);
  assert.ok(state.pilot.vy < -1, 'moving up gives upward momentum');
  game.move(state.pilot.x, state.pilot.y); game.update(1 / 60);
  assert.ok(Math.hypot(state.pilot.vx, state.pilot.vy) < 1e-6, 'stopping clears momentum');
});

test('roll speed is capped so a full-sprint drop cannot fling across the arena', () => {
  const game = createGame(); game.chooseWeapon('mines');
  const mine = game.mineAt({ x: 240, y: 400, angle: 0, vx: 100000, vy: 0 }, 0, 5);
  assert.ok(Math.hypot(mine.vx, mine.vy) <= game.MINE_ROLL_CAP + 1e-6, 'roll speed stays capped');
});

test('a rolling charge is inert until it stops and arms', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', 240, 400); enemy.hp = enemy.maxHp = 1e6; enemy.speed = 0; enemy.attackClock = 1e9;
  const before = enemy.hp;
  state.mines.push({ x: 240, y: 400, vx: 200, vy: 0, radius: 110, damage: 60, arm: 0, sub: false });
  game.updateMines(1 / 60);
  assert.equal(enemy.hp, before, 'a rolling charge deals no damage');
  assert.equal(state.mines.length, 1, 'it has not detonated while rolling');
  for (let tick = 0; tick < 120 && state.mines.length; tick++) game.updateMines(1 / 60);
  assert.ok(enemy.hp < before, 'it detonates once it stops');
});

test('a Gravity run marks the charge burst on the lead point', () => {
  const blaster = createGame(); blaster.chooseWeapon('blaster');
  visibleEnemy(blaster, 'drone', 240, 220);
  assert.equal(blaster.gravityBurstNow(), false);
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  state.enemies.length = 0;
  assert.equal(game.gravityBurstNow(), false);
  visibleEnemy(game, 'drone', 240, 220);
  assert.equal(game.gravityBurstNow(), true);
  assert.equal(game.gravitySplashRadius(), 34 + 8);
  state.build.blast = 2;
  assert.equal(game.gravitySplashRadius(), 34 + 8 + 28 + 12 * 2);
  assert.doesNotThrow(() => game.draw());
});

test('a charged hull shows its Gravity pull range', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  const charged = visibleEnemy(game, 'drone', 240, 220);
  const plain = visibleEnemy(game, 'drone', 160, 220);
  game.applyGravity(charged, 2);
  assert.equal(game.pullingNow(charged), true);
  assert.equal(game.pullingNow(plain), false);
  assert.equal(game.gravityPullRange(), 280);
  state.build.singularity = 1;
  assert.equal(game.gravityPullRange(), 280 * 1.35);
  assert.equal(game.pullingNow(charged), true);
  assert.doesNotThrow(() => game.draw());
  const mines = createGame(); mines.chooseWeapon('mines');
  const other = visibleEnemy(mines, 'drone', 240, 220);
  mines.applyGravity(other, 2);
  assert.equal(mines.pullingNow(other), false);
});

test('a hull caught by an armed mine keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.mines.push({ x: 240, y: 400, vx: 0, vy: 0, radius: 110, damage: 60, arm: 0, sub: false });
  const tank = visibleEnemy(game, 'tank', 240 + 120, 400);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 5)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside the blast keeps a catch ring');
});

test('an armed mine shows its blast ring', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  const rolling = { x: 240, y: 400, vx: 200, vy: 0, radius: 110, damage: 60, arm: 0, sub: false };
  const arming = { x: 240, y: 400, vx: 0, vy: 0, radius: 110, damage: 60, arm: .4, sub: false };
  const armed = { x: 240, y: 400, vx: 0, vy: 0, radius: 110, damage: 60, arm: 0, sub: false };
  assert.equal(game.armedBlastNow(rolling), false);
  assert.equal(game.armedBlastNow(arming), false);
  assert.equal(game.armedBlastNow(armed), true);
  state.mines.push(armed);
  assert.doesNotThrow(() => game.draw());
});

test('phase rounds give a charge a proximity fuse that trips before contact', () => {
  const trips = pierce => {
    const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
    state.enemies.length = 0;
    if (pierce) state.build.pierce = 1;
    // Distance 145 is outside body-plus-blast contact (110 + 19) but inside the fuse reach.
    const enemy = visibleEnemy(game, 'tank', 385, 400); enemy.hp = enemy.maxHp = 1e6; enemy.speed = 0; enemy.attackClock = 1e9;
    state.mines.push({ x: 240, y: 400, vx: 0, vy: 0, radius: 110, damage: 60, arm: 0, sub: false });
    game.updateMines(1 / 60);
    return state.mines.length === 0;
  };
  assert.equal(trips(false), false, 'without the fuse a distant body does not trip the charge');
  assert.equal(trips(true), true, 'with the fuse the charge trips before contact');
  const fused = createGame(); fused.chooseWeapon('mines'); fused.getState().build.pierce = 1;
  const charge = { x: 240, y: 400, vx: 0, vy: 0, radius: 110, damage: 60, arm: 0, sub: false };
  fused.getState().mines.push(charge);
  assert.equal(fused.fuseNow(charge), true);
  assert.equal(fused.fuseNow({ ...charge, arm: .4 }), false);
  assert.doesNotThrow(() => fused.draw());
});

test('a hull caught by a burn patch keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build.blast = 1;
  state.burns.push({ x: 240, y: 400, radius: 40, damage: 4, life: .7, clock: 0 });
  const tank = visibleEnemy(game, 'tank', 240 + 50, 400);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 8)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside the patch keeps a catch ring');
});

test('a burn patch marks the life it has left', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  state.build.blast = 1;
  state.burns.push({ x: 240, y: 400, radius: 40, damage: 4, life: .7, clock: 0 });
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - 240, arc[1] - 400) < 1 && Math.abs(arc[2] - 20) < .01);
  assert.ok(ring, 'half a burn life draws a half-radius ring');
});

test('volatile rounds widen the blast and leave a burn patch', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  state.enemies.length = 0;
  const mine = { x: 240, y: 400, vx: 0, vy: 0, radius: 110, damage: 60, arm: 0, sub: false };
  assert.equal(game.mineBlastRadius(mine), 110, 'base Mines adds no blast');
  game.detonateMine(mine);
  assert.equal(state.burns.length, 0, 'base Mines leaves no burn patch');
  state.build.blast = 2;
  assert.equal(game.mineBlastRadius(mine), 110 + 12 * 2, 'Volatile widens the blast');
  game.detonateMine({ ...mine });
  assert.ok(state.burns.length >= 1, 'Volatile leaves a burn patch');
  assert.doesNotThrow(() => game.draw());
});

test('an arming charge marks the blast it will open', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  game.dropMine({ x: 240, y: 360, vx: 0, vy: 0, radius: game.mineRadius(), damage: game.mineDamage(), arm: .3, sub: false });
  const mine = state.mines[0];
  const tank = visibleEnemy(game, 'tank', mine.x + game.mineRadius() + 10, mine.y);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const rings = game.arcs().slice(drawn);
  assert.ok(rings.some(arc => Math.hypot(arc[0] - mine.x, arc[1] - mine.y) < 1 && Math.abs(arc[2] - game.mineRadius()) < .01), 'the arming charge marks the blast it will open');
  assert.ok(rings.some(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 5)) < .01), 'a tank whose edge sits inside that coming blast keeps a catch ring');
});

test('a stopped cluster charge marks where the subs will land', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0; state.build.cluster = 1; state.build.blast = 1;
  game.dropMine({ x: 240, y: 360, vx: 0, vy: 0, radius: game.mineRadius(), damage: game.mineDamage(), arm: 0, sub: false });
  const mine = state.mines[0];
  const spots = game.clusterScatter(mine);
  assert.equal(spots.length, game.CLUSTER_SUBS, 'a cluster parent marks both subs');
  const drawn = game.arcs().length;
  game.draw();
  const rings = game.arcs().slice(drawn);
  const blast = game.mineBlastRadius(mine) * game.CLUSTER_RADIUS_FRACTION;
  for (const spot of spots) {
    const mark = rings.find(arc => Math.abs(arc[2] - 5) < .01 && Math.hypot(arc[0] - spot.x, arc[1] - spot.y) < 1);
    assert.ok(mark, 'the scatter point is marked at ' + spot.x + ',' + spot.y);
    const coming = rings.find(arc => Math.abs(arc[2] - blast) < .01 && Math.hypot(arc[0] - spot.x, arc[1] - spot.y) < 1);
    assert.ok(coming, 'the scatter point marks the blast the sub will open at ' + spot.x + ',' + spot.y);
  }
  game.detonateMine(mine);
  const subs = state.mines.filter(charge => charge.sub);
  assert.equal(subs.length, spots.length);
  for (let i = 0; i < spots.length; i++) {
    assert.ok(Math.hypot(subs[i].x - spots[i].x, subs[i].y - spots[i].y) < 1e-6, 'the sub lands on the marked point');
  }
});

test('an arming cluster sub-charge shows its arming ring', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  state.build.cluster = 1;
  const sub = { x: 240, y: 400, vx: 0, vy: 0, radius: 50, damage: 20, arm: game.CLUSTER_ARM / 2, sub: true };
  state.mines.push(sub);
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - sub.x, arc[1] - sub.y) < 1 && Math.abs(arc[2] - 25) < .01);
  assert.ok(ring, 'the sub-charge arming ring grows with the delay');
  assert.equal(game.armedBlastNow(sub), false, 'an arming sub-charge is not yet armed');
});

test('cluster sub-charges respect the live-charge cap and inherit the blast', () => {
  const subFor = (radius, damage) => {
    const game = createGame(); game.chooseWeapon('mines'); const state = game.getState();
    state.enemies.length = 0; state.build.cluster = 1;
    // A clean field: one parent detonates into exactly CLUSTER_SUBS subs.
    const parent = { x: 240, y: 400, vx: 0, vy: 0, radius, damage, arm: 0, sub: false };
    state.mines.push(parent); game.detonateMine(parent);
    assert.equal(state.mines.filter(mine => mine.sub).length, game.CLUSTER_SUBS, 'scatters two sub-charges');
    return state.mines.find(mine => mine.sub);
  };
  // A rank-1 parent vs a rank-5 parent: the sub inherits the larger blast instead of a fixed half.
  const low = subFor(110, 32), high = subFor(158, 88);
  assert.ok(high.radius > low.radius, 'a deeper cluster sub is larger');
  assert.ok(high.damage > low.damage, 'a deeper cluster sub hits harder');
  assert.ok(high.radius < 158, 'a sub is smaller than its parent');
});

test('cluster detonations never push the live-charge count past the cap', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState();
  state.enemies.length = 0; state.build.cluster = 1;
  for (let i = 0; i < game.MINE_CAP - 1; i++) state.mines.push({ x: 100 + i, y: 300, vx: 0, vy: 0, radius: 110, damage: 32, arm: 0, sub: true });
  const parent = { x: 240, y: 400, vx: 0, vy: 0, radius: 110, damage: 32, arm: 0, sub: false };
  state.mines.push(parent); game.detonateMine(parent);
  assert.ok(state.mines.length <= game.MINE_CAP, 'never exceeds the live-charge cap');
});

test('volatile applies once per parent, not again on every cluster sub', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState();
  state.enemies.length = 0; state.build.cluster = 1; state.build.blast = 2;
  const parent = { x: 240, y: 400, vx: 0, vy: 0, radius: 110, damage: 60, arm: 0, sub: false };
  state.mines.push(parent); game.detonateMine(parent);
  const sub = state.mines.find(mine => mine.sub);
  assert.equal(sub.radius, (110 + 12 * 2) * game.CLUSTER_RADIUS_FRACTION, 'the sub bakes the widened parent blast once');
  assert.equal(game.mineBlastRadius(sub), sub.radius, 'Volatile is not added a second time on the sub');
  assert.equal(state.burns.length, 1, 'only the parent seeds a burn patch');
});

test('a cluster sub-charge detonates without spawning more sub-charges', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState();
  state.enemies.length = 0; state.build.cluster = 1;
  const parent = { x: 240, y: 400, vx: 0, vy: 0, radius: 110, damage: 60, arm: 0, sub: false };
  state.mines.push(parent); game.detonateMine(parent);
  const sub = state.mines.find(mine => mine.sub);
  const before = state.mines.length;
  game.detonateMine(sub);
  assert.equal(state.mines.length, before - 1, 'the sub is removed and spawns no children');
  assert.equal(state.mines.filter(mine => !mine.sub).length, 0, 'no new parent charges appear');
});

test('mines stats text names the roll and reflects the owned passive', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState();
  game.updateUI();
  const plain = game.element('shot-total').textContent;
  assert.ok(plain.includes('roll'), 'the kinetic roll is named in the panel');
  assert.ok(plain.includes('live 0/' + game.mineCap()), 'the live charge count is on the panel');
  state.build.pierce = 1; game.updateUI();
  const fused = game.element('shot-total').textContent;
  assert.ok(fused.includes('phase fuse'), 'Phase rounds is named when owned');
  assert.notEqual(plain, fused);
});

test('an evolved Cluster mines keeps the maxed rank, cap, and pair', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState();
  state.build.mines = 5; state.build.cluster = 1; delete state.build.mines;
  assert.equal(game.mineRank(), 5, 'the evolution inherits the maxed rank');
  assert.equal(game.mineCap(), game.MINE_CAP_MAXED, 'the evolved layer keeps the raised cap');
  assert.equal(game.mineFuse(), 0, 'no fuse without Phase rounds');
  state.build.pierce = 1;
  assert.ok(game.mineFuse() > 0, 'Phase still works after evolving');
});

test('asteroid belt rocks orbit and grind enemies on contact without aiming', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  const orbit = state.weapons[0];
  const startPhase = orbit.phase;
  game.element('auto-fire').checked = true;
  const enemy = visibleEnemy(game, 'tank', 240, 480); enemy.hp = enemy.maxHp = 100000; enemy.speed = 0; enemy.attackClock = 1e9;
  game.update(1 / 60);
  assert.notEqual(orbit.phase, startPhase);
  assert.equal(state.bullets.length, 0);
  let damaged = false;
  for (let tick = 0; tick < 120 && !damaged; tick++) { game.update(1 / 60); if (enemy.hp < enemy.maxHp) damaged = true; }
  assert.ok(damaged, 'a rock should grind the enemy as it orbits');
  assert.equal(game.weaponAims('orbit'), false);
});

test('the locked weapon stops firing when auto-fire is off and Space is released', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const rock = game.orbitRockPositions(state.weapons[0])[0];
  const enemy = visibleEnemy(game, 'tank', rock.x, rock.y);
  enemy.speed = 0; enemy.hp = enemy.maxHp = 100000;
  const before = enemy.hp;
  game.update(1 / 60);
  assert.equal(enemy.hp, before, 'no contact damage while auto-fire is off and Space is released');
  game.keys.add('Space'); game.update(1 / 60);
  assert.ok(enemy.hp < before, 'holding Space resumes the belt');
});

test('asteroid belt ranks add rocks and the evolution completes the belt', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  for (const [rank, count] of [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]) {
    state.build.orbit = rank;
    assert.equal(game.orbitRockCount(), count);
    assert.equal(game.orbitRockPositions(state.weapons[0]).length, count);
  }
  state.build = { orbit: game.weapons.orbit.max, twin: 1 };
  game.syncWeapons(); game.updateUI();
  assert.equal(state.weapons[0].id, 'twin');
  assert.equal(game.orbitRockCount(), 6);
  assert.equal(game.orbitRockPositions(state.weapons[0]).length, 6);
  assert.equal(game.element('shot-stat').textContent, 'RING');
  assert.ok(game.element('shot-total').textContent.includes('6 rocks'));
});

test('planetary ring splits into counter-rotating elliptical lanes', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  state.build = { orbit: game.weapons.orbit.max, twin: 1 }; game.syncWeapons();
  const specs = game.orbitRockSpecs();
  assert.equal(specs.length, 6);
  assert.equal(specs.filter(spec => spec.dir > 0).length, 3, 'three rocks spin one way');
  assert.equal(specs.filter(spec => spec.dir < 0).length, 3, 'three rocks spin the other way');
  assert.equal(new Set(specs.map(spec => spec.rx.toFixed(2))).size, 2, 'the trios use different radii');
  assert.ok(specs.every(spec => spec.rx !== spec.ry), 'every lane is elliptical');
  assert.equal(game.orbitLanes().length, 2);
  const weapon = state.weapons[0];
  weapon.phase = 0; const before = game.orbitRockPositions(weapon);
  weapon.phase = .5; const after = game.orbitRockPositions(weapon);
  assert.equal(after.filter((rock, index) => rock.angle > before[index].angle).length, 3);
  assert.equal(after.filter((rock, index) => rock.angle < before[index].angle).length, 3);
  // The base belt stays circular and co-rotating at every rank.
  const base = createGame(); base.chooseWeapon('orbit'); const baseState = base.getState();
  for (const rank of [1, 2, 3, 4, 5]) {
    baseState.build = { orbit: rank };
    const plain = base.orbitRockSpecs();
    assert.equal(plain.length, rank);
    assert.ok(plain.every(spec => spec.dir === 1 && spec.rx === spec.ry));
  }
});

test('asteroid belt only damages bodies a rock actually touches', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = true;
  state.enemies.length = 0;
  const center = visibleEnemy(game, 'tank', state.pilot.x, state.pilot.y - 40);
  center.speed = 0; center.hp = center.maxHp = 1e6;
  const rock = game.orbitRockPositions(state.weapons[0])[0];
  const onRing = visibleEnemy(game, 'tank', rock.x, rock.y);
  onRing.speed = 0; onRing.hp = onRing.maxHp = 1e6;
  const centerHp = center.hp;
  for (let tick = 0; tick < 10; tick++) game.update(1 / 60);
  assert.equal(center.hp, centerHp, 'the old aura no longer damages the pilot position');
  assert.ok(onRing.hp < onRing.maxHp, 'a touched body takes contact damage');
});

test('Volatile rounds mark the blast on the lead point', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  visibleEnemy(game, 'drone', 240, 220);
  assert.equal(game.volatileBurstNow(), false);
  assert.equal(game.volatileSplashRadius(), 0);
  state.build.blast = 2;
  assert.equal(game.volatileBurstNow(), true);
  assert.equal(game.volatileSplashRadius(), 28 + 12 * 2);
  assert.doesNotThrow(() => game.draw());
  const rad = createGame(); rad.chooseWeapon('rad'); rad.getState().spawnClock = 1e9;
  visibleEnemy(rad, 'drone', 240, 220);
  rad.getState().build.blast = 1;
  assert.equal(rad.volatileBurstNow(), true);
  const cryo = createGame(); cryo.chooseWeapon('cryo');
  visibleEnemy(cryo, 'drone', 240, 220);
  cryo.getState().build.blast = 2;
  assert.equal(cryo.volatileBurstNow(), false);
});

test('Volatile rocks mark their detonation radius', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  assert.equal(game.orbitSplashNow(), false);
  assert.equal(game.orbitSplashRadius(), 0);
  state.build.blast = 2;
  assert.equal(game.orbitSplashNow(), true);
  assert.equal(game.orbitSplashRadius(), 30 + 14 * 2);
  assert.doesNotThrow(() => game.draw());
  const blaster = createGame(); blaster.chooseWeapon('blaster');
  blaster.getState().build.blast = 2;
  assert.equal(blaster.orbitSplashNow(), false);
});

test('a hull a belt rock is grinding keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const rock = game.orbitRockPositions(state.weapons[0])[0];
  const tank = visibleEnemy(game, 'tank', rock.x + 16, rock.y);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 20)) < .01);
  assert.ok(ring, 'a tank whose edge touches the rock keeps a catch ring');
});

test('a hull a Volatile rock splash will catch keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build.blast = 2;
  state.enemies.length = 0;
  const rock = game.orbitRockPositions(state.weapons[0])[0];
  const offset = game.orbitSplashRadius() + 10;
  const tankX = rock.x - offset > 20 ? rock.x - offset : rock.x + offset;
  const tank = visibleEnemy(game, 'tank', tankX, rock.y);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  assert.ok(Math.hypot(tank.x - rock.x, tank.y - rock.y) > game.orbitSplashRadius(), 'the tank centre sits outside the drawn detonation');
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 29)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside the rock splash keeps a catch ring');
});

test('a grinding rock respects the per-enemy contact cooldown', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = true;
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', state.pilot.x, state.pilot.y - game.orbitRadius());
  enemy.speed = 0; enemy.hp = enemy.maxHp = 1e6;
  let hits = 0, lastHp = enemy.hp;
  for (let tick = 0; tick < 60; tick++) {
    // Keep the body pinned under a rock so the contact cooldown is the only limiter.
    const rock = game.orbitRockPositions(state.weapons[0])[0];
    enemy.x = enemy.originX = rock.x; enemy.y = rock.y;
    game.update(1 / 60);
    if (enemy.hp < lastHp) { hits++; lastHp = enemy.hp; }
  }
  assert.ok(hits >= 2 && hits <= 5, 'one second of continuous contact should tick a few times, got ' + hits);
});

test('phase rounds shorten the belt contact cooldown and grind faster', () => {
  const grind = pierceRank => {
    const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
    game.element('auto-fire').checked = true;
    if (pierceRank) state.build.pierce = pierceRank;
    state.enemies.length = 0;
    const enemy = visibleEnemy(game, 'tank', state.pilot.x, state.pilot.y - game.orbitRadius());
    enemy.speed = 0; enemy.hp = enemy.maxHp = 1e6;
    let hits = 0, lastHp = enemy.hp;
    for (let tick = 0; tick < 60; tick++) {
      const rock = game.orbitRockPositions(state.weapons[0])[0];
      enemy.x = enemy.originX = rock.x; enemy.y = rock.y;
      game.update(1 / 60);
      if (enemy.hp < lastHp) { hits++; lastHp = enemy.hp; }
    }
    return hits;
  };
  assert.equal(grind(0) < grind(3), true, 'phased rocks should land more contacts per second');
  const game = createGame(); game.chooseWeapon('orbit');
  assert.equal(game.orbitHitInterval(), .25, 'unphased contact cadence');
  game.getState().build.pierce = game.upgrades.pierce.max;
  assert.equal(game.orbitHitInterval(), .13, 'phase rank 3 shortens the cadence');
});

test('volatile rounds detonate belt contacts onto nearby bodies', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = true;
  state.build.blast = 1;
  state.enemies.length = 0;
  const rock = game.orbitRockPositions(state.weapons[0])[0];
  const primary = visibleEnemy(game, 'tank', rock.x, rock.y);
  const nearby = visibleEnemy(game, 'drone', rock.x + 30, rock.y);
  const far = visibleEnemy(game, 'drone', rock.x - 150, rock.y);
  for (const enemy of [primary, nearby, far]) { enemy.speed = 0; enemy.hp = enemy.maxHp = 1e6; }
  const farHp = far.hp;
  game.update(1 / 60);
  assert.ok(primary.hp < primary.maxHp, 'contact still hurts the touched body');
  assert.ok(nearby.hp < nearby.maxHp, 'the contact detonation chips nearby bodies');
  assert.equal(far.hp, farHp, 'the blast has a finite radius');
  assert.ok(state.effects.some(effect => effect.belt), 'the detonation is drawn');
});

test('planetary ring is gated on a maxed belt plus Volatile rounds and replaces it', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState();
  assert.equal(game.evolutions.twin.ready(), false);
  state.build = { blast: 1 };
  assert.equal(game.evolutions.twin.ready(), false, 'the passive alone is not enough');
  state.build = { orbit: game.weapons.orbit.max };
  assert.equal(game.evolutions.twin.ready(), false, 'a maxed belt alone is not enough');
  state.build = { orbit: game.weapons.orbit.max, blast: 1 };
  assert.equal(game.evolutions.twin.ready(), true);
  game.gainXP(18); assert.equal(game.requestUpgrade(), true);
  state.choices = ['twin']; game.chooseUpgrade('twin');
  assert.equal(state.build.twin, 1);
  assert.equal(state.build.orbit, undefined, 'the base rank is removed');
  assert.equal(state.weapons.length, 1);
  assert.equal(state.weapons[0].id, 'twin', 'the evolved belt takes the slot');
  assert.equal(state.weapons[0].cooldown, 0);
  assert.equal(game.orbitRockCount(), 6);
});

test('asteroid belt draws its ring and rocks without throwing', () => {
  const game = createGame(); game.chooseWeapon('orbit'); const state = game.getState();
  state.build = { orbit: 3 };
  game.update(1 / 60);
  assert.doesNotThrow(() => game.draw());
  state.build = { orbit: 3, twin: 1 }; game.syncWeapons(); game.update(1 / 60);
  assert.doesNotThrow(() => game.draw());
});

test('arc laser evolution is gated on a maxed blaster plus its paired passive', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  assert.equal(game.evolutions.arc.ready(), false, 'no prerequisite ranks yet');
  state.build = { pierce: 1 };
  assert.equal(game.evolutions.arc.ready(), false, 'the paired passive alone is not enough');
  state.build = { blaster: game.weapons.blaster.max };
  assert.equal(game.evolutions.arc.ready(), false, 'a maxed weapon alone is not enough');
  state.build = { blaster: game.weapons.blaster.max, pierce: 1 };
  assert.equal(game.evolutions.arc.ready(), true);
  // The card enters the pool only while the gate is met and leaves it once owned.
  assert.ok(Array.from({ length: 50 }, () => game.pickChoices()).some(choices => choices.includes('arc')));
  state.build.arc = 1;
  assert.equal(game.evolutions.arc.ready(), false);
  assert.ok(Array.from({ length: 50 }, () => game.pickChoices()).every(choices => !choices.includes('arc')));
});

test('taking the arc laser removes the blaster and the evolved weapon starts ready', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  state.build = { blaster: game.weapons.blaster.max, pierce: 1 };
  assert.equal(state.weapons[0].id, 'blaster');
  game.gainXP(18); assert.equal(game.requestUpgrade(), true);
  state.choices = ['arc']; game.chooseUpgrade('arc');
  assert.equal(state.build.arc, 1);
  assert.equal(state.build.blaster, undefined, 'the base rank is removed');
  assert.equal(state.weapons.length, 1);
  const arc = state.weapons[0];
  assert.equal(arc.id, 'arc', 'the evolved weapon takes the slot');
  assert.equal(arc.cooldown, 0, 'the evolution fires immediately');
  // The retired blaster can no longer fire, even when asked directly.
  const enemy = visibleEnemy(game, 'tank', 240, 200); state.bullets = [];
  game.firePilot(enemy); assert.equal(state.bullets.length, 0);
});

test('a hull the Arc beam will catch keeps a ring', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build = { blaster: game.weapons.blaster.max, pierce: 1 };
  game.gainXP(18); game.requestUpgrade(); state.choices = ['arc']; game.chooseUpgrade('arc');
  state.enemies.length = 0;
  visibleEnemy(game, 'drone', 240, 200);
  const tank = visibleEnemy(game, 'tank', 240 + game.ARC_HALF_WIDTH + 5, 200);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 23)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside the beam keeps a catch ring');
});

test('an Arc laser run marks the beam corridor', () => {
  const blaster = createGame(); blaster.chooseWeapon('blaster');
  visibleEnemy(blaster, 'drone', 240, 220);
  assert.equal(blaster.arcCorridorNow(), false);
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  state.build = { blaster: game.weapons.blaster.max, pierce: 1 };
  game.gainXP(18); game.requestUpgrade(); state.choices = ['arc']; game.chooseUpgrade('arc');
  state.enemies.length = 0;
  assert.equal(game.arcCorridorNow(), false);
  visibleEnemy(game, 'tank', 240, 200);
  assert.equal(game.arcCorridorNow(), true);
  assert.doesNotThrow(() => game.draw());
});

test('arc laser damages every enemy along the aim line and nothing beside it', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  state.build = { blaster: game.weapons.blaster.max, pierce: 1 };
  game.gainXP(18); game.requestUpgrade(); state.choices = ['arc']; game.chooseUpgrade('arc');
  game.element('auto-fire').checked = true;
  state.enemies.length = 0;
  const aligned = visibleEnemy(game, 'tank', 240, 200), beside = visibleEnemy(game, 'tank', 120, 200);
  aligned.hp = aligned.maxHp = 100000; beside.hp = beside.maxHp = 100000;
  aligned.speed = beside.speed = 0;
  const alignedHp = aligned.hp, besideHp = beside.hp;
  game.update(1 / 60);
  assert.ok(aligned.hp < alignedHp, 'the enemy in the beam takes damage');
  assert.equal(beside.hp, besideHp, 'an enemy beside the beam is untouched');
  assert.equal(state.bullets.length, 0, 'the beam is not a projectile');
  assert.ok(state.effects.some(effect => effect.beam && effect.halfWidth === game.ARC_HALF_WIDTH));
  assert.equal(game.arcCorridorNow(), true);
  assert.doesNotThrow(() => game.draw());
  assert.equal(game.element('rate-stat').textContent, '5 Hz');
  // Auto-fire still gates the evolution, exactly like every other weapon.
  game.element('auto-fire').checked = false; state.effects = [];
  const hpBefore = aligned.hp; game.update(1 / 60);
  assert.equal(aligned.hp, hpBefore);
});

test('arc laser tracks a siege hull and burns it down before it can leak', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  state.build = { blaster: game.weapons.blaster.max, pierce: 1 };
  game.gainXP(18); game.requestUpgrade(); state.choices = ['arc']; game.chooseUpgrade('arc');
  game.element('auto-fire').checked = true;
  state.threat = 4; state.enemies.length = 0;
  const carrier = visibleEnemy(game, 'boss', 240, 80);
  const nearer = visibleEnemy(game, 'drone', 240, 400);
  nearer.speed = 0;
  assert.equal(game.weaponTarget(), carrier, 'the beam stays on the carrier even when a drone is nearer');
  assert.ok(game.arcDamage() > 40 * .5, 'the beam is stronger than the old half-shot tick');
  assert.equal(game.arcDamage(), 40 * game.hullScale(), 'the beam grows with the same curve as hull HP');
  const startHp = carrier.hp;
  let elapsed = 0;
  while (carrier.hp > 0 && carrier.y <= 623 && elapsed < 40) {
    game.update(1 / 60); elapsed += 1 / 60;
  }
  assert.ok(carrier.hp <= 0, 'the Arc laser kills the carrier');
  assert.ok(carrier.y < 623, 'the carrier dies before it leaks');
  assert.ok(elapsed < 30, 'a focused beam finishes the first carrier with time to spare');
  assert.ok(startHp > 5000, 'the first carrier still has its scaled hull');
});

test('arc laser grows with threat so a later warden can still be burned down', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  state.build = { blaster: game.weapons.blaster.max, pierce: 1 };
  game.gainXP(18); game.requestUpgrade(); state.choices = ['arc']; game.chooseUpgrade('arc');
  game.element('auto-fire').checked = true;
  state.threat = 1; const early = game.arcDamage();
  state.threat = 8; state.enemies.length = 0;
  assert.ok(game.arcDamage() > early, 'the beam grows with the same curve as hull HP');
  const warden = game.spawn('warden');
  warden.x = warden.originX = 240; warden.y = 60;
  let elapsed = 0;
  while (warden.hp > 0 && warden.y <= 623 && elapsed < 55) {
    game.update(1 / 60); elapsed += 1 / 60;
  }
  assert.ok(warden.hp <= 0, 'the Arc laser kills the warden');
  assert.ok(warden.y < 623, 'the warden dies before it leaks');
});

test('singularity reports its own evolved pull in the stats panel', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState();
  state.spawnClock = 1e9;
  state.build = { gravity: game.weapons.gravity.max, blast: 1 };
  game.updateUI();
  const gravityTotal = game.element('shot-total').textContent;
  // Gravity reports its raw impact number; the pull multiplier is Singularity's to claim.
  assert.equal(game.element('damage-stat').textContent, '56');
  game.gainXP(18); game.requestUpgrade();
  state.choices = ['singularity']; game.chooseUpgrade('singularity');
  game.updateUI();
  // The evolution must read differently from the base weapon it replaced.
  assert.equal(game.element('damage-stat').textContent, 'PULL ×1.6 · RANGE ×1.35');
  assert.notEqual(game.element('shot-total').textContent, gravityTotal);
  assert.ok(game.element('shot-total').textContent.includes('1.35'));
  // The well is part of the locked weapon's identity, not just a hidden constant.
  assert.equal(game.element('shot-stat').textContent, '3×3 · WELL / 4th');
  assert.ok(game.element('shot-total').textContent.includes('170 px well'));
  assert.equal(game.element('weapon-count').textContent, '1 WEAPON · SINGULARITY');
  const details = game.element('loadout').children.filter(child => child.className === 'loadout-detail');
  assert.ok(details.length >= 1, 'the evolved core row names the well');
  assert.ok(details[0].textContent.includes('Collapse well'));
  assert.match(details.map(line => line.textContent).join(' '), /Explodes in a 40 px radius/);
});

test('singularity opens a collapse well on every fourth volley only', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build = { gravity: game.weapons.gravity.max, blast: 1 };
  game.gainXP(18); game.requestUpgrade(); state.choices = ['singularity']; game.chooseUpgrade('singularity');
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', 240, 200); enemy.hp = enemy.maxHp = 1e6; enemy.speed = 0;
  // Fire straight through the evolution's own entry point: the cadence is the evolution's,
  // not the shared per-frame gate's.
  const fire = () => { state.weapons[0].cooldown = 0; state.weapons[0].pendingBursts = []; game.evolutions.singularity.fire(state.weapons[0], enemy); };
  for (let volley = 1; volley < game.SINGULARITY_WELL_EVERY; volley++) {
    fire();
    assert.equal(state.wells.length, 0, 'volley ' + volley + ' must not open a well');
  }
  fire();
  assert.equal(state.wells.length, 1, 'the fourth volley opens exactly one well');

  const led = createGame(); led.chooseWeapon('gravity'); const ledState = led.getState(); ledState.spawnClock = 1e9;
  led.element('auto-fire').checked = false;
  ledState.build = { gravity: led.weapons.gravity.max, blast: 1, singularity: 1 };
  ledState.enemies.length = 0;
  const runner = visibleEnemy(led, 'runner', 180, 220);
  runner.speed = 0; runner.hp = runner.maxHp = 100000; runner.time = 0.4;
  const lead = led.aimLeadPoint(runner);
  assert.ok(Math.hypot(lead.x - runner.x, lead.y - runner.y) > 4, 'the lead sits ahead of the swaying hull');
  for (let volley = 0; volley < led.SINGULARITY_WELL_EVERY; volley++) {
    ledState.weapons[0].cooldown = 0; ledState.weapons[0].pendingBursts = [];
    led.evolutions.singularity.fire(ledState.weapons[0], runner);
  }
  assert.equal(ledState.wells.length, 1, 'the fourth volley opens a well');
  assert.ok(Math.hypot(ledState.wells[0].x - lead.x, ledState.wells[0].y - lead.y) < 1, 'the well opens on the lead');
  assert.ok(Math.hypot(ledState.wells[0].x - runner.x, ledState.wells[0].y - runner.y) > 4, 'the well does not open on the hull where it stands');
  assert.equal(state.wells[0].radius, game.SINGULARITY_WELL_RADIUS);
  assert.equal(state.wells[0].life, game.SINGULARITY_WELL_LIFE);
  // The cadence continues from the instance counter: three more volleys, then another well.
  for (let volley = 1; volley < game.SINGULARITY_WELL_EVERY; volley++) {
    state.wells.length = 0; fire();
    assert.equal(state.wells.length, 0, 'the cadence restarts after the well');
  }
  fire();
  assert.equal(state.wells.length, 1);
  // Base Gravity never opens a well, and the evolution counter lives on its own instance.
  const base = createGame(); base.chooseWeapon('gravity'); base.getState().spawnClock = 1e9;
  base.element('auto-fire').checked = true;
  for (let tick = 0; tick < 600; tick++) base.update(1 / 60);
  assert.equal(base.getState().wells.length, 0, 'base Gravity has no well');
});

test('a well pulls bodies inward and implodes through damage over time on expiry', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build = { gravity: game.weapons.gravity.max, blast: 1, singularity: 1 };
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', 260, 300); enemy.hp = enemy.maxHp = 1e6; enemy.speed = 0;
  // The well hauls the lane (originX + y) inward; `x` also carries the enemy's own sway.
  const laneDistance = () => Math.hypot(enemy.originX - 240, enemy.y - 320);
  const start = laneDistance();
  game.openWell(240, 320);
  assert.equal(state.wells.length, 1, 'the well is a world entity in state.wells');
  assert.match(game.element('status').textContent, /collapse well opened/);
  for (let tick = 0; tick < 20; tick++) game.update(1 / 60);
  assert.ok(state.wells.length === 1, 'the well is still alive');
  assert.ok(laneDistance() < start, 'the well drags a body inward');
  assert.equal(enemy.charge, 6, 'a body inside the core saturates to max charge');
  // Let the well expire: it implodes, leaves the field unconditionally, and kills untouched
  // HP through the DoT path so the death guard still owns credit.
  const hpBefore = enemy.hp, killsBefore = state.kills;
  for (let tick = 0; tick < Math.ceil(game.SINGULARITY_WELL_LIFE * 60) + 4; tick++) game.update(1 / 60);
  assert.equal(state.wells.length, 0, 'expiry removes the well unconditionally');
  assert.match(game.element('status').textContent, /collapse well imploded/);
  assert.ok(enemy.hp < hpBefore, 'the implosion crushes bodies inside the radius');
  assert.equal(state.kills, killsBefore, 'a surviving body credits no kill');
  // A well with nobody inside still leaves on time.
  state.enemies.length = 0; game.openWell(100, 100);
  for (let tick = 0; tick < Math.ceil(game.SINGULARITY_WELL_LIFE * 60) + 4; tick++) game.update(1 / 60);
  assert.equal(state.wells.length, 0);
  // The implosion routes through DoT and credits exactly one kill per body.
  state.enemies.length = 0;
  const doomed = visibleEnemy(game, 'drone', 240, 320); doomed.hp = 1; doomed.speed = 0;
  const kills = state.kills, xp = state.xp;
  game.openWell(240, 320);
  for (let tick = 0; tick < Math.ceil(game.SINGULARITY_WELL_LIFE * 60) + 4; tick++) game.update(1 / 60);
  assert.equal(doomed.hp <= 0, true, 'the implosion kills a swallowed body');
  assert.equal(state.kills, kills + 1, 'the kill is credited exactly once');
  assert.ok(state.xp > xp, 'the kill awards XP through the single death path');
});

test('a collapse well does not haul a siege hull toward the outpost', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build = { gravity: game.weapons.gravity.max, blast: 1, singularity: 1 };
  state.enemies.length = 0;
  const carrier = visibleEnemy(game, 'boss', 240, 180);
  carrier.speed = 0; carrier.hp = carrier.maxHp = 1e6; carrier.attackClock = 1e9;
  game.openWell(240, 340);
  const carrierY = carrier.y;
  for (let tick = 0; tick < 20; tick++) game.update(1 / 60);
  assert.ok(carrier.y - carrierY < 4, 'a well below a siege hull must not haul it toward the outpost: ' + (carrier.y - carrierY));

  state.wells.length = 0;
  state.enemies.length = 0;
  const lifted = visibleEnemy(game, 'boss', 240, 340);
  lifted.speed = 0; lifted.hp = lifted.maxHp = 1e6; lifted.attackClock = 1e9;
  game.openWell(240, 180);
  const liftedY = lifted.y;
  for (let tick = 0; tick < 20; tick++) game.update(1 / 60);
  assert.ok(lifted.y < liftedY - 4, 'a well above a siege hull still hauls it up the lane');
});

test('a collapse well hauls lighter hulls harder than a carrier', () => {
  const pull = type => {
    const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
    game.element('auto-fire').checked = false;
    state.build = { gravity: game.weapons.gravity.max, blast: 1, singularity: 1 };
    state.enemies.length = 0;
    const enemy = visibleEnemy(game, type, 240, 340);
    enemy.speed = 0; enemy.hp = enemy.maxHp = 1e6; enemy.attackClock = 1e9;
    game.openWell(240, 180);
    const start = enemy.y;
    for (let tick = 0; tick < 20; tick++) game.update(1 / 60);
    return { moved: start - enemy.y, grip: game.wellGrip(enemy), y: enemy.y };
  };
  const tank = pull('tank');
  const carrier = pull('boss');
  assert.equal(tank.grip, 1, 'a tank still takes the full well pull');
  assert.ok(carrier.grip < 1, 'a carrier takes a weaker well grip: ' + carrier.grip);
  assert.ok(tank.moved > carrier.moved + 4, 'the well hauls the tank farther than the carrier: ' + tank.moved + ' vs ' + carrier.moved);
  assert.ok(carrier.moved > 4, 'the carrier still lifts up the lane');
});

test('collapse wells never tick for a base Gravity run and restart clears them', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', 240, 320); enemy.hp = enemy.maxHp = 1e6; enemy.speed = 0;
  // A stale well from a previous run must not keep pulling or crushing. The well pulls the
  // lane (originX + y); `x` also carries the enemy's own sway, so it cannot be the measure.
  game.openWell(240, 320);
  const laneDistance = enemy => Math.hypot(enemy.originX - 240, enemy.y - 320);
  const start = laneDistance(enemy), hpBefore = enemy.hp;
  for (let tick = 0; tick < 30; tick++) game.update(1 / 60);
  assert.ok(Math.abs(laneDistance(enemy) - start) < 1e-9, 'base Gravity ignores a well pull');
  assert.equal(enemy.hp, hpBefore, 'base Gravity never implodes a well');
  assert.equal(state.wells.length, 1, 'an unowned well still occupies the field');
  // Restart wipes the well list so a stale well cannot cross a run boundary.
  game.openWell(120, 120);
  assert.equal(state.wells.length, 2);
  game.reset();
  assert.equal(game.getState().wells.length, 0, 'reset() clears wells');
});

test('cryo stacks slow less each time, then crawl until the shatter gap', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  assert.equal(game.weaponAims('cryo'), true);
  game.element('auto-fire').checked = false;
  const enemy = visibleEnemy(game, 'drone', 240, 300);
  enemy.speed = 40; enemy.hp = enemy.maxHp = 1000;
  // One stack slows but deals no damage, and the second stack cuts less speed than the first.
  const hpBefore = enemy.hp;
  game.applyChill(enemy, 1);
  const afterFirst = enemy.speed * (1 - enemy.chill);
  const firstCut = enemy.speed - afterFirst;
  assert.ok(enemy.chill > 0 && enemy.chill < 1);
  assert.ok(game.chillSpeedFactor(enemy) < 1);
  assert.equal(enemy.frozen, false);
  assert.equal(enemy.hp, hpBefore, 'slow stacks must not deal damage');
  game.applyChill(enemy, 1);
  const afterSecond = enemy.speed * (1 - enemy.chill);
  const secondCut = afterFirst - afterSecond;
  assert.ok(secondCut < firstCut - 1e-9, 'each stack should slow less than the previous one');
  assert.equal(enemy.hp, hpBefore);
  // Reaching the crawl freezes the enemy without killing it, and speed floors at 10.
  while (!enemy.frozen) game.applyChill(enemy, 1);
  assert.equal(enemy.hp, hpBefore, 'the crawl is not a kill');
  assert.ok(Math.abs(enemy.speed * game.chillSpeedFactor(enemy) - 10) < 1e-6, 'frozen forward speed floors at 10');
  const y = enemy.y;
  game.update(1);
  assert.ok(Math.abs(enemy.y - y - 10) < 1e-6, 'a frozen enemy keeps crawling');
  // Stacks short of the gap do nothing. The hit that fills the gap executes.
  assert.equal(game.cryoShatterGap(enemy), 9, 'a single round at threat 1 owes about four seconds of crawl');
  state.build.cryo = game.weapons.cryo.max;
  assert.equal(game.cryoShatterGap(enemy), 27, 'a 3×3 volley owes more stacks so the crawl survives the wider pattern');
  state.threat = 8;
  assert.equal(game.cryoShatterGap(enemy), 43, 'threat stretches the crawl on top of the wider volley');
  state.build.cryo = 1; state.threat = 1;
  const need = enemy.cryoFreezeStacks + game.cryoShatterGap(enemy);
  while (enemy.cryoStacks < need - 1) game.applyChill(enemy, 1);
  assert.equal(enemy.hp, hpBefore, 'stacks short of the gap must not kill');
  game.hit(enemy, 0);
  assert.equal(enemy.hp, hpBefore, 'a hit before the gap must not shatter');
  game.applyChill(enemy, 1);
  assert.equal(enemy.hp, hpBefore, 'crossing the gap without a hit must not kill');
  game.hit(enemy, 0);
  assert.equal(enemy.hp, 0, 'filling the shatter gap executes the target');
  assert.match(game.element('status').textContent, /shattered/);
  assert.equal(enemy.frozen, false);
  assert.equal(enemy.cryoStacks, 0);
  // A fresh target: frost rounds are projectiles with a slow-stack payload and no damage.
  const next = visibleEnemy(game, 'drone', 240, 200);
  next.speed = 40; next.hp = next.maxHp = 1000;
  game.weapons.cryo.fire(state.weapons[0], next);
  const bullet = state.bullets.at(-1);
  assert.equal(bullet.weaponId, 'cryo');
  assert.equal(bullet.damage, 0);
  assert.ok(bullet.stacks >= 1);
  assert.ok(bullet.splash > 0);
});

test('cryo frost bursts stack slow on nearby enemies without damage', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  const primary = visibleEnemy(game, 'drone', 240, 300);
  const nearby = visibleEnemy(game, 'drone', 280, 300);
  const far = visibleEnemy(game, 'drone', 380, 300);
  for (const enemy of [primary, nearby, far]) { enemy.speed = 80; enemy.hp = enemy.maxHp = 1000; }
  game.weapons.cryo.fire(state.weapons[0], primary);
  for (let tick = 0; tick < 60 && state.bullets.length; tick++) game.update(1 / 60);
  assert.ok(primary.cryoStacks > 0, 'a direct hit should stack slow');
  assert.ok(nearby.cryoStacks > 0, 'the impact burst should stack slow nearby');
  assert.equal(far.cryoStacks || 0, 0, 'enemies outside the burst stay warm');
  assert.ok(primary.chill > 0 && nearby.chill > 0);
  assert.equal(primary.hp, 1000); assert.equal(nearby.hp, 1000); assert.equal(far.hp, 1000);
});

test('cryo ranks widen the volley from 1×1 to 3×3', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  const enemy = visibleEnemy(game, 'tank', 240, 100);
  enemy.speed = 0; enemy.hp = enemy.maxHp = 100000;
  assert.equal(game.element('shot-stat').textContent, '1×1');
  state.build.cryo = game.weapons.cryo.max;
  game.updateUI();
  assert.equal(game.element('shot-stat').textContent, '3×3');
  game.weapons.cryo.fire(state.weapons[0], enemy);
  assert.equal(state.bullets.length, 3, 'the first burst fires three parallel rounds');
  for (let tick = 0; tick < 24; tick++) game.update(1 / 60);
  assert.equal(state.bullets.length, 9, 'three bursts of three rounds per cycle');
});

test('the centre round is marked on the lead', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build.blaster = 1;
  const runner = visibleEnemy(game, 'runner', 180, 220);
  runner.speed = 0; runner.hp = runner.maxHp = 100000; runner.time = 0.4;
  const lead = game.aimLeadPoint(runner);
  assert.ok(Math.hypot(lead.x - runner.x, lead.y - runner.y) > 4, 'the lead sits ahead of the swaying hull');
  game.draw();
  const mark = game.arcs().find(arc => Math.abs(arc[2] - 5) < .01 && Math.hypot(arc[0] - lead.x, arc[1] - lead.y) < 1);
  assert.ok(mark, 'the centre intercept is marked at ' + lead.x + ',' + lead.y);
  game.fireRounds(runner, { weaponId: 'blaster', parallel: 1, damage: 40 });
  const flight = game.interceptTime(runner);
  const bullet = state.bullets[0];
  const x = bullet.x + bullet.vx * flight, y = bullet.y + bullet.vy * flight;
  assert.ok(Math.hypot(x - lead.x, y - lead.y) < 1e-6, 'the live centre round reaches the mark');
});

test('splash volleys mark the side-round splash', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build.cryo = 2;
  const carrier = visibleEnemy(game, 'boss', 240, 180);
  carrier.speed = 0; carrier.hp = carrier.maxHp = 100000; carrier.attackClock = 1e9;
  const lead = game.aimLeadPoint(carrier);
  const fan = game.fanPoints(carrier).slice().sort((a, b) => Math.hypot(b.x - lead.x, b.y - lead.y) - Math.hypot(a.x - lead.x, a.y - lead.y))[0];
  const away = Math.hypot(fan.x - lead.x, fan.y - lead.y) || 1;
  const tank = visibleEnemy(game, 'tank', fan.x + (fan.x - lead.x) / away * (game.cryoSplashRadius() + 10), fan.y + (fan.y - lead.y) / away * (game.cryoSplashRadius() + 10));
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  assert.equal(game.weaponTarget(), carrier);
  assert.ok(Math.hypot(tank.x - lead.x, tank.y - lead.y) > game.cryoSplashRadius() + tank.radius, 'the tank sits outside the centre splash');
  const drawn = game.arcs().length;
  game.draw();
  const rings = game.arcs().slice(drawn);
  assert.ok(rings.some(arc => Math.hypot(arc[0] - fan.x, arc[1] - fan.y) < 1 && Math.abs(arc[2] - game.cryoSplashRadius()) < .01), 'a side landing marks the splash radius');
  assert.ok(rings.some(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 26)) < .01), 'a tank whose edge sits inside the side splash keeps a catch ring');
});

test('fanned side rounds are marked off the lead', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build.blaster = 2;
  const tank = visibleEnemy(game, 'tank', 240, 180);
  tank.speed = 0; tank.hp = tank.maxHp = 100000; tank.time = 0;
  assert.equal(game.shotPattern().parallel, 2, 'rank 2 fires two parallel rounds');
  const lead = game.aimLeadPoint(tank);
  const fans = game.fanPoints(tank);
  assert.equal(fans.length, 2, 'both side lanes are marked');
  for (const fan of fans) {
    assert.ok(Math.hypot(fan.x - lead.x, fan.y - lead.y) > 6, 'a side round lands off the lead: ' + fan.x + ',' + fan.y);
  }
  game.draw();
  for (const fan of fans) {
    const mark = game.arcs().find(arc => Math.abs(arc[2] - 4) < .01 && Math.hypot(arc[0] - fan.x, arc[1] - fan.y) < 1);
    assert.ok(mark, 'the side lane is marked at ' + fan.x + ',' + fan.y);
  }
  game.fireRounds(tank, { weaponId: 'blaster', parallel: 2, damage: 40 });
  const flight = game.interceptTime(tank);
  for (let i = 0; i < fans.length; i++) {
    const bullet = state.bullets[i];
    const x = bullet.x + bullet.vx * flight, y = bullet.y + bullet.vy * flight;
    assert.ok(Math.hypot(x - fans[i].x, y - fans[i].y) < 1e-6, 'the live side round reaches the mark');
  }
});

test('aimed rounds time the flight from the muzzle', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 240, 180);
  tank.speed = 0; tank.hp = tank.maxHp = 100000; tank.time = 0;
  const flight = game.interceptTime(tank);
  const lead = game.leadPoint(tank, flight);
  const angle = Math.atan2(lead.y - state.pilot.y, lead.x - state.pilot.x);
  const muzzle = {
    x: state.pilot.x + Math.cos(angle) * 18,
    y: state.pilot.y + Math.sin(angle) * 18
  };
  const fromMuzzle = Math.hypot(lead.x - muzzle.x, lead.y - muzzle.y) / 560;
  const fromPilot = Math.hypot(lead.x - state.pilot.x, lead.y - state.pilot.y) / 560;
  assert.ok(Math.abs(flight - fromMuzzle) < 1e-3, 'the intercept uses the muzzle trip: ' + flight + ' vs ' + fromMuzzle);
  assert.ok(flight < fromPilot - 0.02, 'the muzzle trip is shorter than the trip from the defender centre: ' + flight + ' vs ' + fromPilot);
});

test('aimed rounds lead a swaying hull and a diving lancer', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const runner = visibleEnemy(game, 'runner', 240, 220);
  runner.speed = 0; runner.time = 0; runner.hp = runner.maxHp = 100000;
  game.fireRounds(runner, { weaponId: 'blaster', parallel: 1, damage: 40 });
  const bullet = state.bullets[0];
  const flight = Math.hypot(runner.x - state.pilot.x, runner.y - state.pilot.y) / 560;
  const futureX = runner.originX + Math.sin(flight * 2) * 16;
  const leadAngle = Math.atan2(runner.y - state.pilot.y, futureX - state.pilot.x);
  const nowAngle = Math.atan2(runner.y - state.pilot.y, runner.x - state.pilot.x);
  const shotAngle = Math.atan2(bullet.vy, bullet.vx);
  assert.ok(Math.abs(shotAngle - leadAngle) < Math.abs(shotAngle - nowAngle), 'the volley leads the runner sway');

  state.bullets.length = 0;
  state.enemies.length = 0;
  const lancer = visibleEnemy(game, 'lancer', 160, 300);
  lancer.speed = 0; lancer.diving = true; lancer.hp = lancer.maxHp = 100000;
  state.pilot.x = 320;
  game.fireRounds(lancer, { weaponId: 'blaster', parallel: 1, damage: 40 });
  const diveShot = state.bullets[0];
  const diveFlight = Math.hypot(lancer.x - state.pilot.x, lancer.y - state.pilot.y) / 560;
  const diveX = lancer.originX + 110 * diveFlight;
  const diveLead = Math.atan2(lancer.y - state.pilot.y, diveX - state.pilot.x);
  const diveNow = Math.atan2(lancer.y - state.pilot.y, lancer.x - state.pilot.x);
  const diveAngle = Math.atan2(diveShot.vy, diveShot.vx);
  assert.ok(Math.abs(diveAngle - diveLead) < Math.abs(diveAngle - diveNow), 'the volley leads a diving lancer toward the defender');
});

test('aimed rounds lead a chilled hull at its crawl speed', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', 240, 220);
  for (let stacks = 0; !enemy.frozen && stacks < 80; stacks++) game.applyChill(enemy, 1);
  assert.equal(enemy.frozen, true, 'the tank is crawling');
  game.fireRounds(enemy, { weaponId: 'cryo', parallel: 1, color: '#a6d4ff', radius: 4, chill: 1 });
  const bullet = state.bullets[0];
  const flight = Math.hypot(enemy.x - state.pilot.x, enemy.y - state.pilot.y) / 560;
  const crawlY = enemy.y + game.chillSpeedFactor(enemy) * enemy.speed * flight;
  const rawY = enemy.y + enemy.speed * flight;
  const crawlX = enemy.originX + Math.sin(((enemy.time || 0) + flight) * .8) * 16;
  const crawlAngle = Math.atan2(crawlY - state.pilot.y, crawlX - state.pilot.x);
  const rawAngle = Math.atan2(rawY - state.pilot.y, crawlX - state.pilot.x);
  const shotAngle = Math.atan2(bullet.vy, bullet.vx);
  assert.ok(Math.abs(shotAngle - crawlAngle) < Math.abs(shotAngle - rawAngle), 'the volley leads the crawl, not the spawn speed');
});

test('aimed rounds and leak warnings follow a frost field pulse', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build.absolute = 1;
  state.enemies.length = 0;
  const runner = visibleEnemy(game, 'runner', 240, 220);
  runner.speed = 80; runner.hp = runner.maxHp = 100000; runner.time = 0;
  const flight = Math.hypot(runner.x - state.pilot.x, runner.y - state.pilot.y) / 560;
  const openY = runner.y + runner.speed * flight;
  game.openZero(runner.x, runner.y);
  const lead = game.leadPoint(runner, flight);
  assert.ok(flight > game.ZERO_PULSE, 'the field pulses before the round arrives: ' + flight);
  assert.ok(lead.y < openY - 2, 'the lead slows once the frost pulse lands: ' + lead.y + ' vs ' + openY);

  const warn = createGame(); warn.chooseWeapon('cryo'); const warnState = warn.getState();
  warnState.spawnClock = 1e9; warnState.build.absolute = 1; warnState.enemies.length = 0;
  const late = visibleEnemy(warn, 'runner', 240, 545);
  late.speed = 55; late.hp = late.maxHp = 100000;
  assert.equal(warn.leakingSoon(late), true, 'an unchilled runner near the line still warns');
  warn.openZero(late.x, late.y);
  assert.equal(warn.leakingSoon(late), false, 'a runner the field will crawl stays quiet past the warning window');
});

test('a frost pulse reads the swayed hull, not the lane', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build.absolute = 1;
  state.enemies.length = 0;
  const fieldX = 240, fieldY = 300;
  const runner = visibleEnemy(game, 'runner', fieldX + 130 + 10 + 4, fieldY);
  runner.speed = 80; runner.hp = runner.maxHp = 100000;
  // At the pulse, sway carries this lane back inside the field even though the lane itself sits outside.
  runner.time = 2.356 - game.ZERO_PULSE;
  game.openZero(fieldX, fieldY);
  const flight = game.interceptTime(runner);
  const openY = runner.y + runner.speed * flight;
  const lead = game.leadPoint(runner, flight);
  assert.ok(Math.hypot(runner.originX - fieldX, runner.y - fieldY) > 130 + runner.radius, 'the lane sits outside the field');
  assert.ok(lead.y < openY - 2, 'the swayed hull still takes the frost pulse: ' + lead.y + ' vs ' + openY);
});

test('aimed rounds and leak warnings follow a frost field that plants in flight', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build.absolute = 1;
  state.enemies.length = 0;
  const neighbour = visibleEnemy(game, 'runner', 230, 220);
  const target = visibleEnemy(game, 'runner', 310, 220);
  neighbour.speed = target.speed = 80;
  neighbour.hp = neighbour.maxHp = 100000; target.hp = target.maxHp = 100000;
  neighbour.time = target.time = 0;
  game.applyChill(neighbour, 1); game.applyChill(neighbour, 1);
  assert.equal(neighbour.frozen, false, 'the neighbour is one pulse from the crawl');
  game.openZero(120, 220);
  state.zeros[0].clock = .08;
  const flight = game.interceptTime(target);
  const openY = target.y + target.speed * flight;
  assert.ok(Math.hypot(target.originX - 120, target.y - 220) > 130 + target.radius, 'the target starts outside the open field');
  const lead = game.leadPoint(target, flight);
  assert.ok(flight > .08 + game.ZERO_PULSE, 'the planted field pulses before the round arrives: ' + flight);
  assert.ok(lead.y < openY - 2, 'the lead slows once the neighbour plants a field on the target: ' + lead.y + ' vs ' + openY);

  const warn = createGame(); warn.chooseWeapon('cryo'); const warnState = warn.getState();
  warnState.spawnClock = 1e9; warnState.build.absolute = 1; warnState.enemies.length = 0;
  const lateNeighbour = visibleEnemy(warn, 'runner', 230, 545);
  const late = visibleEnemy(warn, 'runner', 310, 545);
  lateNeighbour.speed = late.speed = 55;
  lateNeighbour.hp = lateNeighbour.maxHp = 100000; late.hp = late.maxHp = 100000;
  lateNeighbour.time = late.time = 0;
  warn.applyChill(lateNeighbour, 1); warn.applyChill(lateNeighbour, 1);
  assert.equal(warn.leakingSoon(late), true, 'an unchilled runner near the line still warns');
  warn.openZero(120, 545);
  warnState.zeros[0].clock = .08;
  assert.equal(warn.leakingSoon(late), false, 'a runner the planted field will crawl stays quiet past the warning window');
});

test('aimed rounds lead magnet pull and a collapse well', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const prey = visibleEnemy(game, 'tank', 180, 280);
  const magnet = visibleEnemy(game, 'drone', 280, 280);
  prey.speed = magnet.speed = 0; prey.hp = prey.maxHp = 100000; magnet.hp = magnet.maxHp = 100000;
  game.applyGravity(magnet, game.GRAVITY_MAX);
  const flight = Math.hypot(prey.x - state.pilot.x, prey.y - state.pilot.y) / 560;
  const haul = game.haulLead(prey, flight);
  assert.ok(haul.x > 8, 'a charged neighbour hauls the aim target during the flight: ' + haul.x);
  game.fireRounds(prey, { weaponId: 'gravity', parallel: 1, charges: 1, color: '#c3a9ff', radius: 4 });
  const bullet = state.bullets[0];
  const nowAngle = Math.atan2(prey.y - state.pilot.y, prey.x - state.pilot.x);
  const lead = game.leadPoint(prey, flight);
  const leadAngle = Math.atan2(lead.y - state.pilot.y, lead.x - state.pilot.x);
  const shotAngle = Math.atan2(bullet.vy, bullet.vx);
  assert.ok(Math.abs(shotAngle - leadAngle) < Math.abs(shotAngle - nowAngle), 'the volley leads the magnet haul');

  const wellGame = createGame(); wellGame.chooseWeapon('gravity'); const wellState = wellGame.getState();
  wellState.spawnClock = 1e9; wellGame.element('auto-fire').checked = false;
  wellState.build = { gravity: wellGame.weapons.gravity.max, blast: 1, singularity: 1 };
  wellState.enemies.length = 0;
  const held = visibleEnemy(wellGame, 'tank', 260, 280);
  held.speed = 0; held.hp = held.maxHp = 100000;
  wellGame.openWell(240, 360);
  const wellFlight = Math.hypot(held.x - wellState.pilot.x, held.y - wellState.pilot.y) / 560;
  const wellHaul = wellGame.haulLead(held, wellFlight);
  assert.ok(wellHaul.y > 4, 'a live well hauls the aim target during the flight: ' + wellHaul.y);

  const coreGame = createGame(); coreGame.chooseWeapon('gravity'); const coreState = coreGame.getState();
  coreState.spawnClock = 1e9; coreGame.element('auto-fire').checked = false;
  coreState.build = { gravity: coreGame.weapons.gravity.max, blast: 1, singularity: 1 };
  coreState.enemies.length = 0;
  const core = visibleEnemy(coreGame, 'drone', 240, 200);
  const prey = visibleEnemy(coreGame, 'tank', 240, 450);
  core.speed = prey.speed = 0; core.hp = core.maxHp = 100000; prey.hp = prey.maxHp = 100000;
  const coreFlight = Math.hypot(prey.x - coreState.pilot.x, prey.y - coreState.pilot.y) / 560;
  const cold = coreGame.haulLead(prey, coreFlight);
  coreGame.openWell(240, 200);
  const charged = coreGame.haulLead(prey, coreFlight);
  assert.ok(Math.abs(cold.y) < 1, 'an uncharged hull leaves the far prey still: ' + cold.y);
  assert.ok(charged.y < cold.y - 4, 'a well core charges that hull, and the new magnet hauls the prey: ' + charged.y);

  const siege = createGame(); siege.chooseWeapon('gravity'); const siegeState = siege.getState();
  siegeState.spawnClock = 1e9; siege.element('auto-fire').checked = false;
  siegeState.build = { gravity: siege.weapons.gravity.max, blast: 1, singularity: 1 };
  siegeState.enemies.length = 0;
  const carrier = visibleEnemy(siege, 'boss', 240, 180);
  carrier.speed = 0; carrier.hp = carrier.maxHp = 100000; carrier.attackClock = 1e9;
  siege.openWell(240, 340);
  const siegeFlight = Math.hypot(carrier.x - siegeState.pilot.x, carrier.y - siegeState.pilot.y) / 560;
  const siegeHaul = siege.haulLead(carrier, siegeFlight);
  assert.ok(siegeHaul.y <= 0, 'a well below a siege hull does not lead it toward the outpost: ' + siegeHaul.y);
});

test('aimed rounds lead magnet pull along the walking pile', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const prey = visibleEnemy(game, 'tank', 180, 280);
  const magnet = visibleEnemy(game, 'drone', 180, 370);
  prey.hp = prey.maxHp = 100000; magnet.hp = magnet.maxHp = 100000; magnet.speed = 0;
  game.applyGravity(magnet, game.GRAVITY_MAX);
  const flight = Math.hypot(prey.x - state.pilot.x, prey.y - state.pilot.y) / 560;
  prey.speed = 0;
  const still = game.haulLead(prey, flight);
  prey.speed = 90;
  const walking = game.haulLead(prey, flight);
  assert.ok(walking.y > still.y + 1, 'a walking hull closes on the magnet below, so the haul grows: ' + walking.y + ' vs ' + still.y);

  const edge = createGame(); edge.chooseWeapon('gravity'); const edgeState = edge.getState();
  edgeState.spawnClock = 1e9; edge.element('auto-fire').checked = false;
  edgeState.enemies.length = 0;
  const magnet = visibleEnemy(edge, 'drone', 240, 400);
  const outside = visibleEnemy(edge, 'tank', 240, 400 - edge.gravityPullRange() - 1);
  magnet.speed = 0; outside.speed = 120; magnet.hp = magnet.maxHp = 100000; outside.hp = outside.maxHp = 100000;
  magnet.time = outside.time = 0;
  edge.applyGravity(magnet, edge.GRAVITY_MAX);
  assert.ok(Math.hypot(outside.x - magnet.x, outside.y - magnet.y) > edge.gravityPullRange(), 'the tank starts outside pull range');
  const stepHaul = edge.haulLead(outside, 1 / 60);
  assert.ok(Math.abs(stepHaul.y) < 0.5, 'the pull reads the spacing before the walk, so a hull still outside range is not hauled yet: ' + stepHaul.y);
  game.fireRounds(prey, { weaponId: 'gravity', parallel: 1, charges: 1, color: '#c3a9ff', radius: 4 });
  const bullet = state.bullets[0];
  const lead = game.leadPoint(prey, flight);
  const leadAngle = Math.atan2(lead.y - state.pilot.y, lead.x - state.pilot.x);
  const stillY = prey.y + prey.speed * flight + still.y;
  const stillAngle = Math.atan2(stillY - state.pilot.y, lead.x - state.pilot.x);
  const shotAngle = Math.atan2(bullet.vy, bullet.vx);
  assert.ok(Math.abs(shotAngle - leadAngle) < Math.abs(shotAngle - stillAngle), 'the volley leads the walking haul, not the still pile');

  const reboundGame = createGame(); reboundGame.chooseWeapon('gravity'); const reboundState = reboundGame.getState();
  reboundState.spawnClock = 1e9; reboundGame.element('auto-fire').checked = false;
  reboundState.enemies.length = 0;
  const tossed = visibleEnemy(reboundGame, 'tank', 180, 280);
  const puller = visibleEnemy(reboundGame, 'drone', 280, 280);
  tossed.speed = puller.speed = 0; tossed.hp = tossed.maxHp = 100000; puller.hp = puller.maxHp = 100000;
  reboundGame.applyGravity(puller, reboundGame.GRAVITY_MAX);
  const tossFlight = Math.hypot(tossed.x - reboundState.pilot.x, tossed.y - reboundState.pilot.y) / 560;
  const heldHaul = reboundGame.haulLead(tossed, tossFlight);
  tossed.vx = -220;
  const tossedHaul = reboundGame.haulLead(tossed, tossFlight);
  assert.ok(heldHaul.x > 4, 'a still hull is hauled toward the magnet: ' + heldHaul.x);
  assert.ok(tossedHaul.x < heldHaul.x - 1, 'a hull rebounding away from the magnet is hauled less: ' + tossedHaul.x + ' vs ' + heldHaul.x);
});

test('aimed rounds lead a rebound that starts from a charged squeeze', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const left = visibleEnemy(game, 'tank', 220, 280);
  const right = visibleEnemy(game, 'tank', 236, 280);
  left.speed = right.speed = 0; left.hp = left.maxHp = 100000; right.hp = right.maxHp = 100000;
  left.time = right.time = 0;
  const flight = Math.hypot(left.x - state.pilot.x, left.y - state.pilot.y) / 560;
  const shoved = game.leadPoint(left, flight);
  game.applyGravity(right, game.GRAVITY_MAX);
  const squeezed = game.leadPoint(left, flight);
  assert.ok(Math.hypot(squeezed.x - shoved.x, squeezed.y - shoved.y) > 2, 'a charged squeeze rebounds the lead off the plain separation: ' + squeezed.x + ',' + squeezed.y + ' vs ' + shoved.x + ',' + shoved.y);
});

test('aimed rounds read Gravity haul against the swayed hull the frame still shows', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const left = visibleEnemy(game, 'tank', 200, 280);
  const right = visibleEnemy(game, 'tank', 238.6, 280);
  const magnet = visibleEnemy(game, 'drone', 219.3, 280);
  left.speed = right.speed = magnet.speed = 0;
  left.hp = left.maxHp = right.hp = right.maxHp = magnet.hp = magnet.maxHp = 100000;
  left.time = right.time = magnet.time = 0;
  game.applyGravity(magnet, game.GRAVITY_MAX);
  assert.ok(Math.hypot(right.x - left.x, right.y - left.y) > left.radius + right.radius, 'the tanks start clear of each other');
  const predicted = game.haulLead(left, 1 / 60);
  const start = left.originX;
  game.update(1 / 60);
  const live = left.originX - start;
  assert.ok(live > 0.4, 'the live frame hauls the left tank toward the magnet: ' + live);
  assert.ok(Math.abs(predicted.x - live) < 0.2, 'the lead reads the swayed hull the frame still shows: ' + predicted.x + ' vs ' + live);

  const wardenGame = createGame(); wardenGame.chooseWeapon('gravity'); const wardenState = wardenGame.getState();
  wardenState.spawnClock = 1e9; wardenGame.element('auto-fire').checked = false;
  wardenState.enemies.length = 0;
  const puller = visibleEnemy(wardenGame, 'drone', 120, 280);
  const warden = visibleEnemy(wardenGame, 'warden', 382, 280);
  puller.speed = warden.speed = 0; puller.hp = puller.maxHp = 100000; warden.hp = warden.maxHp = 100000;
  const peak = Math.asin(.5) / .55;
  puller.time = warden.time = peak;
  puller.x = puller.originX + Math.sin(peak * .8) * 16;
  warden.x = warden.originX + Math.sin(peak * .55) * 28;
  wardenGame.applyGravity(puller, wardenGame.GRAVITY_MAX);
  assert.ok(Math.hypot(warden.x - puller.x, warden.y - puller.y) < wardenGame.gravityPullRange(), 'the swayed warden starts inside pull range');
  const carrierX = warden.originX + Math.sin(peak * .8) * 45;
  assert.ok(Math.hypot(carrierX - puller.x, 0) > wardenGame.gravityPullRange(), 'a carrier sway would sit outside that range');
  const wardenHaul = wardenGame.haulLead(warden, .2);
  assert.ok(wardenHaul.x < -1, 'the lead hauls the warden on its own sway, not a carrier sway: ' + wardenHaul.x);
});

test('aimed rounds lead Gravity separation along the overlapping pile', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const left = visibleEnemy(game, 'tank', 220, 280);
  const right = visibleEnemy(game, 'tank', 236, 280);
  left.speed = right.speed = 0; left.hp = left.maxHp = 100000; right.hp = right.maxHp = 100000;
  left.time = right.time = 0;
  const flight = Math.hypot(left.x - state.pilot.x, left.y - state.pilot.y) / 560;
  const piled = game.leadPoint(left, flight);
  state.enemies.length = 1;
  const alone = game.leadPoint(left, flight);
  assert.ok(piled.x < alone.x - 2, 'an overlapping neighbour shoves the lead off the still lane: ' + piled.x + ' vs ' + alone.x);
});

test('aimed rounds lead damped Gravity rebound and hold a siege lane', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 240, 260);
  tank.speed = 0; tank.hp = tank.maxHp = 100000; tank.time = 0;
  tank.vx = 180; tank.vy = 140;
  const flight = Math.hypot(tank.x - state.pilot.x, tank.y - state.pilot.y) / 560;
  const rebound = game.collisionLead(tank, flight);
  const rawX = tank.vx * flight, rawY = tank.vy * flight;
  assert.ok(rebound.x > 8, 'a rebounding hull still travels during the flight: ' + rebound.x);
  assert.ok(rebound.x < rawX - 8, 'the lead follows the damped rebound, not the launch speed: ' + rebound.x + ' vs ' + rawX);
  assert.ok(rebound.y > 8, 'a downward rebound still leads down the lane: ' + rebound.y);
  assert.ok(rebound.y < rawY - 8, 'downward rebound damps before the round arrives: ' + rebound.y + ' vs ' + rawY);
  tank.x = tank.originX = 450; tank.vx = 300; tank.vy = 0;
  const edgeFlight = Math.hypot(tank.x - state.pilot.x, tank.y - state.pilot.y) / 560;
  const edge = game.collisionLead(tank, edgeFlight);
  assert.ok(tank.originX + edge.x <= 480 - tank.radius + 1e-6, 'a rebound lead stays on the lane: ' + (tank.originX + edge.x));
  assert.ok(edge.x < 300 * edgeFlight - 4, 'the lane stops the rebound before the open travel: ' + edge.x);
  game.fireRounds(tank, { weaponId: 'gravity', parallel: 1, charges: 1, color: '#c3a9ff', radius: 4 });
  const bullet = state.bullets[0];
  const nowAngle = Math.atan2(tank.y - state.pilot.y, tank.x - state.pilot.x);
  const lead = game.leadPoint(tank, flight);
  const leadAngle = Math.atan2(lead.y - state.pilot.y, lead.x - state.pilot.x);
  const shotAngle = Math.atan2(bullet.vy, bullet.vx);
  assert.ok(Math.abs(shotAngle - leadAngle) < Math.abs(shotAngle - nowAngle), 'the volley leads the damped rebound');

  state.enemies.length = 0;
  const carrier = visibleEnemy(game, 'boss', 240, 180);
  carrier.speed = 0; carrier.hp = carrier.maxHp = 100000; carrier.attackClock = 1e9; carrier.time = 0;
  carrier.vx = 0; carrier.vy = 160;
  const siegeFlight = Math.hypot(carrier.x - state.pilot.x, carrier.y - state.pilot.y) / 560;
  const siegeLead = game.collisionLead(carrier, siegeFlight);
  assert.ok(siegeLead.y <= 0, 'aimed lead does not carry a siege hull toward the outpost on rebound: ' + siegeLead.y);
});

test('a tank and a lancer mark the wind-up they have left', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 180, 560);
  tank.breach = 'windup'; tank.telegraph = .25; tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const lancer = visibleEnemy(game, 'lancer', 300, 300);
  lancer.diving = 'windup'; lancer.telegraph = .21; lancer.speed = 0; lancer.hp = lancer.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const rings = game.arcs().slice(drawn);
  assert.ok(rings.some(arc => Math.hypot(arc[0], arc[1]) < 1 && Math.abs(arc[2] - (tank.radius + 17)) < .01), 'half a tank wind-up draws the remaining ring');
  assert.ok(rings.some(arc => Math.hypot(arc[0], arc[1]) < 1 && Math.abs(arc[2] - (lancer.radius + 17)) < .01), 'half a lancer wind-up draws the remaining ring');
});

test('a hull a splash volley will catch keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const target = visibleEnemy(game, 'drone', 240, 220);
  target.speed = 0; target.hp = target.maxHp = 100000;
  const tank = visibleEnemy(game, 'tank', 240 + game.cryoSplashRadius() + 10, 220);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  assert.equal(game.weaponTarget(), target);
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 26)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside the splash keeps a catch ring');
});

test('a splash catch follows the lead', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const target = visibleEnemy(game, 'boss', 240, 180);
  target.speed = 90; target.hp = target.maxHp = 100000; target.attackClock = 1e9;
  const lead = game.aimLeadPoint(target);
  const tank = visibleEnemy(game, 'tank', lead.x + game.cryoSplashRadius() + 10, lead.y);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  assert.equal(game.weaponTarget(), target);
  assert.ok(Math.hypot(tank.x - target.x, tank.y - target.y) > game.cryoSplashRadius() + tank.radius, 'the tank sits outside the splash around the live hull');
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 26)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside the lead splash keeps a catch ring');
});

test('a hull a live splash round will catch keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const aimed = visibleEnemy(game, 'drone', 240, 480);
  aimed.speed = 0; aimed.hp = aimed.maxHp = 100000;
  const struck = visibleEnemy(game, 'drone', 120, 180);
  struck.speed = 0; struck.hp = struck.maxHp = 100000;
  const tank = visibleEnemy(game, 'tank', 120 + game.cryoSplashRadius() + 10, 180);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  assert.equal(game.weaponTarget(), aimed);
  state.bullets.push({ x: struck.x, y: struck.y, vx: 0, vy: -560, life: 2, damage: 10, splash: game.cryoSplashRadius(),
    pierce: 0, hitEnemies: new Set(), radius: 3, color: '#9cdcff', weaponId: 'cryo', enemy: false });
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 26)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside a live splash keeps a catch ring');
});

test('aimed rounds lead a breach and a dive wind-up', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 240, 360);
  tank.speed = 22; tank.hp = tank.maxHp = 100000; tank.breach = true; tank.time = 0;
  game.fireRounds(tank, { weaponId: 'blaster', parallel: 1, damage: 40 });
  const bullet = state.bullets[0];
  const flight = Math.hypot(tank.x - state.pilot.x, tank.y - state.pilot.y) / 560;
  const swayX = tank.originX + Math.sin(flight * .8) * 16;
  const breachAngle = Math.atan2(tank.y + tank.speed * 1.85 * flight - state.pilot.y, swayX - state.pilot.x);
  const walkAngle = Math.atan2(tank.y + tank.speed * flight - state.pilot.y, swayX - state.pilot.x);
  const shotAngle = Math.atan2(bullet.vy, bullet.vx);
  assert.ok(Math.abs(shotAngle - breachAngle) < Math.abs(shotAngle - walkAngle), 'the volley leads the breach pace');

  state.bullets.length = 0;
  state.enemies.length = 0;
  const lancer = visibleEnemy(game, 'lancer', 240, 280);
  lancer.speed = 28; lancer.hp = lancer.maxHp = 100000; lancer.diving = 'windup'; lancer.telegraph = 2; lancer.time = 0;
  game.fireRounds(lancer, { weaponId: 'blaster', parallel: 1, damage: 40 });
  const diveShot = state.bullets[0];
  const diveFlight = Math.hypot(lancer.x - state.pilot.x, lancer.y - state.pilot.y) / 560;
  const diveX = lancer.originX + Math.sin(diveFlight * 1.1) * 8;
  const windupAngle = Math.atan2(lancer.y + lancer.speed * .35 * diveFlight - state.pilot.y, diveX - state.pilot.x);
  const diveWalk = Math.atan2(lancer.y + lancer.speed * diveFlight - state.pilot.y, diveX - state.pilot.x);
  const diveAngle = Math.atan2(diveShot.vy, diveShot.vx);
  assert.ok(Math.abs(diveAngle - windupAngle) < Math.abs(diveAngle - diveWalk), 'the volley leads the dive wind-up crawl');
});

test('aimed rounds lead a breach or dive that starts during the flight', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 80, 480);
  tank.speed = 60; tank.hp = tank.maxHp = 100000; tank.breach = 'windup'; tank.telegraph = .08; tank.time = 0;
  const flight = Math.hypot(tank.x - state.pilot.x, tank.y - state.pilot.y) / 560;
  assert.ok(flight > tank.telegraph, 'the breach starts before the round arrives: ' + flight);
  const lead = game.leadPoint(tank, flight);
  const windupY = tank.y + tank.speed * flight;
  assert.ok(lead.y > windupY + 4, 'the lead carries the breach that starts in flight: ' + lead.y + ' vs ' + windupY);
  game.fireRounds(tank, { weaponId: 'blaster', parallel: 1, damage: 40 });
  const bullet = state.bullets[0];
  const leadAngle = Math.atan2(lead.y - state.pilot.y, lead.x - state.pilot.x);
  const windupAngle = Math.atan2(windupY - state.pilot.y, lead.x - state.pilot.x);
  const shotAngle = Math.atan2(bullet.vy, bullet.vx);
  assert.ok(Math.abs(shotAngle - leadAngle) < Math.abs(shotAngle - windupAngle), 'the volley leads the breach that starts in flight');

  state.bullets.length = 0;
  state.enemies.length = 0;
  const lancer = visibleEnemy(game, 'lancer', 120, 300);
  lancer.speed = 0; lancer.hp = lancer.maxHp = 100000; lancer.diving = 'windup'; lancer.telegraph = .08; lancer.time = 0;
  state.pilot.x = 320;
  const diveFlight = Math.hypot(lancer.x - state.pilot.x, lancer.y - state.pilot.y) / 560;
  assert.ok(diveFlight > lancer.telegraph, 'the dive starts before the round arrives: ' + diveFlight);
  const diveLead = game.leadPoint(lancer, diveFlight);
  assert.ok(diveLead.x > lancer.x + 8, 'the lead carries the dive that starts in flight: ' + diveLead.x);
  game.fireRounds(lancer, { weaponId: 'blaster', parallel: 1, damage: 40 });
  const diveShot = state.bullets[0];
  const diveLeadAngle = Math.atan2(diveLead.y - state.pilot.y, diveLead.x - state.pilot.x);
  const heldAngle = Math.atan2(lancer.y - state.pilot.y, lancer.x - state.pilot.x);
  const diveShotAngle = Math.atan2(diveShot.vy, diveShot.vx);
  assert.ok(Math.abs(diveShotAngle - diveLeadAngle) < Math.abs(diveShotAngle - heldAngle), 'the volley leads the dive that starts in flight');
});

test('aimed rounds stop the lead at the outpost line', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const runner = visibleEnemy(game, 'runner', 240, 600);
  runner.speed = 280; runner.hp = runner.maxHp = 100000; runner.time = 0;
  const flight = Math.hypot(runner.x - state.pilot.x, runner.y - state.pilot.y) / 560;
  const rawY = runner.y + runner.speed * flight;
  assert.ok(rawY > 623, 'the walk would carry the lead past the outpost: ' + rawY);
  const lead = game.leadPoint(runner, flight);
  assert.equal(lead.y, 623, 'the lead stops on the outpost line');
  game.fireRounds(runner, { weaponId: 'blaster', parallel: 1, damage: 40 });
  const bullet = state.bullets[0];
  const shotLead = game.leadPoint(runner, game.interceptTime(runner));
  const lineAngle = Math.atan2(623 - state.pilot.y, shotLead.x - state.pilot.x);
  const pastAngle = Math.atan2(rawY - state.pilot.y, shotLead.x - state.pilot.x);
  const shotAngle = Math.atan2(bullet.vy, bullet.vx);
  assert.ok(Math.abs(shotAngle - lineAngle) < Math.abs(shotAngle - pastAngle), 'the volley aims at the outpost line');
});

test('aimed rounds lead the intercept, not the hull where it stands', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const runner = visibleEnemy(game, 'runner', 240, 400);
  runner.speed = 160; runner.hp = runner.maxHp = 100000; runner.time = 0;
  const standFlight = Math.hypot(runner.x - state.pilot.x, runner.y - state.pilot.y) / 560;
  const intercept = game.interceptTime(runner);
  assert.ok(intercept < standFlight - .01, 'a closing runner shortens the flight: ' + intercept + ' vs ' + standFlight);
  game.fireRounds(runner, { weaponId: 'blaster', parallel: 1, damage: 40 });
  const bullet = state.bullets[0];
  const lead = game.leadPoint(runner, intercept);
  const stand = game.leadPoint(runner, standFlight);
  const leadAngle = Math.atan2(lead.y - state.pilot.y, lead.x - state.pilot.x);
  const standAngle = Math.atan2(stand.y - state.pilot.y, stand.x - state.pilot.x);
  const shotAngle = Math.atan2(bullet.vy, bullet.vx);
  assert.ok(Math.abs(shotAngle - leadAngle) < Math.abs(shotAngle - standAngle), 'the volley leads the intercept');
});

test('a bullet weapon faces the lead point', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const runner = visibleEnemy(game, 'runner', 180, 220);
  runner.speed = 0; runner.hp = runner.maxHp = 100000; runner.time = 0.4;
  game.update(1 / 60);
  const flight = game.interceptTime(runner);
  const lead = game.leadPoint(runner, flight);
  const leadAngle = Math.atan2(lead.y - state.pilot.y, lead.x - state.pilot.x);
  const nowAngle = Math.atan2(runner.y - state.pilot.y, runner.x - state.pilot.x);
  assert.ok(Math.abs(state.pilot.angle - leadAngle) < Math.abs(state.pilot.angle - nowAngle), 'the barrel faces the lead, not the hull');
});

test('mines face the lead point so the rear drop follows the coming path', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const runner = visibleEnemy(game, 'runner', 180, 220);
  runner.speed = 0; runner.hp = runner.maxHp = 100000; runner.time = 0.4;
  game.update(1 / 60);
  const flight = game.interceptTime(runner);
  const lead = game.leadPoint(runner, flight);
  const leadAngle = Math.atan2(lead.y - state.pilot.y, lead.x - state.pilot.x);
  const nowAngle = Math.atan2(runner.y - state.pilot.y, runner.x - state.pilot.x);
  assert.ok(Math.abs(state.pilot.angle - leadAngle) < Math.abs(state.pilot.angle - nowAngle), 'the mine layer faces the lead, not the hull');
});

test('the next mine drop marks the blast it will open', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const rest = game.mineRest(game.nextMineDrops()[0]);
  const tank = visibleEnemy(game, 'tank', rest.x + game.mineRadius() + 10, rest.y);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const rings = game.arcs().slice(drawn);
  assert.ok(rings.some(arc => Math.hypot(arc[0] - rest.x, arc[1] - rest.y) < 1 && Math.abs(arc[2] - game.mineRadius()) < .01), 'the coming drop marks the blast it will open');
  assert.ok(rings.some(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 5)) < .01), 'a tank whose edge sits inside that coming blast keeps a catch ring');
});

test('the next mine drop marks the time it has left', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.weapons[0].cooldown = .5;
  const rest = game.mineRest(game.nextMineDrops()[0]);
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - rest.x, arc[1] - rest.y) < 1 && Math.abs(arc[2] - 13) < .01);
  assert.ok(ring, 'half a drop cooldown draws the remaining ring outside the rest mark');
});

test('mines mark the next rear drop on a clear lane', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  assert.equal(game.weaponTarget(), null);
  assert.equal(game.mineDropNow(), true, 'a clear lane still shows the coming drop');
  const rest = game.mineRest(game.nextMineDrops()[0]);
  game.draw();
  const mark = game.arcs().find(arc => Math.abs(arc[2] - 8) < .01 && Math.hypot(arc[0] - rest.x, arc[1] - rest.y) < 1);
  assert.ok(mark, 'the clear-lane drop is marked at ' + rest.x + ',' + rest.y);
});

test('mines mark the next rear drop', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const runner = visibleEnemy(game, 'runner', 180, 220);
  runner.speed = 0; runner.hp = runner.maxHp = 100000; runner.time = 0.4;
  game.update(1 / 60);
  assert.equal(game.mineDropNow(), true);
  const drop = game.nextMineDrops()[0];
  game.draw();
  const mark = game.arcs().find(arc => Math.abs(arc[2] - 8) < .01 && Math.hypot(arc[0] - drop.x, arc[1] - drop.y) < 1);
  assert.ok(mark, 'the next drop is marked at ' + drop.x + ',' + drop.y);
});

test('a rolling charge marks the blast it will open where it stops', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  game.dropMine({ x: 240, y: 360, vx: 0, vy: -80, radius: game.mineRadius(), damage: game.mineDamage(), arm: .45, sub: false });
  const mine = state.mines[0];
  const rest = game.mineRest(mine);
  const tank = visibleEnemy(game, 'tank', rest.x + game.mineRadius() + 10, rest.y);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const rings = game.arcs().slice(drawn);
  assert.ok(rings.some(arc => Math.hypot(arc[0] - rest.x, arc[1] - rest.y) < 1 && Math.abs(arc[2] - game.mineRadius()) < .01), 'the rolling charge marks the blast it will open at rest');
  assert.ok(rings.some(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 5)) < .01), 'a tank whose edge sits inside that coming blast keeps a catch ring');
});

test('a rolling charge stays marked where it will stop and arm', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  game.dropMine({ x: 240, y: 360, vx: 0, vy: -80, radius: 16, damage: 20, arm: .45, sub: false });
  const mine = state.mines[0];
  const rest = game.mineRest(mine);
  assert.ok(Math.hypot(rest.x - mine.x, rest.y - mine.y) > 8, 'the rolling charge will travel before it arms');
  const drawn = game.arcs().length;
  game.draw();
  const mark = game.arcs().slice(drawn).find(arc => Math.abs(arc[2] - 8) < .01 && Math.hypot(arc[0] - rest.x, arc[1] - rest.y) < 1);
  assert.ok(mark, 'the rolling charge is marked at its rest: ' + rest.x + ',' + rest.y);
});

test('a moving mine drop is marked where the charge will arm', () => {
  const game = createGame(); game.chooseWeapon('mines'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const runner = visibleEnemy(game, 'runner', 180, 220);
  runner.speed = 0; runner.hp = runner.maxHp = 100000; runner.time = 0.4;
  state.pilot.x = 240; state.pilot.y = 420;
  game.move(240, 300);
  game.update(1 / 60);
  const drop = game.nextMineDrops()[0];
  const rest = game.mineRest(drop);
  assert.ok(Math.hypot(drop.vx, drop.vy) > 20, 'the coming drop inherits the defender momentum');
  assert.ok(Math.hypot(rest.x - drop.x, rest.y - drop.y) > 8, 'a moving drop rolls away from the rear mark: ' + rest.x + ',' + rest.y);
  game.draw();
  const mark = game.arcs().find(arc => Math.abs(arc[2] - 8) < .01 && Math.hypot(arc[0] - rest.x, arc[1] - rest.y) < 1);
  assert.ok(mark, 'the arming point is marked at ' + rest.x + ',' + rest.y);
  game.dropMine({ ...drop });
  const mine = state.mines[0];
  for (let tick = 0; tick < 180 && Math.hypot(mine.vx || 0, mine.vy || 0) > 1e-6; tick++) game.update(1 / 60);
  assert.ok(Math.hypot(mine.x - rest.x, mine.y - rest.y) < 1.5, 'the live charge stops on the marked rest: ' + mine.x + ',' + mine.y + ' vs ' + rest.x + ',' + rest.y);
});

test('frost, charge, and Volatile rings sit on the lead point', () => {
  const cryo = createGame(); cryo.chooseWeapon('cryo'); const cryoState = cryo.getState(); cryoState.spawnClock = 1e9;
  cryo.element('auto-fire').checked = false;
  cryoState.enemies.length = 0;
  const chilled = visibleEnemy(cryo, 'runner', 180, 220);
  chilled.speed = 0; chilled.hp = chilled.maxHp = 100000; chilled.time = 0.4;
  const cryoLead = cryo.aimLeadPoint(chilled);
  assert.ok(Math.abs(cryoLead.x - chilled.x) > 4, 'the lead sits ahead of the swaying hull: ' + cryoLead.x + ' vs ' + chilled.x);
  assert.equal(cryo.cryoBurstNow(), true);
  assert.doesNotThrow(() => cryo.draw());
  const cryoRing = cryo.arcs().find(arc => Math.abs(arc[2] - cryo.cryoSplashRadius()) < .01);
  assert.ok(cryoRing, 'the frost ring is drawn');
  assert.ok(Math.hypot(cryoRing[0] - cryoLead.x, cryoRing[1] - cryoLead.y) < Math.hypot(cryoRing[0] - chilled.x, cryoRing[1] - chilled.y), 'the frost ring sits on the lead');

  const gravity = createGame(); gravity.chooseWeapon('gravity'); const gravityState = gravity.getState(); gravityState.spawnClock = 1e9;
  gravity.element('auto-fire').checked = false;
  gravityState.enemies.length = 0;
  const charged = visibleEnemy(gravity, 'runner', 180, 220);
  charged.speed = 0; charged.hp = charged.maxHp = 100000; charged.time = 0.4;
  const gravityLead = gravity.aimLeadPoint(charged);
  assert.ok(Math.abs(gravityLead.x - charged.x) > 4, 'the charge ring follows the lead: ' + gravityLead.x + ' vs ' + charged.x);
  assert.equal(gravity.gravityBurstNow(), true);
  assert.doesNotThrow(() => gravity.draw());
  const gravityRing = gravity.arcs().find(arc => Math.abs(arc[2] - gravity.gravitySplashRadius()) < .01);
  assert.ok(gravityRing, 'the charge ring is drawn');
  assert.ok(Math.hypot(gravityRing[0] - gravityLead.x, gravityRing[1] - gravityLead.y) < Math.hypot(gravityRing[0] - charged.x, gravityRing[1] - charged.y), 'the charge ring sits on the lead');

  const blast = createGame(); blast.chooseWeapon('blaster'); const blastState = blast.getState(); blastState.spawnClock = 1e9;
  blast.element('auto-fire').checked = false;
  blastState.enemies.length = 0;
  blastState.build.blast = 1;
  const caught = visibleEnemy(blast, 'runner', 180, 220);
  caught.speed = 0; caught.hp = caught.maxHp = 100000; caught.time = 0.4;
  const blastLead = blast.aimLeadPoint(caught);
  assert.ok(Math.abs(blastLead.x - caught.x) > 4, 'the Volatile ring follows the lead: ' + blastLead.x + ' vs ' + caught.x);
  assert.equal(blast.volatileBurstNow(), true);
  assert.doesNotThrow(() => blast.draw());
  const blastRing = blast.arcs().find(arc => Math.abs(arc[2] - blast.volatileSplashRadius()) < .01);
  assert.ok(blastRing, 'the Volatile ring is drawn');
  assert.ok(Math.hypot(blastRing[0] - blastLead.x, blastRing[1] - blastLead.y) < Math.hypot(blastRing[0] - caught.x, blastRing[1] - caught.y), 'the Volatile ring sits on the lead');
});

test('slow per stack scales with enemy max HP', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  const drone = visibleEnemy(game, 'drone', 200, 200);
  const tank = visibleEnemy(game, 'tank', 280, 200);
  const boss = visibleEnemy(game, 'boss', 240, 100);
  for (const enemy of [drone, tank, boss]) game.applyChill(enemy, 1);
  assert.ok(drone.chill > tank.chill, 'trash should slow faster than tanks');
  assert.ok(tank.chill > boss.chill, 'tanks should slow faster than bosses');
  assert.ok(drone.hp > 0 && tank.hp > 0 && boss.hp > 0, 'one stack must never kill');
});

test('enough slow stacks crawl a boss, then the gap executes it', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  const boss = visibleEnemy(game, 'boss', 240, 200);
  let stacks = 0;
  while (!boss.frozen && stacks < 200) { game.applyChill(boss, 1); stacks++; }
  assert.equal(boss.frozen, true, 'a boss reaches the crawl with enough stacks');
  assert.ok(stacks > 1, 'a boss should need more than one stack');
  assert.equal(boss.hp, boss.maxHp, 'the crawl must not kill a boss');
  assert.equal(game.cryoShatterGap(boss), 9, 'the pile shares one gap; a boss is slower to reach the crawl, not slower after it');
  const hp = boss.hp;
  while (boss.cryoStacks < boss.cryoFreezeStacks + game.cryoShatterGap(boss)) game.applyChill(boss, 1);
  assert.equal(boss.hp, hp, 'the gap itself does not deal damage');
  game.hit(boss, 0);
  assert.equal(boss.hp, 0, 'filling the shatter gap executes the boss');
});

test('frozen enemies stay crawling instead of shattering on their own', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  // A row of crawlers. They used to self-break after 0.9s; they now stay until the
  // shatter gap is filled, which is what keeps the pile on the field.
  const enemies = [];
  for (let i = 0; i < 5; i++) {
    const enemy = visibleEnemy(game, 'drone', 120 + i * 40, 200);
    enemy.speed = 40; enemy.hp = enemy.maxHp = 200;
    while (!enemy.frozen) game.applyChill(enemy, 1);
    enemies.push(enemy);
  }
  assert.ok(enemies.every(enemy => enemy.frozen));
  const hp = enemies.map(enemy => enemy.hp);
  for (let i = 0; i < 150; i++) game.update(1 / 60);
  assert.ok(enemies.every((enemy, index) => enemy.hp === hp[index] && enemy.frozen), 'crawlers should survive without more stacks');
});

test('a hit does not shatter a frozen enemy before the stack gap', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  const enemy = visibleEnemy(game, 'drone', 240, 300);
  enemy.speed = 40; enemy.hp = enemy.maxHp = 1000;
  while (!enemy.frozen) game.applyChill(enemy, 1);
  assert.equal(enemy.frozen, true);
  const hp = enemy.hp;
  game.hit(enemy, 5);
  assert.equal(enemy.frozen, true, 'a hit should leave the crawl in place');
  assert.equal(enemy.hp, hp - 5, 'the hit deals its own damage and nothing more');
});

test('absolute zero names its frost field on the panel', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState();
  state.spawnClock = 1e9;
  state.build = { cryo: game.weapons.cryo.max, blast: 1 };
  game.updateUI();
  const cryoTotal = game.element('shot-total').textContent;
  assert.equal(game.element('damage-stat').textContent, 'SLOW');
  assert.equal(game.element('shot-stat').textContent, '3×3');
  game.gainXP(18); game.requestUpgrade();
  state.choices = ['absolute']; game.chooseUpgrade('absolute');
  game.updateUI();
  assert.equal(game.element('damage-stat').textContent, 'FIELD ' + game.ZERO_RADIUS + 'px');
  assert.equal(game.element('shot-stat').textContent, '3×3 · FIELD');
  assert.notEqual(game.element('shot-total').textContent, cryoTotal);
  assert.ok(game.element('shot-total').textContent.includes(game.ZERO_RADIUS + ' px field'));
  assert.ok(game.evolutions.absolute.description.includes(String(game.ZERO_BURST_STACKS)));
  assert.equal(game.element('weapon-count').textContent, '1 WEAPON · ABSOLUTE ZERO');
  const details = game.element('loadout').children.filter(child => child.className === 'loadout-detail');
  assert.ok(details.length >= 1, 'the evolved core row names the field');
  assert.ok(details[0].textContent.includes('Frost field'));
  assert.match(details.map(line => line.textContent).join(' '), /Explodes in a 40 px radius/);
});

test('a crawl the next Cryo hit will start marks the coming frost field', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build = { cryo: game.weapons.cryo.max, blast: 1, absolute: 1 };
  const carrier = visibleEnemy(game, 'boss', 240, 180);
  carrier.speed = 16; carrier.hp = carrier.maxHp = 100000; carrier.attackClock = 1e9;
  while (!carrier.frozen) game.applyChill(carrier, 1);
  carrier.frozen = false;
  carrier.cryoStacks = Math.max(0, (carrier.cryoStacks || 0) - 2);
  carrier.chill = 0;
  assert.equal(carrier.frozen, false);
  const lead = game.aimLeadPoint(carrier);
  const tank = visibleEnemy(game, 'tank', lead.x + game.ZERO_RADIUS + 10, lead.y);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  assert.equal(game.weaponTarget(), carrier);
  const drawn = game.arcs().length;
  game.draw();
  const rings = game.arcs().slice(drawn);
  assert.ok(rings.some(arc => Math.hypot(arc[0] - lead.x, arc[1] - lead.y) < 1 && Math.abs(arc[2] - game.ZERO_RADIUS) < .01), 'the coming crawl marks the frost field it will plant');
  assert.ok(rings.some(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 11)) < .01), 'a tank whose edge sits inside that coming field keeps a catch ring');
});

test('a hull caught by a frost field keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build = { cryo: game.weapons.cryo.max, blast: 1, absolute: 1 };
  game.openZero(240, 320);
  const tank = visibleEnemy(game, 'tank', 240 + game.ZERO_RADIUS + 10, 320);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 11)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside the field keeps a catch ring');
});

test('a frozen hull the next Cryo hit will shatter keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 240, 240);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  while (!tank.frozen) game.applyChill(tank, 1);
  const need = tank.cryoFreezeStacks + game.cryoShatterGap();
  while (need - tank.cryoStacks > 2) game.applyChill(tank, 1);
  assert.ok(need - tank.cryoStacks <= 2, 'two stacks close the shatter gap');
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 41)) < .01);
  assert.ok(ring, 'a frozen tank the next Cryo hit will shatter keeps a ring');
});

test('a frozen hull a frost field will shatter keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0; state.build.absolute = 1;
  const tank = visibleEnemy(game, 'tank', 240, 320);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  while (!tank.frozen) game.applyChill(tank, 1);
  const need = tank.cryoFreezeStacks + game.cryoShatterGap();
  while (need - tank.cryoStacks > 5) game.applyChill(tank, 1);
  assert.ok(need - tank.cryoStacks > 2, 'the next Cryo hit still leaves stacks owed');
  game.openZero(tank.x, tank.y);
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 44)) < .01);
  assert.ok(ring, 'a frozen tank a frost field will shatter keeps a ring');
});

test('a frozen hull the coming frost field will shatter keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build = { cryo: game.weapons.cryo.max, blast: 1, absolute: 1 };
  const carrier = visibleEnemy(game, 'boss', 240, 180);
  carrier.speed = 16; carrier.hp = carrier.maxHp = 100000; carrier.attackClock = 1e9;
  while (!carrier.frozen) game.applyChill(carrier, 1);
  carrier.frozen = false;
  carrier.cryoStacks = Math.max(0, (carrier.cryoStacks || 0) - 2);
  carrier.chill = 0;
  const lead = game.aimLeadPoint(carrier);
  const tank = visibleEnemy(game, 'tank', lead.x + 40, lead.y);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  while (!tank.frozen) game.applyChill(tank, 1);
  const need = tank.cryoFreezeStacks + game.cryoShatterGap();
  while (need - tank.cryoStacks > 5) game.applyChill(tank, 1);
  assert.ok(need - tank.cryoStacks > 2, 'the next Cryo hit still leaves stacks owed');
  state.zeros.length = 0;
  assert.equal(game.weaponTarget(), carrier);
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 44)) < .01);
  assert.ok(ring, 'a frozen tank the coming frost field will shatter keeps a ring');
});

test('a crawl plants a frost field and base cryo plants none', () => {
  const plain = createGame(); plain.chooseWeapon('cryo');
  const plainState = plain.getState(); plainState.spawnClock = 1e9; plainState.enemies.length = 0;
  const warm = visibleEnemy(plain, 'drone', 240, 300);
  while (!warm.frozen) plain.applyChill(warm, 1);
  assert.equal(plainState.zeros.length, 0, 'base Cryo plants no field');
  assert.doesNotMatch(plain.element('status').textContent, /frost field opened/);

  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState();
  state.spawnClock = 1e9; state.enemies.length = 0;
  state.build.absolute = 1;
  for (let i = 0; i < game.ZERO_CAP + 2; i++) {
    const enemy = visibleEnemy(game, 'drone', 80 + i * 50, 300);
    while (!enemy.frozen) game.applyChill(enemy, 1);
  }
  assert.equal(state.zeros.length, game.ZERO_CAP, 'a packed crawl stops at the field cap');
  assert.match(game.element('status').textContent, /frost field cap is full/);
  assert.equal(state.zeros[0].radius, game.ZERO_RADIUS);
  assert.equal(state.zeros[0].life, game.ZERO_LIFE);
  assert.ok(state.enemies.filter(enemy => enemy.frozen).length > game.ZERO_CAP, 'later crawls still crawl without a field');
  game.element('auto-fire').checked = false;
  visibleEnemy(game, 'drone', 200, 624);
  game.update(1 / 60);
  assert.match(game.element('status').textContent, /leaked for/);
  const extra = visibleEnemy(game, 'drone', 240, 180);
  while (!extra.frozen) game.applyChill(extra, 1);
  assert.equal(state.zeros.length, game.ZERO_CAP);
  assert.match(game.element('status').textContent, /leaked for/, 'a later frost-cap block does not hide the leak');
});

test('a frost field pulses stacks, and the expiry burst shatters and chains', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState();
  state.spawnClock = 1e9; game.element('auto-fire').checked = false;
  state.build = { cryo: game.weapons.cryo.max, blast: 1, absolute: 1 };
  state.enemies.length = 0;
  const pulsed = visibleEnemy(game, 'drone', 240, 320);
  pulsed.hp = pulsed.maxHp = 5000;
  game.openZero(pulsed.x, pulsed.y);
  assert.match(game.element('status').textContent, /frost field opened/);
  game.update(game.ZERO_PULSE - 1e-4);
  assert.equal(pulsed.cryoStacks || 0, 0, 'the field waits out its pulse');
  assert.equal(pulsed.hp, pulsed.maxHp);
  game.update(2e-4);
  assert.equal(pulsed.cryoStacks, game.ZERO_PULSE_STACKS, 'a pulse adds slow stacks');
  assert.equal(pulsed.hp, pulsed.maxHp, 'a pulse deals no damage');
  assert.equal(pulsed.frozen, false, 'one pulse does not crawl a healthy drone');

  state.enemies.length = 0; state.zeros.length = 0;
  const primary = visibleEnemy(game, 'drone', 240, 320);
  const neighbour = visibleEnemy(game, 'drone', 280, 320);
  const outsider = visibleEnemy(game, 'drone', 240, 40);
  primary.hp = primary.maxHp = 5000;
  while (!primary.frozen) game.applyChill(primary, 1);
  const owed = primary.cryoFreezeStacks + game.cryoShatterGap() - 1 - primary.cryoStacks;
  if (owed > 0) game.applyChill(primary, owed);
  assert.equal(primary.cryoStacks, primary.cryoFreezeStacks + game.cryoShatterGap() - 1);
  assert.equal(state.zeros.length, 1, 'the crawl planted one field');
  state.zeros[0].life = 1e-4; state.zeros[0].clock = 10;
  const plantedAt = { x: neighbour.x, y: neighbour.y };
  const kills = state.kills;
  game.update(1 / 60);
  assert.equal(primary.hp, 0, 'the burst fills the last of the shatter gap');
  assert.equal(state.kills, kills + 1, 'the shatter is a kill');
  assert.equal(neighbour.frozen, true, 'the burst crawls a neighbour');
  assert.equal(neighbour.cryoStacks, game.ZERO_BURST_STACKS);
  assert.equal(neighbour.hp, neighbour.maxHp, 'the burst deals no damage');
  assert.equal(outsider.cryoStacks || 0, 0, 'bodies outside the field stay warm');
  assert.equal(state.zeros.length, 1, 'the crawled neighbour plants the next field');
  assert.equal(state.zeros[0].life, game.ZERO_LIFE);
  assert.equal(state.zeros[0].x, plantedAt.x);
  assert.equal(state.zeros[0].y, plantedAt.y);
  state.enemies.length = 0; state.zeros.length = 0;
  game.openZero(240, 320);
  state.zeros[0].life = 1e-4;
  game.update(1 / 60);
  assert.equal(state.zeroBurstNoted, true, 'the first burst names itself');
  assert.match((state.feed || []).join(' | '), /frost field burst/);
});

test('a frost field without absolute zero expires without chilling, and restart clears it', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState();
  state.spawnClock = 1e9; game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'drone', 240, 320); enemy.hp = enemy.maxHp = 5000; enemy.speed = 0;
  game.openZero(240, 320);
  const hp = enemy.hp;
  game.update(game.ZERO_LIFE + .05);
  assert.equal(enemy.cryoStacks || 0, 0, 'base Cryo ignores a stale field');
  assert.equal(enemy.hp, hp);
  assert.equal(state.zeros.length, 0, 'an unowned field still expires');
  game.openZero(120, 120);
  assert.equal(state.zeros.length, 1);
  game.reset();
  assert.equal(game.getState().zeros.length, 0, 'reset() clears frost fields');
});

test('rad deals damage only over time, stacks without expiring, and ramps', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  const enemy = visibleEnemy(game, 'tank', 240, 300);
  enemy.speed = 0; enemy.hp = enemy.maxHp = 100000;
  const before = enemy.hp;
  game.applyRad(enemy, 1);
  assert.equal(enemy.hp, before, 'applying rad must not deal direct damage');
  assert.equal(enemy.rad, 1, 'one round is one stack');
  // Ticks accumulate, so health falls over time.
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  const oneStackDrop = before - enemy.hp;
  assert.ok(oneStackDrop > 0, 'rad should deal damage over time');
  // Stacks never expire: the investment keeps paying across the whole run.
  for (let i = 0; i < 300; i++) game.update(1 / 60);
  assert.equal(enemy.rad, 1, 'rad stacks must not expire');
  // More stacks means strictly more DPS, which is the ramp the weapon is built around.
  const hpBefore = enemy.hp;
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  const oneStackSecond = hpBefore - enemy.hp;
  game.applyRad(enemy, 9);
  assert.equal(enemy.rad, 10);
  const hpTen = enemy.hp;
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  const tenStackSecond = hpTen - enemy.hp;
  assert.ok(tenStackSecond > oneStackSecond * 5, 'ten stacks should dwarf one stack');
  assert.ok(game.radDps(enemy) > radDpsAtOne(game, enemy));
  // Stacks cap so a single enemy is never an unbounded damage sink.
  for (let i = 0; i < 100; i++) game.applyRad(enemy, 5);
  assert.equal(enemy.rad, 40, 'rad stacks cap at 40');
});
function radDpsAtOne(game, enemy) {
  const saved = enemy.rad;
  enemy.rad = 1;
  const dps = game.radDps(enemy);
  enemy.rad = saved;
  return dps;
}

test('a radiation hull at the stack cap carries ticks', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  const enemy = visibleEnemy(game, 'tank', 240, 300);
  game.applyRad(enemy, 12);
  assert.equal(game.radCappedNow(enemy), false);
  game.applyRad(enemy, game.RAD_MAX_STACKS);
  assert.equal(enemy.rad, game.RAD_MAX_STACKS);
  assert.equal(game.radCappedNow(enemy), true);
  assert.doesNotThrow(() => game.draw());
});

test('a charged hull at the stack cap carries ticks', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  const enemy = visibleEnemy(game, 'drone', 240, 220);
  game.applyGravity(enemy, 2);
  assert.equal(game.chargeCappedNow(enemy), false);
  game.applyGravity(enemy, game.GRAVITY_MAX);
  assert.equal(enemy.charge, game.GRAVITY_MAX);
  assert.equal(game.chargeCappedNow(enemy), true);
  assert.doesNotThrow(() => game.draw());
});

test('a frozen charged hull keeps its pull range', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  const enemy = visibleEnemy(game, 'drone', 240, 220);
  game.applyGravity(enemy, 3);
  enemy.frozen = true; enemy.cryoStacks = 4; enemy.cryoFreezeStacks = 4;
  assert.equal(game.chargedNow(enemy), true);
  assert.equal(game.pullingNow(enemy), true);
  assert.doesNotThrow(() => game.draw());
});

test('a radiated hull that will die before it leaks keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 240, 220);
  tank.speed = 22; tank.hp = 40; tank.maxHp = 100000;
  game.applyRad(tank, 20);
  assert.ok(game.radRisk(tank).die < game.radRisk(tank).reach, 'the radiation will finish the tank before it leaks');
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 38)) < .01);
  assert.ok(ring, 'a tank radiation will finish before the leak keeps a ring');
});

test('rad per-stack damage is halved', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState();
  state.spawnClock = 1e9;
  assert.equal(game.radDpsPerStack(), 4, 'base rad is 4 DPS per stack');
  const enemy = visibleEnemy(game, 'tank', 240, 300);
  enemy.hp = enemy.maxHp = 100000; enemy.speed = 0;
  game.applyRad(enemy, 40);
  assert.equal(game.radDps(enemy), 160, 'a saturated target caps at 160 DPS');
  state.build.meltdown = 1;
  assert.equal(game.radDpsPerStack(), 6, 'Meltdown is 1.5x the base value');
  assert.equal(game.radDps(enemy), 240, 'a saturated Meltdown target caps at 240 DPS');
  state.threat = 11;
  assert.equal(game.radDpsPerStack(), 6 * game.hullScale(), 'Meltdown grows with the same curve as hull HP');
});

test('focused radiation finishes a late carrier before it leaks', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.threat = 11; state.enemies.length = 0;
  const carrier = game.spawn('boss');
  carrier.x = carrier.originX = 240; carrier.y = 0;
  game.applyRad(carrier, 40);
  let elapsed = 0;
  while (carrier.hp > 0 && carrier.y <= 623 && elapsed < 50) {
    game.update(1 / 60); elapsed += 1 / 60;
  }
  assert.ok(carrier.hp <= 0, 'capped radiation kills the threat-11 carrier');
  assert.ok(carrier.y < 623, 'the carrier dies before it leaks');
});

test('blaster, belt, and mine damage grow with threat', () => {
  const blaster = createGame(); blaster.chooseWeapon('blaster'); const blasterState = blaster.getState();
  blasterState.spawnClock = 1e9;
  assert.equal(blaster.blasterDamage(), 40, 'threat 1 keeps the authored blaster shot');
  blasterState.threat = 11;
  assert.equal(blaster.blasterDamage(), 40 * blaster.hullScale(), 'blaster rounds grow with the same curve as hull HP');
  blaster.updateUI();
  assert.equal(blaster.element('damage-stat').textContent, blaster.blasterDamage().toFixed(0));

  const belt = createGame(); belt.chooseWeapon('orbit'); const beltState = belt.getState();
  beltState.spawnClock = 1e9;
  const earlyOrbit = belt.orbitDamage();
  beltState.threat = 11;
  assert.ok(belt.orbitDamage() > earlyOrbit, 'belt contact grows with the same curve as hull HP');
  assert.equal(belt.orbitDamage(), earlyOrbit * belt.hullScale());

  const mines = createGame(); mines.chooseWeapon('mines'); const mineState = mines.getState();
  mineState.spawnClock = 1e9;
  assert.equal(mines.mineDamage(), mines.MINE_RANKS[0].damage, 'threat 1 keeps the authored mine blast');
  mineState.threat = 11;
  assert.equal(mines.mineDamage(), mines.MINE_RANKS[0].damage * mines.hullScale(), 'mine blasts grow with the same curve as hull HP');
  const drop = mines.mineAt(mineState.pilot, 0, 1);
  assert.equal(drop.damage, mines.mineDamage(), 'a dropped charge carries the scaled blast');
});

test('a focused blaster finishes a late carrier before it leaks', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  state.build.blaster = game.weapons.blaster.max;
  // Phase rounds keep the lock on the carrier after it calls escorts.
  state.build.pierce = 1;
  game.element('auto-fire').checked = true;
  state.threat = 11; state.enemies.length = 0;
  const carrier = game.spawn('boss');
  carrier.x = carrier.originX = 240; carrier.y = 0;
  let elapsed = 0;
  while (carrier.hp > 0 && carrier.y <= 623 && elapsed < 50) {
    game.update(1 / 60); elapsed += 1 / 60;
  }
  assert.ok(carrier.hp <= 0, 'a maxed blaster kills the threat-11 carrier');
  assert.ok(carrier.y < 623, 'the carrier dies before it leaks');
});

test('a focused blaster still finishes a late carrier beside a medic', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  state.build.blaster = game.weapons.blaster.max;
  state.build.pierce = 1;
  game.element('auto-fire').checked = true;
  state.threat = 11; state.enemies.length = 0;
  const carrier = game.spawn('boss');
  carrier.x = carrier.originX = 240; carrier.y = 0;
  carrier.hp = carrier.maxHp - 40;
  const medic = visibleEnemy(game, 'medic', 250, 20);
  medic.speed = 0;
  const escort = visibleEnemy(game, 'drone', 230, 20);
  escort.speed = 0; escort.hp = escort.maxHp - 16;
  assert.equal(game.medicCatchNow(carrier), false);
  assert.equal(game.medicCatchNow(escort), true);
  assert.equal(game.weaponTarget(), medic, 'a far carrier yields the lock to a restoring medic');
  let elapsed = 0;
  while (carrier.hp > 0 && carrier.y <= 623 && elapsed < 50) {
    game.update(1 / 60); elapsed += 1 / 60;
  }
  assert.ok(carrier.hp <= 0, 'a medic beside the carrier does not undo the focused finish');
  assert.ok(carrier.y < 623, 'the carrier still dies before it leaks');
});

test('a focused Cryo, belt, mines, or Gravity run finishes a late carrier before it leaks', () => {
  const finish = (weaponId, setup) => {
    const game = createGame(); game.chooseWeapon(weaponId); const state = game.getState();
    state.spawnClock = 1e9;
    state.build[weaponId] = game.weapons[weaponId].max;
    game.element('auto-fire').checked = true;
    state.threat = 11; state.enemies.length = 0;
    const carrier = game.spawn('boss');
    carrier.x = carrier.originX = 240; carrier.y = 0;
    carrier.attackClock = 1e9;
    if (setup) setup(game, state, carrier);
    let elapsed = 0;
    while (carrier.hp > 0 && carrier.y <= 623 && elapsed < 50) {
      game.update(1 / 60); elapsed += 1 / 60;
    }
    return carrier;
  };

  const cryo = finish('cryo');
  assert.ok(cryo.hp <= 0, 'a maxed Cryo run shatters the threat-11 carrier');
  assert.ok(cryo.y < 623, 'the Cryo carrier dies before it leaks');

  const belt = finish('orbit');
  assert.ok(belt.hp <= 0, 'a maxed belt kills the threat-11 carrier');
  assert.ok(belt.y < 623, 'the belt carrier dies before it leaks');

  const mines = finish('mines');
  assert.ok(mines.hp <= 0, 'a maxed mine layer kills the threat-11 carrier');
  assert.ok(mines.y < 623, 'the mine carrier dies before it leaks');

  const gravity = finish('gravity', (game, state, carrier) => {
    const tank = visibleEnemy(game, 'tank', 240, 48);
    tank.speed = 0; tank.hp = tank.maxHp = 100000;
    game.applyGravity(carrier, game.GRAVITY_MAX);
  });
  assert.ok(gravity.hp <= 0, 'a maxed Gravity run crushes the threat-11 carrier against a held hull');
  assert.ok(gravity.y < 623, 'the Gravity carrier dies before it leaks');
});

test('gravity crush grows with threat', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  const crushOnce = threat => {
    state.threat = threat;
    state.enemies.length = 0;
    const left = visibleEnemy(game, 'tank', 220, 400), right = visibleEnemy(game, 'tank', 250, 400);
    left.speed = right.speed = 0; left.hp = left.maxHp = 100000; right.hp = right.maxHp = 100000;
    game.applyGravity(left, 6); game.applyGravity(right, 6);
    const before = left.hp;
    for (let i = 0; i < 30; i++) game.update(1 / 60);
    return before - left.hp;
  };
  const early = crushOnce(1), late = crushOnce(11);
  assert.ok(early > 0, 'a charged pair still crushes at threat 1');
  assert.ok(late > early * 2, 'late crush grows with the same curve as hull HP');
});

test('a hull a Meltdown host will vent onto keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build = { rad: game.weapons.rad.max, pierce: 1, meltdown: 1 };
  const host = visibleEnemy(game, 'drone', 200, 300);
  host.speed = 0; host.hp = host.maxHp = 100000; host.rad = 4;
  const tank = visibleEnemy(game, 'tank', 200 + game.MELTDOWN_SPREAD + 10, 300);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 14)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside the vent keeps a catch ring');
});

test('a Meltdown host marks the radiation it will vent', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  const host = visibleEnemy(game, 'drone', 220, 260);
  game.applyRad(host, 6);
  assert.equal(game.meltdownVentNow(host), false);
  state.build.meltdown = 1;
  assert.equal(game.meltdownVentNow(host), true);
  const clean = visibleEnemy(game, 'drone', 280, 260);
  assert.equal(game.meltdownVentNow(clean), false);
  assert.doesNotThrow(() => game.draw());
});

test('a Meltdown death vents radiation onto nearby enemies and marks the spread', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState();
  state.spawnClock = 1e9; state.build.meltdown = 1;
  state.enemies.length = 0;
  const host = visibleEnemy(game, 'drone', 200, 300); host.hp = 1; host.speed = 0;
  const near = visibleEnemy(game, 'drone', 240, 300); near.speed = 0; near.hp = near.maxHp = 5000;
  const far = visibleEnemy(game, 'drone', 200, 300 + game.MELTDOWN_SPREAD + near.radius + 40); far.speed = 0; far.hp = far.maxHp = 5000;
  game.applyRad(host, 8);
  game.hit(host, 5);
  assert.equal(host.hp <= 0, true);
  assert.ok(near.rad >= 4, 'a nearby host should receive the vented stacks');
  assert.equal(far.rad || 0, 0, 'a body outside the vent stays clean');
  assert.ok(state.effects.some(effect => effect.meltdown), 'the vent draws a spread mark');
  assert.doesNotThrow(() => game.draw());
});

test('a Cryo run marks the burst radius on the lead point', () => {
  const blaster = createGame(); blaster.chooseWeapon('blaster');
  visibleEnemy(blaster, 'drone', 240, 220);
  assert.equal(blaster.cryoBurstNow(), false);
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState(); state.spawnClock = 1e9;
  state.enemies.length = 0;
  assert.equal(game.cryoBurstNow(), false);
  visibleEnemy(game, 'drone', 240, 220);
  assert.equal(game.cryoBurstNow(), true);
  assert.equal(game.cryoSplashRadius(), game.cryoBurstRadius());
  state.build.blast = 2;
  assert.equal(game.cryoSplashRadius(), game.cryoBurstRadius() + 20 + 10 * 2);
  assert.doesNotThrow(() => game.draw());
});

test('a chilled hull shows its Cryo stacks before the crawl', () => {
  const game = createGame(); game.chooseWeapon('cryo');
  const enemy = visibleEnemy(game, 'drone', 220, 260);
  game.applyChill(enemy, 2);
  assert.equal(enemy.frozen, false);
  assert.equal(game.chilledNow(enemy), true);
  assert.ok(enemy.cryoStacks >= 2);
  assert.doesNotThrow(() => game.draw());
  while (!enemy.frozen) game.applyChill(enemy, 1);
  assert.equal(game.chilledNow(enemy), false);
});

test('rad damage over time awards XP and score exactly once', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  const enemy = visibleEnemy(game, 'drone', 240, 300);
  enemy.speed = 0; enemy.hp = 1;
  const xpBefore = state.xp, scoreBefore = state.score;
  game.damageOverTime(enemy, 5);
  assert.equal(state.kills, 1);
  assert.equal(state.xp - xpBefore, enemy.xp);
  assert.ok(state.score > scoreBefore);
  game.damageOverTime(enemy, 5);
  assert.equal(state.kills, 1, 'a dead enemy must not be killed twice');
});

test('damage over time does not spam the flash effect', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  const enemy = visibleEnemy(game, 'tank', 240, 300);
  enemy.hp = enemy.maxHp = 100000; enemy.flash = 0;
  game.damageOverTime(enemy, 1);
  assert.equal(enemy.flash, 0, 'DoT must not set flash');
});

test('gravity: charged enemies magnetise toward each other and crush on contact', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  assert.equal(state.weaponId, 'gravity');
  state.enemies.length = 0;
  const left = visibleEnemy(game, 'tank', 220, 500), right = visibleEnemy(game, 'tank', 280, 500);
  left.speed = right.speed = 0; left.hp = left.maxHp = 100000; right.hp = right.maxHp = 100000;
  // Only a charged enemy pulls. At least one must be charged for the magnet to engage.
  for (let i = 0; i < 30; i++) game.update(1 / 60);
  assert.equal(left.driftX, 0, 'uncharged enemies must not be pulled');
  assert.equal(right.driftX, 0, 'uncharged enemies must not be pulled');
  game.applyGravity(left, 6);
  const rightStart = right.x;
  let pulled = false, crushed = false;
  for (let i = 0; i < 360 && !crushed; i++) {
    const beforeLeft = left.hp, beforeRight = right.hp;
    const span = Math.hypot(left.x - right.x, left.y - right.y);
    const overlapped = span <= left.radius + right.radius;
    game.update(1 / 60);
    if (right.x < rightStart - 1) pulled = true;
    if (!overlapped) {
      assert.equal(left.hp, beforeLeft, 'charge must not damage before contact');
      assert.equal(right.hp, beforeRight, 'a neighbour takes no damage until they overlap');
    } else if (left.hp < beforeLeft && right.hp < beforeRight) crushed = true;
  }
  assert.ok(pulled, 'a charged enemy should pull its neighbour inward');
  assert.ok(crushed, 'both enemies are crushed once they overlap');
  // Solid bodies: even under the magnet's squeeze the pair stays a pile of touching bodies
  // rather than collapsing onto one coordinate.
  assert.ok(Math.hypot(left.x - right.x, left.y - right.y) > (left.radius + right.radius) * .5,
    'the pile must not collapse to one point');
  // A charged enemy with nobody to pull into stays at full health until the charge ends.
  state.enemies.length = 0;
  const alone = visibleEnemy(game, 'tank', 240, 400);
  alone.speed = 0; alone.hp = alone.maxHp = 100000;
  game.applyGravity(alone, 6);
  for (let i = 0; i < 200; i++) game.update(1 / 60);
  assert.equal(alone.hp, alone.maxHp, 'a lone charged enemy must not take damage over time');
  assert.equal(alone.charge, 0, 'charge expires without dealing damage');
});

test('a hull a Gravity crush is hitting keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const magnet = visibleEnemy(game, 'drone', 220, 300);
  magnet.speed = 0; magnet.hp = magnet.maxHp = 100000;
  const tank = visibleEnemy(game, 'tank', 220 + magnet.radius + 19 - 2, 300);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  game.applyGravity(magnet, 4);
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 35)) < .01);
  assert.ok(ring, 'a tank overlapping a charged hull keeps a crush ring');
});

test('gravity runs make enemy bodies solid and separate overlaps', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const a = visibleEnemy(game, 'tank', 240, 400), b = visibleEnemy(game, 'tank', 246, 400);
  a.speed = b.speed = 0; a.hp = a.maxHp = 100000; b.hp = b.maxHp = 100000;
  const contact = a.radius + b.radius;
  for (let i = 0; i < 120; i++) game.update(1 / 60);
  const span = Math.hypot(a.x - b.x, a.y - b.y);
  assert.ok(span >= contact - 1, 'bodies must not occupy the same point: ' + span);
  assert.equal(a.hp, a.maxHp, 'uncharged separation deals no damage');
  assert.equal(b.hp, b.maxHp, 'uncharged separation deals no damage');
});

test('collision physics only runs for gravity runs', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const a = visibleEnemy(game, 'tank', 240, 400), b = visibleEnemy(game, 'tank', 246, 400);
  a.speed = b.speed = 0; a.hp = a.maxHp = 100000; b.hp = b.maxHp = 100000;
  const start = Math.hypot(a.x - b.x, a.y - b.y);
  for (let i = 0; i < 120; i++) game.update(1 / 60);
  assert.equal(Math.hypot(a.x - b.x, a.y - b.y), start, 'a blaster run stays pass-through');
  assert.equal(a.hp, a.maxHp); assert.equal(b.hp, b.maxHp);
});

test('a charged squeeze rebounds bodies at a bounded speed', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const left = visibleEnemy(game, 'tank', 240, 400), right = visibleEnemy(game, 'tank', 280, 400);
  left.speed = right.speed = 0; left.hp = left.maxHp = 100000; right.hp = right.maxHp = 100000;
  game.applyGravity(left, 6);
  let bounced = false;
  for (let i = 0; i < 120; i++) {
    game.update(1 / 60);
    assert.ok(Math.abs(left.vx) <= 320 && Math.abs(left.vy) <= 320, 'rebound velocity is capped');
    assert.ok(Math.abs(right.vx) <= 320 && Math.abs(right.vy) <= 320, 'rebound velocity is capped');
    if (Math.abs(left.vx) > 1 || Math.abs(right.vx) > 1) bounced = true;
  }
  assert.ok(bounced, 'a squeezed pair should rebound instead of merging');
  // A huge external velocity is damped and clamped on the next simulation step, so a body
  // can never be teleported across the arena.
  left.vx = 1e6; left.vy = -1e6;
  game.update(1 / 60);
  assert.ok(Math.abs(left.vx) <= 320 && Math.abs(left.vy) <= 320);
  assert.ok(left.originX >= left.radius - 1e-6 && left.originX <= 480 - left.radius + 1e-6);
});

test('magnet pull, a collapse well, and separation keep bodies inside the lane', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const drone = visibleEnemy(game, 'drone', 22, 300);
  const magnet = visibleEnemy(game, 'tank', 14, 300);
  drone.speed = magnet.speed = 0;
  drone.hp = drone.maxHp = 100000; magnet.hp = magnet.maxHp = 100000;
  game.applyGravity(magnet, game.GRAVITY_MAX);
  for (let i = 0; i < 90; i++) game.update(1 / 60);
  assert.ok(drone.originX >= drone.radius - 1e-6, 'magnet pull stays inside the left edge: ' + drone.originX);
  for (let i = 0; i < 360; i++) game.update(1 / 60);
  assert.ok(drone.x >= drone.radius - 1e-6 && drone.x <= 480 - drone.radius + 1e-6, 'sway stays on the portrait after an edge pull: ' + drone.x);
  drone.originX = drone.radius; drone.time = 4;
  const edgeFlight = Math.hypot(drone.x - state.pilot.x, drone.y - state.pilot.y) / 560;
  const edgeLead = game.leadPoint(drone, edgeFlight);
  assert.ok(edgeLead.x >= drone.radius - 1e-6 && edgeLead.x <= 480 - drone.radius + 1e-6, 'aimed lead stays on the portrait: ' + edgeLead.x);

  state.enemies.length = 0;
  const piled = visibleEnemy(game, 'tank', 20, 400);
  const shoved = visibleEnemy(game, 'tank', 28, 400);
  piled.speed = shoved.speed = 0;
  piled.hp = piled.maxHp = 100000; shoved.hp = shoved.maxHp = 100000;
  for (let i = 0; i < 90; i++) game.update(1 / 60);
  assert.ok(piled.originX >= piled.radius - 1e-6, 'separation stays inside the left edge: ' + piled.originX);
  assert.ok(shoved.originX >= shoved.radius - 1e-6, 'the neighbour stays inside the left edge: ' + shoved.originX);

  const wellGame = createGame(); wellGame.chooseWeapon('gravity'); const wellState = wellGame.getState();
  wellState.spawnClock = 1e9;
  wellGame.element('auto-fire').checked = false;
  wellState.build = { gravity: wellGame.weapons.gravity.max, blast: 1, singularity: 1 };
  wellState.enemies.length = 0;
  const hauled = visibleEnemy(wellGame, 'drone', 22, 320);
  hauled.speed = 0; hauled.hp = hauled.maxHp = 100000;
  wellGame.openWell(8, 320);
  for (let i = 0; i < 40; i++) wellGame.update(1 / 60);
  assert.ok(hauled.originX >= hauled.radius - 1e-6, 'a well stays inside the left edge: ' + hauled.originX);
});

test('gravity tracks a siege hull so a charged carrier can gather lighter hulls', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  state.enemies.length = 0;
  const carrier = visibleEnemy(game, 'boss', 240, 80);
  const nearer = visibleEnemy(game, 'drone', 240, 400);
  nearer.speed = 0;
  assert.equal(game.weaponTarget(), carrier, 'Gravity stays on the carrier even when a drone is nearer');
  const blaster = createGame(); blaster.chooseWeapon('blaster');
  blaster.getState().enemies.length = 0;
  visibleEnemy(blaster, 'boss', 240, 80);
  const close = visibleEnemy(blaster, 'drone', 240, 400);
  close.speed = 0;
  assert.equal(blaster.weaponTarget(), blaster.getState().enemies.find(enemy => enemy.type === 'boss'), 'Blaster also locks the siege hull');
  state.build = { gravity: game.weapons.gravity.max, blast: 1, singularity: 1 };
  assert.equal(game.weaponTarget(), carrier, 'Singularity keeps the same siege lock');
  game.hit(carrier, carrier.hp);
  assert.equal(game.weaponTarget(), nearer, 'Gravity returns to the nearest hull after the carrier dies');
  state.enemies.length = 0;
  const farCarrier = visibleEnemy(game, 'boss', 240, 80);
  const medic = visibleEnemy(game, 'medic', 220, 140);
  const wounded = visibleEnemy(game, 'drone', 230, 160);
  farCarrier.speed = 16; medic.speed = 0; wounded.speed = 0;
  wounded.hp = wounded.maxHp - 12;
  assert.equal(game.leakingSoon(farCarrier), false);
  assert.equal(game.medicCanRestore(medic), true);
  assert.equal(game.weaponTarget(), farCarrier, 'Gravity keeps the far carrier charged while a medic restores');
});

test('aimed weapons lock a medic after the siege hull', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const medic = visibleEnemy(game, 'medic', 240, 80);
  const nearer = visibleEnemy(game, 'drone', 240, 400);
  medic.speed = 0; nearer.speed = 0;
  assert.equal(game.weaponTarget(), medic, 'the beam stays on the medic even when a drone is nearer');
  const carrier = visibleEnemy(game, 'boss', 240, 120);
  carrier.speed = 0;
  assert.equal(game.weaponTarget(), carrier, 'a siege hull still outranks the medic');
  game.hit(carrier, carrier.hp);
  assert.equal(game.weaponTarget(), medic, 'the medic lock returns after the carrier dies');
  game.hit(medic, medic.hp);
  assert.equal(game.weaponTarget(), nearer, 'aim returns to the nearest hull after the medic dies');
  const rad = createGame(); rad.chooseWeapon('rad');
  rad.getState().spawnClock = 1e9;
  rad.element('auto-fire').checked = false;
  rad.getState().enemies.length = 0;
  const healer = visibleEnemy(rad, 'medic', 240, 80);
  const leaker = visibleEnemy(rad, 'drone', 120, 610);
  healer.speed = 0; leaker.speed = 0; healer.hp = healer.maxHp = 1000; leaker.hp = leaker.maxHp = 1000;
  assert.equal(rad.radAimTarget(), leaker, 'rad still hunts the leak risk while a medic is on the field');
});

test('aimed weapons hunt a restoring medic until the siege hull is close to leaking', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const carrier = visibleEnemy(game, 'boss', 240, 80);
  const medic = visibleEnemy(game, 'medic', 220, 140);
  const wounded = visibleEnemy(game, 'drone', 230, 160);
  carrier.speed = 16; medic.speed = 0; wounded.speed = 0;
  wounded.hp = wounded.maxHp - 12;
  assert.equal(game.leakingSoon(carrier), false);
  assert.equal(game.medicCanRestore(medic), true);
  assert.equal(game.weaponTarget(), medic, 'a far carrier yields aim to the restoring medic');
  carrier.y = 200;
  assert.equal(game.leakingSoon(carrier), false);
  assert.equal(game.weaponTarget(), carrier, 'a carrier nearer the outpost keeps the lock');
  carrier.y = 600;
  assert.equal(game.leakingSoon(carrier), true);
  assert.equal(game.weaponTarget(), carrier, 'a close siege leak takes the lock back from the medic');
  wounded.hp = wounded.maxHp;
  carrier.y = 80;
  assert.equal(game.medicCanRestore(medic), false);
  assert.equal(game.weaponTarget(), carrier, 'a far carrier keeps the lock when the medic is not restoring');
});

test('aimed weapons hunt a winding howitzer until the siege hull is close to leaking', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const nearer = visibleEnemy(game, 'drone', 240, 400);
  const howitzer = visibleEnemy(game, 'howitzer', 240, 160);
  nearer.speed = 0; howitzer.speed = 0;
  howitzer.attackClock = 2;
  assert.equal(game.weaponTarget(), howitzer, 'an idle howitzer outranks nearer trash');
  const medic = visibleEnemy(game, 'medic', 220, 180);
  medic.speed = 0;
  assert.equal(game.weaponTarget(), medic, 'a medic still outranks an idle howitzer');
  howitzer.telegraph = .2;
  howitzer.attackClock = .2;
  assert.equal(game.weaponTarget(), howitzer, 'a winding howitzer outranks the medic');
  const wounded = visibleEnemy(game, 'drone', 230, 190);
  wounded.speed = 0; wounded.hp = wounded.maxHp - 12;
  assert.equal(game.medicCanRestore(medic), true);
  assert.equal(game.weaponTarget(), howitzer, 'a winding howitzer still outranks a restoring medic');
  const carrier = visibleEnemy(game, 'boss', 240, 80);
  carrier.speed = 16;
  assert.equal(game.leakingSoon(carrier), false);
  assert.equal(game.weaponTarget(), howitzer, 'a far carrier yields aim to the winding howitzer');
  game.updateUI();
  assert.match(game.siegeHint(), /^CARRIER P1 · \d+s · HOWITZER$/);
  carrier.y = 200;
  assert.equal(game.leakingSoon(carrier), false);
  assert.equal(game.weaponTarget(), carrier, 'a carrier nearer the outpost keeps the lock');
  game.updateUI();
  assert.match(game.siegeHint(), /^CARRIER P1 · \d+s$/);
  carrier.y = 600;
  assert.equal(game.leakingSoon(carrier), true);
  assert.equal(game.weaponTarget(), carrier, 'a close siege leak takes the lock back from the howitzer');
});

test('rad hunts the medic when a restore covers the leak-risk burn', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const medic = visibleEnemy(game, 'medic', 200, 480);
  const leaker = visibleEnemy(game, 'drone', 200, 560);
  leaker.hp = leaker.maxHp - 12;
  game.applyRad(medic, 12);
  game.applyRad(leaker, 1);
  assert.equal(game.medicCatchNow(leaker), true);
  assert.ok(game.radDps(leaker) <= game.medicHealRate(leaker), 'one stack is still covered by the restore');
  assert.equal(game.radAimTarget(), medic, 'rad hunts the medic while the restore covers the burn');
  assert.equal(game.weaponTarget(), medic, 'rad fire follows that medic lock');
  game.applyRad(leaker, 8);
  assert.ok(game.radDps(leaker) > game.medicHealRate(leaker), 'more stacks outpace the restore');
  assert.equal(game.radAimTarget(), leaker, 'rad returns to the leak risk once the burn outpaces the heal');
  assert.equal(game.weaponTarget(), leaker, 'rad fire returns to the leak risk');
});

test('rad hunts a winding howitzer when that shot lands before the leak', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const howitzer = visibleEnemy(game, 'howitzer', 240, 180);
  const drone = visibleEnemy(game, 'drone', 200, 220);
  howitzer.speed = 0; drone.speed = 28;
  howitzer.hp = howitzer.maxHp = 1000; drone.hp = drone.maxHp = 1000;
  howitzer.telegraph = .3; howitzer.attackClock = .3;
  assert.equal(game.radAimTarget(), howitzer, 'rad hunts the howitzer while the shot lands before the leak');
  assert.equal(game.weaponTarget(), howitzer, 'rad fire follows that howitzer lock');
  game.updateUI();
  assert.match(game.siegeHint(), /^HOWITZER · \d+s$/);
  drone.y = 618;
  assert.equal(game.radAimTarget(), drone, 'rad returns to the leak risk once that leak lands first');
  howitzer.telegraph = 0; howitzer.attackClock = 2;
  drone.y = 220;
  assert.equal(game.radAimTarget(), drone, 'an idle howitzer leaves rad on the leak risk');
  const carrier = visibleEnemy(game, 'boss', 240, 200);
  carrier.speed = 16; carrier.attackClock = 1e9;
  howitzer.telegraph = .3; howitzer.attackClock = .3;
  drone.y = 220;
  assert.equal(game.weaponTarget(), howitzer, 'rad still hunts the howitzer while a nearer carrier is not leaking soon');
  game.updateUI();
  assert.match(game.siegeHint(), /^CARRIER P1 · \d+s · HOWITZER$/);
});

test('gravity collisions do not shove a siege hull toward the outpost', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const carrier = visibleEnemy(game, 'boss', 240, 220);
  const tank = visibleEnemy(game, 'tank', 240, 220 - carrier.radius - 6);
  tank.y = carrier.y - carrier.radius - tank.radius + 6;
  carrier.speed = tank.speed = 0;
  carrier.hp = carrier.maxHp = 100000; tank.hp = tank.maxHp = 100000;
  carrier.attackClock = 1e9;
  const carrierY = carrier.y;
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  assert.ok(carrier.y - carrierY < 1, 'a hull sitting on the carrier must not shove it down the lane: ' + (carrier.y - carrierY));

  state.enemies.length = 0;
  const holder = visibleEnemy(game, 'boss', 240, 220);
  const charged = visibleEnemy(game, 'drone', 240, 220);
  charged.y = holder.y - holder.radius - charged.radius + 6;
  holder.speed = charged.speed = 0;
  holder.hp = holder.maxHp = 100000; charged.hp = charged.maxHp = 100000;
  holder.attackClock = 1e9;
  game.applyGravity(charged, game.GRAVITY_MAX);
  const holderY = holder.y;
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  assert.ok(holder.y - holderY < 1, 'a charged squeeze must not rebound a siege hull toward the outpost: ' + (holder.y - holderY));
  assert.ok(holder.vy <= 0, 'downward rebound stays off the siege hull');
});

test('a charged drone cannot drag a siege carrier toward the base', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const carrier = visibleEnemy(game, 'boss', 240, 180);
  const drone = visibleEnemy(game, 'drone', 240, 340);
  carrier.speed = 0; drone.speed = 0;
  carrier.hp = carrier.maxHp = 100000; drone.hp = drone.maxHp = 100000;
  carrier.attackClock = 1e9;
  game.applyGravity(drone, game.GRAVITY_MAX);
  const carrierY = carrier.y;
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  assert.ok(carrier.y - carrierY < 1, 'trash must not yank the carrier down the lane: ' + (carrier.y - carrierY));
  const flight = Math.hypot(carrier.x - state.pilot.x, carrier.y - state.pilot.y) / 560;
  assert.ok(game.haulLead(carrier, flight).y <= 0, 'aimed lead does not haul a siege hull toward a charged hull below it');

  state.enemies.length = 0;
  const held = visibleEnemy(game, 'boss', 240, 180);
  const tank = visibleEnemy(game, 'tank', 240, 340);
  held.speed = tank.speed = 0;
  held.hp = held.maxHp = 100000; tank.hp = tank.maxHp = 100000;
  held.attackClock = 1e9;
  game.applyGravity(tank, game.GRAVITY_MAX);
  const heldY = held.y;
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  assert.ok(held.y - heldY < 1, 'a charged tank must not drag a siege hull toward the base: ' + (held.y - heldY));

  state.enemies.length = 0;
  const holder = visibleEnemy(game, 'boss', 240, 180);
  const prey = visibleEnemy(game, 'drone', 240, 340);
  holder.speed = 0; prey.speed = 0;
  holder.hp = holder.maxHp = 100000; prey.hp = prey.maxHp = 100000;
  holder.attackClock = 1e9;
  game.applyGravity(holder, game.GRAVITY_MAX);
  const preyY = prey.y;
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  assert.ok(prey.y < preyY - 20, 'a charged carrier still gathers lighter hulls');
});

test('rad rounds: each round adds stacks and never deals direct damage', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', 240, 200); enemy.speed = 0; enemy.hp = enemy.maxHp = 100000;
  const bullet = { weaponId: 'rad', damage: 0, stacks: 1, slow: false, splash: 0 };
  const before = enemy.hp;
  game.applyBulletHit(enemy, bullet);
  assert.equal(enemy.hp, before, 'rad rounds must not deal direct damage');
  assert.equal(enemy.rad, 1, 'one round adds exactly one stack');
  game.applyBulletHit(enemy, bullet);
  assert.equal(enemy.rad, 2, 'each further round adds one more stack');
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  assert.ok(enemy.hp < before, 'rad should burn the enemy over time');
});

test('rad auto-aim targets the enemy about to leak, not the nearest one', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  // The near enemy is close to the defender, the far one is almost at the outpost. Nearest
  // aim would pick the near one; rad must pick the leaker.
  const near = visibleEnemy(game, 'drone', 240, 500), leaker = visibleEnemy(game, 'drone', 120, 610);
  near.speed = leaker.speed = 0; near.hp = near.maxHp = 1000; leaker.hp = leaker.maxHp = 1000;
  assert.equal(game.aimTarget(), near, 'baseline aim picks the nearest enemy');
  assert.equal(game.radAimTarget(), leaker, 'rad aim picks the enemy closest to leaking');
  // Saturate both: the aim no longer dumps rounds into the deepest stack. Risk collapses
  // below arrival time, which is the "just enough" behaviour.
  game.applyRad(leaker, 40); game.applyRad(near, 40);
  assert.ok(game.radRisk(leaker).risk < game.radRisk(visibleEnemy(game, 'tank', 240, 200)).risk,
    'a saturated enemy is less attractive than a fresh one');
});

test('rad aim treats a breaching tank as the leak risk', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 200, 540);
  const drone = visibleEnemy(game, 'drone', 280, 540);
  tank.hp = tank.maxHp = 1000; drone.hp = drone.maxHp = 1000;
  tank.breach = true;
  assert.equal(game.radAimTarget(), tank, 'a breaching tank reaches the outpost sooner than a walking drone');
  tank.breach = false;
  assert.equal(game.radAimTarget(), drone, 'a walking tank is slower than the drone');
});

test('rad aim spreads stacks across the field instead of dumping them on one enemy', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  // Two identical enemies at the same depth: one already saturated, one clean. The clean one
  // is the one still at risk, so the aim must seed it rather than over-stacking the first.
  const saturated = visibleEnemy(game, 'drone', 200, 560), clean = visibleEnemy(game, 'drone', 280, 560);
  saturated.speed = clean.speed = 0; saturated.hp = saturated.maxHp = 1000; clean.hp = clean.maxHp = 1000;
  game.applyRad(saturated, 40);
  assert.equal(game.radAimTarget(), clean);
  const risk = game.radRisk(clean);
  assert.ok(risk.risk > 0, 'a fresh enemy at risk has positive risk (it would leak)');
});

test('rad stacks ramp damage so a boss with many stacks melts', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const boss = visibleEnemy(game, 'boss', 240, 200); boss.speed = 0; boss.hp = boss.maxHp = 100000;
  const before = boss.hp;
  for (let i = 0; i < 30; i++) game.applyRad(boss, 1);
  assert.equal(boss.rad, 30);
  for (let i = 0; i < 180; i++) game.update(1 / 60);
  assert.ok(boss.hp < before, 'a heavily irradiated boss must take real damage');
});

test('the blaster deals immediate damage and leaves no status', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', 240, 200); enemy.speed = 0; enemy.hp = enemy.maxHp = 100000;
  const before = enemy.hp;
  game.applyBulletHit(enemy, { weaponId: 'blaster', damage: 40, slow: false, splash: 0 });
  assert.equal(enemy.hp, before - 40, 'blaster rounds deal damage on impact');
  assert.equal(enemy.rad, 0); assert.equal(enemy.charge, 0);
});

test('the chosen weapon is locked for the run and reset clears it', () => {
  const game = createGame();
  assert.equal(game.getState().weaponId, null, 'a fresh run has no weapon until one is picked');
  assert.equal(game.getState().phase, 'ready');
  game.chooseWeapon('rad');
  assert.equal(game.getState().weaponId, 'rad');
  assert.equal(game.getState().phase, 'combat');
  // Choosing again mid-run must not switch the weapon.
  game.chooseWeapon('gravity');
  assert.equal(game.getState().weaponId, 'rad', 'the weapon is locked once combat starts');
  game.reset();
  assert.equal(game.getState().weaponId, null);
  assert.equal(game.getState().phase, 'ready');
});

test('beginRun without a prior choice defaults to the blaster', () => {
  const game = createGame(); game.beginRun();
  const state = game.getState();
  assert.equal(state.weaponId, 'blaster');
  assert.equal(state.weapons[0].id, 'blaster');
  const enemy = visibleEnemy(game, 'tank', 240, 200); enemy.speed = 0; enemy.hp = enemy.maxHp = 100000;
  const before = enemy.hp;
  game.applyBulletHit(enemy, { weaponId: 'blaster', damage: 25, slow: false, splash: 0 });
  assert.equal(enemy.hp, before - 25);
});

test('the unified roster is exactly six weapons with one evolution each', () => {
  const game = createGame();
  assert.deepEqual([...game.WEAPON_IDS], ['blaster', 'gravity', 'cryo', 'rad', 'orbit', 'mines']);
  assert.equal('nova' in game.weapons, false);
  assert.equal('poison' in game.weapons, false);
  for (const id of game.WEAPON_IDS) {
    assert.equal(typeof game.weapons[id].fire, 'function', id + ' has a fire function');
    assert.equal(game.weapons[id].max, 5);
  }
  const evolutions = Object.values(game.evolutions);
  assert.equal(evolutions.length, 6);
  for (const evo of evolutions) {
    assert.ok(game.WEAPON_IDS.includes(evo.from), evo.name + ' evolves a real weapon');
    assert.ok(evo.requires in game.upgrades, evo.name + ' pairs with a passive');
    assert.equal(evo.max, 1);
  }
});

test('pierce and blast are mutually exclusive and the removed passives are gone', () => {
  const game = createGame(); game.beginRun(); const state = game.getState();
  state.build = { pierce: 1 };
  assert.ok(Array.from({ length: 80 }, () => game.pickChoices()).every(choices => !choices.includes('blast')));
  state.build = { blast: 1 };
  assert.ok(Array.from({ length: 80 }, () => game.pickChoices()).every(choices => !choices.includes('pierce')));
  // Overcharged rounds (damage) and Cryo rounds (frost) were removed from the pool.
  assert.equal('damage' in game.upgrades, false);
  assert.equal('frost' in game.upgrades, false);
  state.build = {};
  const offered = Array.from({ length: 80 }, () => game.pickChoices());
  assert.ok(offered.every(choices => !choices.includes('damage') && !choices.includes('frost')));
});

test('the locked weapon is shown as a rank row in the loadout', () => {
  const game = createGame(); const state = game.getState();
  game.chooseWeapon('rad');
  const loadout = game.element('loadout');
  assert.equal(loadout.children[0].className, 'loadout-item core');
  assert.equal(loadout.children[0].children[1].textContent, 'Rad');
  assert.equal(loadout.children[0].children[2].textContent, 'LOCKED · RANK 1 / 5');
  assert.equal(loadout.children[1].className, 'loadout-detail');
  assert.match(loadout.children[1].textContent, /Meltdown/);
  assert.match(loadout.children[1].textContent, /Phase rounds/);
  assert.equal(state.weaponId, 'rad');
});

test('uncharged overlapping enemies take no collision damage', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const a = visibleEnemy(game, 'tank', 240, 400), b = visibleEnemy(game, 'tank', 245, 400);
  a.speed = b.speed = 0; a.hp = a.maxHp = 100000; b.hp = b.maxHp = 100000;
  for (let i = 0; i < 60; i++) game.update(1 / 60);
  assert.equal(a.hp, a.maxHp);
  assert.equal(b.hp, b.maxHp);
});

test('draw renders every enemy, mine, and effect state without throwing', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  state.build = { gravity: 1, cryo: 1, mines: 1 };
  state.enemies.length = 0;
  const chilled = visibleEnemy(game, 'drone', 120, 300);
  const frozen = visibleEnemy(game, 'tank', 240, 320);
  const irradiated = visibleEnemy(game, 'runner', 340, 280);
  const charged = visibleEnemy(game, 'drone', 160, 420);
  const boss = visibleEnemy(game, 'boss', 240, 160);
  visibleEnemy(game, 'drone', 180, 590);
  game.applyChill(chilled, 1);
  while (!frozen.frozen) game.applyChill(frozen, 1);
  game.applyRad(irradiated, 12);
  game.applyGravity(charged, 4);
  // Every effect kind the draw path knows about, plus both bullet types and both mine states.
  state.effects.push({ x: 240, y: 545, radius: 80, life: .3, cryo: true });
  state.effects.push({ x: 240, y: 545, radius: 80, life: .3, mine: true });
  state.effects.push({ x: 240, y: 545, angle: -Math.PI / 2, length: 620, life: .1, beam: true });
  state.effects.push({ x: 240, y: 200, radius: 70, life: .3, well: true });
  state.effects.push({ x: 240, y: 200, life: .5, xp: 12 });
  // A live well on the field plus one mid-implosion ring.
  state.wells.push({ x: 240, y: 320, radius: game.SINGULARITY_WELL_RADIUS,
    life: game.SINGULARITY_WELL_LIFE * .5, maxLife: game.SINGULARITY_WELL_LIFE, swallowed: new Set() });
  state.zeros.push({ x: 180, y: 360, radius: game.ZERO_RADIUS,
    life: game.ZERO_LIFE * .5, maxLife: game.ZERO_LIFE, clock: game.ZERO_PULSE });
  state.mines.push({ x: 200, y: 500, radius: 50, damage: 30, arm: 0, sub: false });
  state.mines.push({ x: 280, y: 500, radius: 50, damage: 30, arm: .3, sub: true });
  state.bullets.push({ x: 240, y: 400, vx: 0, vy: -560, damage: 40, splash: 0, slow: false,
    pierce: 0, hitEnemies: new Set(), color: '#9cfff1', radius: 3, life: 1, enemy: false });
  state.bullets.push({ x: 200, y: 300, vx: 0, vy: 145, enemy: true, radius: 6, color: '#ff687e', life: 1, damage: 5 });
  state.particles.push({ x: 200, y: 400, vx: 1, vy: 1, life: .3, color: '#fff' });
  assert.doesNotThrow(() => game.draw());
  assert.equal(frozen.frozen, true);
  assert.ok(boss.hp > 0);
});

// ---- Audio ---------------------------------------------------------------------------------
// The mixer is exercised through a recording AudioContext stub. Every test that does not opt
// into `{ audio: true }` runs with no AudioContext at all, which is the inert path.

test('audio defaults are on', () => {
  const game = createGame();
  assert.equal(game.AUDIO_DEFAULTS.sound, true);
  assert.equal(game.AUDIO_DEFAULTS.music, undefined);
  assert.equal(game.getVolume(), 1);
  assert.equal(game.element('sound').textContent, 'Sound on');
});

test('a legacy save with `music` keeps sound and volume and drops the score flag', () => {
  const game = createGame(19, { storage: { 'skyhold-survivor-settings': JSON.stringify({ autoFire: false, sound: false, music: true }) } });
  assert.equal(game.getSound(), false, 'the saved mute is honoured');
  assert.equal(game.getVolume(), 1, 'a missing volume key defaults to the default');
  assert.equal(game.element('auto-fire').checked, false);
  assert.equal(game.element('sound').textContent, 'Sound off');
  game.setSound(true); game.saveSettings();
  const saved = JSON.parse(game.storage.get('skyhold-survivor-settings'));
  assert.equal(saved.music, undefined, 'music is not written back');
});

test('saved settings round-trip and out-of-range volume clamps', () => {
  for (const [stored, expected] of [[1.8, 1], [-.4, 0], [.25, .25]]) {
    const game = createGame(19, { storage: { 'skyhold-survivor-settings': JSON.stringify({ sound: true, music: false, volume: stored }) } });
    assert.equal(game.getVolume(), expected, 'volume ' + stored + ' clamps to ' + expected);
    assert.equal(game.getSound(), true);
  }
  const game = createGame(19, { audio: true });
  game.setVolume(.42); game.setSound(false); game.saveSettings();
  const saved = JSON.parse(game.storage.get('skyhold-survivor-settings'));
  assert.deepEqual({ sound: saved.sound, volume: saved.volume }, { sound: false, volume: .42 });
  assert.equal(saved.music, undefined);
});

test('the saved sound state repaints the master toggle on boot', () => {
  // Regression: a saved `sound: true` used to leave the button reading "Sound off" until it
  // was clicked, because reset() never re-rendered the label.
  const on = createGame(19, { storage: { 'skyhold-survivor-settings': JSON.stringify({ sound: true }) } });
  assert.equal(on.element('sound').textContent, 'Sound on');
  const off = createGame(19, { storage: { 'skyhold-survivor-settings': JSON.stringify({ sound: false }) } });
  assert.equal(off.element('sound').textContent, 'Sound off');
});

test('each weapon plays exactly one sound per volley', () => {
  // Regression: fireRounds() used to play a tone for every bullet weapon while Gravity, Cryo,
  // and Rad each played a second tone of their own.
  for (const id of ['blaster', 'gravity', 'cryo', 'rad']) {
    const game = createGame(19, { audio: true });
    game.chooseWeapon(id); const state = game.getState(); state.spawnClock = 1e9;
    game.element('auto-fire').checked = false;
    state.enemies.length = 0;
    const enemy = visibleEnemy(game, 'tank', 240, 200); enemy.speed = 0; enemy.hp = enemy.maxHp = 1e6;
    game.audioLog.length = 0;
    game.weapons[id].fire(state.weapons[0], enemy);
    const shots = game.audioLog.filter(entry => entry.kind === 'osc');
    assert.equal(shots.length, 1, id + ' must emit one voice per volley, got ' + shots.length);
  }
});

test('mines clack on drop and boom on detonation', () => {
  const game = createGame(19, { audio: true });
  game.chooseWeapon('mines');
  const state = game.getState();
  state.spawnClock = 1e9; state.enemies.length = 0; state.build.mines = 4;
  game.audioLog.length = 0;
  const weapon = state.weapons[0];
  game.weapons.mines.fire(weapon);
  assert.equal(state.mines.length, 2, 'rank 4 drops two charges');
  assert.equal(game.audioLog.filter(entry => entry.kind === 'osc').length, 2, 'a double drop is one clack: thud plus arming tick');
  assert.equal(game.audioLog.filter(entry => entry.kind === 'noise').length, 0, 'a drop is not a blast');
  weapon.cooldown = 0;
  game.weapons.mines.fire(weapon);
  assert.equal(game.audioLog.filter(entry => entry.kind === 'osc').length, 2, 'a second drop inside the gap stays silent');
  game.audio.ctx.currentTime += 1;
  game.audioLog.length = 0;
  game.detonateMine(state.mines[0]);
  assert.ok(game.audioLog.some(entry => entry.kind === 'osc'), 'a blast has a body');
  assert.equal(game.audioLog.filter(entry => entry.kind === 'noise').length, 1, 'a blast has one crack');
  const voices = game.audioLog.length;
  game.detonateMine(state.mines[0]);
  assert.equal(game.audioLog.length, voices, 'a second blast inside the gap stays silent');
});

test('effects are rate limited so a mass kill cannot stack voices', () => {
  const game = createGame(19, { audio: true });
  game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.audioLog.length = 0;
  for (let i = 0; i < 40; i++) game.sfx('kill', 150, .06, 'triangle', .02);
  // All calls happen at the same audio time, so the per-key gap admits one voice.
  assert.equal(game.audioLog.length, 1, 'a burst of kills inside one frame emits one voice');
  game.audio.ctx.currentTime += game.SFX_GAP.kill + .001;
  game.sfx('kill', 150, .06, 'triangle', .02);
  assert.equal(game.audioLog.length, 2, 'the next voice is admitted after the gap');
});

test('killing a boss and a drone play different pitches', () => {
  const game = createGame(19, { audio: true });
  game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  const kill = type => {
    state.enemies.length = 0; state.phase = 'combat';
    const enemy = visibleEnemy(game, type, 240, 200);
    game.audioLog.length = 0;
    game.audio.ctx.currentTime += 1;
    game.hit(enemy, 1e9);
    return game.audioLog.length;
  };
  assert.ok(kill('drone') > 0, 'a kill is audible');
  assert.ok(kill('boss') > 0, 'a boss kill is audible');
});

test('silence is the default: no AudioContext means no voices and no crash', () => {
  const game = createGame();
  assert.equal(game.audio.ctx, null);
  assert.equal(game.ensureAudio(), false, 'without an AudioContext the mixer refuses to build');
  // Every entry point is inert, and the simulation is untouched by the attempt.
  const state = game.getState();
  game.beginRun();
  const before = JSON.stringify(state);
  assert.doesNotThrow(() => { game.sfx('shot', 600, .02); game.tone(400, .02); });
  game.update(1 / 60); game.draw();
  assert.equal(JSON.stringify({ phase: state.phase, weaponId: state.weaponId }), JSON.stringify({ phase: 'combat', weaponId: 'blaster' }));
  assert.ok(state.runTime > 0, 'the run still advances with no audio');
  assert.equal(game.audio.ctx, null, 'the mixer stays down');
});

test('muting ramps the master gain instead of tearing the graph down', () => {
  const game = createGame(19, { audio: true });
  game.unlockAudio();
  assert.ok(game.audio.ctx, 'the graph is built on the first gesture');
  const graph = game.audio.ctx;
  assert.equal(game.audio.master.gain.value, 1, 'master starts at the saved volume');
  game.setSound(false); game.applyAudioGain();
  assert.equal(game.audio.master.gain.value, 0, 'mute drives the master to zero');
  game.setSound(true); game.applyAudioGain();
  assert.equal(game.audio.master.gain.value, 1, 'unmute restores the volume');
  game.setVolume(.3); game.applyAudioGain();
  assert.equal(game.audio.master.gain.value, .3, 'the volume slider drives the same gain');
  assert.equal(game.audio.ctx, graph, 'the graph is never rebuilt');
});

test('audio controls render their state for screen readers', () => {
  const game = createGame(19, { audio: true });
  game.setSound(false); game.setVolume(.15); game.renderAudioUI();
  assert.equal(game.element('sound').textContent, 'Sound off');
  assert.equal(game.element('volume').value, '15');
  game.setSound(true); game.setVolume(1); game.renderAudioUI();
  assert.equal(game.element('sound').textContent, 'Sound on');
  assert.equal(game.element('volume').value, '100');
});

test('early threats keep the original trash mix and later threats add specialists', () => {
  const game = createGame(); game.beginRun();
  const seen = threat => {
    const counts = {};
    for (let i = 0; i < 400; i++) {
      const type = game.spawnType(threat);
      counts[type] = (counts[type] || 0) + 1;
    }
    return counts;
  };
  const opening = seen(1);
  assert.deepEqual(Object.keys(opening), ['drone']);
  const third = seen(3);
  assert.ok(third.drone > 0 && third.runner > 0 && third.tank > 0);
  assert.equal(third.skiff, undefined); assert.equal(third.lancer, undefined); assert.equal(third.splitter, undefined);
  const later = seen(6);
  assert.equal(later.skiff, undefined);
  assert.equal(later.medic, undefined);
  assert.ok(later.lancer > 0 && later.splitter > 0);
  const elites = seen(8);
  assert.equal(elites.medic, undefined);
  const late = seen(9);
  assert.ok(late.medic > 0);
  assert.ok(late.splitter > 0 && late.lancer > 0);
  assert.equal(late.howitzer, undefined);
  const authored = seen(11);
  assert.equal(authored.howitzer, undefined);
  const guns = seen(12);
  assert.ok(guns.howitzer > 0);
  assert.ok(guns.medic > 0 && guns.splitter > 0 && guns.lancer > 0);
  assert.equal(guns.mortar, undefined);
  const bombs = seen(14);
  assert.ok(bombs.mortar > 0);
  assert.ok(bombs.howitzer > 0 && bombs.medic > 0);
});

test('spawn pacing holds the early curve and eases after the 300s checkpoint', () => {
  const game = createGame();
  assert.equal(game.threatFor(299), 10);
  assert.equal(game.threatFor(300), 11);
  assert.equal(game.spawnDelay(11), Math.max(.3, 1.2 - 11 * .06));
  assert.ok(game.spawnDelay(12) > Math.max(.3, 1.2 - 12 * .06));
  assert.ok(game.spawnDelay(20) >= .42);
  assert.ok(game.spawnDelay(20) > .3);
});

test('lancers dive toward the defender', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const lancer = game.spawn('lancer');
  lancer.x = lancer.originX = 120; lancer.y = 300; lancer.speed = 0; lancer.diving = true;
  state.pilot.x = 320;
  const lancerBefore = lancer.originX;
  game.update(1 / 30);
  assert.ok(lancer.originX > lancerBefore, 'a diving lancer closes on the defender');
});

test('a splitter kill releases shards and a tank telegraphs its breach', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const splitter = visibleEnemy(game, 'splitter', 240, 220);
  game.hit(splitter, 1e9);
  game.update(1 / 60);
  const shards = state.enemies.filter(enemy => enemy.type === 'shard');
  assert.equal(shards.length, 2);
  assert.equal(game.shedNow(shards[0]), true, 'a newly shed shard flashes a ring');
  shards[0].shed = 0;
  assert.equal(game.shedNow(shards[0]), false);
  assert.match(game.element('status').textContent, /shed two shards/);
  state.enemies.length = 0;
  for (let i = 0; i < 39; i++) visibleEnemy(game, 'drone', 80 + (i % 10) * 20, 120);
  const packed = visibleEnemy(game, 'splitter', 240, 220);
  game.hit(packed, 1e9);
  game.update(1 / 60);
  assert.equal(state.enemies.filter(enemy => enemy.type === 'shard').length, 2);
  assert.doesNotThrow(() => game.draw());
  const tank = visibleEnemy(game, 'tank', 240, 560);
  tank.speed = 0;
  game.update(1 / 60);
  assert.equal(tank.breach, 'windup');
  assert.ok(tank.telegraph > 0);
});

test('a damaged carrier changes phase and summons escorts', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.threat = 8;
  const boss = visibleEnemy(game, 'boss', 240, 160);
  boss.hp = boss.maxHp * .5; boss.attackClock = 3;
  game.update(1 / 60);
  assert.equal(boss.phase, 2);
  assert.equal(boss.summoned, true);
  assert.equal(game.escortedNow(boss), true);
  assert.match(game.element('banner').textContent, /CARRIER PHASE 2/);
  assert.match(game.element('status').textContent, /called two escorts/);
  const escorts = state.enemies.filter(enemy => enemy.type === 'drone');
  assert.ok(escorts.length >= 2);
  assert.equal(escorts.every(enemy => game.escortHullNow(enemy)), true, 'called escorts keep a hull mark');
  assert.equal(escorts.some(enemy => enemy.elite), false, 'an escort stays an ordinary drone');
  boss.hp = boss.maxHp * .2; boss.attackClock = 3;
  game.update(1 / 60);
  assert.equal(boss.phase, 3);
  assert.match(game.element('status').textContent, /carrier dropped to phase 3/);
  const packed = createGame(); packed.beginRun();
  packed.element('auto-fire').checked = false;
  packed.getState().spawnClock = 1e9;
  packed.getState().enemies.length = 0;
  for (let i = 0; i < 39; i++) visibleEnemy(packed, 'drone', 80 + (i % 10) * 20, 120);
  const packedBoss = visibleEnemy(packed, 'boss', 240, 160);
  packedBoss.hp = packedBoss.maxHp * .5; packedBoss.attackClock = 3;
  packed.update(1 / 60);
  assert.equal(packedBoss.summoned, true);
  assert.equal(packed.getState().enemies.filter(enemy => enemy.type === 'drone').length, 41);
  assert.match(packed.element('status').textContent, /called two escorts/);
});

test('every eighth threat brings a warden that marks a strike', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.threat = 7; state.runTime = 209.99; state.enemies.length = 0;
  game.update(.02);
  assert.equal(state.threat, 8);
  const warden = state.enemies.find(enemy => enemy.role === 'warden');
  assert.ok(warden, 'threat 8 should spawn a warden');
  warden.y = 140; warden.attackClock = 0;
  game.update(1 / 60);
  assert.ok(warden.strike, 'the warden marks the defender');
  warden.strike.x = 40; warden.strike.y = 90; warden.strike.life = .01;
  game.update(1 / 60);
  assert.equal(warden.strike, null);
  assert.match(game.element('status').textContent, /warden strike missed/);
  visibleEnemy(game, 'drone', 200, 624);
  game.update(1 / 60);
  assert.match(game.element('status').textContent, /leaked for/);
  warden.attackClock = 0;
  game.update(1 / 60);
  warden.strike.x = 40; warden.strike.y = 90; warden.strike.life = .01;
  game.update(1 / 60);
  assert.match(game.element('status').textContent, /leaked for/, 'a later miss does not hide the leak');
  warden.hp = warden.maxHp * .5;
  game.update(1 / 60);
  assert.equal(warden.phase, 2);
  assert.match(game.element('status').textContent, /warden dropped to phase 2/);
});

test('a warden wind-up marks the time it has left', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const warden = game.spawn('warden');
  warden.x = warden.originX = 240; warden.y = 150; warden.speed = 0; warden.hp = warden.maxHp = 100000;
  warden.attackClock = .35; warden.telegraph = .35; warden.strike = null;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - state.pilot.x, arc[1] - state.pilot.y) < 1 && Math.abs(arc[2] - 29.5) < .01);
  assert.ok(ring, 'half a wind-up draws a half-radius ring on the defender');
});

test('a warden wind-up marks the strike reach on the defender', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const warden = game.spawn('warden');
  warden.x = warden.originX = 240; warden.y = 150; warden.speed = 0; warden.hp = warden.maxHp = 100000;
  warden.attackClock = .4; warden.telegraph = .3; warden.strike = null;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - state.pilot.x, arc[1] - state.pilot.y) < 1 && Math.abs(arc[2] - 59) < .01);
  assert.ok(ring, 'the wind-up marks the strike reach on the defender');
  state.pilot.x = 180; state.pilot.y = 500;
  const moved = game.arcs().length;
  game.draw();
  const followed = game.arcs().slice(moved).find(arc => Math.hypot(arc[0] - 180, arc[1] - 500) < 1 && Math.abs(arc[2] - 59) < .01);
  assert.ok(followed, 'the wind-up reach follows the defender');
});

test('a warden strike ring covers the reach that hits the defender', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const warden = game.spawn('warden');
  warden.x = warden.originX = 240; warden.y = 150; warden.speed = 0; warden.hp = warden.maxHp = 100000;
  warden.strike = { x: 240, y: 520, life: .4 };
  game.draw();
  const ring = game.arcs().find(arc => Math.hypot(arc[0] - 240, arc[1] - 520) < 1 && Math.abs(arc[2] - 59) < .01);
  assert.ok(ring, 'the strike ring uses the reach that hits the defender');
  state.pilot.x = 240; state.pilot.y = 520 + 58; state.pilot.hitTimer = 0;
  warden.strike.life = .01;
  const health = state.health;
  game.update(1 / 60);
  assert.ok(state.health < health, 'a defender inside that reach takes the strike');
});

test('kills request hit-stop and shake unless motion is off', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.setMotion(true);
  const enemy = visibleEnemy(game, 'drone', 200, 220);
  game.hit(enemy, 1e9);
  assert.ok(state.hitStop > 0);
  assert.ok(state.shake > 0);
  game.setMotion(false);
  state.hitStop = 0; state.shake = 0;
  const other = visibleEnemy(game, 'runner', 260, 220);
  game.hit(other, 1e9);
  assert.equal(state.hitStop, 0);
  assert.equal(state.shake, 0);
  assert.equal(game.motionOn(), false);
});

test('a close hull marks the reach that rams the defender', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.pilot.x = 240; state.pilot.y = 400;
  const close = visibleEnemy(game, 'tank', 240, 400 + 19 + 15 + 10);
  close.speed = 0; close.hp = close.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - close.x, arc[1] - close.y) < 1 && Math.abs(arc[2] - (close.radius + 15)) < .01);
  assert.ok(ring, 'the close tank marks the combined contact reach');
});

test('a close hull marks the defender contact reach', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.pilot.x = 240; state.pilot.y = 400;
  const far = visibleEnemy(game, 'drone', 240, 200);
  far.speed = 0; far.hp = far.maxHp = 100000;
  assert.equal(game.contactCloseNow(), false, 'a distant hull leaves the contact ring off');
  game.draw();
  assert.equal(game.arcs().some(arc => Math.hypot(arc[0] - state.pilot.x, arc[1] - state.pilot.y) < 1 && Math.abs(arc[2] - 15) < .01), false);
  const close = visibleEnemy(game, 'drone', 240, 400 + far.radius + 15 + 10);
  close.speed = 0; close.hp = close.maxHp = 100000;
  assert.equal(game.contactCloseNow(), true, 'a close hull turns the contact ring on');
  game.draw();
  const ring = game.arcs().find(arc => Math.hypot(arc[0] - state.pilot.x, arc[1] - state.pilot.y) < 1 && Math.abs(arc[2] - 15) < .01);
  assert.ok(ring, 'the defender contact ring uses the pilot contact body');
  close.y = state.pilot.y + close.radius + 14;
  state.pilot.hitTimer = 0;
  const health = state.health;
  game.update(1 / 60);
  assert.ok(state.health < health, 'a hull inside that reach deals contact damage');
});

test('a carrier telegraph marks the volley wind-up it has left', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const carrier = visibleEnemy(game, 'boss', 240, 180);
  carrier.speed = 0; carrier.hp = carrier.maxHp = 100000; carrier.telegraph = .225; carrier.phase = 2;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - carrier.x, arc[1] - carrier.y) < 1 && Math.abs(arc[2] - (carrier.radius + 17)) < .01);
  assert.ok(ring, 'half a phase-2 wind-up draws the remaining ring outside the carrier');
});

test('a carrier telegraph marks every shot in the coming volley', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const carrier = visibleEnemy(game, 'boss', 240, 180);
  carrier.speed = 0; carrier.hp = carrier.maxHp = 100000; carrier.telegraph = .3; carrier.phase = 2;
  const angle = Math.atan2(state.pilot.y - carrier.y, state.pilot.x - carrier.x);
  const muzzleY = carrier.y + 25;
  game.draw();
  const ends = game.lineEnds();
  for (const spread of game.carrierSpreads(2)) {
    const x = carrier.x + Math.cos(angle + spread) * 220;
    const y = muzzleY + Math.sin(angle + spread) * 220;
    assert.ok(ends.some(end => Math.hypot(end[0] - x, end[1] - y) < 1), 'phase 2 marks the lane at ' + spread);
  }
  carrier.phase = 3;
  game.draw();
  const late = game.lineEnds();
  assert.equal(game.carrierSpreads(3).length, 7);
  for (const spread of game.carrierSpreads(3)) {
    const x = carrier.x + Math.cos(angle + spread) * 220;
    const y = muzzleY + Math.sin(angle + spread) * 220;
    assert.ok(late.some(end => Math.hypot(end[0] - x, end[1] - y) < 1), 'phase 3 marks the lane at ' + spread);
  }
});

test('a hostile shot ring covers the reach that hits the defender', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.bullets.push({ x: 200, y: 300, vx: 0, vy: 145, enemy: true, radius: 6, color: '#ffd36a', life: 1, damage: 4 });
  game.draw();
  const ring = game.arcs().find(arc => Math.hypot(arc[0] - 200, arc[1] - 300) < 1 && Math.abs(arc[2] - 19) < .01);
  assert.ok(ring, 'the hostile shot ring uses the reach that hits the defender');
  state.pilot.x = 200; state.pilot.y = 300 + 18; state.pilot.hitTimer = 0;
  const health = state.health;
  game.update(1 / 60);
  assert.ok(state.health < health, 'a defender inside that reach takes the shot');
});

test('a howitzer fires a telegraphed shot from threat 12', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const howitzer = visibleEnemy(game, 'howitzer', 240, 180);
  howitzer.speed = 0;
  howitzer.attackClock = .2;
  game.update(1 / 60);
  assert.ok(howitzer.telegraph > 0, 'the howitzer marks the shot wind-up');
  const left = Math.max(0, Math.min(1, howitzer.telegraph / game.HOWITZER_WINDUP));
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0], arc[1]) < 1 && Math.abs(arc[2] - (howitzer.radius + 10 + 14 * left)) < .01);
  assert.ok(ring, 'the howitzer wind-up marks the time left before the shot');
  const angle = Math.atan2(state.pilot.y - howitzer.y, state.pilot.x - howitzer.x);
  const muzzleY = howitzer.y + 18;
  game.draw();
  const ends = game.lineEnds();
  const x = howitzer.x + Math.cos(angle) * 220;
  const y = muzzleY + Math.sin(angle) * 220;
  assert.ok(ends.some(end => Math.hypot(end[0] - x, end[1] - y) < 1), 'the howitzer marks the coming shot');
  howitzer.attackClock = .01;
  game.update(.02);
  const shot = state.bullets.find(bullet => bullet.enemy);
  assert.ok(shot, 'the howitzer fires a hostile shot');
  assert.equal(shot.damage, 4);
  assert.match(game.element('status').textContent, /A howitzer entered the lane/);
});

test('an incoming howitzer, medic, and mortar mark the top chevron', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  state.enemies.length = 0;
  const gun = game.spawn('howitzer');
  gun.x = gun.originX = 200;
  const medic = game.spawn('medic');
  medic.x = medic.originX = 280;
  const mortar = game.spawn('mortar');
  mortar.x = mortar.originX = 340;
  assert.equal(game.enteringSoon(gun), true);
  assert.equal(game.enteringSoon(medic), true);
  assert.equal(game.enteringSoon(mortar), true);
  game.draw();
  const ends = game.lineEnds();
  assert.ok(ends.some(end => Math.abs(end[0] - 197) < .01 && Math.abs(end[1] - 22) < .01), 'an incoming howitzer marks barrel ticks');
  assert.ok(ends.some(end => Math.abs(end[0] - 203) < .01 && Math.abs(end[1] - 22) < .01), 'the second barrel tick is drawn');
  assert.ok(ends.some(end => Math.abs(end[0] - 280) < .01 && Math.abs(end[1] - 22) < .01), 'an incoming medic marks a plus');
  assert.ok(ends.some(end => Math.abs(end[0] - 283) < .01 && Math.abs(end[1] - 19) < .01), 'the medic plus keeps its crossbar');
  assert.ok(ends.some(end => Math.abs(end[0] - 340) < .01 && Math.abs(end[1] - 22) < .01), 'an incoming mortar marks a diamond');
});

test('draw renders specialist hulls, a warden strike, and hostile diamonds without throwing', () => {
  const game = createGame(); game.beginRun(); const state = game.getState(); state.spawnClock = 1e9;
  state.enemies.length = 0;
  visibleEnemy(game, 'lancer', 200, 280).telegraph = .2;
  visibleEnemy(game, 'splitter', 300, 240);
  visibleEnemy(game, 'shard', 340, 260);
  visibleEnemy(game, 'medic', 120, 220);
  const howitzer = visibleEnemy(game, 'howitzer', 360, 200);
  howitzer.telegraph = .25;
  const mortar = visibleEnemy(game, 'mortar', 80, 190);
  mortar.telegraph = .3;
  mortar.blast = { x: 220, y: 500, life: .2 };
  const elite = visibleEnemy(game, 'drone', 160, 200); elite.elite = true;
  const warden = game.spawn('warden');
  warden.x = warden.originX = 240; warden.y = 150;
  warden.strike = { x: 240, y: 520, life: .4 };
  warden.phase = 3;
  const incoming = game.spawn('warden');
  incoming.x = incoming.originX = 180;
  state.health = 20;
  state.bullets.push({ x: 200, y: 300, vx: 0, vy: 145, enemy: true, radius: 6, color: '#ffd36a', life: 1, damage: 4 });
  assert.doesNotThrow(() => game.draw());
});

test('a restart returns to the weapon picker', () => {
  const game = createGame(19, { audio: true });
  game.chooseWeapon('rad'); game.getState().threat = 9;
  game.reset();
  assert.equal(game.getState().phase, 'ready');
  assert.equal(game.getState().weaponId, null);
});

function spawnField(game, count = 10, threat = 3) {
  const field = [];
  for (let i = 0; i < count; i++) {
    const enemy = game.spawn(game.spawnType(threat));
    field.push({ type: enemy.type, x: enemy.x, elite: !!enemy.elite });
  }
  return field;
}

test('the same seed replays the same hostile field', () => {
  const first = createGame(); first.element('seed-input').value = 'A1B2C3D4'; first.chooseWeapon('blaster');
  const second = createGame(99); second.element('seed-input').value = 'A1B2C3D4'; second.chooseWeapon('blaster');
  assert.equal(first.getState().seed, second.getState().seed);
  assert.equal(first.formatSeed(first.getState().seed), 'A1B2C3D4');
  const matched = spawnField(first);
  assert.deepEqual(matched, spawnField(second));
  const other = createGame(); other.element('seed-input').value = 'FFFFFFFF'; other.chooseWeapon('blaster');
  assert.notDeepEqual(matched, spawnField(other));
});

test('cosmetic particles do not disturb the seeded spawn stream', () => {
  const quiet = createGame(); quiet.element('seed-input').value = 'C0FFEE'; quiet.chooseWeapon('cryo');
  const noisy = createGame(); noisy.element('seed-input').value = 'C0FFEE'; noisy.chooseWeapon('cryo');
  for (let i = 0; i < 20; i++) noisy.hit(noisy.spawn('drone', { x: 200, y: 200 }), 1e9);
  assert.deepEqual(spawnField(quiet, 6), spawnField(noisy, 6));
});

test('a daily run locks the UTC seed and keeps its own best', () => {
  const game = createGame();
  const day = game.todayStamp();
  game.armDaily();
  assert.equal(game.element('seed-input').value, 'DAILY');
  game.armDaily();
  assert.equal(game.element('seed-input').value, '');
  assert.equal(game.element('daily-run').textContent, 'Daily run');
  game.armDaily();
  assert.equal(game.element('seed-input').value, 'DAILY');
  game.chooseWeapon('mines');
  assert.equal(game.getState().mode, 'daily');
  assert.equal(game.getState().seed, game.dailySeed(day));
  assert.equal(game.getState().day, day);
  const state = game.getState();
  state.score = 420; state.threat = 6; state.kills = 12; state.runTime = 90;
  game.damageBase(1000);
  assert.equal(state.phase, 'lost');
  const saved = JSON.parse(game.storage.get('skyhold-survivor-records'));
  assert.equal(saved.daily.day, day);
  assert.equal(saved.daily.best, 420);
  const history = JSON.parse(game.storage.get('skyhold-survivor-history'));
  assert.equal(history[0].mode, 'daily');
  assert.equal(history[0].weapon, 'mines');
});

test('finishing a run writes history, weapon records, and never buffs combat', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-records': JSON.stringify({ runs: 2, weapons: { rad: { best: 50, threat: 3, evolved: false } }, daily: { day: '', best: 0 } })
  } });
  game.chooseWeapon('rad');
  const state = game.getState();
  state.score = 180; state.threat = 5; state.level = 4; state.kills = 20; state.runTime = 75;
  const damageBefore = 40;
  game.damageBase(1000);
  assert.equal(game.getHistory().length, 1);
  assert.equal(game.weaponRecord('rad').best, 180);
  assert.equal(game.weaponRecord('rad').threat, 5);
  assert.equal(game.getRecords().runs, 3);
  assert.equal(game.element('runs').textContent, '3');
  assert.ok(game.getHangar().salvage >= 8);
  game.reset(); game.chooseWeapon('blaster');
  assert.equal(game.getState().health, 100);
  const enemy = game.spawn('drone', { x: 240, y: 200 });
  const hp = enemy.hp;
  game.applyBulletHit(enemy, { weaponId: 'blaster', damage: damageBefore, slow: false, splash: 0 });
  assert.equal(enemy.hp, hp - damageBefore);
});

test('replaying a lost seed restores the same weapon and hostile field', () => {
  const game = createGame();
  game.element('seed-input').value = 'FACEB00C';
  game.chooseWeapon('gravity');
  const seed = game.getState().seed;
  const field = spawnField(game, 8, 4);
  game.damageBase(1000);
  game.replayLast();
  assert.equal(game.getState().phase, 'combat');
  assert.equal(game.getState().weaponId, 'gravity');
  assert.equal(game.getState().seed, seed);
  assert.deepEqual(spawnField(game, 8, 4), field);
});

test('replays compare against the selected score through ties, kills, pause and defeat', () => {
  const game = createGame();
  game.chooseWeapon('rad');
  game.getState().score = 100;
  game.damageBase(100);
  assert.equal(game.element('overlay-replay').textContent, 'Replay · beat 100');
  game.element('overlay-replay').listeners.click();
  assert.equal(game.element('run-target').hidden, false);
  assert.equal(game.element('run-target').textContent, 'TO BEAT 100');
  const kill = () => game.hit(visibleEnemy(game, 'drone', 200, 250), 1000);
  kill();
  assert.equal(game.element('run-target').textContent, 'TIED 100');
  game.togglePause();
  assert.equal(game.element('replay-result').textContent, 'Replay target 100 · Tied');
  game.togglePause();
  kill();
  assert.equal(game.element('run-target').textContent, 'AHEAD +100');
  game.damageBase(100);
  assert.equal(game.element('replay-result').hidden, false);
  assert.equal(game.element('replay-result').textContent, 'Replay target 100 · 100 ahead');

  const restored = createGame(19, { storage: Object.fromEntries(game.storage) });
  restored.replayLast();
  assert.equal(restored.getState().replayScore, 200);
  restored.damageBase(100);
  assert.match(restored.element('replay-result').textContent, /200 behind/);
  restored.element('history').children[2].listeners.click();
  assert.equal(restored.getState().replayScore, 100, 'an older attempt has its own target');
  restored.reset(); restored.chooseWeapon('rad');
  assert.equal(restored.element('run-target').hidden, true);
  assert.equal(restored.element('replay-result').hidden, true);
});

test('zero is a replay score but older saves without scores still replay without a target', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-last': JSON.stringify({ weapon: 'mines', seed: 0, mode: 'seeded' })
  } });
  game.replayLast();
  assert.equal(game.getState().seed, 0);
  assert.equal(game.element('run-target').hidden, true);
  game.damageBase(100);
  game.replayLast();
  assert.equal(game.element('run-target').textContent, 'TIED 0');
});

test('a corrupt history save is ignored and the log stays capped', () => {
  const game = createGame(19, { storage: { 'skyhold-survivor-history': '{nope' } });
  assert.deepEqual(game.getHistory(), []);
  for (let i = 0; i < 10; i++) {
    game.chooseWeapon('blaster');
    game.getState().score = i + 1;
    game.damageBase(1000);
    game.reset();
  }
  assert.equal(game.getHistory().length, 8);
  assert.equal(game.getHistory()[0].score, 10);
});

test('restarting a live run logs the sortie and awards salvage', () => {
  const game = createGame();
  game.chooseWeapon('cryo');
  game.getState().score = 40; game.getState().threat = 3; game.getState().kills = 6;
  game.reset();
  assert.equal(game.getHistory().length, 1);
  assert.equal(game.getHistory()[0].weapon, 'cryo');
  assert.equal(game.getHangar().salvage, game.salvageFor({ score: 40, threat: 3, evolved: false }));
});

test('tapping a logged sortie replays its seed and weapon', () => {
  const game = createGame();
  game.element('seed-input').value = 'BEEF1234';
  game.chooseWeapon('orbit');
  const seed = game.getState().seed;
  const field = spawnField(game, 6, 3);
  game.damageBase(1000);
  game.replayEntry(game.getHistory()[0]);
  assert.equal(game.getState().weaponId, 'orbit');
  assert.equal(game.getState().seed, seed);
  assert.deepEqual(spawnField(game, 6, 3), field);
});

test('a live sortie asks twice before a history replay abandons the run', () => {
  const game = createGame();
  game.element('seed-input').value = 'BEEF1234';
  game.chooseWeapon('orbit');
  game.damageBase(1000);
  game.reset();
  game.chooseWeapon('blaster');
  const liveSeed = game.getState().seed;
  assert.equal(game.replayEntry(game.getHistory()[0]), false);
  assert.equal(game.getState().phase, 'combat');
  assert.equal(game.getState().weaponId, 'blaster');
  assert.equal(game.getState().seed, liveSeed);
  assert.match(game.element('history').children[0].children[1].textContent, /CONFIRM/);
  game.tickRestartConfirm(3);
  assert.doesNotMatch(game.element('history').children[0].children[1].textContent, /CONFIRM/);
  assert.equal(game.replayEntry(game.getHistory()[0]), false);
  assert.equal(game.replayEntry(game.getHistory()[0]), true);
  assert.equal(game.getState().phase, 'combat');
  assert.equal(game.getState().weaponId, 'orbit');
});

test('hangar doctrines are bought with salvage and persist', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 90, owned: {}, equipped: {} })
  } });
  assert.equal(game.buyDoctrine('reroll'), true);
  assert.equal(game.getHangar().salvage, 40);
  assert.equal(game.getHangar().owned.reroll, true);
  assert.equal(game.buyDoctrine('secondWind'), false);
  const saved = JSON.parse(game.storage.get('skyhold-survivor-hangar'));
  assert.equal(saved.owned.reroll, true);
  assert.equal(saved.salvage, 40);
  const rerollRow = game.element('hangar').children.find(row => row.children[1].children[0].textContent === 'Choice reroll');
  assert.equal(rerollRow.children[2].children[0].getAttribute('aria-label'), 'Unequip Choice reroll');
  assert.equal(rerollRow.children[2].children[1].getAttribute('aria-label'), 'Rank Choice reroll to 2 for 100 salvage');
  const windRow = game.element('hangar').children.find(row => row.children[1].children[0].textContent === 'Second wind');
  assert.equal(windRow.children[2].children[0].getAttribute('aria-label'), 'Buy Second wind for 120 salvage');
});

test('scavenger adds XP on a free run and stays off the daily field', () => {
  const hangar = JSON.stringify({ salvage: 0, owned: { scavenger: true }, equipped: { scavenger: true } });
  const free = createGame(19, { storage: { 'skyhold-survivor-hangar': hangar } });
  free.chooseWeapon('blaster');
  const drone = visibleEnemy(free, 'drone', 200, 250);
  free.hit(drone, 1000);
  assert.equal(free.getState().xp, 6);
  const daily = createGame(19, { storage: { 'skyhold-survivor-hangar': hangar } });
  daily.armDaily();
  assert.ok(daily.element('hangar').children.map(row => row.children[2].children[0].textContent).includes('Daily off'));
  daily.armDaily();
  assert.ok(daily.element('hangar').children.map(row => row.children[2].children[0].textContent).includes('Equipped'));
  daily.armDaily();
  daily.chooseWeapon('blaster');
  const other = visibleEnemy(daily, 'drone', 200, 250);
  daily.hit(other, 1000);
  assert.equal(daily.getState().xp, 5);
  const hangarButtons = daily.element('hangar').children.map(row => row.children[2].children[0].textContent);
  assert.ok(hangarButtons.includes('Daily off'));
});

test('second wind holds one lethal leak, then the next one ends the run', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 0, owned: { secondWind: true }, equipped: { secondWind: true } })
  } });
  game.chooseWeapon('blaster');
  game.damageBase(1000);
  assert.equal(game.getState().phase, 'combat');
  assert.equal(game.getState().health, 10);
  game.damageBase(1000);
  assert.equal(game.getState().phase, 'lost');
});

test('choice reroll saves the charge until it can offer a new option', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 0, owned: { reroll: true }, equipped: { reroll: true } })
  } });
  game.chooseWeapon('blaster');
  game.gainXP(18); game.requestUpgrade();
  assert.equal(game.getState().phase, 'upgrade');
  assert.equal(game.getState().rerolls, 1);
  assert.equal(game.element('upgrade-reroll').hidden, true);
  assert.equal(game.rerollChoices(), false);
  assert.equal(game.getState().rerolls, 1);
  game.chooseUpgrade('blaster');
  game.damageBase(10);
  game.gainXP(30); game.requestUpgrade();
  const previous = [...game.getState().choices];
  assert.equal(game.element('upgrade-reroll').hidden, false);
  assert.match(game.element('upgrade-reroll').textContent, /R/);
  assert.match(game.element('upgrade-hint').textContent, /REROLL WITH R/);
  assert.equal(game.rerollChoices(), true);
  assert.ok(game.getState().choices.some(id => !previous.includes(id)));
  assert.equal(game.getState().rerolls, 0);
  assert.equal(game.getState().choices.length, 3);
  assert.equal(game.rerollChoices(), false);
});

test('a corrupt hangar save starts with empty salvage and no doctrines', () => {
  const game = createGame(19, { storage: { 'skyhold-survivor-hangar': '{nope' } });
  assert.equal(game.getHangar().salvage, 0);
  assert.equal(game.getHangar().owned.reroll, false);
});

test('weapon cards show a slot number and a short blurb', () => {
  const game = createGame();
  const cards = game.element('class-picker').children;
  assert.equal(cards.length, 6);
  assert.equal(cards[0].children[0].className, 'class-key');
  assert.equal(cards[0].children[0].textContent, '1');
  assert.equal(cards[5].children[0].textContent, '6');
  assert.match(game.element('overlay-text').textContent, /including the numpad/);
  assert.match(game.element('overlay-text').textContent, /aimed cards name the siege, howitzer, mortar, and medic lock/);
  assert.match(cards[0].children[4].textContent, /Arc laser/);
  assert.match(cards[0].children[4].textContent, /Pairs with Phase rounds/);
  assert.match(cards[0].children[4].textContent, /Tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic/);
  assert.match(cards[1].children[4].textContent, /Pairs with Volatile rounds/);
  assert.match(cards[1].children[4].textContent, /Tracks a siege hull so a charged carrier can gather lighter hulls/);
  assert.match(cards[2].children[4].textContent, /Tracks a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic/);
  assert.match(cards[3].children[4].textContent, /covering medic/);
  assert.match(cards[3].children[4].textContent, /winding howitzer/);
  assert.match(cards[5].children[4].textContent, /Faces the lead, tracking a close siege leak, then a winding howitzer or a locking mortar, then a restoring medic/);
  assert.ok(cards[2].title.length > cards[2].children[4].textContent.length);
});

test('the ready screen leaves Tab free to reach seed, replay and hangar controls', () => {
  const game = createGame();
  let prevented = false;
  game.onGameKeyDown({ code: 'Tab', shiftKey: false, preventDefault() { prevented = true; }, target: { closest: () => null } });
  assert.equal(prevented, false);
  assert.equal(game.getState().phase, 'ready');
});

test('number keys lock a weapon on the ready screen', () => {
  const game = createGame();
  game.onGameKeyDown({ code: 'Digit3', repeat: false, preventDefault() {}, target: { closest: () => null } });
  assert.equal(game.getState().weaponId, 'cryo');
  assert.equal(game.getState().phase, 'combat');
  const pad = createGame();
  pad.onGameKeyDown({ code: 'Numpad3', repeat: false, preventDefault() {}, target: { closest: () => null } });
  assert.equal(pad.getState().weaponId, 'cryo');
  assert.equal(pad.getState().phase, 'combat');
});

test('numpad keys choose an upgrade on the level-up sheet', () => {
  const game = createGame(); game.beginRun(); game.gainXP(18); game.requestUpgrade();
  const state = game.getState();
  assert.equal(state.phase, 'upgrade');
  assert.equal(game.upgradeSlotFromCode('Numpad2'), 1);
  assert.equal(game.upgradeSlotFromCode('Digit2'), 1);
  assert.equal(game.upgradeSlotFromCode('Numpad4'), -1);
  const choice = state.choices[1];
  game.onGameKeyDown({ code: 'Numpad2', repeat: false, preventDefault() {}, target: { closest: () => null } });
  assert.equal(state.phase, 'combat');
  assert.equal(state.build[choice], choice === 'blaster' ? 2 : 1);
});

test('number keys stay in the seed field while it is focused', () => {
  const game = createGame();
  game.element('seed-input').value = '11';
  game.onGameKeyDown({
    code: 'Digit2', repeat: false,
    preventDefault() { throw new Error('seed typing must keep the digit'); },
    target: { closest: sel => String(sel).includes('input') ? game.element('seed-input') : null }
  });
  assert.equal(game.getState().phase, 'ready');
  assert.equal(game.getState().weaponId, null);
});

test('the battle strip shows score, time, and the live seed', async () => {
  const game = createGame();
  assert.equal(game.element('copy-seed').disabled, true);
  game.element('seed-input').value = 'A1B2C3D4';
  game.element('seed-input').listeners.input();
  assert.equal(game.element('run-seed').textContent, 'SEED A1B2C3D4');
  game.chooseWeapon('blaster');
  game.getState().score = 120;
  game.getState().runTime = 75;
  game.getState().spawnClock = 1e9;
  game.updateUI();
  assert.equal(game.element('run-score').textContent, '120');
  assert.equal(game.element('run-time').textContent, '01:15');
  assert.equal(game.element('run-seed').textContent, 'SEED A1B2C3D4');
  game.update(1);
  assert.equal(game.element('run-time').textContent, '01:16');
  assert.equal(await game.copyCurrentSeed(), 'https://example.com/game/?seed=A1B2C3D4&weapon=blaster');
  assert.match(game.element('status').textContent, /Copied share link for seed A1B2C3D4/);
  game.onGameKeyDown({ code: 'KeyC', repeat: false, preventDefault() {}, target: { closest: () => null } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.copied.length, 2);
  assert.equal(game.copied[1], game.copied[0]);
  assert.match(game.element('status').textContent, /Copied share link for seed A1B2C3D4/);
  assert.equal(game.element('copy-seed').textContent, 'Copied');
});

test('C stays in the seed field while it is focused', () => {
  const game = createGame();
  game.element('seed-input').value = 'A1B2C3D4';
  game.element('seed-input').listeners.input();
  game.onGameKeyDown({
    code: 'KeyC', repeat: false,
    preventDefault() { throw new Error('seed typing must keep C'); },
    target: { closest: sel => String(sel).includes('input') ? game.element('seed-input') : null }
  });
  assert.doesNotMatch(String(game.element('status').textContent || ''), /Copied share link/);
});

test('the battle strip shows the live mine charge count', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  game.updateUI();
  assert.equal(game.element('run-mines').hidden, true);
  const mines = createGame();
  mines.chooseWeapon('mines');
  mines.getState().spawnClock = 1e9;
  mines.element('auto-fire').checked = true;
  mines.updateUI();
  assert.equal(mines.element('run-mines').hidden, false);
  assert.match(mines.element('run-mines').innerHTML, /0\/6/);
  mines.update(1 / 60);
  mines.updateUI();
  assert.match(mines.element('run-mines').innerHTML, /1\/6/);
  const cluster = createGame();
  cluster.chooseWeapon('mines');
  cluster.getState().build.mines = 5;
  cluster.getState().build.cluster = 1;
  delete cluster.getState().build.mines;
  cluster.updateUI();
  assert.equal(cluster.element('run-mines').hidden, false);
  assert.match(cluster.element('run-mines').innerHTML, /0\/9/);
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /\.run-mines/);
  assert.match(css, /\.run-zeros/);
  assert.match(css, /\.run-wells/);
  assert.match(css, /\.health-track i\.low/);
});

test('a charged hull marks the pull life it has left', () => {
  const game = createGame(); game.chooseWeapon('gravity');
  const enemy = visibleEnemy(game, 'drone', 200, 240);
  game.applyGravity(enemy, 3);
  enemy.chargeTimer = 1.5;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0], arc[1]) < 1 && Math.abs(arc[2] - (enemy.radius + 10) * 0.5) < .01);
  assert.ok(ring, 'half a charge life draws a half-radius ring');
});

test('a charged hull shows its charge, and a fading charge is marked', () => {
  const game = createGame();
  game.chooseWeapon('gravity');
  const enemy = visibleEnemy(game, 'drone', 200, 240);
  game.applyGravity(enemy, 3);
  assert.equal(game.chargedNow(enemy), true);
  assert.equal(game.chargeFading(enemy), false);
  enemy.chargeTimer = .4;
  assert.equal(game.chargeFading(enemy), true);
  assert.doesNotThrow(() => game.draw());
});

test('a hull a collapse well will crush keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build = { gravity: game.weapons.gravity.max, blast: 1, singularity: 1 };
  game.openWell(240, 320);
  const tank = visibleEnemy(game, 'tank', 240 + game.SINGULARITY_WELL_RADIUS + 10, 320);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 17)) < .01);
  assert.ok(ring, 'a tank whose edge sits inside the implosion keeps a catch ring');
});

test('a hull a well core will charge keeps a ring', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.build = { gravity: game.weapons.gravity.max, blast: 1, singularity: 1 };
  game.openWell(240, 320);
  const tank = visibleEnemy(game, 'tank', 240 + 40, 320);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  assert.ok(40 <= game.SINGULARITY_WELL_CORE, 'the tank centre sits inside the core');
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 47)) < .01);
  assert.ok(ring, 'a tank the well core will charge keeps a ring');
});

test('a live collapse well marks its pull, implosion, and core', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  state.build = { gravity: game.weapons.gravity.max, blast: 1, singularity: 1 };
  game.openWell(240, 320);
  assert.equal(state.wells.length, 1);
  assert.equal(game.wellPullRange(), game.SINGULARITY_WELL_RADIUS * game.SINGULARITY_WELL_RANGE);
  assert.ok(game.wellPullRange() > game.SINGULARITY_WELL_RADIUS);
  assert.ok(game.SINGULARITY_WELL_CORE < game.SINGULARITY_WELL_RADIUS);
  assert.doesNotThrow(() => game.draw());
});

test('the battle strip shows a live collapse well', () => {
  const game = createGame();
  game.chooseWeapon('gravity');
  game.updateUI();
  assert.equal(game.element('run-wells').hidden, true);
  game.getState().build.singularity = 1;
  game.updateUI();
  assert.equal(game.element('run-wells').hidden, false);
  assert.match(game.element('run-wells').innerHTML, /WELL/);
  assert.match(game.element('run-wells').innerHTML, /IN 4/);
  game.openWell(240, 280);
  game.updateUI();
  assert.match(game.element('run-wells').innerHTML, /2s/);
});

test('the next collapse well is marked on the lead', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build = { gravity: game.weapons.gravity.max, blast: 1 };
  game.gainXP(18); game.requestUpgrade(); state.choices = ['singularity']; game.chooseUpgrade('singularity');
  state.enemies.length = 0;
  state.weapons[0].volleys = 3;
  const carrier = visibleEnemy(game, 'boss', 240, 180);
  carrier.speed = 0; carrier.hp = carrier.maxHp = 100000; carrier.attackClock = 1e9;
  const lead = game.aimLeadPoint(carrier);
  const tank = visibleEnemy(game, 'tank', lead.x + game.SINGULARITY_WELL_RADIUS + 10, lead.y);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  assert.equal(game.weaponTarget(), carrier);
  const drawn = game.arcs().length;
  game.draw();
  const rings = game.arcs().slice(drawn);
  assert.ok(rings.some(arc => Math.hypot(arc[0] - lead.x, arc[1] - lead.y) < 1 && Math.abs(arc[2] - game.SINGULARITY_WELL_RADIUS) < .01), 'the coming well marks its implosion on the lead');
  assert.ok(rings.some(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 17)) < .01), 'a tank whose edge sits inside that coming implosion keeps a catch ring');
  const coreTank = visibleEnemy(game, 'tank', lead.x + 30, lead.y);
  coreTank.speed = 0; coreTank.hp = coreTank.maxHp = 100000;
  const coreDrawn = game.arcs().length;
  game.draw();
  const coreRing = game.arcs().slice(coreDrawn).find(arc => Math.hypot(arc[0] - coreTank.x, arc[1] - coreTank.y) < 1 && Math.abs(arc[2] - (coreTank.radius + 47)) < .01);
  assert.ok(coreRing, 'a tank the coming well core will charge keeps a ring');
});

test('the battle strip counts volleys until the next collapse well', () => {
  const game = createGame(); game.chooseWeapon('gravity'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.build = { gravity: game.weapons.gravity.max, blast: 1 };
  game.gainXP(18); game.requestUpgrade(); state.choices = ['singularity']; game.chooseUpgrade('singularity');
  state.enemies.length = 0;
  const enemy = visibleEnemy(game, 'tank', 240, 200); enemy.hp = enemy.maxHp = 1e6; enemy.speed = 0;
  game.updateUI();
  assert.match(game.element('run-wells').innerHTML, /IN 4/);
  const fire = () => { state.weapons[0].cooldown = 0; state.weapons[0].pendingBursts = []; game.evolutions.singularity.fire(state.weapons[0], enemy); game.updateUI(); };
  fire();
  assert.match(game.element('run-wells').innerHTML, /IN 3/);
  fire();
  assert.match(game.element('run-wells').innerHTML, /IN 2/);
  fire();
  assert.match(game.element('run-wells').innerHTML, /NEXT/);
  fire();
  assert.equal(state.wells.length, 1, 'the fourth volley opens the well');
  assert.match(game.element('run-wells').innerHTML, /2s/);
});

test('the battle strip shows the live frost field count', () => {
  const game = createGame();
  game.chooseWeapon('cryo');
  game.updateUI();
  assert.equal(game.element('run-zeros').hidden, true);
  game.getState().build.absolute = 1;
  game.getState().spawnClock = 1e9;
  game.updateUI();
  assert.equal(game.element('run-zeros').hidden, false);
  assert.match(game.element('run-zeros').innerHTML, /0\/3/);
  game.openZero(180, 320);
  game.updateUI();
  assert.match(game.element('run-zeros').innerHTML, /1\/3/);
  assert.match(game.element('run-zeros').innerHTML, /3s/);
  game.openZero(260, 280);
  game.getState().zeros[0].life = 1.2;
  game.updateUI();
  assert.match(game.element('run-zeros').innerHTML, /2\/3/);
  assert.match(game.element('run-zeros').innerHTML, /2s/, 'the strip follows the soonest field');
});

test('a frost field marks its coming pulse', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState();
  state.spawnClock = 1e9; state.build.absolute = 1;
  game.openZero(240, 320);
  const field = state.zeros[0];
  field.clock = game.ZERO_PULSE / 2;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - field.x, arc[1] - field.y) < 1 && Math.abs(arc[2] - game.ZERO_RADIUS / 2) < .01);
  assert.ok(ring, 'the coming pulse shrinks toward the next chill');
  field.life = field.clock / 2;
  const late = game.arcs().length;
  game.draw();
  const burstFirst = game.arcs().slice(late).some(arc => Math.hypot(arc[0] - field.x, arc[1] - field.y) < 1 && Math.abs(arc[2] - game.ZERO_RADIUS / 2) < .01);
  assert.equal(burstFirst, false, 'a field that bursts first hides the pulse ring');
});

test('a full frost cap ticks the field that expires next', () => {
  const game = createGame(); game.chooseWeapon('cryo'); const state = game.getState();
  state.spawnClock = 1e9; state.build.absolute = 1;
  game.openZero(120, 280);
  game.openZero(240, 280);
  assert.equal(game.soonestZeroNow(state.zeros[0]), false, 'an open slot needs no expiry tick');
  game.openZero(360, 280);
  assert.equal(state.zeros.length, game.ZERO_CAP);
  state.zeros[1].life = 0.8;
  assert.equal(game.soonestZeroNow(state.zeros[1]), true, 'the soonest field is the next free slot');
  assert.equal(game.soonestZeroNow(state.zeros[0]), false);
  assert.equal(game.soonestZeroNow(state.zeros[2]), false);
  assert.doesNotThrow(() => game.draw());
});

test('the battle strip names live hangar doctrines on a free run', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({
      salvage: 0,
      owned: { reroll: true, scavenger: true, secondWind: true },
      equipped: { reroll: true, scavenger: true, secondWind: true }
    })
  } });
  game.updateUI();
  assert.equal(game.element('run-kit').hidden, true);
  game.chooseWeapon('blaster');
  game.updateUI();
  assert.equal(game.element('run-kit').hidden, false);
  assert.match(game.element('run-kit').textContent, /REROLL/);
  assert.match(game.element('run-kit').textContent, /SCAVENGER/);
  assert.match(game.element('run-kit').textContent, /WIND/);
  game.damageBase(1000);
  game.updateUI();
  assert.match(game.element('run-kit').textContent, /WIND USED/);
  const daily = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({
      salvage: 0,
      owned: { secondWind: true },
      equipped: { secondWind: true }
    })
  } });
  daily.armDaily();
  daily.chooseWeapon('blaster');
  daily.updateUI();
  assert.equal(daily.element('run-kit').hidden, true);
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /\.run-kit/);
});

test('the offline shell refreshes stylesheet edits with the game code', () => {
  const worker = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(worker, /js\|css\|webmanifest/);
  assert.match(worker, /skyhold-v190/);
  assert.match(css, /\.run-hud\{[^}]*flex-wrap:wrap/);
});

test('the ready overlay can scroll and marks the weapon picker', () => {
  const game = createGame();
  assert.equal(game.element('overlay').classList.contains('picking'), true);
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /\.overlay\{[^}]*overflow-y:auto/);
  assert.doesNotMatch(css, /\.class-picker\{[^}]*max-height/);
  game.chooseWeapon('blaster');
  assert.equal(game.element('overlay').classList.contains('picking'), false);
});

test('pause keeps the field readable and kills stay on the battle strip', () => {
  const game = createGame();
  game.chooseWeapon('mines');
  game.getState().kills = 7;
  game.updateUI();
  assert.equal(game.element('run-kills').textContent, '7');
  game.togglePause();
  assert.equal(game.isPaused(), true);
  assert.equal(game.element('overlay').hidden, false);
  assert.equal(game.element('overlay').classList.contains('paused-field'), true);
  assert.match(game.element('overlay-note').textContent, /MINES/);
  assert.match(game.element('overlay-note').textContent, /SEED /);
  assert.match(game.element('overlay-note').textContent, /THREAT /);
  assert.match(game.element('overlay-note').textContent, /INTEGRITY /);
  assert.match(game.element('overlay-note').textContent, /ESC/);
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /\.overlay\.paused-field/);
  assert.match(css, /\.overlay\.paused-field \.overlay-note/);
  game.togglePause();
  assert.equal(game.element('overlay').hidden, true);
  assert.equal(game.element('overlay').classList.contains('paused-field'), false);
});

test('the threat clock counts down and hostiles stay on the battle strip', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  game.getState().runTime = 12;
  game.getState().enemies.length = 0;
  visibleEnemy(game, 'drone', 200, 180);
  game.updateUI();
  assert.equal(game.threatEta(), 18);
  assert.equal(game.element('threat').innerHTML, '∞<span> THREAT 1 · 18s</span>');
  assert.equal(game.element('run-hostiles').textContent, '1/40');
});

test('the hostile readout shows the field cap and marks a full field', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  const state = game.getState();
  state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  game.updateUI();
  assert.equal(game.hostilesLabel(), '0/40');
  for (let i = 0; i < game.MAX_ALIVE; i++) visibleEnemy(game, 'drone', 80 + (i % 10) * 20, 120);
  game.updateUI();
  assert.equal(game.hostilesLabel(), '40/40 FULL');
  assert.equal(game.element('run-hostiles').textContent, '40/40 FULL');
  assert.equal(game.element('hostiles').textContent, '40/40 FULL ON FIELD');
  game.spawn('boss');
  game.updateUI();
  assert.equal(game.hostilesLabel(), '41/40 OVER');
  assert.equal(game.element('run-hostiles').textContent, '41/40 OVER');
  assert.equal(game.element('hostiles').textContent, '41/40 OVER ON FIELD');
  state.enemies.pop();
  game.spawnOne();
  assert.equal(state.enemies.length, game.MAX_ALIVE);
  assert.match(game.element('status').textContent, /field is full/);
  game.element('status').textContent = 'waiting';
  game.spawnOne();
  assert.equal(game.element('status').textContent, 'waiting', 'a still-full field does not repeat the skip');
  visibleEnemy(game, 'drone', 200, 624);
  game.update(1 / 60);
  assert.match(game.element('status').textContent, /leaked for/);
  state.enemies[0].hp = 0;
  game.spawnOne();
  assert.equal(state.fieldFullNoted, true, 'the first full field stays named for the run');
  assert.match(game.element('status').textContent, /leaked for/, 'a later full field does not hide the leak');
  state.spawnClock = 0;
  game.update(1 / 60);
  assert.equal(state.enemies.filter(enemy => enemy.hp > 0).length, game.MAX_ALIVE);
  assert.match(game.element('status').textContent, /leaked for/);
});

test('restart asks twice before abandoning a live sortie', () => {
  const game = createGame();
  game.chooseWeapon('cryo');
  assert.equal(game.requestRestart(), false);
  assert.equal(game.getState().phase, 'combat');
  assert.equal(game.element('restart').textContent, 'Confirm restart');
  assert.equal(game.requestRestart(), true);
  assert.equal(game.getState().phase, 'ready');
  assert.equal(game.element('restart').textContent, 'Restart run ↻');
});

test('the battle footer toggles auto-fire with the sidebar control', () => {
  const game = createGame();
  assert.equal(game.element('auto-fire-toggle').textContent, 'Auto-fire on');
  game.setAutoFire(false);
  assert.equal(game.element('auto-fire').checked, false);
  assert.equal(game.element('auto-fire-toggle').textContent, 'Auto-fire off');
  const saved = JSON.parse(game.storage.get('skyhold-survivor-settings'));
  assert.equal(saved.autoFire, false);
});

test('hold to fire shoots when auto-fire is off', () => {
  const game = createGame();
  game.updateUI();
  assert.equal(game.element('manual-fire').hidden, true);
  game.chooseWeapon('blaster');
  game.setAutoFire(false);
  game.getState().spawnClock = 1e9;
  visibleEnemy(game, 'tank', 300, 300);
  game.updateUI();
  assert.equal(game.element('manual-fire').hidden, false);
  game.update(1 / 60);
  assert.equal(game.getState().bullets.length, 0);
  game.element('manual-fire').listeners.pointerdown({ preventDefault() {}, pointerId: 1 });
  if (game.element('manual-fire').listeners.pointerleave) game.element('manual-fire').listeners.pointerleave({ pointerId: 1 });
  game.update(1 / 60);
  assert.ok(game.getState().bullets.length >= 1);
  game.element('manual-fire').listeners.pointerup({ preventDefault() {}, pointerId: 1 });
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /#manual-fire/);
});

// A quiet field: no spawns and no shots, so only the defender moves.
function dashGame(options) {
  const game = createGame(19, options); game.chooseWeapon('blaster');
  game.element('auto-fire').checked = false;
  const state = game.getState();
  state.spawnClock = 1e9; state.pilot.x = 240; state.pilot.y = 400;
  return { game, state, pilot: state.pilot };
}
const dashKey = (code, extra = {}) => ({ code, preventDefault() {}, ...extra });

test('a dash covers the same distance at any frame rate and follows held keys', () => {
  for (const [dt, ticks] of [[1 / 60, 30], [.032, 10], [.16, 1]]) {
    const { game, state, pilot } = dashGame();
    game.keys.add('KeyD');
    game.onGameKeyDown(dashKey('ShiftLeft'));
    const reach = game.moveSpeed() * game.DASH_RATE * game.DASH_SECONDS;
    let elapsed = 0;
    for (let tick = 0; tick < ticks; tick++) { game.update(dt); elapsed += dt; }
    const walked = game.moveSpeed() * Math.max(0, elapsed - game.DASH_SECONDS);
    assert.ok(Math.abs(pilot.x - Math.min(game.PILOT_BOUNDS.right, 240 + reach + walked)) < 1e-6);
    assert.equal(pilot.y, 400);
    assert.ok(state.dash.time < 1e-9);
  }
});

test('a dash falls back to the last heading, and refuses before any movement', () => {
  const { game, state, pilot } = dashGame();
  assert.equal(game.startDash(), false);
  assert.equal(state.dash.cooldown, 0, 'a dash with no direction keeps its charge');
  assert.match(game.element('status').textContent, /Move first/);
  game.keys.add('KeyW'); game.update(1 / 60); game.keys.clear();
  const startY = pilot.y;
  assert.equal(game.startDash(), true);
  game.update(game.DASH_SECONDS);
  assert.ok(pilot.y < startY - 100);
  assert.ok(Math.abs(pilot.x - 240) < 1e-6);
});

test('a dash stays inside the lane', () => {
  const { game, state, pilot } = dashGame();
  const { left, right, top, bottom } = game.PILOT_BOUNDS;
  for (const [held, x, y, endX, endY] of [
    [['KeyD', 'KeyS'], right - 5, bottom - 5, right, bottom],
    [['KeyA', 'KeyW'], left + 5, top + 5, left, top]
  ]) {
    state.dash.cooldown = 0; pilot.x = x; pilot.y = y;
    game.keys.clear(); held.forEach(code => game.keys.add(code));
    assert.equal(game.startDash(), true);
    game.update(game.DASH_SECONDS);
    assert.equal(pilot.x, endX); assert.equal(pilot.y, endY);
  }
});

test('a dash passes through contact, shots, and strikes, then the guard ends', () => {
  const { game, state, pilot } = dashGame();
  const shot = () => ({ x: pilot.x, y: pilot.y, vx: 0, vy: 0, enemy: true, radius: 6, color: '#ffd36a', life: 1, damage: 4 });
  game.keys.add('KeyD'); game.startDash(); game.keys.clear();
  game.update(game.DASH_SECONDS);
  visibleEnemy(game, 'drone', pilot.x, pilot.y);
  state.bullets.push(shot());
  const warden = game.spawn('warden');
  warden.x = warden.originX = 240; warden.y = 150;
  warden.strike = { x: pilot.x, y: pilot.y, life: .01 };
  game.update(1 / 60);
  assert.equal(state.health, 100);
  assert.equal(warden.strike, null, 'the strike landed while the guard was up');
  const mortar = visibleEnemy(game, 'mortar', 180, 180);
  mortar.speed = 0; mortar.blast = { x: pilot.x, y: pilot.y, life: .01 };
  game.update(1 / 60);
  assert.equal(state.health, 100, 'a dash guard also ignores a mortar blast');
  state.enemies.length = 0; state.bullets.length = 0;
  game.update(game.DASH_GUARD);
  assert.equal(game.guardedNow(), false);
  state.bullets.push(shot());
  game.update(1 / 60);
  assert.equal(state.health, 96);
});

test('a dash never shortens the guard from a hit', () => {
  const { game, pilot } = dashGame();
  pilot.hitTimer = .9; pilot.hitWindow = 1;
  game.keys.add('KeyD'); game.startDash();
  assert.equal(pilot.hitTimer, .9); assert.equal(pilot.hitWindow, 1);
});

test('the dash recharges in combat only, and the button counts it down', () => {
  const { game, state } = dashGame();
  const button = game.element('dash');
  assert.equal(button.textContent, 'Dash ready');
  assert.equal(button.disabled, false);
  game.keys.add('KeyA');
  assert.equal(game.startDash(), true);
  assert.equal(button.textContent, 'Dash · 4s');
  assert.equal(button.attrs['aria-disabled'], 'true');
  assert.equal(game.startDash(), false, 'no second dash while recharging');
  game.update(.05);
  const mid = JSON.stringify(state.dash);
  game.togglePause(); game.update(1);
  assert.equal(button.disabled, true);
  assert.equal(game.startDash(), false);
  assert.equal(JSON.stringify(state.dash), mid, 'pause freezes the burst and the recharge');
  game.togglePause();
  game.gainXP(18); game.requestUpgrade(); game.update(1);
  assert.equal(game.startDash(), false);
  assert.equal(JSON.stringify(state.dash), mid, 'a level-up freezes the burst and the recharge');
  game.chooseUpgrade(state.choices[0]);
  game.update(1);
  assert.equal(button.textContent, 'Dash · 3s');
  game.update(game.DASH_COOLDOWN);
  assert.equal(button.textContent, 'Dash ready');
  assert.equal(button.attrs['aria-disabled'], 'false');
  assert.equal(game.startDash(), true);
  game.reset();
  assert.equal(game.getState().dash.cooldown, 0);
  assert.equal(game.getState().dash.time, 0);
  assert.equal(game.getState().dash.heading, null);
  assert.equal(button.disabled, true);
});

test('Shift, E, and the footer button dash, but repeats and browser shortcuts do not', () => {
  for (const code of ['ShiftLeft', 'ShiftRight', 'KeyE']) {
    const { game, state } = dashGame();
    game.keys.add('KeyD');
    game.onGameKeyDown(dashKey(code, { repeat: true }));
    game.onGameKeyDown(dashKey(code, { ctrlKey: true }));
    assert.equal(state.dash.cooldown, 0);
    game.onGameKeyDown(dashKey(code));
    assert.equal(state.dash.cooldown, game.DASH_COOLDOWN);
    assert.equal(game.keys.has(code), false);
  }
  const { game, state } = dashGame();
  const { listeners } = game.element('dash');
  game.keys.add('KeyD');
  listeners.click({ detail: 1 });
  assert.equal(state.dash.cooldown, 0, 'the click after a press does not dash again');
  listeners.pointerdown({ preventDefault() {} });
  assert.equal(state.dash.cooldown, game.DASH_COOLDOWN);
  state.dash.cooldown = 0;
  listeners.click({ detail: 0 });
  assert.equal(state.dash.cooldown, game.DASH_COOLDOWN, 'a keyboard click dashes');
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(html, /id="dash"/);
  assert.match(html, /Dash with Shift, E, or the Dash button/);
  assert.match(css, /pointer:coarse\)\{#dash\{[^}]*min-height:44px/);
});

test('a dash past the finger keeps that offset while the drag is held', () => {
  const { game, pilot } = dashGame();
  game.move(300, 400);
  for (let tick = 0; tick < 30; tick++) game.update(1 / 60);
  assert.ok(Math.abs(pilot.x - 300) < 1e-6);
  assert.equal(game.startDash(), true);
  for (let tick = 0; tick < 30; tick++) game.update(1 / 60);
  const landed = Math.min(game.PILOT_BOUNDS.right, 300 + game.moveSpeed() * game.DASH_RATE * game.DASH_SECONDS);
  assert.ok(Math.abs(pilot.x - landed) < 1e-6, 'the held finger does not pull the dash back');
  assert.ok(game.getPointer().offset.x > 100);

  const far = dashGame();
  far.pilot.x = 60;
  far.game.move(420, 400);
  far.game.startDash();
  for (let tick = 0; tick < 120; tick++) far.game.update(1 / 60);
  assert.equal(far.game.getPointer().offset, undefined);
  assert.ok(Math.abs(far.pilot.x - 420) < 1e-6, 'a dash short of the finger keeps walking to it');
});

test('the dash draws a recharge arc, trails only with motion on, and plays one tone', () => {
  const { game, state, pilot } = dashGame({ audio: true });
  const drawDash = () => {
    const context = game.element('field').getContext(), start = context.calls.length;
    game.draw();
    const calls = context.calls.slice(start);
    return {
      arc: calls.find(call => call.key === 'arc' && call.args[2] === game.DASH_RING_RADIUS
        && call.args[0] === pilot.x && call.args[1] === pilot.y),
      trails: calls.filter(call => call.key === 'translate' && Math.abs(call.args[1] - pilot.y) < 1e-6
        && [18, 36, 54].some(back => Math.abs(call.args[0] - (pilot.x - back)) < 1e-6)).length
    };
  };
  assert.equal(drawDash().arc, undefined, 'a ready dash draws no recharge arc');
  game.audioLog.length = 0;
  game.keys.add('KeyD'); game.startDash(); game.startDash();
  assert.equal(game.audioLog.length, 1);
  game.setMotion(true);
  assert.equal(drawDash().trails, 3);
  game.setMotion(false);
  const still = drawDash();
  assert.equal(still.trails, 0);
  assert.ok(still.arc, 'reduced motion keeps the recharge arc');
  game.update(game.DASH_COOLDOWN / 2);
  const half = drawDash().arc;
  assert.ok(Math.abs(half.args[4] - half.args[3] - Math.PI) < 1e-6, 'half recharged is half a ring');
  game.setSound(false); state.dash.cooldown = 0; game.audio.ctx.currentTime += 1;
  game.startDash();
  assert.equal(game.audioLog.length, 1, 'mute silences the dash');
});

test('Thrusters lengthen the dash, a mid-dash charge rolls with it, and the daily field keeps it', () => {
  const { game, state, pilot } = dashGame();
  state.build.thrusters = 1;
  game.keys.add('KeyD'); game.startDash(); game.update(game.DASH_SECONDS);
  const reach = 270 * 1.12 * game.DASH_RATE * game.DASH_SECONDS;
  assert.ok(Math.abs(pilot.x - 240 - reach) < 1e-6);
  const charge = game.mineAt(pilot, 0, 1);
  assert.ok(Math.abs(charge.vx - game.MINE_ROLL_CAP) < 1e-6, 'the burst rolls a charge at the cap');
  const daily = createGame();
  daily.armDaily(); daily.chooseWeapon('blaster');
  assert.equal(daily.getState().mode, 'daily');
  daily.keys.add('KeyD');
  assert.equal(daily.startDash(), true);
});

const sheetKey = (code, extra = {}) => ({ code, preventDefault() {}, target: { closest: () => null }, ...extra });
// The element stub reports a 480x680 box at the origin, so client and lane points match.
const touchAt = (pointerId, clientX, clientY) => ({ pointerId, pointerType: 'touch', isPrimary: pointerId === 1, clientX, clientY, preventDefault() {} });

test('a held key keeps steering after a level-up, and a released one does not', () => {
  const { game, state, pilot } = dashGame();
  const step = game.moveSpeed() / 60;
  const levelUp = () => { game.gainXP(game.nextLevelXP(state.level)); assert.equal(game.requestUpgrade(), true); };
  game.onGameKeyDown(sheetKey('KeyD'));
  levelUp(); game.update(1);
  assert.equal(pilot.x, 240, 'the sheet still freezes the defender');
  game.onGameKeyDown(sheetKey('Digit1'));
  assert.equal(state.phase, 'combat');
  game.update(1 / 60);
  assert.ok(Math.abs(pilot.x - 240 - step) < 1e-6, 'the held key steers without a new press');

  levelUp();
  game.keys.delete('KeyD');
  game.onGameKeyDown(sheetKey('KeyA'));
  game.chooseUpgrade(state.choices[0]); game.update(1 / 60);
  assert.ok(Math.abs(pilot.x - 240) < 1e-6, 'a direction pressed on the sheet steers on resume');

  levelUp();
  game.releaseInputs();
  game.chooseUpgrade(state.choices[0]); game.update(1 / 60);
  assert.ok(Math.abs(pilot.x - 240) < 1e-6, 'losing focus on the sheet releases the key');
});

test('a held Space never takes a level-up card, and a fresh Space still can', () => {
  const { game, state } = dashGame();
  game.gainXP(18); game.requestUpgrade();
  let prevented = 0;
  const onCard = { preventDefault() { prevented++; }, target: { closest: () => ({}) } };
  game.onGameKeyDown(sheetKey('Space', { ...onCard, repeat: true }));
  assert.equal(prevented, 1, 'the fire hold from combat does not press the focused card');
  game.onGameKeyDown(sheetKey('Space', onCard));
  assert.equal(prevented, 1, 'a fresh press reaches the card');
  assert.equal(game.keys.has('Space'), false);
  assert.equal(state.phase, 'upgrade');
});

test('a held drag survives a level-up, and a second finger takes the card', () => {
  const { game, state, pilot } = dashGame();
  const field = game.element('field'), hint = game.element('upgrade-hint');
  field.setPointerCapture = () => {};
  field.listeners.pointerdown(touchAt(1, 300, 400));
  for (let tick = 0; tick < 30; tick++) game.update(1 / 60);
  game.startDash();
  for (let tick = 0; tick < 30; tick++) game.update(1 / 60);
  const landed = pilot.x;
  assert.ok(landed > 400);
  game.gainXP(18); game.requestUpgrade();
  assert.match(hint.textContent, /ANOTHER FINGER/);
  const card = game.element('upgrade-choices').children[0];
  card.listeners.pointerup(touchAt(1, 100, 100));
  assert.equal(state.phase, 'upgrade', 'a lone finger still waits for its click');
  card.listeners.pointerup(touchAt(2, 900, 100));
  assert.equal(state.phase, 'upgrade', 'sliding off the card cancels the pick');
  card.listeners.pointerup(touchAt(2, 100, 100));
  assert.equal(state.phase, 'combat');
  game.update(1 / 60);
  assert.ok(Math.abs(pilot.x - landed) < 1e-6, 'the drag keeps its dash offset');
  field.listeners.pointermove(touchAt(1, 200, 400));
  game.update(1 / 60);
  assert.ok(pilot.x < landed, 'the same finger still steers');

  game.gainXP(game.nextLevelXP(state.level)); game.requestUpgrade();
  field.listeners.pointerup(touchAt(1, 200, 400));
  assert.equal(game.getPointer(), null, 'lifting on the sheet ends the drag');
  assert.match(hint.textContent, /^CHOOSE WITH/);
  const stopped = pilot.x;
  game.chooseUpgrade(state.choices[0]); game.update(1 / 60);
  assert.equal(pilot.x, stopped);
});

test('Hold to fire survives a level-up and still ends on release', () => {
  const { game, state } = dashGame();
  const fire = game.element('manual-fire');
  const tank = visibleEnemy(game, 'tank', 300, 200);
  tank.speed = 0; tank.hp = tank.maxHp = 100000;
  fire.listeners.pointerdown({ preventDefault() {}, pointerId: 1 });
  game.gainXP(18); game.requestUpgrade();
  assert.equal(fire.disabled, false, 'the button can still report its release');
  game.chooseUpgrade(state.choices[0]); game.update(1 / 60);
  assert.ok(state.bullets.length > 0, 'the hold keeps firing');
  game.gainXP(game.nextLevelXP(state.level)); game.requestUpgrade();
  fire.listeners.pointerdown({ preventDefault() {}, pointerId: 2 });
  assert.equal(fire.attrs['aria-pressed'], 'true', 'a press on the sheet does not drop the hold');
  fire.listeners.pointerup({ preventDefault() {}, pointerId: 1 });
  game.chooseUpgrade(state.choices[0]);
  state.bullets.length = 0; state.weapons[0].cooldown = 0;
  game.update(1 / 60);
  assert.equal(state.bullets.length, 0, 'a release on the sheet stops the fire');
});

test('a pause keeps a held key but lets go of a drag and Hold to fire', () => {
  const { game, pilot } = dashGame();
  const fire = game.element('manual-fire');
  fire.listeners.pointerdown({ preventDefault() {}, pointerId: 2 });
  assert.equal(fire.attrs['aria-pressed'], 'true');
  game.onGameKeyDown(sheetKey('KeyD')); game.move(60, 400);
  game.togglePause(); game.update(1);
  assert.equal(pilot.x, 240);
  assert.equal(game.getPointer(), null);
  assert.equal(fire.attrs['aria-pressed'], 'false');
  game.togglePause(); game.update(1 / 60);
  assert.ok(Math.abs(pilot.x - 240 - game.moveSpeed() / 60) < 1e-6);
});

test('hangar changes during a live sortie apply on the next run', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 50, owned: { reroll: true }, equipped: {} })
  } });
  game.chooseWeapon('blaster');
  assert.equal(game.toggleDoctrine('reroll'), true);
  assert.match(game.element('status').textContent, /next sortie/);
  assert.equal(game.getState().kit.reroll, false);
  game.damageBase(1000);
  game.reset();
  game.chooseWeapon('blaster');
  assert.equal(game.getState().kit.reroll, true);
});

test('the battle strip warns when the next threat brings a carrier or warden', () => {
  const game = createGame();
  game.chooseWeapon('orbit');
  game.getState().threat = 3;
  game.updateUI();
  assert.equal(game.siegeHint(), 'CARRIER NEXT');
  assert.equal(game.element('run-siege').textContent, 'CARRIER NEXT');
  game.getState().threat = 7;
  game.updateUI();
  assert.equal(game.siegeHint(), 'WARDEN NEXT');
  game.getState().threat = 4;
  game.updateUI();
  assert.equal(game.element('run-siege').textContent, '');
  visibleEnemy(game, 'boss', 240, 160);
  game.updateUI();
  assert.equal(game.siegeHint(), 'CARRIER P1 · 29s');
  assert.equal(game.element('run-siege').textContent, 'CARRIER P1 · 29s');
  game.getState().enemies.length = 0;
  visibleEnemy(game, 'warden', 240, 160);
  game.updateUI();
  assert.equal(game.element('run-siege').textContent, 'WARDEN P1 · 39s');
  game.getState().enemies.length = 0;
  const medic = visibleEnemy(game, 'medic', 240, 160);
  game.updateUI();
  assert.match(game.siegeHint(), /^MEDIC · \d+s$/);
  assert.match(game.element('run-siege').textContent, /^MEDIC · \d+s$/);
  const farCarrier = visibleEnemy(game, 'boss', 240, 80);
  game.updateUI();
  assert.match(game.siegeHint(), /^CARRIER P1 · \d+s$/);
  const wounded = visibleEnemy(game, 'drone', 250, 170);
  wounded.hp = wounded.maxHp - 12;
  game.updateUI();
  assert.match(game.siegeHint(), /^CARRIER P1 · \d+s · MEDIC$/);
  farCarrier.y = 200;
  game.updateUI();
  assert.match(game.siegeHint(), /^CARRIER P1 · \d+s$/, 'a carrier nearer the outpost drops the medic mark');
  farCarrier.y = 600;
  game.updateUI();
  assert.match(game.siegeHint(), /^CARRIER P1 · \d+s$/);
  game.getState().enemies.length = 0;
  const howitzer = visibleEnemy(game, 'howitzer', 240, 160);
  howitzer.telegraph = .2; howitzer.attackClock = .2;
  game.updateUI();
  assert.match(game.siegeHint(), /^HOWITZER · \d+s$/);
  assert.match(game.element('run-siege').textContent, /^HOWITZER · \d+s$/);
});

test('pause and defeat keep the field visible and restart stays on the battlefield', () => {
  const game = createGame();
  game.chooseWeapon('mines');
  assert.equal(game.element('restart-battle').textContent, 'Restart run ↻');
  game.togglePause();
  assert.equal(game.element('overlay-restart').hidden, false);
  game.element('restart-battle').listeners.click();
  assert.equal(game.getState().phase, 'combat');
  assert.equal(game.element('restart-battle').textContent, 'Confirm restart');
  game.damageBase(1000);
  assert.equal(game.getState().phase, 'lost');
  assert.equal(game.element('overlay').classList.contains('lost-field'), true);
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /\.overlay\.lost-field/);
});

test('a restart confirm expires, and a siege threat names the arrival', () => {
  const game = createGame();
  game.chooseWeapon('cryo');
  assert.equal(game.requestRestart(), false);
  assert.equal(game.element('restart-battle').textContent, 'Confirm restart');
  game.tickRestartConfirm(3);
  assert.equal(game.getState().phase, 'combat');
  assert.equal(game.element('restart-battle').textContent, 'Restart run ↻');
  assert.equal(game.requestRestart(), false);
  const state = game.getState();
  state.spawnClock = 1e9;
  state.threat = 3;
  state.runTime = 89.99;
  game.update(.02);
  assert.equal(state.threat, 4);
  assert.match(game.element('banner').textContent, /CARRIER/);
  assert.match(game.element('run-siege').textContent, /^CARRIER P1 · \d+s$/);
});

test('the strip shows weapon rank, and leaks and low integrity reach the feed', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  assert.equal(game.element('run-rank').textContent, 'BLASTER 1/5');
  const state = game.getState();
  state.spawnClock = 1e9;
  state.health = 80;
  visibleEnemy(game, 'drone', 200, 624);
  game.update(1 / 60);
  assert.equal(state.health, 73);
  assert.match(game.element('status').textContent, /leaked for 7/);
  assert.equal(game.element('hostiles').textContent, '0/40 ON FIELD');
  assert.doesNotMatch(game.element('health').innerHTML, /LOW/);
  game.damageBase(50);
  assert.equal(state.health, 23);
  assert.match(game.element('status').textContent, /integrity is low/i);
  assert.match(game.element('banner').textContent, /INTEGRITY LOW/);
  assert.match(game.element('health').innerHTML, /LOW/);
  assert.equal(game.element('health-bar').classList.contains('low'), true);
  visibleEnemy(game, 'drone', 200, 624);
  game.update(1 / 60);
  assert.equal(state.health, 16);
  assert.match(game.element('status').textContent, /leaked for 7/);
  assert.match(game.element('status').textContent, /integrity is low/i);
});

test('a guard ring marks the invulnerability it has left', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  visibleEnemy(game, 'drone', state.pilot.x, state.pilot.y);
  game.update(1 / 60);
  assert.equal(state.pilot.hitWindow, 1);
  state.enemies.length = 0;
  state.pilot.hitTimer = .5;
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0], arc[1]) < 1 && Math.abs(arc[2] - 14) < .01);
  assert.ok(ring, 'half a guard window draws a half-radius ring');
});

test('a hit shows the defender guard ring while invulnerable', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  assert.equal(game.guardedNow(), false);
  visibleEnemy(game, 'drone', state.pilot.x, state.pilot.y);
  game.update(1 / 60);
  assert.equal(game.guardedNow(), true);
  assert.doesNotThrow(() => game.draw());
  state.enemies.length = 0;
  for (let tick = 0; tick < 70; tick++) game.update(1 / 60);
  assert.equal(game.guardedNow(), false);
});

test('a late pack names itself in the survival feed', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState();
  state.threat = 12; state.enemies.length = 0; state.eliteNoted = true; state.spawnClock = 1e9;
  let packed = false;
  for (let attempt = 0; attempt < 80 && !packed; attempt++) {
    state.enemies.length = 0;
    game.spawnOne();
    packed = state.enemies.length >= 2;
  }
  assert.equal(packed, true, 'a sparse late field eventually receives a pack');
  assert.match(game.element('status').textContent, /pack entered the lane/);
  visibleEnemy(game, 'drone', 200, 624);
  game.update(1 / 60);
  assert.match(game.element('status').textContent, /leaked for 7/);
  let laterPack = false;
  for (let attempt = 0; attempt < 80 && !laterPack; attempt++) {
    state.enemies.length = 0;
    game.spawnOne();
    laterPack = state.enemies.length >= 2;
  }
  assert.equal(laterPack, true, 'later packs still arrive');
  assert.match(game.element('status').textContent, /leaked for 7/, 'a later pack does not hide the leak');
});

test('contact, shots, and warden strikes name the integrity cost', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  const state = game.getState();
  state.spawnClock = 1e9;
  const pilot = state.pilot;
  visibleEnemy(game, 'drone', pilot.x, pilot.y);
  game.update(1 / 60);
  assert.equal(state.health, 97);
  assert.match(game.element('status').textContent, /took 3 integrity/);
  state.enemies.length = 0;
  state.pilot.hitTimer = 0;
  state.bullets.push({ x: pilot.x, y: pilot.y, vx: 0, vy: 0, enemy: true, radius: 6, color: '#ffd36a', life: 1, damage: 4 });
  game.update(1 / 60);
  assert.equal(state.health, 93);
  assert.match(game.element('status').textContent, /shot cost 4 integrity/);
  state.pilot.hitTimer = 0;
  const warden = game.spawn('warden');
  warden.x = warden.originX = 240; warden.y = 150;
  warden.strike = { x: pilot.x, y: pilot.y, life: .01 };
  game.update(1 / 60);
  assert.equal(state.health, 85);
  assert.match(game.element('status').textContent, /warden strike cost 8 integrity/);
  state.enemies.length = 0;
  state.health = 28;
  game.updateUI();
  state.pilot.hitTimer = 0;
  state.bullets.push({ x: pilot.x, y: pilot.y, vx: 0, vy: 0, enemy: true, radius: 6, color: '#ffd36a', life: 1, damage: 4 });
  game.update(1 / 60);
  assert.equal(state.health, 24);
  assert.match(game.element('status').textContent, /shot cost 4 integrity/);
  assert.match(game.element('status').textContent, /integrity is low/i);
  visibleEnemy(game, 'boss', 150, 624);
  game.update(1 / 60);
  assert.equal(game.element('loss-contact').textContent, '3');
  assert.equal(game.element('loss-shot').textContent, '8');
  assert.equal(game.element('loss-strike').textContent, '8');
  assert.equal(game.element('loss-leak').textContent, '24');
  assert.match(game.element('overlay-text').textContent, /carrier leaked for 24/);
});

test('the last sortie is remembered and replayable from the ready screen', () => {
  const first = createGame();
  first.chooseWeapon('rad');
  const seed = first.getState().seed;
  first.reset();
  assert.equal(first.element('overlay-replay').hidden, false);
  assert.equal(first.element('overlay-replay').textContent, 'Replay last sortie');
  const cards = first.element('class-picker').children;
  const marked = cards.find(card => card.classList.contains('last'));
  assert.equal(marked.dataset.weaponId, 'rad');
  assert.match(marked.children[5].textContent, /LAST/);
  const saved = JSON.parse(first.storage.get('skyhold-survivor-last'));
  assert.equal(saved.weapon, 'rad');
  assert.equal(saved.seed, seed);
  const second = createGame(19, { storage: { 'skyhold-survivor-last': JSON.stringify(saved) } });
  assert.equal(second.element('overlay-replay').hidden, false);
  second.replayLast();
  assert.equal(second.getState().phase, 'combat');
  assert.equal(second.getState().weaponId, 'rad');
  assert.equal(second.getState().seed, seed);
});

test('a level-up sheet can abandon the sortie after a confirm', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  game.gainXP(18);
  game.requestUpgrade();
  assert.equal(game.getState().phase, 'upgrade');
  assert.match(game.element('upgrade-description').textContent, /Blaster · rank 1\/5/);
  assert.match(game.element('upgrade-description').textContent, /Integrity 100%/);
  assert.match(game.element('upgrade-description').textContent, /Arc laser needs rank 5 and Phase rounds/);
  assert.equal(game.element('upgrade-restart').textContent, 'Restart run ↻');
  game.element('upgrade-restart').listeners.click();
  assert.equal(game.getState().phase, 'upgrade');
  assert.equal(game.element('upgrade-restart').textContent, 'Confirm restart');
  game.element('upgrade-restart').listeners.click();
  assert.equal(game.getState().phase, 'ready');
});

test('the build list names evolution needs, leaks get a chevron, and defeat names salvage', () => {
  const game = createGame();
  game.chooseWeapon('rad');
  assert.match(game.element('loadout').children[1].textContent, /needs rank 5 and Phase rounds/);
  game.getState().build.rad = 5;
  game.renderLoadout();
  assert.match(game.element('loadout').children[1].textContent, /needs Phase rounds/);
  game.getState().build.pierce = 1;
  game.renderLoadout();
  game.updateUI();
  assert.match(game.element('loadout').children[1].textContent, /Meltdown is ready/);
  assert.equal(game.element('run-rank').textContent, 'RAD READY');
  const near = visibleEnemy(game, 'drone', 200, 590);
  const far = visibleEnemy(game, 'drone', 200, 200);
  assert.equal(game.leakingSoon(near), true);
  assert.equal(game.leakingSoon(far), false);
  const runner = visibleEnemy(game, 'runner', 220, 540);
  const slowTank = visibleEnemy(game, 'tank', 180, 540);
  assert.equal(game.leakingSoon(runner), true, 'a fast runner warns before the slow line');
  assert.equal(game.leakingSoon(slowTank), false, 'a slow tank still waits for the old line');

  const hauled = createGame(); hauled.chooseWeapon('gravity'); const hauledState = hauled.getState();
  hauledState.spawnClock = 1e9; hauledState.enemies.length = 0;
  const prey = visibleEnemy(hauled, 'drone', 240, 500);
  const magnet = visibleEnemy(hauled, 'tank', 240, 560);
  prey.speed = 33; magnet.speed = 0;
  prey.hp = prey.maxHp = 100000; magnet.hp = magnet.maxHp = 100000;
  assert.equal(hauled.leakingSoon(prey), false, 'an unhauled drone above the slow line stays quiet');
  hauled.applyGravity(magnet, hauled.GRAVITY_MAX);
  assert.ok(hauled.leakSpeed(prey) > prey.speed, 'a charged hull below the drone adds leak pace: ' + hauled.leakSpeed(prey));
  assert.equal(hauled.leakingSoon(prey), true, 'a hauled drone warns before the walk alone would');

  const closing = createGame(); closing.chooseWeapon('gravity'); const closingState = closing.getState();
  closingState.spawnClock = 1e9; closingState.enemies.length = 0;
  const walker = visibleEnemy(closing, 'drone', 240, 330);
  const below = visibleEnemy(closing, 'tank', 240, 620);
  walker.speed = 120; below.speed = 0;
  walker.hp = walker.maxHp = 100000; below.hp = below.maxHp = 100000;
  assert.ok(Math.hypot(walker.x - below.x, walker.y - below.y) > closing.gravityPullRange(), 'the magnet starts outside pull range');
  assert.equal(closing.leakingSoon(walker), false, 'the walk alone stays outside the warning window');
  closing.applyGravity(below, closing.GRAVITY_MAX);
  assert.equal(closing.leakingSoon(walker), true, 'a drone that walks into the haul warns before the walk alone would');

  const rebound = createGame(); rebound.chooseWeapon('gravity'); const reboundState = rebound.getState();
  reboundState.spawnClock = 1e9; reboundState.enemies.length = 0;
  const tossed = visibleEnemy(rebound, 'drone', 240, 500);
  tossed.speed = 33; tossed.hp = tossed.maxHp = 100000; tossed.vy = 200;
  assert.ok(rebound.leakSpeed(tossed) < tossed.speed + tossed.vy - 80, 'a Gravity rebound counts the travel it still has, not the launch speed: ' + rebound.leakSpeed(tossed));
  assert.equal(rebound.leakingSoon(tossed), false, 'a far tossed drone stays quiet once the rebound damps');
  tossed.y = 548;
  assert.equal(rebound.leakingSoon(tossed), true, 'a near tossed drone still warns when the leftover rebound reaches the line');
  const carrier = visibleEnemy(rebound, 'boss', 240, 500);
  carrier.speed = 16; carrier.hp = carrier.maxHp = 100000; carrier.attackClock = 1e9; carrier.vy = 200;
  assert.equal(rebound.leakSpeed(carrier), carrier.speed, 'a siege hull does not count a downward rebound toward the outpost');

  const coming = createGame(); coming.chooseWeapon('blaster'); const comingState = coming.getState();
  comingState.spawnClock = 1e9; comingState.enemies.length = 0;
  const tank = visibleEnemy(coming, 'tank', 180, 535);
  tank.speed = 40; tank.hp = tank.maxHp = 100000;
  assert.equal(coming.leakingSoon(tank), false, 'a tank still walking above the slow line stays quiet');
  tank.breach = 'windup'; tank.telegraph = .2;
  assert.equal(coming.leakingSoon(tank), true, 'a tank whose breach starts soon warns before the walk alone would');
  const lancer = visibleEnemy(coming, 'lancer', 260, 548);
  lancer.speed = 70; lancer.hp = lancer.maxHp = 100000; lancer.diving = 'windup'; lancer.telegraph = .2;
  assert.equal(coming.leakingSoon(lancer), true, 'a lancer whose dive wind-up ends soon warns on the walk that follows');
  const entering = visibleEnemy(game, 'drone', 200, -40);
  assert.equal(game.enteringSoon(entering), true);
  assert.equal(game.enteringSoon(far), false);
  const tank = visibleEnemy(game, 'tank', 180, 560);
  tank.breach = 'windup';
  const lancer = visibleEnemy(game, 'lancer', 260, 300);
  lancer.diving = 'windup';
  assert.equal(game.breachingNow(tank), false);
  assert.equal(game.divingNow(lancer), false);
  tank.breach = true;
  lancer.diving = true;
  assert.equal(game.breachingNow(tank), true);
  assert.equal(game.divingNow(lancer), true);
  assert.equal(game.breachingNow(far), false);
  assert.equal(game.divingNow(far), false);
  const splitter = visibleEnemy(game, 'splitter', 300, 240);
  assert.equal(game.splittingSoon(splitter), false);
  splitter.hp = splitter.maxHp * .4;
  assert.equal(game.splittingSoon(splitter), true);
  assert.equal(game.splittingSoon(far), false);
  const elite = visibleEnemy(game, 'drone', 160, 200); elite.elite = true;
  assert.equal(game.eliteNow(elite), true);
  assert.equal(game.eliteNow(far), false);
  const carrier = visibleEnemy(game, 'boss', 240, 160);
  carrier.summoned = true;
  assert.equal(game.escortedNow(carrier), true);
  assert.equal(game.wardenNow(carrier), false);
  assert.equal(game.lateSiegeNow(carrier), false);
  carrier.phase = 3;
  assert.equal(game.lateSiegeNow(carrier), true);
  const incomingWarden = game.spawn('warden');
  incomingWarden.x = incomingWarden.originX = 180;
  assert.equal(game.enteringSoon(incomingWarden), true);
  assert.equal(game.wardenNow(incomingWarden), true);
  incomingWarden.phase = 3;
  assert.equal(game.lateSiegeNow(incomingWarden), true);
  game.getState().build.pierce = 2;
  game.renderLoadout();
  assert.equal(game.currentPassiveHint('pierce'), 'Passes through 2 enemies.');
  assert.match(game.element('loadout').children.map(child => child.textContent).join(' '), /Passes through 2 enemies/);
  assert.doesNotThrow(() => game.draw());
  game.getState().score = 180;
  game.getState().threat = 5;
  const gained = game.salvageFor({ score: 180, threat: 5, evolved: false });
  game.damageBase(1000);
  assert.match(game.element('overlay-note').textContent, /RAD/);
  assert.match(game.element('overlay-note').textContent, /INTEGRITY /);
  assert.match(game.element('overlay-note').textContent, new RegExp('SALVAGE \\+' + gained));
});

test('history marks an evolved sortie, and a damaged carrier shows its phase', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  game.getState().build.arc = 1;
  delete game.getState().build.blaster;
  game.updateUI();
  assert.equal(game.element('run-rank').textContent, 'ARC LASER EVO');
  game.damageBase(1000);
  assert.match(game.element('history').children[0].children[0].textContent, /EVOLVED/);
  const siege = createGame();
  siege.chooseWeapon('orbit');
  siege.getState().spawnClock = 1e9;
  const boss = visibleEnemy(siege, 'boss', 240, 160);
  boss.hp = boss.maxHp * .5;
  boss.attackClock = 3;
  siege.update(1 / 60);
  siege.updateUI();
  assert.match(siege.element('run-siege').textContent, /^CARRIER P2 · \d+s$/);
});

test('taking the last evolution gate names that the evolution is ready', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  const state = game.getState();
  state.build.blaster = 5;
  state.phase = 'upgrade';
  state.choices = ['pierce'];
  state.xp = 0;
  game.chooseUpgrade('pierce');
  assert.equal(state.build.pierce, 1);
  assert.match(game.element('status').textContent, /Arc laser is ready/);
});

test('a weapon level-up card names the next rank', () => {
  const blaster = createGame();
  blaster.chooseWeapon('blaster');
  blaster.getState().phase = 'upgrade';
  blaster.getState().choices = ['blaster', 'pierce', 'repair'];
  blaster.renderUpgradeChoices();
  const blasterCard = blaster.element('upgrade-choices').children.find(card => card.dataset.upgrade === 'blaster');
  assert.match(blasterCard.children[3].textContent, /Next rank fires 1×2/);
  const pierceCard = blaster.element('upgrade-choices').children.find(card => card.dataset.upgrade === 'pierce');
  assert.match(pierceCard.children[3].textContent, /Next rank passes through 1 enemy/);
  const mines = createGame();
  mines.chooseWeapon('mines');
  mines.getState().build.mines = 3;
  mines.getState().phase = 'upgrade';
  mines.getState().choices = ['mines', 'blast', 'repair'];
  mines.renderUpgradeChoices();
  const minesCard = mines.element('upgrade-choices').children.find(card => card.dataset.upgrade === 'mines');
  assert.match(minesCard.children[3].textContent, /Next rank drops 2 charges per cycle · cap 6/);
  const blastCard = mines.element('upgrade-choices').children.find(card => card.dataset.upgrade === 'blast');
  assert.match(blastCard.children[3].textContent, /Next rank widens the blast by 12 px/);
  const orbit = createGame();
  orbit.chooseWeapon('orbit');
  orbit.getState().phase = 'upgrade';
  orbit.getState().choices = ['orbit', 'pierce', 'repair'];
  orbit.renderUpgradeChoices();
  const orbitCard = orbit.element('upgrade-choices').children.find(card => card.dataset.upgrade === 'orbit');
  assert.match(orbitCard.children[3].textContent, /Next rank keeps 2 rocks in orbit/);
  const orbitPierce = orbit.element('upgrade-choices').children.find(card => card.dataset.upgrade === 'pierce');
  assert.match(orbitPierce.children[3].textContent, /Next rank shortens rock contact to 0.21s/);
});

test('a level-up sheet leaves the frozen field readable', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  game.gainXP(18);
  game.requestUpgrade();
  assert.equal(game.getState().phase, 'upgrade');
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(css, /\.upgrade-modal\{[^}]*background:#050a1666/);
  assert.match(css, /\.upgrade-sheet\{[^}]*background:#0b1327e6/);
  assert.doesNotMatch(css, /\.upgrade-modal\{[^}]*backdrop-filter/);
});

test('the field manual groups play notes into scannable sections', () => {
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(html, /class="manual"/);
  assert.match(html, /<h3>Play<\/h3>/);
  assert.match(html, /<h3>Tells<\/h3>/);
  assert.match(html, /<h3>Feed<\/h3>/);
  assert.match(html, /marks OVER/);
  assert.match(html, /medics restore nearby wounded hulls from threat 9, except a carrier, warden, howitzer, or mortar/);
  assert.match(html, /Howitzers join from threat 12, mark the coming shot from the muzzle, and fire after that wind-up/);
  assert.match(html, /Mortars join from threat 14/);
  assert.match(html, /While that hull is still farther away, a closer winding howitzer or locking mortar comes first, then a closer restoring medic/);
  assert.match(html, /If that restore covers the current burn, Rad hunts the medic/);
  assert.match(html, /If a winding howitzer shot or a locking mortar blast lands before that leak, Rad hunts that gun/);
  assert.match(html, /A winding howitzer or locking mortar marks the strip while no siege hull is on the field, while a farther siege hull shares the field with that gun, and while Rad is hunting that gun/);
  assert.match(html, /A live medic marks the strip while no siege hull, winding howitzer, or locking mortar is on the field, while a farther siege hull shares the field with a restoring medic, and while Rad is hunting that medic/);
  assert.match(html, /A howitzer wind-up marks the time left before the shot/);
  assert.match(html, /A mortar wind-up tracks the defender, then the blast locks/);
  assert.match(html, /Incoming howitzers add barrel ticks; incoming medics add a plus; incoming mortars add a diamond/);
  assert.match(html, /Dampers cut contact hits/);
  assert.match(html, /Screens cut hostile shots/);
  assert.match(html, /Braces cut warden strikes/);
  assert.match(html, /A medic wind-up marks the time left before the restore/);
  assert.match(html, /A restore plays a short tone/);
  assert.match(html, /A local file copies the seed alone/);
  assert.match(html, /Aimed cards name the siege, howitzer, mortar, and medic lock/);
  assert.match(html, /Scavenger grants extra XP/);
  assert.match(html, /Second wind holds a lethal hit at 10 integrity/);
  assert.match(css, /\.controls \.manual h3/);
});

test('the first elite drone names itself in the feed', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  const state = game.getState();
  state.threat = 8;
  state.spawnClock = 1e9;
  state.enemies.length = 0;
  let elite = null;
  for (let i = 0; i < 80 && !elite; i++) {
    const enemy = game.spawn('drone');
    if (enemy.elite) elite = enemy;
  }
  assert.ok(elite, 'threat 8 can roll an elite drone');
  assert.match(game.element('status').textContent, /elite drone/i);
  const named = game.element('status').textContent;
  let later = 0;
  for (let i = 0; i < 120; i++) {
    if (game.spawn('drone').elite) later++;
  }
  assert.ok(later > 0, 'later elites still arrive');
  assert.equal(game.element('status').textContent, named, 'later elites stay quiet');
  game.reset();
  assert.equal(game.getState().eliteNoted, false);
});

test('the survival feed keeps earlier notes after a later event', async () => {
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  assert.match(html, /id="feed-log"/);
  assert.match(html, /id="battle-status"/);
  assert.match(css, /\.feed-log/);
  assert.match(css, /\.battle-status\{display:none/);
  assert.match(css, /max-width:760px[\s\S]*\.battle-status\{display:block\}/);
  const game = createGame();
  game.chooseWeapon('blaster');
  const state = game.getState();
  state.spawnClock = 1e9;
  state.health = 80;
  visibleEnemy(game, 'drone', 200, 624);
  game.update(1 / 60);
  assert.match(game.element('status').textContent, /leaked for 7/);
  assert.equal(game.element('battle-status').textContent, game.element('status').textContent);
  const splitter = visibleEnemy(game, 'splitter', 180, 300);
  game.hit(splitter, splitter.hp);
  assert.match(game.element('status').textContent, /shed two shards/);
  const earlier = (game.element('feed-log').children || []).map(item => item.textContent).join(' | ');
  assert.match(earlier, /leaked for 7/);
  assert.equal(game.element('feed-log').hidden, false);
  await game.copyCurrentSeed();
  assert.match(game.element('status').textContent, /Copied share link/);
  const afterCopy = (game.element('feed-log').children || []).map(item => item.textContent).join(' | ');
  assert.match(afterCopy, /shed two shards/);
  assert.match(afterCopy, /leaked for 7/);
  assert.doesNotMatch(state.feed.join(' | '), /Copied share link/);
  for (let i = 0; i < game.FEED_LIMIT + 2; i++) {
    visibleEnemy(game, 'drone', 200, 624);
    game.update(1 / 60);
  }
  assert.equal(state.feed.length, game.FEED_LIMIT, 'the feed stays capped');
  assert.equal(game.element('feed-log').children.length, game.FEED_LIMIT - 1);
  game.reset();
  assert.equal(game.getState().feed.length, 1);
  assert.equal(game.element('feed-log').hidden, true);
});

test('a share link opens the named seed or daily field and the URL stays shareable', async () => {
  const seeded = createGame(19, { search: '?seed=CAFEBABE&weapon=CRYO' });
  assert.equal(seeded.getState().phase, 'combat');
  assert.equal(seeded.getState().weaponId, 'cryo');
  assert.equal(seeded.formatSeed(seeded.getState().seed), 'CAFEBABE');
  assert.equal(seeded.location.search, '?seed=CAFEBABE&weapon=cryo');
  assert.match(await seeded.copyCurrentSeed(), /weapon=cryo/);
  const seedOnly = createGame(19, { search: '?seed=CAFEBABE' });
  assert.equal(seedOnly.getState().phase, 'ready');
  assert.equal(seedOnly.element('seed-input').value, 'CAFEBABE');
  const unknown = createGame(19, { search: '?seed=CAFEBABE&weapon=laser' });
  assert.equal(unknown.getState().phase, 'ready');
  assert.equal(unknown.getState().weaponId, null);
  const daily = createGame(19, { search: '?daily=1' });
  assert.equal(daily.element('seed-input').value, 'DAILY');
  assert.match(daily.element('seed-note').textContent, /RESETS IN/);
  daily.chooseWeapon('blaster');
  assert.equal(daily.getState().mode, 'daily');
  assert.equal(daily.location.search, '?daily=1&weapon=blaster');
  const dailyWeapon = createGame(19, { search: '?daily=1&weapon=mines' });
  assert.equal(dailyWeapon.getState().phase, 'combat');
  assert.equal(dailyWeapon.getState().weaponId, 'mines');
  assert.equal(dailyWeapon.getState().mode, 'daily');
  assert.equal(dailyWeapon.location.search, '?daily=1&weapon=mines');
  dailyWeapon.updateUI();
  assert.match(dailyWeapon.element('run-seed').textContent, /^DAILY [0-9A-F]{8} · (\d+h )?\d+m$/);
});

test('a random run shares its locked weapon and field even when browser history is unavailable', async () => {
  const game = createGame(19, { historyBlocked: true });
  game.chooseWeapon('gravity');
  assert.equal(game.location.search, '');
  const link = await game.copyCurrentSeed();
  assert.equal(link, 'https://example.com/game/?seed=' + game.formatSeed(game.getState().seed) + '&weapon=gravity');
  const other = createGame(42, { search: new URL(link).search });
  assert.equal(other.getState().weaponId, 'gravity');
  assert.deepEqual(spawnField(other), spawnField(game));
});

test('zero seeds survive sharing, and clipboard failures offer a manual link instead of claiming success', async () => {
  const game = createGame(19, { clipboard: { async writeText() { throw new Error('Denied'); } } });
  game.element('seed-input').value = '0';
  game.element('seed-input').listeners.input();
  assert.equal(game.location.search, '?seed=00000000');
  game.chooseWeapon('cryo');
  assert.equal(game.element('seed-readout').textContent, 'SEED 00000000');
  assert.equal(game.element('copy-seed').disabled, false);
  assert.equal(await game.copyCurrentSeed(), '');
  assert.equal(game.element('copy-seed').textContent, 'Copy link');
  assert.equal(game.element('share-fallback').hidden, false);
  assert.equal(game.element('share-fallback').value, 'https://example.com/game/?seed=00000000&weapon=cryo');
  game.onGameKeyDown({ code: 'KeyC', ctrlKey: true, preventDefault() { throw new Error('Keep native copy'); } });
  game.reset();
  assert.equal(game.element('share-fallback').hidden, true);
  assert.equal(game.location.search, '');
});

test('an armed daily refreshes at UTC midnight but a running sortie retains its original field', async () => {
  let now = Date.parse('2026-12-21T23:59:30Z');
  class Clock extends Date {
    constructor() { super(now); }
    static now() { return now; }
  }
  const game = createGame(19, { clock: Clock, search: '?daily=1' });
  game.refreshDailyClock();
  assert.match(game.element('seed-note').textContent, /2026-12-21.*RESETS IN 1m/);
  now += 60000;
  game.refreshDailyClock();
  assert.match(game.element('seed-note').textContent, /2026-12-22/);
  game.chooseWeapon('orbit');
  const seed = game.dailySeed('2026-12-22');
  assert.equal(game.getState().seed, seed);
  assert.equal(await game.copyCurrentSeed(), 'https://example.com/game/?daily=1&weapon=orbit');
  now += 86400000;
  game.refreshDailyClock();
  assert.equal(game.getState().day, '2026-12-22');
  assert.equal(game.getState().seed, seed);
  assert.equal(game.location.search, '?seed=' + game.formatSeed(seed) + '&weapon=orbit');
  assert.equal(await game.copyCurrentSeed(), 'https://example.com/game/' + game.location.search);
});

test('field systems stay closed until the weapon evolves, then fill empty level-up slots', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  const state = game.getState();
  state.build.blaster = 5;
  state.build.pierce = 3;
  for (let i = 0; i < 40; i++) {
    const choices = game.pickChoices();
    assert.ok(choices.every(id => !game.fieldSystems[id]), 'systems stay out before evolution: ' + choices);
    assert.deepEqual([...choices].sort(), ['arc', 'overdrive']);
  }
  state.build = { arc: 1, pierce: 1 };
  game.syncWeapons();
  game.gainXP(18); game.requestUpgrade();
  assert.equal(state.choices.includes('overdrive'), true);
  assert.equal(state.choices.filter(id => game.fieldSystems[id]).length, 2);
  assert.match(game.element('upgrade-description').textContent, /Field systems fill any empty slot/);
  const system = state.choices.find(id => game.fieldSystems[id]);
  const card = game.element('upgrade-choices').children.find(node => node.dataset.upgrade === system);
  assert.match(card.children[1].textContent, /SYSTEM · RANK 1 \/ 3/);
  assert.match(card.children[3].textContent, /Next rank/);
  game.chooseUpgrade(system);
  assert.equal(state.build[system], 1);
  const systemRow = game.element('loadout').children.find(node => node.children[1] && node.children[1].textContent === game.fieldSystems[system].name);
  assert.ok(systemRow);
  assert.equal(systemRow.children[2].textContent, 'RANK 1 / 3');
  state.build.thrusters = 3; state.build.bulkheads = 3; state.build.bounty = 3;
  const late = game.pickChoices();
  assert.equal(late.includes('overdrive'), true);
  assert.equal(late.filter(id => game.fieldSystems[id]).length, 2);
  assert.ok(late.every(id => id === 'overdrive' || ['dampers', 'screens', 'braces'].includes(id)));
  state.build.dampers = 3;
  assert.deepEqual([...game.pickChoices()].sort(), ['braces', 'overdrive', 'screens']);
  state.build.screens = 3;
  assert.deepEqual([...game.pickChoices()].sort(), ['braces', 'overdrive']);
  state.build.braces = 3;
  assert.deepEqual([...game.pickChoices()], ['overdrive']);
});

test('thrusters, bulkheads, bounty, dampers, screens, and braces change speed, leaks, score, contact, shots, and strikes', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  const state = game.getState();
  state.spawnClock = 1e9;
  state.build.thrusters = 1;
  assert.equal(game.moveSpeed(), 270 * 1.12);
  const startX = state.pilot.x;
  game.keys.add('KeyD');
  game.update(1 / 60);
  game.keys.delete('KeyD');
  assert.ok(Math.abs(state.pilot.x - startX - game.moveSpeed() / 60) < 1e-6);

  state.build.bulkheads = 2;
  const drone = visibleEnemy(game, 'drone', 200, 624);
  assert.equal(game.leakCost(drone), 5);
  game.update(1 / 60);
  assert.equal(state.health, 95);
  assert.match(game.element('status').textContent, /leaked for 5/);
  const carrier = visibleEnemy(game, 'boss', 240, 624);
  assert.equal(game.leakCost(carrier), carrier.damage);

  state.build.bounty = 1;
  const prey = visibleEnemy(game, 'drone', 180, 220);
  const before = state.score;
  game.hit(prey, 1000);
  assert.equal(state.score - before, game.killScore({ xp: 5 }));
  assert.equal(game.killScore({ xp: 5 }), 110);

  assert.equal(game.contactCost(), 3, 'threat-side contact stays 3 without Dampers');
  state.build.dampers = 1;
  assert.equal(game.contactCost(), 2);
  state.enemies.length = 0;
  state.pilot.hitTimer = 0;
  const ram = visibleEnemy(game, 'drone', state.pilot.x, state.pilot.y);
  const health = state.health;
  game.update(1 / 60);
  assert.equal(state.health, health - 2);
  assert.match(game.element('status').textContent, /took 2 integrity/);
  state.build.dampers = 3;
  assert.equal(game.contactCost(), 1, 'Dampers never drop a contact hit below 1');
  state.enemies.length = 0;
  state.pilot.hitTimer = 0;
  visibleEnemy(game, 'drone', state.pilot.x, state.pilot.y);
  game.update(1 / 60);
  assert.equal(state.health, health - 3);
  assert.match(game.element('status').textContent, /took 1 integrity/);

  assert.equal(game.shotCost(4), 4, 'hostile shots stay authored without Screens');
  state.build.screens = 1;
  assert.equal(game.shotCost(4), 3);
  state.enemies.length = 0;
  state.pilot.hitTimer = 0;
  const shotHealth = state.health;
  state.bullets.push({ x: state.pilot.x, y: state.pilot.y, vx: 0, vy: 0, enemy: true, radius: 6, color: '#ffd36a', life: 1, damage: 4 });
  game.update(1 / 60);
  assert.equal(state.health, shotHealth - 3);
  assert.match(game.element('status').textContent, /shot cost 3 integrity/);
  state.build.screens = 3;
  assert.equal(game.shotCost(4), 1, 'Screens never drop a hostile shot below 1');
  assert.equal(game.shotCost(5), 2);
  state.build.screens = 1;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  state.bullets.length = 0;
  state.pilot.hitTimer = 0;
  const gunHealth = state.health;
  const gun = visibleEnemy(game, 'howitzer', state.pilot.x, state.pilot.y - 80);
  gun.speed = 0;
  gun.attackClock = .01;
  game.update(.5);
  assert.ok(state.health < gunHealth, 'a live howitzer shot still hits');
  assert.equal(state.health, gunHealth - 3, 'Screens cut a howitzer shot');
  assert.match(game.element('status').textContent, /shot cost 3 integrity/);

  assert.equal(game.strikeCost(), 8, 'warden strikes stay 8 without Braces');
  state.build.braces = 1;
  assert.equal(game.strikeCost(), 7);
  state.enemies.length = 0;
  state.pilot.hitTimer = 0;
  const strikeHealth = state.health;
  const warden = game.spawn('warden');
  warden.x = warden.originX = 240; warden.y = 150;
  warden.strike = { x: state.pilot.x, y: state.pilot.y, life: .01 };
  game.update(1 / 60);
  assert.equal(state.health, strikeHealth - 7);
  assert.match(game.element('status').textContent, /warden strike cost 7 integrity/);
  state.build.braces = 3;
  assert.equal(game.strikeCost(), 5);
});

test('spotter, field kit, and sealant stay off the daily field and spend salvage', () => {
  const bought = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 160, owned: {}, equipped: {} })
  } });
  assert.equal(bought.buyDoctrine('spotter'), true);
  assert.equal(bought.getHangar().salvage, 0);
  assert.equal(bought.buyDoctrine('sealant'), false);

  const hangar = JSON.stringify({
    salvage: 0,
    owned: { spotter: true, fieldKit: true, sealant: true },
    equipped: { spotter: true, fieldKit: true, sealant: true }
  });
  const free = createGame(19, { storage: { 'skyhold-survivor-hangar': hangar } });
  free.chooseWeapon('blaster');
  free.updateUI();
  assert.match(free.element('run-kit').textContent, /SPOTTER/);
  assert.match(free.element('run-kit').textContent, /KIT/);
  assert.match(free.element('run-kit').textContent, /SEAL/);
  const tank = visibleEnemy(free, 'tank', 180, 540);
  assert.equal(free.leakingSoon(tank), true);
  free.getState().health = 40;
  free.getState().phase = 'upgrade';
  free.getState().choices = ['repair'];
  free.chooseUpgrade('repair');
  assert.equal(free.getState().health, 90);
  assert.equal(free.repairAmount(), 50);

  free.getState().spawnClock = 1e9;
  const carrier = visibleEnemy(free, 'boss', 240, 200);
  assert.equal(free.sealedLeakCost(carrier), carrier.damage);
  assert.equal(free.getState().sealant, 1);
  carrier.hp = 0;
  const first = visibleEnemy(free, 'drone', 200, 624);
  free.update(1 / 60);
  assert.equal(free.getState().health, 86);
  assert.match(free.element('run-kit').textContent, /SEAL USED/);
  const second = visibleEnemy(free, 'drone', 210, 624);
  free.update(1 / 60);
  assert.equal(free.getState().health, 79);

  const daily = createGame(19, { storage: { 'skyhold-survivor-hangar': hangar } });
  daily.armDaily();
  daily.chooseWeapon('blaster');
  daily.updateUI();
  assert.equal(daily.element('run-kit').hidden, true);
  assert.equal(daily.repairAmount(), 35);
  const slow = visibleEnemy(daily, 'tank', 180, 540);
  assert.equal(daily.leakingSoon(slow), false);
  daily.getState().spawnClock = 1e9;
  const leak = visibleEnemy(daily, 'drone', 200, 624);
  daily.update(1 / 60);
  assert.equal(daily.getState().health, 93);
});

test('choice reroll can swap a field system after evolution', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 0, owned: { reroll: true }, equipped: { reroll: true } })
  } });
  game.chooseWeapon('blaster');
  const state = game.getState();
  state.build = { arc: 1, pierce: 1 };
  game.syncWeapons();
  game.gainXP(18); game.requestUpgrade();
  const previous = [...state.choices];
  assert.equal(game.element('upgrade-reroll').hidden, false);
  assert.equal(game.rerollChoices(), true);
  assert.ok(state.choices.some(id => !previous.includes(id)));
  assert.equal(state.choices.includes('overdrive'), true);
  assert.equal(state.rerolls, 0);
});

test('hangar doctrines rank to 4 and then stop spending salvage', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 720, owned: { scavenger: true }, equipped: { scavenger: true }, ranks: { scavenger: 1 } })
  } });
  assert.equal(game.rankDoctrine('scavenger'), true);
  assert.equal(game.rankDoctrine('scavenger'), true);
  assert.equal(game.rankDoctrine('scavenger'), true);
  assert.equal(game.hangarRank('scavenger'), 4);
  assert.equal(game.getHangar().salvage, 0);
  assert.equal(game.rankDoctrine('scavenger'), false);
  assert.equal(game.hangarRank('scavenger'), 4);
  game.chooseWeapon('blaster');
  const prey = visibleEnemy(game, 'boss', 240, 220);
  prey.xp = 80;
  game.hit(prey, 100000);
  assert.equal(game.getState().xp, 100, 'scavenger rank 4 grants 25% extra XP');
  const daily = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 0, owned: { scavenger: true }, equipped: { scavenger: true }, ranks: { scavenger: 4 } })
  } });
  daily.armDaily();
  daily.chooseWeapon('blaster');
  const dailyPrey = visibleEnemy(daily, 'boss', 240, 220);
  dailyPrey.xp = 80;
  daily.hit(dailyPrey, 100000);
  assert.equal(daily.getState().xp, 80, 'rank 4 scavenger stays off the daily field');
});

test('legacy hangar saves stay at rank 1 and ranking spends salvage', () => {
  const legacy = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 200, owned: { scavenger: true }, equipped: { scavenger: true } })
  } });
  assert.equal(legacy.hangarRank('scavenger'), 1);
  assert.equal(legacy.rankDoctrine('scavenger'), true);
  assert.equal(legacy.hangarRank('scavenger'), 2);
  assert.equal(legacy.getHangar().salvage, 40);
  assert.equal(legacy.rankDoctrine('scavenger'), false);
  const saved = JSON.parse(legacy.storage.get('skyhold-survivor-hangar'));
  assert.equal(saved.ranks.scavenger, 2);

  legacy.chooseWeapon('blaster');
  const prey = visibleEnemy(legacy, 'boss', 240, 220);
  prey.xp = 80;
  legacy.hit(prey, 100000);
  assert.equal(legacy.getState().xp, 92);
});

test('ranked doctrines strengthen free runs and stay off the daily field', () => {
  const hangar = JSON.stringify({
    salvage: 0,
    owned: { reroll: true, secondWind: true, spotter: true, fieldKit: true, sealant: true },
    equipped: { reroll: true, secondWind: true, spotter: true, fieldKit: true, sealant: true },
    ranks: { reroll: 2, secondWind: 2, spotter: 2, fieldKit: 2, sealant: 2 }
  });
  const free = createGame(19, { storage: { 'skyhold-survivor-hangar': hangar } });
  free.chooseWeapon('blaster');
  assert.equal(free.getState().rerolls, 2);
  assert.equal(free.getState().secondWind, 2);
  assert.equal(free.getState().sealant, 2);
  assert.equal(free.repairAmount(), 58);
  assert.match(free.element('run-kit').textContent, /REROLL 2/);
  assert.match(free.element('run-kit').textContent, /WIND 2/);
  assert.match(free.element('run-kit').textContent, /SPOTTER 2/);
  assert.match(free.element('run-kit').textContent, /KIT 2/);
  assert.match(free.element('run-kit').textContent, /SEAL 2/);
  const tank = visibleEnemy(free, 'tank', 180, 510);
  assert.equal(free.leakingSoon(tank), true);
  free.damageBase(1000);
  assert.equal(free.getState().health, 10);
  free.damageBase(1000);
  assert.equal(free.getState().health, 10);
  free.damageBase(1000);
  assert.equal(free.getState().phase, 'lost');

  const leaks = createGame(19, { storage: { 'skyhold-survivor-hangar': hangar } });
  leaks.chooseWeapon('blaster');
  leaks.getState().spawnClock = 1e9;
  const first = visibleEnemy(leaks, 'drone', 200, 624);
  leaks.update(1 / 60);
  assert.equal(leaks.getState().health, 96);
  const second = visibleEnemy(leaks, 'drone', 210, 624);
  leaks.update(1 / 60);
  assert.equal(leaks.getState().health, 92);
  const third = visibleEnemy(leaks, 'drone', 220, 624);
  leaks.update(1 / 60);
  assert.equal(leaks.getState().health, 85);

  const daily = createGame(19, { storage: { 'skyhold-survivor-hangar': hangar } });
  daily.armDaily();
  daily.chooseWeapon('blaster');
  assert.equal(daily.getState().rerolls, 0);
  assert.equal(daily.repairAmount(), 35);
  const slow = visibleEnemy(daily, 'tank', 180, 510);
  assert.equal(daily.leakingSoon(slow), false);
});

test('ranking a doctrine during a sortie applies on the next run', () => {
  const game = createGame(19, { storage: {
    'skyhold-survivor-hangar': JSON.stringify({ salvage: 100, owned: { reroll: true }, equipped: { reroll: true } })
  } });
  game.chooseWeapon('blaster');
  assert.equal(game.getState().rerolls, 1);
  assert.equal(game.rankDoctrine('reroll'), true);
  assert.equal(game.getState().rerolls, 1);
  assert.match(game.element('status').textContent, /next sortie/);
  game.damageBase(1000);
  game.reset();
  game.chooseWeapon('blaster');
  assert.equal(game.getState().rerolls, 2);
  assert.equal(game.hangarRank('reroll'), 2);
});

test('a medic restores nearby wounded hulls and stays out before threat 9', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  game.element('auto-fire').checked = false;
  const state = game.getState();
  state.spawnClock = 1e9;
  const medic = visibleEnemy(game, 'medic', 240, 220);
  const wounded = visibleEnemy(game, 'drone', 250, 230);
  wounded.hp = wounded.maxHp - 20;
  const healthy = visibleEnemy(game, 'runner', 400, 230);
  medic.hp = medic.maxHp - 12;
  medic.attackClock = .01;
  assert.equal(game.medicCatchNow(wounded), true);
  assert.equal(game.medicCatchNow(healthy), false);
  assert.equal(game.medicCatchNow(medic), false);
  game.update(.02);
  assert.equal(wounded.hp, wounded.maxHp - 20 + game.medicHeal());
  assert.equal(healthy.hp, healthy.maxHp);
  assert.equal(medic.hp, medic.maxHp - 12);
  const howitzer = visibleEnemy(game, 'howitzer', 230, 210);
  howitzer.hp = howitzer.maxHp - 18;
  assert.equal(game.medicCatchNow(howitzer), false, 'a medic does not catch a wounded howitzer');
  medic.attackClock = .01;
  game.update(.02);
  assert.equal(howitzer.hp, howitzer.maxHp - 18, 'a medic does not restore a howitzer');
  assert.match(game.element('status').textContent, /medic restored/i);
  assert.ok(state.feed.some(note => /medic entered/i.test(note)));
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - wounded.x, arc[1] - wounded.y) < 1 && Math.abs(arc[2] - (wounded.radius + 50)) < .01);
  assert.ok(ring, 'a wounded hull a medic can restore keeps a catch ring');
});

test('a medic restore plays a short tone', () => {
  const game = createGame(19, { audio: true });
  game.chooseWeapon('blaster');
  game.element('auto-fire').checked = false;
  const state = game.getState();
  state.spawnClock = 1e9;
  state.enemies.length = 0;
  const medic = visibleEnemy(game, 'medic', 240, 220);
  const wounded = visibleEnemy(game, 'drone', 250, 230);
  wounded.hp = wounded.maxHp - 20;
  medic.attackClock = .01;
  game.audioLog.length = 0;
  game.update(.02);
  assert.equal(wounded.hp, wounded.maxHp - 20 + game.medicHeal());
  assert.ok(game.audioLog.some(entry => entry.kind === 'osc'), 'a medic restore plays a tone');
  const voices = game.audioLog.length;
  wounded.hp = wounded.maxHp - 20;
  medic.attackClock = .01;
  game.update(.02);
  assert.equal(game.audioLog.length, voices, 'a second restore inside the gap stays silent');
});

test('a medic wind-up marks the time left before the restore', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  game.element('auto-fire').checked = false;
  const state = game.getState();
  state.spawnClock = 1e9;
  const medic = visibleEnemy(game, 'medic', 240, 220);
  const wounded = visibleEnemy(game, 'drone', 250, 230);
  wounded.hp = wounded.maxHp - 20;
  medic.speed = 0; wounded.speed = 0;
  medic.attackClock = game.MEDIC_WINDUP;
  game.update(1 / 60);
  assert.ok(medic.telegraph > 0, 'a medic about to restore marks the wind-up');
  assert.equal(game.medicCanRestore(medic), true);
  const left = Math.max(0, Math.min(1, medic.telegraph / game.MEDIC_WINDUP));
  const drawn = game.arcs().length;
  game.draw();
  const ring = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0], arc[1]) < 1 && Math.abs(arc[2] - (medic.radius + 10 + 14 * left)) < .01);
  assert.ok(ring, 'the medic wind-up marks the time left before the restore');
  medic.attackClock = .01;
  game.update(.02);
  assert.equal(medic.telegraph, 0);
  wounded.hp = wounded.maxHp;
  medic.attackClock = game.MEDIC_WINDUP / 2;
  game.update(1 / 60);
  assert.equal(medic.telegraph, 0, 'a medic with no wounded hull nearby stays unmarked');
});

test('a medic restore keeps a radiation finish mark off while the heal covers it', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const tank = visibleEnemy(game, 'tank', 240, 220);
  tank.speed = 22; tank.hp = 40; tank.maxHp = 170;
  game.applyRad(tank, 1);
  assert.ok(game.radRisk(tank).die < game.radRisk(tank).reach, 'one stack still finishes this wounded tank');
  const medic = visibleEnemy(game, 'medic', 250, 230);
  medic.speed = 0;
  assert.equal(game.medicCatchNow(tank), true);
  assert.ok(game.medicHealRate(tank) > game.radDps(tank), 'the restore covers one radiation stack');
  assert.ok(game.radRisk(tank).die >= game.radRisk(tank).reach, 'the medic keeps the hull from dying on radiation alone');
  const drawn = game.arcs().length;
  game.draw();
  const finish = game.arcs().slice(drawn).find(arc => Math.hypot(arc[0] - tank.x, arc[1] - tank.y) < 1 && Math.abs(arc[2] - (tank.radius + 38)) < .01);
  assert.equal(finish, undefined, 'a medic restore keeps the radiation finish ring off');
});

test('a medic leaves a wounded carrier, warden, howitzer, and mortar unrestored', () => {
  const game = createGame();
  game.chooseWeapon('blaster');
  game.element('auto-fire').checked = false;
  const state = game.getState();
  state.spawnClock = 1e9;
  const medic = visibleEnemy(game, 'medic', 240, 220);
  const carrier = visibleEnemy(game, 'boss', 250, 230);
  const warden = visibleEnemy(game, 'warden', 230, 230);
  const howitzer = visibleEnemy(game, 'howitzer', 245, 225);
  const mortar = visibleEnemy(game, 'mortar', 235, 228);
  carrier.hp = carrier.maxHp - 40;
  warden.hp = warden.maxHp - 40;
  howitzer.hp = howitzer.maxHp - 18;
  mortar.hp = mortar.maxHp - 18;
  medic.speed = 0; carrier.speed = 0; warden.speed = 0; howitzer.speed = 0; mortar.speed = 0;
  medic.attackClock = .01;
  assert.equal(game.medicCatchNow(carrier), false);
  assert.equal(game.medicCatchNow(warden), false);
  assert.equal(game.medicCatchNow(howitzer), false);
  assert.equal(game.medicCatchNow(mortar), false);
  assert.equal(game.medicCanRestore(medic), false);
  game.update(.02);
  assert.equal(carrier.hp, carrier.maxHp - 40);
  assert.equal(warden.hp, warden.maxHp - 40);
  assert.equal(howitzer.hp, howitzer.maxHp - 18);
  assert.equal(mortar.hp, mortar.maxHp - 18);
  assert.equal(medic.telegraph, 0);
});

test('a mortar locks a telegraphed blast from threat 14', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const mortar = visibleEnemy(game, 'mortar', 240, 180);
  mortar.speed = 0;
  mortar.attackClock = .25;
  game.update(1 / 60);
  assert.ok(mortar.telegraph > 0, 'the mortar marks the blast wind-up');
  const left = Math.max(0, Math.min(1, mortar.telegraph / game.MORTAR_WINDUP));
  const drawn = game.arcs().length;
  game.draw();
  const rings = game.arcs().slice(drawn);
  assert.ok(rings.some(arc => Math.hypot(arc[0], arc[1]) < 1 && Math.abs(arc[2] - (mortar.radius + 10 + 14 * left)) < .01), 'the mortar wind-up marks the time left before the lock');
  assert.ok(rings.some(arc => Math.hypot(arc[0] - state.pilot.x, arc[1] - state.pilot.y) < 1 && Math.abs(arc[2] - game.mortarReach()) < .01), 'the wind-up tracks the defender');
  state.pilot.x = 180; state.pilot.y = 500;
  game.draw();
  const followed = game.arcs().slice(drawn).some(arc => Math.hypot(arc[0] - 180, arc[1] - 500) < 1 && Math.abs(arc[2] - game.mortarReach()) < .01);
  assert.ok(followed, 'the wind-up still follows the defender');
  mortar.attackClock = .01;
  game.update(.02);
  assert.ok(mortar.blast, 'the blast locks');
  assert.equal(mortar.blast.x, 180);
  assert.equal(mortar.blast.y, 500);
  const locked = game.arcs().length;
  game.draw();
  assert.ok(game.arcs().slice(locked).some(arc => Math.hypot(arc[0] - 180, arc[1] - 500) < 1 && Math.abs(arc[2] - game.mortarReach()) < .01), 'the locked blast stays where it landed');
  state.pilot.x = 300; state.pilot.y = 500;
  const health = state.health;
  mortar.blast.life = .01;
  game.update(.02);
  assert.equal(state.health, health, 'leaving the locked ring dodges the blast');
  assert.equal(mortar.blast, null);
  mortar.blast = { x: state.pilot.x, y: state.pilot.y, life: .01 };
  game.update(.02);
  assert.equal(state.health, health - game.shotCost(game.MORTAR_DAMAGE));
  assert.match(game.element('status').textContent, /mortar blast cost/);
  assert.ok(state.feed.some(note => /A mortar entered the lane/.test(note)));
});

test('aimed weapons hunt a locking mortar until the siege hull is close to leaking', () => {
  const game = createGame(); game.chooseWeapon('blaster'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const nearer = visibleEnemy(game, 'drone', 240, 400);
  const mortar = visibleEnemy(game, 'mortar', 240, 160);
  nearer.speed = 0; mortar.speed = 0;
  mortar.attackClock = 2;
  assert.equal(game.weaponTarget(), mortar, 'an idle mortar outranks nearer trash');
  const howitzer = visibleEnemy(game, 'howitzer', 220, 180);
  howitzer.speed = 0; howitzer.attackClock = 2;
  assert.equal(game.weaponTarget(), howitzer, 'an idle howitzer still outranks an idle mortar');
  mortar.telegraph = .2; mortar.attackClock = .2;
  assert.equal(game.weaponTarget(), mortar, 'a locking mortar outranks an idle howitzer');
  howitzer.telegraph = .2; howitzer.attackClock = .2;
  howitzer.y = 200; mortar.y = 160;
  assert.equal(game.weaponTarget(), howitzer, 'the closer coming gun takes the lock');
  const carrier = visibleEnemy(game, 'boss', 240, 80);
  carrier.speed = 16;
  assert.equal(game.leakingSoon(carrier), false);
  assert.equal(game.weaponTarget(), howitzer, 'a far carrier yields aim to the coming gun');
  game.updateUI();
  assert.match(game.siegeHint(), /^CARRIER P1 · \d+s · HOWITZER$/);
  carrier.y = 600;
  assert.equal(game.leakingSoon(carrier), true);
  assert.equal(game.weaponTarget(), carrier, 'a close siege leak takes the lock back from the mortar');
  game.hit(carrier, carrier.hp); game.hit(howitzer, howitzer.hp);
  mortar.y = 160;
  game.updateUI();
  assert.match(game.siegeHint(), /^MORTAR/);
});

test('rad hunts a locking mortar when that blast lands before the leak', () => {
  const game = createGame(); game.chooseWeapon('rad'); const state = game.getState(); state.spawnClock = 1e9;
  game.element('auto-fire').checked = false;
  state.enemies.length = 0;
  const mortar = visibleEnemy(game, 'mortar', 240, 180);
  const drone = visibleEnemy(game, 'drone', 200, 220);
  mortar.speed = 0; drone.speed = 28;
  mortar.hp = mortar.maxHp = 1000; drone.hp = drone.maxHp = 1000;
  mortar.telegraph = .3; mortar.attackClock = .3;
  assert.equal(game.radAimTarget(), mortar, 'rad hunts the mortar while the blast lands before the leak');
  drone.y = 618;
  assert.equal(game.radAimTarget(), drone, 'rad returns to the leak risk once that leak lands first');
  mortar.telegraph = 0; mortar.attackClock = 2;
  drone.y = 220;
  assert.equal(game.radAimTarget(), drone, 'an idle mortar leaves rad on the leak risk');
});

test('a local file copies the seed alone', async () => {
  const game = createGame(19, { protocol: 'file:', origin: 'file://' });
  game.chooseWeapon('blaster');
  const seed = game.formatSeed(game.getState().seed);
  assert.equal(await game.copyCurrentSeed(), seed);
  assert.equal(game.location.search, '');
});
