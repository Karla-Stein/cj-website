// Shared by the booking sheet and the manage page: formatting helpers, the day & time picker,
// and the "add to calendar" file. Times are always shown in CJ's time zone (sent by the API).
import { CURRENCY } from '../config.js';
import { getSlots } from './api.js';

const DAYS_PER_FETCH = 14;
const MAX_EMPTY_FETCHES = 4; // look up to ~8 weeks ahead for the first free day

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Where a session type happens (SessionType.place in the backend), in the visitor's words.
const PLACE_LABELS = { gym: 'At the gym', away: 'At your villa or hotel', online: 'Online' };
export const placeLabel = (st) => PLACE_LABELS[st.place] || '';

export const durationLabel = (st) => `${st.duration_minutes} min${st.price ? ` · ${CURRENCY}${Number(st.price).toFixed(0)}` : ''}`;

// A calendar date "YYYY-MM-DD" (already in CJ's zone): format in UTC so it never shifts.
export const dayParts = (isoDate) => {
  const d = new Date(`${isoDate}T12:00:00Z`);
  const f = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(d);
  return { weekday: f({ weekday: 'short' }), day: f({ day: 'numeric' }), month: f({ month: 'short' }), long: f({ weekday: 'long', day: 'numeric', month: 'long' }) };
};

export const timeIn = (tz, iso) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

export const longDateIn = (tz, iso) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));

const offsetIn = (tz, iso) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, timeZoneName: 'shortOffset' })
    .formatToParts(new Date(iso))
    .find((p) => p.type === 'timeZoneName')?.value || '';

// The session type's description from the admin (e.g. the gym's name and address).
export const descriptionLine = (st, cls) => (st.description ? `<p class="${cls}">${esc(st.description)}</p>` : '');

const icsText = (s) => String(s ?? '').replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');

export function icsHref({ start, end, title, location, description = '' }) {
  const z = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CJ//Booking//EN', 'BEGIN:VEVENT',
    `UID:${z(start)}-${Math.random().toString(36).slice(2)}@cj`, `DTSTAMP:${z(new Date().toISOString())}`,
    `DTSTART:${z(start)}`, `DTEND:${z(end)}`, `SUMMARY:${title}`, `LOCATION:${icsText(location)}`,
    ...(description ? [`DESCRIPTION:${icsText(description)}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
}

/**
 * Day strip + time grid for one session type.
 *   ignore:  a booking token whose own time shouldn't count as busy (when moving that booking)
 *   current: ISO start of that booking, shown as "current" and not pickable
 */
export class SlotPicker {
  constructor(typeSlug, { ignore = '', current = '' } = {}) {
    this.typeSlug = typeSlug;
    this.ignore = ignore;
    this.current = current;
    this.reset();
  }

  reset() {
    this.days = [];
    this.nextFrom = null;
    this.day = null;
    this.timezone = 'UTC';
  }

  get loaded() {
    return this.days.length > 0;
  }

  get anyFree() {
    return this.days.some((d) => this.freeSlots(d).length);
  }

  freeSlots(day) {
    return day.slots.filter((iso) => iso !== this.current);
  }

  timeOf(iso) {
    return timeIn(this.timezone, iso);
  }

  longDate(iso) {
    return longDateIn(this.timezone, iso);
  }

  async load({ untilFree = false } = {}) {
    for (let i = 0; i < (untilFree ? MAX_EMPTY_FETCHES : 1); i++) {
      const data = await getSlots(this.typeSlug, this.nextFrom, DAYS_PER_FETCH, this.ignore);
      this.timezone = data.timezone;
      this.days.push(...data.days);
      this.nextFrom = data.next_from;
      if (!untilFree || data.days.some((d) => this.freeSlots(d).length)) break;
    }
    const has = (date) => this.days.find((d) => d.date === date)?.slots.length;
    if (!this.day || !has(this.day)) {
      const currentDay = this.current?.slice(0, 10); // API times are in CJ's zone, so the date prefix is CJ's date
      this.day = has(currentDay) ? currentDay : this.days.find((d) => this.freeSlots(d).length)?.date ?? null;
    }
  }

  /** Render into `mount`. onPick(iso) is called with the chosen start; emptyHtml shows when nothing is free. */
  render(mount, { onPick, emptyHtml = '' }) {
    if (!this.anyFree) {
      mount.innerHTML = emptyHtml;
      return;
    }
    const day = this.days.find((d) => d.date === this.day);
    const sample = day?.slots[0];
    const otherZone = Intl.DateTimeFormat().resolvedOptions().timeZone !== this.timezone;
    mount.innerHTML = `
      <div class="days" role="group" aria-label="Day">
        ${this.days
          .map((d) => {
            const p = dayParts(d.date);
            const free = d.slots.length > 0;
            return `<button class="day" type="button" data-date="${d.date}" aria-pressed="${d.date === this.day}"
              ${free ? '' : 'disabled'} aria-label="${esc(p.long)}${free ? '' : ', fully booked'}">
              <span class="day__wd">${p.weekday}</span><span class="day__n">${p.day}</span><span class="day__m">${p.month}</span>
            </button>`;
          })
          .join('')}
        <button class="day day--more" type="button" data-more>Later<br />dates</button>
      </div>
      <h3 class="sheet__sub">${day ? esc(dayParts(day.date).long) : ''}</h3>
      <div class="times" role="group" aria-label="Start time">
        ${(day?.slots || [])
          .map((iso) =>
            iso === this.current
              ? `<button class="time time--current" type="button" disabled aria-label="${this.timeOf(iso)}, your current time">${this.timeOf(iso)}<small>Current</small></button>`
              : `<button class="time" type="button" data-start="${esc(iso)}">${this.timeOf(iso)}</button>`,
          )
          .join('')}
      </div>
      ${sample && otherZone ? `<p class="sheet__fine">Times are local to the session (${esc(offsetIn(this.timezone, sample))}).</p>` : ''}`;

    mount.querySelectorAll('.day[data-date]').forEach((b) =>
      b.addEventListener('click', () => {
        this.day = b.dataset.date;
        this.render(mount, { onPick, emptyHtml });
        mount.querySelector(`.day[data-date="${this.day}"]`)?.focus({ preventScroll: true });
      }),
    );
    mount.querySelector('[data-more]')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      const scroll = mount.querySelector('.days').scrollLeft;
      try {
        await this.load();
      } catch {
        e.currentTarget.disabled = false;
        return;
      }
      this.render(mount, { onPick, emptyHtml });
      const strip = mount.querySelector('.days');
      strip.scrollLeft = scroll;
      strip.scrollBy({ left: strip.clientWidth * 0.8, behavior: 'smooth' });
    });
    mount.querySelectorAll('.time[data-start]').forEach((b) => b.addEventListener('click', () => onPick(b.dataset.start)));
    mount.querySelector('.day[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
}
