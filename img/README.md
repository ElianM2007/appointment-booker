# Images

`icon.svg` is the site icon.

## Optional hero photo (not included)

The project ships **without** a hero photograph, because there is no licensed photo
of Northside Studio yet. The hero uses a typographic burgundy panel with the real
opening hours instead, so nothing is broken or invented.

To add one:

1. Use a photo you have the rights to (your own, or one with a license that allows
   commercial use). Ideal: a stylist working or the studio interior, landscape,
   at least 1600 × 1200 px, saved as `img/hero.jpg` (under ~300 KB).
2. In `js/book.js`, set `HERO_PHOTO`, for example:
   `const HERO_PHOTO = { src: 'img/hero.jpg', alt: 'A stylist cutting a client’s hair at Northside Studio' };`
3. Adjust the crop with the tokens in `css/style.css`:
   `--hero-photo-position-desktop`, `--hero-photo-position-mobile`, `--hero-photo-ratio-mobile`.

The CSP already allows images from the same origin (`img-src 'self'`).
