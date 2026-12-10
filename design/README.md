# Tinker Forever design

UI mockups for the site described in [`../tinker-forever.md`](../tinker-forever.md), exported from the Claude design artifact "Tinker Forever — profession profit planner". Reference only: the site doesn't load anything from this folder.

| Page | File |
|---|---|
| Recipes · Alchemy | `Main.dc.html` |
| By skill level | `SkillLevels.dc.html` |
| Gathering · Herbalism | `Gathering.dc.html` |
| Materials | `Materials.dc.html` |
| Vendor flips | `Flips.dc.html` |
| Trader | `Trader.dc.html` |
| Status & settings | `Status.dc.html` |

`canvas.json` holds the canvas layout (where each artboard sits). `_runtime/` is what runs the pages in a browser (React plus the artifact runtime), not part of the design.

## Viewing

Serve this folder and open a page through the server; opening the file directly may not work, because some browsers block its scripts:

```sh
cd design && python3 -m http.server 8000
# then open http://localhost:8000/Main.dc.html
```

The pages load fonts from Google Fonts.
