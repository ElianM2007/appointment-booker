/**
 * home.js: the Home page (the editorial cover).
 *
 * It reads the same data as the booking flow (data/services.json and data/business.json via
 * js/config.js), so the prices, durations and hours shown here can never disagree with booking.
 * Every service link is a plain link to book.html?service=<id>; book.js preselects that service
 * and the customer can still change it.
 */
'use strict';

import { el, clear, byId } from './dom.js';
import { loadConfig, formatPrice, formatDuration } from './config.js';
import { todayText, renderWeek } from './hours.js';
import { SERVICE_PHOTOS, LOOKBOOK } from './photos.js';

const ui = {
  lookbookStatus: byId('lookbook-status'),
  lookbook: byId('lookbook-list'),
  menuStatus: byId('menu-status'),
  menu: byId('home-menu'),
  hoursToday: byId('hours-today'),
};

const bookUrl = (id) => `book.html?service=${encodeURIComponent(id)}`;

/** "The Lookbook": three finished looks, each with a visible, service-specific booking link. */
function renderLookbook(config) {
  clear(ui.lookbook);
  LOOKBOOK.forEach((id, index) => {
    const service = config.services.find((item) => item.id === id);
    const photo = SERVICE_PHOTOS[id];
    if (!service || !photo) return; // a look only appears if its service really exists
    const titleId = `look-${id}`;
    ui.lookbook.append(
      el('li', { class: `look look--${index + 1}` },
        el('article', { class: 'look__card', 'aria-labelledby': titleId },
          el('figure', { class: 'look__media' },
            el('img', { class: `look__photo ${photo.crop}`, src: photo.src, alt: photo.alt, width: 1000, height: 1400, loading: 'lazy' }),
          ),
          el('p', { class: 'look__number', 'aria-hidden': 'true', text: `0${index + 1}` }),
          el('h3', { class: 'look__title', id: titleId, text: service.name }),
          el('p', { class: 'look__meta numeric', text: `${formatDuration(service.durationMinutes)} · ${formatPrice(service.priceCents, config.business.currency)}` }),
          el('a', { class: 'look__link', href: bookUrl(id), text: photo.cta }),
        ),
      ),
    );
  });
  ui.lookbook.hidden = false;
  ui.lookbookStatus.hidden = true;
}

/** The full menu: all four services (Kids cut included), each a booking link. */
function renderMenu(config) {
  clear(ui.menu);
  for (const service of config.services) {
    ui.menu.append(
      el('li', { class: 'home-menu__item' },
        el('a', { class: 'home-menu__row', href: bookUrl(service.id) },
          el('span', { class: 'visually-hidden', text: 'Book ' }),
          el('span', { class: 'home-menu__name', text: service.name }),
          el('span', { class: 'home-menu__description', text: service.description }),
          el('span', { class: 'home-menu__duration numeric', text: formatDuration(service.durationMinutes) }),
          el('span', { class: 'home-menu__price numeric', text: formatPrice(service.priceCents, config.business.currency) }),
          el('span', { class: 'home-menu__go', 'aria-hidden': 'true', text: 'Book ›' }),
        ),
      ),
    );
  }
  ui.menu.hidden = false;
  ui.menuStatus.hidden = true;
}

async function init() {
  try {
    const config = await loadConfig();
    renderLookbook(config);
    renderMenu(config);
    ui.hoursToday.textContent = todayText(config.business);
    renderWeek(config.business);
  } catch {
    ui.lookbookStatus.textContent = 'Sorry, the lookbook couldn’t load. You can still open the booking page.';
    ui.menuStatus.textContent = 'Sorry, the service menu couldn’t load.';
  }
}

init();
