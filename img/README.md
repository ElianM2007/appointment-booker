# Images

`icon.svg` is the site icon.

## Optional brand-panel photo (not included)

The project ships **without** a photograph, because there is no licensed photo of
Northside Studio yet. The brand panel works through typography alone (the painted-sign
wordmark and the real opening hours), so nothing is broken or invented.

To add one:

1. Use a photo you have the rights to (your own, or one with a license that allows
   commercial use). Ideal: a barber at work, portrait, at least 800 × 1000 px,
   saved as `img/barber.jpg` (under ~300 KB). It is shown cropped tightly in black and white.
2. In `js/book.js`, set `BRAND_PHOTO`, for example:
   `const BRAND_PHOTO = { src: 'img/barber.jpg', alt: 'A barber trimming a client’s beard at Northside Studio' };`
3. The crop and grayscale filter are in `.brand-panel__photo` in `css/components.css`.

The CSP already allows images from the same origin (`img-src 'self'`).
