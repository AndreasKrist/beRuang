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

## Packages

No new packages in this stage yet. Already used by the editor: `canvaskit-wasm` (BSD-3-Clause), `fontkit` (MIT), `lucide-react` (ISC), `zustand` (MIT).
