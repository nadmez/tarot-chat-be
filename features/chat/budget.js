// @ts-check

const DAILY_LIMIT = 100;
const MONTHLY_BUDGET = 1;
const RESERVE_INPUT_TOKENS = 8000;
const RESERVE_OUTPUT_TOKENS = 4000;
const INPUT_PRICE = 0.1 / 1_000_000;
const CACHED_INPUT_PRICE = 0.01 / 1_000_000;
const CACHE_WRITE_PRICE = 0.125 / 1_000_000;
const OUTPUT_PRICE = 0.5 / 1_000_000;
const RESERVE_COST =
   RESERVE_INPUT_TOKENS * INPUT_PRICE + RESERVE_OUTPUT_TOKENS * OUTPUT_PRICE;

let day = '';
let dayCount = 0;
let month = '';
let spent = 0;
let reserved = 0;

/** @param {Date} now */
function istanbulDay(now) {
   return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Istanbul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
   }).format(now);
}

/** @param {number} now */
function rollWindows(now) {
   const currentDay = istanbulDay(new Date(now));
   const currentMonth = currentDay.slice(0, 7);
   if (currentDay !== day) {
      day = currentDay;
      dayCount = 0;
   }
   if (currentMonth !== month) {
      month = currentMonth;
      spent = 0;
   }
}

/**
 * @typedef {object} TokenUsage
 * @property {number} input_tokens
 * @property {number} output_tokens
 * @property {{ cached_tokens?: number, cache_write_tokens?: number }} [input_tokens_details]
 */

/** @param {TokenUsage} usage */
function costFromUsage(usage) {
   const cached = usage.input_tokens_details?.cached_tokens ?? 0;
   const cacheWrite = usage.input_tokens_details?.cache_write_tokens ?? 0;
   const uncached = Math.max(usage.input_tokens - cached - cacheWrite, 0);
   return (
      uncached * INPUT_PRICE +
      cached * CACHED_INPUT_PRICE +
      cacheWrite * CACHE_WRITE_PRICE +
      usage.output_tokens * OUTPUT_PRICE
   );
}

export function resetChatBudget() {
   day = '';
   dayCount = 0;
   month = '';
   spent = 0;
   reserved = 0;
}

export function estimatedSpend() {
   return spent;
}

/**
 * Reserves one daily request and a worst-case cost.
 * Returns null when the daily cap or monthly budget cannot accept another call.
 *
 * @param {number} [now]
 * @returns {number | null}
 */
export function reserveChatBudget(now = Date.now()) {
   rollWindows(now);
   if (dayCount >= DAILY_LIMIT) return null;
   if (spent + reserved + RESERVE_COST > MONTHLY_BUDGET) return null;
   dayCount += 1;
   reserved += RESERVE_COST;
   return RESERVE_COST;
}

/**
 * Drops a reservation when the paid call will not start.
 *
 * @param {number | null} reservation
 */
export function releaseChatBudget(reservation) {
   if (reservation == null) return;
   reserved = Math.max(reserved - reservation, 0);
   dayCount = Math.max(dayCount - 1, 0);
}

/**
 * Replaces a reservation with reported usage, or keeps the reservation when
 * usage is missing.
 *
 * @param {number | null} reservation
 * @param {TokenUsage | undefined} usage
 */
export function settleChatBudget(reservation, usage) {
   if (reservation == null) return;
   reserved = Math.max(reserved - reservation, 0);
   spent += usage ? costFromUsage(usage) : reservation;
}
