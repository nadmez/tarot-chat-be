// @ts-check

const MINUTE_MS = 60_000;
const MINUTE_LIMIT = 3;
const DAY_LIMIT = 10;

/**
 * @typedef {object} ClientLimit
 * @property {string} day
 * @property {number} dayCount
 * @property {number[]} recent
 */

/** @type {Map<string, ClientLimit>} */
const clients = new Map();

/** @param {Date} now */
function istanbulDay(now) {
   return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Istanbul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
   }).format(now);
}

export function resetChatLimits() {
   clients.clear();
}

/**
 * Counts one valid chat request for a connection address.
 * Returns false when that address has already used its minute or daily allowance.
 *
 * @param {string} clientKey
 * @param {number} [now]
 */
export function takeChatAllowance(clientKey, now = Date.now()) {
   const day = istanbulDay(new Date(now));
   let state = clients.get(clientKey);
   if (!state || state.day !== day) {
      state = { day, dayCount: 0, recent: [] };
      clients.set(clientKey, state);
   }

   state.recent = state.recent.filter((time) => now - time < MINUTE_MS);
   if (state.recent.length >= MINUTE_LIMIT || state.dayCount >= DAY_LIMIT) {
      return false;
   }

   state.recent.push(now);
   state.dayCount += 1;
   return true;
}
