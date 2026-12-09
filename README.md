# BDS

Dressing simulator for BitCraft. Try BitCraft Online's cosmetics on a character in the browser before you buy them:
outfits, hats, hair, masks, capes in any empire's colours, and every mount, boat, cart, cache and trader stand with
their appearances, worn, ridden or sailed by your own character the way the game draws it.

Open it at https://bds.typester.dev.

Not affiliated with or endorsed by Clockwork Labs.

## Use it

Type a character's name and press Load to start from the way that character looks in the game now. Pick a slot,
then click any cosmetic to put it on; Premium lists the store's cosmetics, Gone those the store no longer sells, and
Owned (after a Load) what the character has. Copy link copies a short link to the outfit itself: it names no
character, so anyone who opens it sees the same outfit.

Every cape in the game shows its wearer's empire emblem, and the Empire slot, after Cape, chooses it: any of the
game's empires (a loaded character's own is chosen for it), no empire for the plain grey, or an emblem of your own
from the game's icons, shapes and colours (Icon, Shape, Color 1, Color 2), say one to suggest to your empire. A link
keeps the emblem.

Idle, Walk, Run and Fast run, in the corner of the view, play the game's own animations, so a cape trails behind a
running character as it does in the game. The Mount slot seats the character on a horse, a goat, a deer, an ox or a
bird, the plain ones and their appearances; on a mount, Idle and Run make the animal stand or gallop. The Boat and
Cart slots put it at a boat's helm or the handles of a cart, a wagon or a rickshaw (Idle and Sail, Idle and Pull), one
ride at a time, and the Cache and Stand slots set a cache and a trader stand down beside it.

On a phone, the character stays on top and only the list scrolls; Wearing shows what is on. A pinch or the mouse
wheel zooms toward where it points, two fingers or a right-drag move the view, and a double tap or double click goes
back to the whole character. The game's files are kept
in the browser after the first visit (over https or on localhost), so later visits draw at once.

## How it works

The page reads the game's public tables through the community relays (relay.bitcraftsync.app, relay.bitjita.com),
and loads each model and texture at runtime from Clockwork Labs' public repository,
[clockworklabs/BitCraftPublic](https://github.com/clockworklabs/BitCraftPublic), the emblems' icons and shapes too
(from the game's emblem font). This repository holds no game assets: only code, and an index of the files each
cosmetic needs (`src/generated/index.json`). What the public
mount, boat, cart, cache and stand prefabs leave out (the material of each part, where each part sits, the seats, the
goats' ear chains, the sails, and the wheels and handles of the carts and wagons) was read from the game's build and is
kept in `scripts/mounts-client.json` and `scripts/deployables-client.json`, as names of the public repository's files
and bones and numbers.
On bds.typester.dev, the page counts visits with a self-hosted Umami (no cookies), one per page, without the outfit
in the link.

## Run it

```sh
npm install
npm run dev
```

`npm test` runs the unit tests; `npm run build` builds `dist/` and fails if any game file ended up in it.

When the game's repository changes, rebuild the index (it clones the repository's metadata, about 10 MB, into
`.cache/`):

```sh
npm run index
```

## Credits

Based on BitCraft assets by Clockwork Labs. The code here is MIT-licensed; the assets it loads are not, and stay
under the [BitCraft Community License](https://github.com/clockworklabs/BitCraftPublic).
