/**
 * photos.js: which local photograph goes with which service (credits: img/PHOTO-CREDITS.md).
 * Home's Lookbook and the Booking page both read this map, so a customer who picks a look on
 * Home sees the same picture next to their choice in Booking.
 * `crop` is a CSS class (defined in components.css) that sets object-position for that photo,
 * so cropped frames keep the haircut in view. No inline styles: the class does it.
 */
'use strict';

export const SERVICE_PHOTOS = Object.freeze({
  haircut: { src: 'img/look-haircut.jpg', alt: 'Profile of a man with a fresh side-part haircut in front of a barber pole', crop: 'crop-haircut', cta: 'Book this haircut' },
  'beard-trim': { src: 'img/look-beard.jpg', alt: 'Smiling man with a freshly shaped beard and short haircut', crop: 'crop-beard', cta: 'Book a beard trim' },
  color: { src: 'img/look-color.jpg', alt: 'Side profile of a man with copper-colored curly hair in warm light', crop: 'crop-color', cta: 'Book color' },
  'kids-cut': { src: 'img/look-kids.jpg', alt: 'A barber giving a young boy a haircut', crop: 'crop-kids', cta: 'Book a kids cut' },
});

/** The cover portrait, used on Home and in Booking before a service is chosen. */
export const COVER_PHOTO = Object.freeze({
  src: 'img/photo-cover.jpg', alt: 'Profile portrait of a man with a sharp fade haircut and trimmed beard', crop: 'crop-cover',
});

/** Services shown as "The Lookbook" on Home, in order. Kids cut stays in the full menu. */
export const LOOKBOOK = Object.freeze(['haircut', 'beard-trim', 'color']);

export const photoFor = (serviceId) => SERVICE_PHOTOS[serviceId] ?? COVER_PHOTO;
