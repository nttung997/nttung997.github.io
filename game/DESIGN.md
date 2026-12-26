# Skyhold Survivor — Design Addendum 01

| Field | Value |
|---|---|
| Version | 0.1 (proposal — not approved) |
| Date | 2026-12-26 |
| Persona | Game Designer — `agency-agents/game-development/game-designer.md` |
| Code baseline | `077199a` |
| Status | Design only. No change to `game.js`, `index.html`, `style.css`, or tests in this pass. |

**Changelog**
- 0.1 — Current loop, weaknesses with evidence, Surge Protocol + Amp core specification, three prioritized increments.

**Evidence base**
- `game/README.md`, `game/ROADMAP.md`
- `game/game.js` (cited by function/constant name; line numbers as of `077199a`)
- `game/game.test.cjs` (run with `node --test game/game.test.cjs`)

**Baseline note (2026-12-26)**: `node --test game/game.test.cjs` does not parse at `077199a` — three tests declare the same top-level name twice: `prey` at `game.test.cjs:1968` (redeclared from 1937), `magnet` at `:2007` (from 1994), and `tank`/`lancer`/`carrier` at `:5584`/`:5586`/`:5604` (from within the test at 5516). This is independent of this design pass and must be fixed before the acceptance criteria in §4 can be verified; no test edits are part of this pass.

Numbers marked `[PLACEHOLDER]` are hypotheses. Each one names what would validate it.

---

## 1. Core gameplay loop (current)

### Moment-to-moment (0–30 s)

- **Action**: the locked weapon aims and fires on its own (most at 1 s, Cryo at 0.9 s, belt at 0.25 s). The player moves the defender inside the 480×680 lane (WASD/arrows/drag) and dashes (0.16 s burst, 0.3 s guard, 4 s recharge — `DASH_*`, game.js:92).
- **Feedback**: hit-stop, shake (unless Motion is off), per-hull telegraph rings, the survival feed.
- **Reward**: every kill pays XP immediately (`killEnemy` → `gainXP(enemy.xp)`, game.js:3405 — no pickup step), score (`killScore`, game.js:516) and counts toward the end-of-run salvage.
- **Stakes**: integrity 100. Each ordinary leak costs 3–14 (`damage` table, game.js:1555–1565); contact 3 (`CONTACT_DAMAGE`); howitzer shot 4; mortar blast 5; warden strike 8; a carrier or warden leak costs 100 (`boss`/`warden` rows). Defeat at 0 (`damageBase`, game.js:3439).
- **Decisions**: position, dash timing, and the level-up pick (up to 3 cards).

### Session loop (5–30 min)

- **Level curve**: `nextLevelXP(L) = 18 + 12(L−1)` (game.js:458). Cumulative XP to level L is `6(L²−1)`: 18 → L2, 144 → L5, 288 → L7, 4,368 → L27.
- **Upgrade pool before evolution** (`availableChoices`, game.js:1231–1248): the locked weapon's next rank (guaranteed by `pickChoices`, game.js:1280), one of the mutually exclusive rounds passives (`pierce` / `blast`, game.js:66–70), and `repair` only while hurt. At rank 5 the pool adds the evolution (once its paired passive is owned), `refit` (only if the wrong rounds were taken) and `overdrive` (repeatable, +12 s at ×1.5 — game.js:71, 1473).
- **Evolution** replaces the weapon (`chooseUpgrade`, game.js:1483–1486). After that, six field systems — Thrusters, Bulkheads, Bounty, Dampers, Screens, Braces — fill empty slots, 3 ranks each (game.js:81–89, `openFieldSystems` 1253).
- **Pressure**: threat every 30 s (`THREAT_RATE`, game.js:5). Specialists gate at T5 lancer, T6 splitter, T9 medic, T12 howitzer, T14 mortar (game.js:1512–1523). A carrier at every 4th threat and a warden at every 8th (game.js:3770–3774), so T4 (90 s) carrier, T8 (210 s) warden, T12 (330 s) carrier, T16 (450 s) warden, T20 (570 s) carrier.
- **Scaling**: one curve drives both sides — `hullScale() = 1 + 0.22(T−1)` (game.js:464) multiplies enemy HP (`spawn`, game.js:1552–1565) **and** every weapon's damage (game.js:465, 468, 470, 2236, 2419, 2424–2425, 2494).
- **End of run**: `salvageFor` (game.js:453) = `max(8, floor(score/10) + threat×6 + (evolved ? 30 : 0))`; `score` per kill = `xp × 20 × (1 + 0.1 × Bounty rank)` (game.js:516–518).

### Long-term loop (hours–weeks)

- **Per-weapon records, personal best, daily best** (`recordRun`, game.js:3473–3513; `saveBest`, 3469).
- **Daily field**: one UTC seed, hangar doctrines explicitly stripped (`snapshotKit`, game.js:439–445).
- **Sortie log**: last 8 runs, each replayable with a live score target (`renderHistory`, game.js:3515; `renderReplayScore`, 1037).
- **Hangar**: 6 doctrines, purchased with salvage, ranked 1→4 (`doctrines`, game.js:277–284; `nextRankCost` = `cost × (rank + 1)`, game.js:427–432). Free runs only.

### Player decision map

| Moment | Decision | Is it currently a real choice? |
|---|---|---|
| Ready screen | 6 weapons, seed, daily | Yes — the main build choice |
| Each level-up (pre-evolution) | weapon rank / rounds / repair | Weak — forced order (see W3) |
| Level-up at rank 5 | evolution / refit / overdrive | Yes, but only the first time |
| Each level-up (post-evolution) | 1 of 6 field systems, overdrive, repair | Yes until the build caps, then no (W1) |
| Combat | move, dash, dodge telegraphs | Yes — the core skill |
| Between runs | replay target, hangar spend | Yes until the hangar is bought out (W4) |

### Fun hypothesis (current)

Auto-aim removes aiming so the run is about **surviving the lane while steering a build**. That hypothesis holds until the build caps; after that the only steering left is a timed Overdrive or a heal.

---

## 2. Weaknesses and evidence

Three primary findings, one secondary economic finding. Each names the behavior it is based on.

### W1 — The permanent build caps at exactly level 27, and every later level-up collapses to a one-card sheet

**Evidence**

- The permanent build is exactly 26 picks: weapon ranks 2–5 (4), paired passive ranks 1–3 (3), evolution (1), six field systems at 3 ranks (18). A run starts at level 1 and each level-up grants one pick, so the build is finished at **level 27** — cumulative XP `6(27²−1) = 4,368`.
- After that, `availableChoices` (game.js:1231–1248) can only return `overdrive` (always pushed at 1246) and `repair` (only while `health < 100`, 1233). `openFieldSystems` (1253) is empty; `evolutionReady` is false because the evolution is owned (186–187); `refit` needs the unpaired rounds, which are excluded (1236).
- The suite already asserts this collapse: `game.test.cjs:5910–5920` walks the late pool down to `['overdrive']`, and `game.test.cjs:5893` shows a pre-evolution sheet with only `['arc', 'overdrive']`.
- `pickChoices` (1274–1284) returns the whole pool when it has 3 or fewer items, so a full-build level-up shows **one card at full integrity, two when hurt**. "Choose one of up to three" stops being a choice.
- Overdrive is a timer only: picking it again adds 12 s, not speed (rendered text, game.js:1382–1383; `state.overdrive += OVERDRIVE_SECONDS`, 1473). Repair is a consumable heal. Neither grows the survivor.

**Player consequence**: the "Every kill makes you stronger" promise (index.html:28) is over at roughly threat 14–16, and from then on a level-up is a popup with one button.

### W2 — "Endless" plateaus from threat 17 (≈ 480 s): pressure and power stop escalating together

**Evidence**

- `spawnDelay` (game.js:522–529): `1.2 − 0.06 × threat` to threat 11 (0.54 s), then `0.54 − 0.02 × (threat − 11)`, floored at `LATE_SPAWN_FLOOR = 0.42` — reached at **threat 17**.
- `spawnType` (1506–1525) shares all cap by threat 14: lancer 9% (T5), splitter 7% (T6), tank 6% (0.22 ceiling at T10), medic 6% (T9), howitzer 5% (T12), mortar 5% (T14), runner 55% (ceiling at T8), drone 29%. No new hull type appears after T14.
- Packs start at `LATE_THREAT = 12` at a flat 35% (`PACK_CHANCE`, game.js:8, 1546). Elite drones are a flat 14% from T8 (1582–1585). Both stay flat.
- `hullScale` multiplies enemy HP and player damage identically (see the scaling list above). A carrier's HP (`3200 × hullScale`) and a warden's (`2800 × hullScale`) grow on the same curve as the player's damage, and their speed is flat (`16` / `12`, 1564–1565; the comment at 461–463 says so). So **time-to-kill per hull is invariant with threat**, not just for trash but for sieges.
- Hull leak damage is a flat table and does not scale with threat (1555–1565).

**Player consequence**: after threat 17 the run is a steady state — same mix, same cadence, same TTK, same flat leak costs. The only thing that changes is the player's position. A player who can survive threat 17 can in principle survive forever, and the run ends only through a mistake or fatigue. That is a plateau wearing an endless label; it also takes away any reason for the build to keep growing (W1).

### W3 — Pre-evolution level-ups are a forced order, not a build choice

**Evidence**

- Before evolution, `availableChoices` can only offer: the weapon's next rank, **one** of `pierce`/`blast` (once one is owned the other is filtered out, 1236, and `oppositeRounds` 70), and `repair` if hurt. `pickChoices` guarantees the weapon rank (1280), and when the pool has 3 or fewer items it shows **everything** (1277).
- So once the paired rounds passive is taken, a healthy sheet is literally `[weapon rank, rounds rank]`; if the rounds passive is already capped it is `[weapon rank]` — a single card. `game.test.cjs:218–236` confirms capped+healthy ignores repair and leaves only the two late options.
- Every bullet weapon shares the same rank pattern (`PATTERN_BY_RANK`, 486–492) and the same base damage (`weaponDamage() = 40`, 459). The evolution pairs are fixed per weapon (188–255), so the choice of rounds is not a fork — it is the price of admission.
- Against the store copy "Build a different survivor every run" (index.html:28), the variety is six weapons, each with one prescribed path: rank → paired passive → evolution → eighteen fixed field ranks.

**Player consequence**: levels 2–7 are a tutorial in pressing the same button in a slightly different order. The first real decision arrives at evolution.

### W4 (secondary, economy) — The salvage economy is exhausted by one good run, and assisted records are not comparable to pure ones

**Evidence**

- `salvageFor` (453–455) is `floor(score/10) + threat×6 + 30`. `killScore` is `xp × 20` (516–518), so salvage is ≈ **2 × total XP** (×1.1 per Bounty rank).
- Total cost to own every doctrine at rank 1 is `50+80+120+160+180+220 = 810` (277–284). Total cost to max all six at rank 4 is `10 × 810 = 8,100` (`nextRankCost = cost × (rank + 1)`, 427–432: pay `c`, then `2c + 3c + 4c`).
- XP needed to reach level 27 is 4,368 → score ≈ 87,360 → salvage ≈ **8,736 + threat×6**, i.e. **one full-build run pays for the entire hangar**. A level-10 run (594 XP → 11,880 score → ~1,190 salvage) already covers all six doctrines at rank 1.
- After that, salvage has no sink: `doctrines` is a fixed list of six (277–284), `nextRankCost` returns 0 at rank 4 (430).
- `recordRun` (3477–3488) stores seed, mode, day, weapon, score, threat, level, kills, time, evolved — **never whether equipped doctrines were active**. `saveBest` (3469–3471) and per-weapon records (3495–3502) therefore include runs with Second wind ×4 (four lethal holds, 275, 280), Sealant ×4 (four halved leaks, 283), and rerolls, while the daily strips them (439–451). Personal best and daily best are different games on the same leaderboard.
- Bounty's 10%/rank score multiplier (516–518) doubles as a 10%/rank **salvage** multiplier, so it is the dominant farming pick rather than a score pick.

---

## 3. Mechanic specification — Surge Protocol + Amp core (addresses W1 + W2)

The top weakness is the pair W1/W2: power and pressure both stop moving after threat 17, and the level-up sheet stops being a choice. One mechanic fixes both halves because the two halves are the same loop: pressure the player can answer, and an answer worth choosing.

### Who
The late-run player (threat 17+, surviving past ~8 minutes) and any player who finishes the 26-pick build early (typically threat 14–16).

### Mechanic: Surge Protocol (pressure) + Amp core (answer)

- **Purpose**: make the endless run keep escalating after the authored 300 s checkpoint, and make every level-up after the build cap a real pick.
- **Player Fantasy**: "The storm keeps getting worse, and every lull I come out of it a little stronger."
- **Input**: the existing threat clock (`threatFor`, game.js:1505). No new RNG, no player input, no new save fields.
- **Output**: (a) an **enemy-only** HP multiplier that grows per surge; (b) a new repeatable upgrade, **Amp core**, added to the level-up pool and capped by the surge count.
- **Success Condition**:
  - After T17 a surge fires every 3rd threat (90 s): T17, T20, T23, …
  - Enemy hulls get `×(1 + 0.15 × surgeCount)` HP on top of `hullScale()`, while player weapon damage stays on `hullScale()` alone. Time-to-kill now drifts upward by a controlled amount instead of staying flat.
  - A capped build's level-up sheet offers at least **two cards when healthy** (Amp core + Overdrive) and **three when hurt** (+ repair) — up from one/two today.
  - Modeled TTK drift per surge ≤ +15% if the player takes Amp core on every surge `[PLACEHOLDER]` — validated by a balance test that compares damage-per-second to enemy HP at surge N and N+1, and by playtest.
- **Failure State**:
  - *Amp outpaces the surge*: the late game turns into a power fantasy and the player stops feeling pressure. Detect: TTK ratio at surge N+1 vs N does not rise (test) and playtesters report "it got easier" `[PLACEHOLDER]`.
  - *Surge outpaces Amp*: runs hard-wall around T20–T23 and the endless fantasy becomes a 10-minute ceiling. Detect: modeled TTK ratio > 2× by surge 6 `[PLACEHOLDER]` and runs ending in a tight cluster at T20–23 in playtest.
- **Edge Cases**:
  - **Coincident siege arrival**: T20 (carrier), T32 (warden) fall on a surge beat. Both resolve: the siege hull spawns and every hull spawns on the surge-scaled HP. Banner composes (`THREAT 20 · CARRIER · SURGE 2`), and the feed note for the first surge is separate from the carrier note.
  - **Upgrade sheet open across the threat boundary**: `update()` returns unless `phase === 'combat'` (game.js:3742), so the threat clock is frozen; the surge and its Amp rank apply on resume. The open sheet is not retroactively re-ranked.
  - **Build caps before T17** (W1 happens at threat 14–16 for fast runs): Amp core unlocks as soon as the build is capped, with a floor of 1 rank; further ranks arrive with each surge. So the sheet never collapses even in the T14–T16 window.
  - **Amp ranks cannot be banked ahead of pressure**: `availableChoices` hides Amp core while `rank('amp') >= max(1, surgeCount(state.threat))`.
  - **Daily run**: surges apply identically; `snapshotKit` is untouched, so hangar stays off and fairness holds.
  - **Restart / replay**: surge count is derived from threat; nothing new to clear. Amp core lives in `state.build` and is removed by `reset()` like any other pick.
  - **Evolution after Amp core is owned**: Amp core sits beside the passives; evolution never deletes it (only `data.from` is deleted, game.js:1486). It stacks with every weapon and evolution.
  - **Existing tests**: every current test exercises threat ≤ 14 (verified across `game.test.cjs`), so a gate at T17 leaves them untouched. New tests target T17+.
- **Tuning Levers**: `SURGE_FIRST_THREAT` (17), `SURGE_EVERY` (3 threats), `SURGE_HP_STEP` (0.15), `AMP_STEP` (0.10), the Amp cap formula, and whether medic healing follows `enemyScale()` (proposal: yes, so medics stay relevant at high threat).
- **Dependencies**: threat schedule (game.js:3767), hull HP in `spawn` (1552–1565), the damage-scaling sites listed in §1, the level-up pool (`availableChoices` 1231, `pickChoices` 1274, `renderUpgradeChoices` 1359, `renderLoadout` 1155), feed/banner (`message` 987, `announce` 1006), README + ROADMAP copy.

### Rules (implementation-ready)

```
SURGE_FIRST_THREAT = 17
SURGE_EVERY        = 3
SURGE_HP_STEP      = .15   [PLACEHOLDER]
AMP_STEP           = .10   [PLACEHOLDER]

surgeCount(threat) = threat < 17 ? 0 : Math.floor((threat - 17) / 3) + 1
                     // T17 → 1, T18 → 1, T19 → 1, T20 → 2, T23 → 3, …

enemyScale()  = hullScale() * (1 + SURGE_HP_STEP * surgeCount(state.threat))
                // enemy HP only: spawn() rows, maxHp, elite multiplier, medicHeal
weaponScale() = hullScale() * (1 + AMP_STEP * rank('amp'))
                // player damage only: every player-side damage function

buildCapped() = evolvedNow()
             && openFieldSystems().length === 0
             && rank(pairedPassive) >= upgrades[pairedPassive].max
ampCap()      = Math.max(1, surgeCount(state.threat))
ampAvailable  = buildCapped() && rank('amp') < ampCap()
```

> `hullScale()` stays the shared baseline so every existing keystone test that quotes it still holds. `enemyScale()` and `weaponScale()` are thin wrappers; the diff is where the two curve sites are replaced, not new simulation code.

### Feedback

- First surge only, matching the repo's "the feed names the first … of a run; later repeats stay quiet" convention: a feed note plus `announce('THREAT 17 · SURGE')`.
- Level-up card badge: `SURGE · RANK n / cap`; description: "Weapon damage +10% per rank. One rank arrives with each surge."
- Battle strip may show `SURGE n` next to threat once `surgeCount > 0` `[PLACEHOLDER]` — optional, and only if it does not push the strip to wrap sooner (README notes the strip wraps).

### Balance hypothesis sheet

| Variable | Base Value | Min | Max | Rationale / what validates it |
|---|---|---|---|---|
| `SURGE_FIRST_THREAT` | 17 | 16 | 20 | Sits exactly on the current spawn-interval floor (`spawnDelay` reaches 0.42 at T17). Test asserts the floor threat. |
| `SURGE_EVERY` | 3 threats (90 s) | 2 | 4 | Faster than carriers (120 s), slower than the 30 s threat tick. Playtest pacing. |
| `SURGE_HP_STEP` | 0.15 | 0.08 | 0.25 | Enemy HP only. Test asserts exact multiplier at T17 and T20; balance test compares TTK per surge. |
| `AMP_STEP` | 0.10 | 0.05 | 0.15 | Player damage only. Test asserts damage ratio with rank 1 vs rank 0 for each weapon and evolution. |
| `ampCap()` | `max(1, surgeCount)` | — | — | Ties answer to pressure; verified by test that never offers rank > cap. |
| `medicHeal` on `enemyScale` | yes | — | — | Keeps medics meaningful at high threat `[PLACEHOLDER]`; test at T17. |

**Sanity check (modeled, not observed)**: if the player takes Amp core every surge, player damage is `×(1 + 0.1S)` and enemy HP is `×(1 + 0.15S)` on the shared base, so TTK drifts from ×1.00 at S=0 to ×1.17 at S=5 and ×1.25 at S=10. A player who spends a surge pick on repair or Overdrive instead is ~10% behind that curve for one surge — a real cost, not a lockout. `[PLACEHOLDER]` to validate by playtest.

---

## 4. Prioritized increments

Each increment respects ROADMAP's **"Done means"**: a test in `game/game.test.cjs`, README (and ROADMAP) updated when play changes, **no runtime dependency added**, and no split of `game.js`. Run the suite with `node --test game/game.test.cjs`.

### Increment 1 — Surge Protocol + Amp core (new)

**Addresses**: W1, W2.

**Scope**

- Add `surgeCount()`, `enemyScale()`, `weaponScale()`, `buildCapped()`, the `surge_upgrades` (or equivalent) entry for Amp core, and the pool/cap rules in §3.
- Swap the enemy-HP sites to `enemyScale()` and the player-damage sites to `weaponScale()`; leave `hullScale()` as the shared base.
- Add the first-surge feed note / banner and the level-up card copy. No new hulls, no new currencies, no new save data.
- Update README ("Threats" section) and ROADMAP ("Shipped" list).

**Acceptance criteria (proposed test names)**

1. `surge count starts at threat 17 and rises every third threat` — T16 → 0, T17 → 1, T19 → 1, T20 → 2, T23 → 3.
2. `enemy hulls scale with surge while player damage stays on the shared curve` — spawn a drone at T20 and assert HP = `46 × hullScale × 1.30`; assert `weaponScale()` with no Amp rank equals `hullScale()`.
3. `amp core unlocks at the capped build and never exceeds the surge cap` — `pickChoices` at capped build returns Amp core; after `ampCap()` ranks it stops; at T14 capped, cap is 1.
4. `amp core raises weapon damage for the locked weapon and its evolution` — +10% per rank on blaster, arc, and one category weapon; non-weapon scoring is unaffected.
5. `a capped healthy level-up offers Amp core and Overdrive; a hurt one adds repair` — `pickChoices()` length ≥ 2 healthy, 3 hurt at T17.
6. `the first surge names itself in the feed and only the first` — one note; later surges stay quiet.
7. `a surge and a carrier on the same threat both resolve` — T20 spawns a carrier at surge-scaled HP.
8. `the daily field includes surges` — daily run reaches T17 with hangar still off.

**Rollback**: `SURGE_HP_STEP = 0` or `SURGE_FIRST_THREAT` high enough disables the mechanic without touching the rest.

### Increment 2 — Field systems open at weapon rank 3 (surfaces existing content)

**Addresses**: W3.

**Scope**

- Today the six field systems are gated on `evolvedNow()` (`openFieldSystems`, game.js:1253–1256) and only "fill any empty slot" (`fillFieldSystems`, 1262–1273). Change the gate to **weapon rank ≥ 3**, caps and ranks unchanged; `fillFieldSystems` keeps the weapon's next rank, a ready evolution, refit, and fresh reroll offers first (same `priority` order, 1280).
- This is deliberately *not* new content: it exposes 18 existing ranks during the levels that currently have only 1–3 cards. Alternative considered and rejected for now: adding new passives — it adds content and code when the existing pool is simply locked away.
- Update the two gate tests (`game.test.cjs:5884`, `game.test.cjs:218`) to the new contract, README ("Level-ups and evolutions"), ROADMAP ("Shipped"), and the `index.html` panel help / field manual copy that says systems arrive after evolution.

**Acceptance criteria**

1. `field systems open at weapon rank 3` — rank 1–2: none offered; rank 3: at least one offered in a 40-roll sample.
2. `a rank-3 healthy sheet always shows the next weapon rank and at least one field system` — and the full sheet is 3 distinct ids.
3. `taking a field system before evolution still offers the evolution once the gate is met` — rank 5 + paired passive → evolution appears.
4. `field systems stay closed before rank 3, then fill empty level-up slots` — replaces the old evolution-gated test.
5. Balanced copy across README/ROADMAP/index.html mentions rank 3, not evolution.

**Risk / mitigation**: field systems could delay evolution; keep the weapon rank guaranteed in every sheet and measure median evolution level in playtest (`≤ level 8` `[PLACEHOLDER]`).

### Increment 3 — Salvage economy retune and record integrity

**Addresses**: W4.

**Scope**

- **Decouple salvage from score** so Bounty is a score pick and not a salvage-farming tax: proposed `salvageFor = max(8, 8 + threat × 24 + (evolved ? 30 : 0))` `[PLACEHOLDER]`. Worked examples: T4 → 104, T11 → 272, T17 → 416, T20 → 488, T27 → 656. Target pacing: all six doctrines at rank 1 (810) after ~2–4 runs; all maxed (8,100) after ~12–16 deep runs `[PLACEHOLDER]`.
- Keep Bounty's +10%/rank score exactly as is (516–518); score remains the leaderboard metric.
- **Mark assisted runs**: add `kit: Object.values(state.kit || {}).some(Boolean)` to the sortie entry in `recordRun` (3477–3488). Keep the existing `best` and per-weapon bests as **pure** (no equipped doctrine) records; add assisted records separately; existing saves without the flag migrate as pure. Daily remains pure by construction (439–451). Render the tag in the sortie log (`renderHistory`) and in the defeat overlay's note.
- Add rows to the README economy section; ROADMAP "Shipped".

**Acceptance criteria**

1. `salvage scales with threat and not score` — two entries at the same threat with different score yield the same salvage; values at T4/T11/T17/T20/T27 match the formula.
2. `a run with an equipped doctrine is marked and does not overwrite the pure best` — entry carries `kit: true`; `best` unchanged; assisted best updates.
3. `a pure free run still sets the pure best; the daily stays pure` — no kit, daily entry kit false.
4. `legacy history and record saves without the kit flag still load` — treated as pure, no crash.
5. `bounty raises score but not salvage` — reward pick still multiplies score; salvage identical.
6. `the sortie log marks a doctrine-assisted run` — tag visible in the row.

**Risk / mitigation**: a big drop in salvage per run could make the hangar feel grindy; the formula is a single constant table and the worked examples make it easy to tune in one follow-up `[PLACEHOLDER]`.

---

## 5. Success metrics (for this addendum)

The addendum has succeeded when, after all three increments:

- A healthy level-up after the build cap shows **≥ 2 cards** (was 1); a hurt one shows 3.
- A pre-evolution level-up at weapon rank ≥ 3 shows **3 cards including a field system**; the forced-order window is confined to ranks 1–2.
- Enemy HP at T20 is **×1.30** vs the shared base (1.15 per surge, 2 surges) `[PLACEHOLDER]`; TTK per surge drifts upward without a cliff — measured by the balance test and by playtest where runs end spread across T20–T30, not clustered at T20–T23 `[PLACEHOLDER]`.
- Salvage from a level-27 run no longer buys the whole hangar; maxing all doctrines targets ~12–16 deep runs `[PLACEHOLDER]`.
- Personal best is a pure-run number; assisted bests are labelled.
- `node --test game/game.test.cjs` passes; no runtime dependency added; no split of `game.js` required.

## 6. Not designing in this pass

- **Forbidden by ROADMAP "Not doing"**: multiplayer, accounts, a backend, a game engine, ads.
- No new weapons, evolutions, specialist hull types, currencies, or save keys.
- No change to the daily rule (hangar off, shared UTC seed) and no change to the seed/replay format.
- No rebalance of existing weapons against each other, no change to wave composition below threat 17, no change to the authored pre-threat-11 pacing.
- No music, no audio redesign, no onboarding rewrite (beyond copy required by the increments).
- No split of `game.js` and no build step (ROADMAP "Open": split only once it is hard to work in).
- No new runtime dependencies.

---

## Appendix A — Current baseline (077199a)

| System | Rule | Where |
|---|---|---|
| Level cost | `18 + 12(L−1)` | `nextLevelXP`, game.js:458 |
| Cumulative XP | `6(L²−1)` | derived |
| Shared scaling | `1 + 0.22(T−1)` on enemy HP and player damage | `hullScale`, game.js:464 |
| Threat cadence | 30 s per threat | `THREAT_RATE`, game.js:5 |
| Spawn interval | `1.2 − 0.06T` → floor `0.42` at T17 | `spawnDelay`, game.js:522–529 |
| Specialist gates | T5 lancer, T6 splitter, T9 medic, T12 howitzer, T14 mortar | `spawnType`, 1506–1525 |
| Mix fully capped | T14 (runner T8, tank T10) | `spawnType` |
| Packs / elites | 35% packs from T12; 14% elites from T8 | 1546, 1582 |
| Sieges | carrier every 4th threat; warden every 8th | `BOSS_EVERY`, 3770–3774 |
| Leak damage | flat table 3–14; carrier/warden 100 | 1555–1565 |
| Doctrines | 6, rank 1–4, total cost `10 × cost`, all maxed = 8,100 | 277–284, 427–432 |
| Salvage | `floor(score/10) + threat×6 + 30 if evolved` | 453–455 |
| Score | `xp × 20 × (1 + 0.1 × Bounty)` | 516–518 |
| Permanent picks | 4 ranks + 3 paired passive + 1 evolution + 18 field = 26 | 65–89, 186–255 |

## Appendix B — Milestone math

- **Level-ups to evolve**: 5 picks (4 weapon ranks + paired passive rank 1) → evolution at **level 7**; cumulative XP 288.
- **Full permanent build**: 26 picks → **level 27**; cumulative XP `6(27²−1)` = **4,368**.
- **Full-build window estimate (modeled, not observed)**: XP/s is ~5–7 early, ~15–22 once the cadence approaches 0.42 s at T17 (expected ~7.7 XP per spawn at T17 including elites; 2.3 spawns/s plus packs). A fast run therefore caps the build around **threat 14–16** `[PLACEHOLDER]`; a slower run caps it around/after T17. Either way W1 lands before or at the W2 plateau.
- **Hangar break-even**: 1,000 XP → 20,000 score → 2,000 salvage; 810 (all doctrines at rank 1) ≈ 405 XP; 8,100 (all maxed) ≈ 4,050 XP ≈ level 26. Hence W4: one level-27 run ≈ 8,700 salvage before the threat bonus.
