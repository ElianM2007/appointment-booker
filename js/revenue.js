/**
 * revenue.js: the owner's revenue numbers and the monthly bar chart.
 *
 * "Earned" means appointments the owner marked as served (booking.servedAt).
 * "Booked" means appointments not marked as served yet (money still expected).
 * The price is the one saved with each booking, so raising a price later doesn't rewrite the past.
 *
 * The chart is plain SVG built with svg() from dom.js: no chart library.
 * Every number is also in a real <table> for screen readers and for checking.
 */
'use strict';

import { el, svg, clear } from './dom.js';
import { toISODate, isActiveBooking, shopNow } from './slots.js';

export const MONTHS_SHOWN = 6; // 4 past months, this month, next month

/** "2026-11" for a Date. */
const monthKey = (date) => toISODate(date).slice(0, 7);

/** The month keys the chart shows, oldest first: e.g. ["2026-07", ..., "2026-12"]. */
export function chartMonths(now = shopNow()) {
  const months = [];
  for (let offset = -(MONTHS_SHOWN - 2); offset <= 1; offset += 1) {
    months.push(monthKey(new Date(now.getFullYear(), now.getMonth() + offset, 1)));
  }
  return months;
}

/**
 * Pure math: totals per month in cents.
 * @returns {{month:string, earned:number, booked:number, servedCount:number}[]}
 */
export function monthlyTotals(bookings, priceOf, months) {
  const rows = new Map(months.map((month) => [month, { month, earned: 0, booked: 0, servedCount: 0 }]));
  for (const booking of bookings) {
    const row = rows.get(booking.date.slice(0, 7));
    if (!row) continue; // outside the chart's months
    if (booking.servedAt) {
      row.earned += priceOf(booking);
      row.servedCount += 1;
    } else {
      row.booked += priceOf(booking);
    }
  }
  return [...rows.values()];
}

/** Pure math: the headline numbers next to the chart. */
export function revenueSummary(bookings, priceOf, now = shopNow()) {
  const served = bookings.filter((booking) => booking.servedAt);
  const earnedAll = served.reduce((sum, booking) => sum + priceOf(booking), 0);
  const thisMonth = monthKey(now);
  const earnedThisMonth = served
    .filter((booking) => booking.date.startsWith(thisMonth))
    .reduce((sum, booking) => sum + priceOf(booking), 0);
  // Expected money: bookings still active (not served, not over). This uses the SAME rule as
  // the "Upcoming" filter in the schedule, so this number always equals the total of that list.
  const upcomingCents = bookings
    .filter((booking) => isActiveBooking(booking, now))
    .reduce((sum, booking) => sum + priceOf(booking), 0);
  return {
    earnedThisMonth,
    earnedAll,
    upcomingCents,
    servedCount: served.length,
    averageCents: served.length ? Math.round(earnedAll / served.length) : 0,
  };
}

/* ---------- drawing ---------- */

const CHART = { minWidth: 280, fallbackWidth: 320, maxBarWidth: 56, height: 220, top: 24, bottom: 28, left: 8, right: 8 };

function monthLabel(month, style = 'short') {
  const [year, number] = month.split('-').map(Number);
  return new Date(year, number - 1, 1).toLocaleDateString(undefined, { month: style });
}

/**
 * Draw the bar chart into `container` (an empty element).
 * Each bar = earned (solid) with booked-but-not-served stacked on top (outlined),
 * so the two parts differ by shape, not only by color.
 */
export function drawChart(container, totals, money) {
  clear(container);
  // Draw at the container's real width so 1 SVG unit = 1 screen pixel. Otherwise a wide card
  // would scale the whole SVG up, and the month labels would grow to giant text.
  const width = Math.max(CHART.minWidth, Math.round(container.clientWidth || CHART.fallbackWidth));
  const plotHeight = CHART.height - CHART.top - CHART.bottom;
  const max = Math.max(...totals.map((row) => row.earned + row.booked), 0);
  const slot = (width - CHART.left - CHART.right) / totals.length;
  const barWidth = Math.min(slot * 0.56, CHART.maxBarWidth);
  const baseline = CHART.top + plotHeight;
  const scale = (cents) => (max === 0 ? 0 : (cents / max) * plotHeight);

  const chart = svg('svg', {
    class: 'chart',
    viewBox: `0 0 ${width} ${CHART.height}`,
    role: 'img',
    'aria-labelledby': 'chart-title chart-desc',
    focusable: 'false',
  },
  svg('title', { id: 'chart-title', text: 'Revenue per month' }),
  svg('desc', { id: 'chart-desc', text: describe(totals, money) }),
  svg('line', { class: 'chart__axis', x1: CHART.left, x2: width - CHART.right, y1: baseline, y2: baseline }),
  );

  totals.forEach((row, index) => {
    const x = CHART.left + slot * index + (slot - barWidth) / 2;
    const earnedHeight = scale(row.earned);
    const bookedHeight = scale(row.booked);
    const total = row.earned + row.booked;
    const group = svg('g', { class: 'chart__month' });

    if (earnedHeight > 0) {
      group.append(svg('rect', { class: 'chart__earned', x, y: baseline - earnedHeight, width: barWidth, height: earnedHeight }));
    }
    if (bookedHeight > 0) {
      // Inset by half the stroke so the outline sits inside its share of the bar.
      group.append(svg('rect', {
        class: 'chart__booked', x: x + 0.75, y: baseline - earnedHeight - bookedHeight + 0.75,
        width: barWidth - 1.5, height: Math.max(bookedHeight - 1.5, 0),
      }));
    }
    group.append(
      svg('text', { class: 'chart__value', x: x + barWidth / 2, y: baseline - earnedHeight - bookedHeight - 6, text: total > 0 ? money(total) : '' }),
      svg('text', { class: 'chart__label', x: x + barWidth / 2, y: CHART.height - 8, text: monthLabel(row.month) }),
    );
    chart.append(group);
  });

  if (max === 0) {
    chart.append(svg('text', { class: 'chart__empty', x: width / 2, y: CHART.top + plotHeight / 2, text: 'No revenue in these months yet' }));
  }
  container.append(chart);
}

/** One sentence that sums the chart up for screen readers. */
function describe(totals, money) {
  const best = totals.reduce((top, row) => (row.earned > top.earned ? row : top), totals[0]);
  if (!best || best.earned === 0) return 'No earned revenue in the months shown.';
  return `Best month: ${monthLabel(best.month, 'long')} with ${money(best.earned)} earned. Full numbers are in the table below.`;
}

/** The same numbers as a table (inside a <details> on the page). */
export function fillTable(tbody, totals, money) {
  clear(tbody);
  for (const row of totals) {
    tbody.append(el('tr', {},
      el('th', { scope: 'row', text: monthLabel(row.month, 'long') }),
      el('td', { class: 'numeric', text: money(row.earned) }),
      el('td', { class: 'numeric', text: money(row.booked) }),
      el('td', { class: 'numeric', text: String(row.servedCount) }),
    ));
  }
}
