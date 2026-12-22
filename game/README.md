# Skyhold Survivor

Portrait survival shooter. Native Canvas, CSS, and JavaScript. No build step. Open [index.html](./index.html) or visit `/game/`.

## Controls

Tap a card or press 1–6 to lock a weapon for the run. The picker scrolls and names each weapon's paired passive. Move with WASD, arrows, or a drag on the battlefield. Auto-fire and restart sit on the battle footer. With auto-fire off, hold Space or the **Hold to fire** button.

P or Escape pauses. Losing window focus does not. Pause and defeat leave the field visible and show weapon, seed, threat, and integrity. Restart and replay ask twice before abandoning a live sortie; the confirmation expires. On the ready screen, Tab moves between controls, including the seed, weapon cards, replay and hangar.

## Defeat and replays

The defeat screen shows the final hit, salvage earned and integrity lost to leaks, contact, hostile shots and warden strikes. A carrier reaching a base with 7 integrity left counts as 7 lost, not 100. Repairs and Second wind can bring total losses above 100.

Choose **Replay** after defeat, **Replay last sortie** on the ready screen, or a sortie in the log to chase that attempt’s score on the same seed and weapon. The battle strip shows the target, a tie or your lead. Pause or finish to see the exact difference. The target is local and never changes combat. **Choose a weapon** returns to the picker without a target.

## Level-ups and evolutions

Level-ups freeze the field. Tap a card or press its number to take one of up to three upgrades. The sheet shows the locked weapon, integrity, and evolution requirements. Cards preview the next volley, rocks, mine drop, pierce, fuse, or blast. Restart stays available. With **Choice reroll** equipped, R appears only when it can bring in a different option. It never removes a ready evolution or refit.

- **Phase rounds** and **Volatile rounds** share one slot. The build list shows the current effect and what the weapon still needs. Take the paired rounds and reach weapon rank 5 to make the evolution available at the next level-up.
- **Refit rounds** appears at weapon rank 5 if you took the other rounds. It costs one level-up and transfers all rounds ranks to the paired passive. For example, a Blaster with rank 2 Volatile rounds can refit to rank 2 Phase rounds, then take Arc laser on the next pick. The feed announces when an evolution is ready.
- **Overdrive** is available from weapon rank 5, including after evolution. It speeds up firing, bursts, beam ticks, mine drops, and belt spin and contact recovery by 50% for 12 seconds of combat. Another pick adds 12 seconds without increasing the multiplier. The battle strip counts down the remaining time. Pauses and upgrade choices freeze the timer.
- **Emergency repair** appears only below full integrity. It restores up to 35 and reports the amount restored.

## Seeds, records, and hangar

Leave the seed blank for a new field, type a seed to replay that hostile stream, or arm the daily run for the shared UTC field. Tapping Daily again cancels it. The daily note and battle strip count down to the next UTC reset. An armed daily follows the date until you lock a weapon. A run in progress keeps its original field across midnight.

**Copy link** or C copies the full URL, including the locked weapon. A `?seed=` link opens a specific field; `?daily=1` follows the current UTC day. Sharing a daily run after its day ends uses the original seed instead. When opening the game from a local file, copy shares the seed alone. If clipboard access fails, select the link or seed in the battle strip and copy it manually.

Sound, volume, motion, best score, daily best, per-weapon records, salvage, hangar doctrines, and the last eight sorties are saved locally. Volume stays available on narrow screens. There is no music. Records never change combat numbers. Optional doctrines cost salvage and appear on the strip in free runs. Daily marks equipped doctrines as off. Hangar changes during a sortie apply on the next run. The picker marks the last weapon and the log marks evolved runs.

## Reading the field

The battle strip wraps to show score, kills, hostiles against the field cap, weapon rank or evolution readiness, time, and seed. A packed field marks FULL; a carrier, escort, or shard entering over the cap marks OVER. The threat clock counts down to the next rise. The strip warns when a carrier or warden is next, then shows its phase. A siege banner names the arrival.

Every leak, contact, hostile shot, and warden strike writes its integrity cost to the survival feed, even at low integrity. The feed keeps the last few combat notes. Copy, restart confirmations, and hangar notes update the live line without dropping those notes. The feed names ordinary threat rises and the first full field, and warns when integrity drops low. The HUD marks LOW. A dashed guard ring marks invulnerability after a hit.

A downward chevron marks a hostile close to leaking. Fast hulls warn about a second and a half before reaching the outpost; slower hulls warn once they cross the old line. A top chevron marks a hostile entering from above. Incoming carriers add a bar; wardens add a bar and a cross. Phase-3 siege hulls keep a hull mark.

- Gravity marks the charge burst on the aim target. Charged hulls show charge count and pull range even when frozen. A dashed halo marks fading charge and ticks mark the cap. Singularity shows a live collapse well on the strip and marks its pull range, implosion ring, and core. The feed names the first well opening and implosion.
- Cryo marks the burst radius and shows stacks before a crawl. The strip shows frost fields against the cap. The feed names the first blocked field, frost field, burst, and shatter.
- Volatile rocks and rounds mark their blast radii. A Meltdown host marks the radiation it will vent, and its death marks the spread to nearby enemies. Ticks mark capped radiation.
- Burn patches have dashed rims. Armed mines show blast rings and armed Phase mines show fuse rings. The strip shows charges against the cap. At capacity, ticks mark the oldest charge; another drop detonates it. The feed names the first overflow.
- The Arc laser draws a dashed corridor for its hit width. It prioritizes siege hulls and grows with threat so a carrier can be burned down before it leaks.

## Threats

Threat still rises every 30 seconds. Through threat 11 the spawn interval follows the original curve. From threat 12 the interval eases toward a 0.42s floor, and a sparse field can receive a second hostile in the same tick. The first pack of a run names itself in the survival feed; later packs stay quiet. Lancers and splitters join from threats 5 and 6. Tanks breach near the outpost, lancers dive, splitters shed shards even when the field is full, and the feed names the first shed of a run. A breaching tank and a diving lancer keep a mark after the wind-up. A wounded splitter shows a crack before it sheds shards. A siege carrier arrives every fourth threat and changes its volley as its hull drops; the feed names each phase, at phase 2 it calls two escorts even when the field is full, the hull keeps an escort mark, and each escort keeps a side-bar mark. Escorts stay ordinary drones. Shards carry a bar, and a newly shed shard flashes a dashed ring so leftover debris stays readable in the pile. Elites carry ticks as well as a ring, and the first elite of a run names itself in the feed. Every eighth threat the arrival is a warden that marks a strike on your position, names the first miss, writes the integrity cost of every hit, and strikes more often as its own hull falls. Dashed telegraphs, diamond hostile shots, and distinct hull shapes keep those tells readable without colour alone. The motion toggle turns off screen shake and hit-stop; with no saved choice, the game follows `prefers-reduced-motion`.

Logic is in [game.js](./game.js). Layout is [index.html](./index.html) and [style.css](./style.css). The canvas is a 480×680 logical space. Plans are in [ROADMAP.md](./ROADMAP.md).
