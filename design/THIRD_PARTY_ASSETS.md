# Third-party assets and packages in the Design Editor

Everything here is free to use in a commercial product. Allowed: MIT, ISC, Apache 2.0, BSD, zlib, Unlicense, OFL fonts, and CC0 or public-domain media. Tools that only run in tests may also be MPL 2.0. Read the license file itself before adding a row.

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

Signs that a font lacks, like arrows and stars, are fetched from Google Fonts when a text has them, only the characters needed: Inter, Noto Sans Symbols 2, Noto Sans Symbols and Noto Sans Math, all OFL 1.1.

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

## People

Open Peeps by Pablo Stanley, https://www.openpeeps.com, **CC0 1.0**. 172 drawings (heads, faces, hair, bodies) in `src/design/assets/peeps/`, made by `design/templates/build-peeps.mjs` from the path data in the npm package react-peeps 0.1.10 (MIT, (c) Emre Çakır), which is not a dependency. License text: `src/design/assets/peeps/LICENSE.txt`.

## Print profile

`src/design/assets/icc/FOGRA39L_coated.icc`, unchanged from the CTAN package colorprofiles 20181105, https://ctan.org/pkg/colorprofiles. **zlib/libpng license**, (c) Kai-Uwe Behrmann, Marti Maria, Photogamut, Graeme Gill, ColorSolutions. It may be redistributed and embedded in files. License text: `src/design/assets/icc/LICENSE.txt`. The conversion itself (`src/design/model/icc.ts`) is our own and gives the same numbers as Little CMS.

## Photos people look up

The Photos panel searches Wikimedia Commons (`convex/stockPhotos.ts`), with no key and no cost. Only **CC0** and **CC BY** come through, checked on every result. The photo is saved in the person's own storage, with its title, maker, license and source next to it (`DesignImage.credit`). Credits show up by the export, in exported HTML and SVG, and as `CREDITS.txt` in the ZIP. Openverse was looked at first, but it allows only 10 searches a day without a registered key.

"Modern" asks for the files in "Images from Unsplash": some 30,900 photos that Unsplash gave away as **CC0** before June 2017 and that Commons keeps. If `PEXELS_API_KEY` is set in Convex, Pexels (https://www.pexels.com/api/) is asked first; its photos come under the **Pexels License** (free, also for work, not to be sold unchanged) and carry the photographer and a link in the credits. Without the key nothing goes to Pexels.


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

Only for tests, never in the app: `axe-core` 4.14.1 (MPL 2.0) and `playwright-core` 1.66.1 (Apache 2.0).

Already used by the editor: `canvaskit-wasm` (BSD-3-Clause), `fontkit` (MIT), `lucide-react` (ISC), `zustand` (MIT).
