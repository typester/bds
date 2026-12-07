# Dressing Room

Try BitCraft Online's cosmetics on a character in the browser before you buy them: outfits, hats, hair, masks and
capes, worn by your own character the way the game draws it.

Not affiliated with or endorsed by Clockwork Labs.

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

When the game's repository changes, rebuild the index (it clones the repository's metadata, about 8 MB, into
`.cache/`):

```sh
npm run index
```

## Credits

Based on BitCraft assets by Clockwork Labs. The code here is MIT-licensed; the assets it loads are not, and stay
under the [BitCraft Community License](https://github.com/clockworklabs/BitCraftPublic).
