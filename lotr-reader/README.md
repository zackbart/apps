# lotr-reader

A one-book EPUB reader PWA, served at https://lotr.triiq.xyz from the `personal` Cloudflare account.

## Book

Put one `.epub` in `book/`. The build bundles it as `/book.epub`, names the app after its title, labels it `LOTR 1` on the Home Screen (`HOME_LABEL` in `vite.config.ts`), and makes the icon from its cover. With no book bundled, the app asks the reader to pick an EPUB, which it keeps in IndexedDB.

The bundled copy is a Calibre PDF conversion whose navigation was wrong: every chapter entry pointed at a blank title page, chapter titles were split off their headings, and Book II had no entries at all. `scripts/repair-toc.py <source> <output>` rebuilds it — it anchors each chapter where it starts, promotes the flattened headings, drops the blank and duplicate-title spine pages, and rewrites `toc.ncx` with Foreword, Prologue, Book I and Book II. Run it whenever the source EPUB is replaced. The source and the output both stay out of git.

## Albertina

Drop the font files into `fonts/` with `albertina` in their names (`.woff2`, `.woff`, `.otf` or `.ttf`). Weight and style come from the file name (`Italic`, `Bold`, `Medium`, …). When they're present the settings sheet offers Albertina and it becomes the default; EB Garamond is the fallback.

## Commands

```sh
pnpm dev       # local dev server
pnpm build     # typecheck + build
pnpm deploy    # build and deploy with cf --profile personal
pnpm qr [url]  # print/qr.svg and print/qr.png, default https://lotr.triiq.xyz
```
