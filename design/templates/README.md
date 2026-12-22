# Built-in templates

| Step | Command |
| --- | --- |
| Write or change a template | `social.mjs`, `print.mjs`, `screens.mjs` or `ethereal-swans.mjs`, with the helpers in `kit.mjs` |
| Make the JSON | `node design/templates/build.mjs` (writes `src/design/templates/`) |
| Draw the pictures | start `npm run dev`, then `node design/templates/thumbs.mjs <folder of playwright-core>` |
| Renew the icon sets | see the top of `build-icons.mjs` |

Texts are `['English', 'Indonesian']`. Only use CC0 pictures, OFL fonts and our own drawings, and leave photos
as placeholders. Look at both languages after a change: Indonesian headlines are often longer.
