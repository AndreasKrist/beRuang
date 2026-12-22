# Third-party assets and packages in the Design Editor

Everything here is free to use in a commercial product. Allowed: MIT, ISC, Apache 2.0, BSD, Unlicense, OFL fonts, and CC0 or public-domain media. Read the license file itself before adding a row.

## Pictures and textures

They live in `src/design/assets/` as WebP. A design only stores their name, so they never count toward anyone's storage.

| File | Made from | Source | License |
|---|---|---|---|
| `photo-swan-lake.webp` | "Cygnus olor Oulu 20160417" by Estormiz, made smaller | https://commons.wikimedia.org/wiki/File:Cygnus_olor_Oulu_20160417.jpg | CC0 1.0 |
| `texture-paper.webp` | ambientCG Paper006, brightened | https://ambientcg.com/a/Paper006 | CC0 1.0 |
| `texture-folded-paper.webp` | ambientCG Paper002 for the surface; the folds are our own | https://ambientcg.com/a/Paper002 | CC0 1.0 |
| `texture-film-grain.webp` | Our own, generated | - | Own work |
| `texture-grunge.webp` | ambientCG Concrete034, high contrast, with our own noise | https://ambientcg.com/a/Concrete034 | CC0 1.0 |
| `texture-fabric.webp` | ambientCG Fabric030, brightened | https://ambientcg.com/a/Fabric030 | CC0 1.0 |
| `texture-concrete.webp` | ambientCG Concrete048 | https://ambientcg.com/a/Concrete048 | CC0 1.0 |

## Fonts

Complete files from https://github.com/google/fonts, compressed to WOFF2 without other changes. They are here because the files Google serves on the web leave out swashes and alternates. License texts and copyright lines: `src/design/fonts/OFL.txt`.

| Font | Source folder | License |
|---|---|---|
| Allura | `ofl/allura` | OFL 1.1 |
| Cormorant (and Italic) | `ofl/cormorant` | OFL 1.1 |
| EB Garamond (and Italic) | `ofl/ebgaramond` | OFL 1.1 |
| Great Vibes | `ofl/greatvibes` | OFL 1.1 |
| Italianno | `ofl/italianno` | OFL 1.1 |
| Luxurious Script | `ofl/luxuriousscript` | OFL 1.1 |
| Style Script | `ofl/stylescript` | OFL 1.1 |
| WindSong | `ofl/windsong` | OFL 1.1 |

The 15 fonts from `@fontsource-variable/*` (OFL 1.1) were already part of the editor.

## Icons

Only the drawings are in the repo, as `src/design/assets/icons/*.txt` (made by `design/templates/build-icons.mjs`); the packages are not a dependency.

| Set | Version | Source | License |
|---|---|---|---|
| Lucide | 1.95.0 | https://github.com/lucide-icons/lucide | ISC (some icons come from Feather, MIT) |
| Tabler Icons (outline) | 3.61.0 | https://github.com/tabler/tabler-icons | MIT, (c) Paweł Kuna |
| Phosphor Icons (regular) | 2.1.1 | https://github.com/phosphor-icons/core | MIT, (c) Phosphor Icons |

License texts: `src/design/assets/icons/LICENSES.txt`.

## Emoji

780 drawings from Noto Emoji **v2.034**, https://github.com/googlefonts/noto-emoji, Apache License 2.0, made smaller by `design/templates/build-emoji.mjs`. License text: `src/design/assets/emoji/LICENSE.txt`. Later releases carry the Open Font License in the same file, so don't update without checking. Names come from emojibase-data (MIT).

## Our own work

Shapes and stickers (`src/design/model/elements.ts`) and the 41 built-in templates (`design/templates/`) were made for beRuang. Templates use only the assets and fonts listed here.

## Packages

Added in this stage. Loaded only when the feature is used.

| Package | Version | Source | License | For |
|---|---|---|---|---|
| imagetracerjs | 1.2.6 | https://github.com/jankovicsandras/imagetracerjs | Unlicense | Image trace |
| fflate | 0.8.4 | https://github.com/101arrowz/fflate | MIT | ZIP export |
| qrcode-generator | 2.0.4 | https://github.com/kazuhikoarase/qrcode-generator | MIT | QR codes |
| culori | 4.0.2 | https://github.com/Evercoder/culori | MIT | Palettes from one color |
| d3-shape (and d3-path) | 3.2.1 | https://github.com/d3/d3-shape | ISC | Charts |

Already used by the editor: `canvaskit-wasm` (BSD-3-Clause), `fontkit` (MIT), `lucide-react` (ISC), `zustand` (MIT).
