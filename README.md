# nttung997.github.io

## Skyhold Game

Play the vertical survival shooter at [`game/`](game/). Move your defender while it automatically aims and fires, earn XP from kills, and choose upgrades on each level up. Hostiles never stop coming, specialist hulls join as threat rises, and siege carriers change behaviour as they take damage. Each run has a seed, the daily run shares one UTC field, and salvage unlocks optional hangar doctrines. See [game/README.md](game/README.md) for controls and development notes.

## Hex Decoder

Open `index.html`, paste a hex string (with or without spaces), and click **DECODE**.

## Blog

The blog is a React app in [`blog/`](blog/). Start it with `npm install` and `npm run dev` inside that folder. Posts live in `blog/db.json`, which is the file to commit when an article changes. The ten older articles are seeded there. GitHub Pages does not run the app.

## ID card print sheet

[`id-card-print-sheet/`](id-card-print-sheet/) is the agent skill that turns front and back ID-card photos into one A4 PDF at true card size. Phone photos are enhanced locally so the card background prints white. Copy that folder into the agent skills directory. See [id-card-print-sheet/README.md](id-card-print-sheet/README.md).
