# Dressing Room

Try BitCraft Online's cosmetics on a character in the browser before you buy them: outfits, hats, hair, masks and
capes, worn by your own character the way the game draws it.

Not affiliated with or endorsed by Clockwork Labs.

## Use it

Type a character's name and press Load to start from the way that character looks in the game now. Pick a slot,
then click any cosmetic to put it on; Premium lists the store's cosmetics, Gone those the store no longer sells, and
Owned (after a Load) what the character has. Copy link copies a short link to the outfit itself: it names no
character, so anyone who opens it sees the same outfit.

Idle, Walk, Run and Fast run, in the corner of the view, play the game's own animations, so a cape trails behind a
running character as it does in the game.

On a phone, the character stays on top and only the list scrolls; Wearing shows what is on. A pinch or the mouse
wheel zooms toward where it points, two fingers or a right-drag move the view, and a double tap or double click goes
back to the whole character. The game's files are kept
in the browser after the first visit (over https or on localhost), so later visits draw at once.

## How it works

The page reads the game's public tables through the community relays (relay.bitcraftsync.app, relay.bitjita.com),
and loads each model and texture at runtime from Clockwork Labs' public repository,
[clockworklabs/BitCraftPublic](https://github.com/clockworklabs/BitCraftPublic). This repository holds no game
assets: only code, and an index of the files each cosmetic needs (`src/generated/index.json`).

## Run it

```sh
npm install
npm run dev
```

`npm test` runs the unit tests; `npm run build` builds `dist/` and fails if any game file ended up in it.

When the game's repository changes, rebuild the index (it clones the repository's metadata, about 8 MB, into
`.cache/`):

```sh
npm run index
```

## Credits

Based on BitCraft assets by Clockwork Labs. The code here is MIT-licensed; the assets it loads are not, and stay
under the [BitCraft Community License](https://github.com/clockworklabs/BitCraftPublic).
