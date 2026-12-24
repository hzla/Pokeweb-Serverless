# Mastersheet renderer

Draws an interactive mastersheet from a bundle (one JSON object) and a folder of images: the contents panel, area pages, trainer cards, wild tables, the drawer and the dex. It knows nothing about ROMs or Pokeweb. Pokeweb makes the bundle (`src/pokeweb/mastersheetBundle.ts`), and `docs/mastersheet-bundle.md` describes every field.

Pokeweb's own viewer uses the source here directly. "Export website" on its Mastersheet page writes a zip with a page ready to host. For any other page, build it with `npm run mastersheet:build`, which writes `packages/mastersheet/dist/`:

| File | |
| --- | --- |
| `mastersheet.js` | for a script tag; sets `window.Mastersheet` |
| `mastersheet.esm.js` | for `import` |
| `mastersheet.css` | the styles, unminified so the inspector shows the same rules as `css/` |
| `fonts.css`, `fonts/` | Barlow and DejaVu Sans Mono |

Keep the files together: with `isolate`, the script looks for its CSS beside itself.

## Putting a sheet on a page

```html
<div id="mastersheet"></div>
<script src="mastersheet/mastersheet.js"></script>
<script>
  Mastersheet.mount(document.getElementById("mastersheet"), {
    bundle: "casc/mastersheet.json",   // or the object itself (window.mastersheetData)
    assets: "casc/img/",               // the folder with pokemon/3-0.png, ui/dex-tab.png...
    css: ["casc.css"],                 // your own styles, loaded last
    isolate: true,
  })
</script>
```

- **`isolate`** draws inside a shadow root, so the page's own CSS (Bootstrap's buttons and tables) can't reach the sheet. Use it when the page has other CSS. In the inspector the sheet is under `#shadow-root`, and picking elements works as usual.
- **Without `isolate`**, link `mastersheet.css` in the page yourself, or pass its URL as `stylesheet`.
- **`mount` returns a promise** for the sheet: `goToPage("route-19")`, `update(bundle)`, `destroy()`. It rejects if the bundle can't be loaded or needs a newer renderer.
- **Images are optional.** One that's missing is left out: no move frames means plain move buttons, no type icon means the type's name on a coloured plate.

The page being read is in the address (`#/route-19`).

## Changing how it looks

Write a CSS file and pass it in `css`. A plain rule with one class is enough. You never need `!important` or a longer selector, because all of the sheet's CSS is in cascade layers and rules outside a layer beat rules inside one, whatever their selectors.

```css
.msv {
  --msv-fight: #c0392b;         /* the hatching on trainer title bars, mandatory fights */
  --msv-type-ghost: #6a4fa3;
  --msv-font: Georgia, serif;
  --msv-sidebar-width: 340px;
  --msv-sprite-scale: 1;        /* half-size Pokémon */
}

.msv-trainer__name { letter-spacing: 1px; }
.msv-wild__map { display: none; }
```

- **Most looks are variables.** `css/tokens.css` lists them all with what each one colours or sizes. Set them on `.msv`.
- **Every part has a class:** `msv-<thing>` or `msv-<thing>__<part>`. A state is a class starting with a dash on the same element (`.msv-tag.-mandatory`).
- **To find a class,** pick the part in the inspector. The rule it shows is the one to override.
- **Buttons, tabs and item rows are cut to shape,** so their `background` is the edge colour and the face is drawn over it. Recolour the face with the button's own variables: `.msv-hex { --hex-face: #223; }`.

The renderer never writes a look into the HTML. The only inline styles are facts for the CSS to use:

| Variable | On | |
| --- | --- | --- |
| `--w`, `--h` | images | the image's own size in pixels |
| `--stat` | `.msv-stats__fill` | the base stat |
| `--type` | type plates, moves | the type's colour, from `--msv-type-<name>` |
| `--msv-move-…` | `.msv`, moves | the move frames' images |
| `--notice-…` | `.msv-notice` | the notice's frame and its text colours |

## Working on it

- `build.js` makes the files above. Pokeweb's own build calls it too, so an exported website carries the renderer that Pokeweb was built with.
- `src/app.ts` draws the sheet, `src/mount.ts` puts it on a page, `src/bundle.ts` has the bundle's types, and `src/assetKeys.ts` names the images.
- `css/base.css` is layout. `css/skin-gen5.css` draws the Black 2 / White 2 parts (buttons, tabs, title bars, item rows, type plates, notices, move frames), each part wholly in that file. Another game's look would replace that file.
- **Nothing here imports from Pokeweb's `src/`;** ESLint stops it. If the sheet needs something new from the ROM, add it to the bundle.
- **`src/test/mastersheetCss.test.ts` checks the CSS rules above:** layers, no `!important`, no IDs, at most two classes in a selector, elements only inside `:where()`, and only variables that `tokens.css` defines.
