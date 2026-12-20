// @ts-check
import { afterEach, describe, expect, it } from 'vitest';
import {
   estimatedSpend,
   releaseChatBudget,
   reserveChatBudget,
   resetChatBudget,
   settleChatBudget,
} from './budget.js';

const RESERVE_COST = 8000 * (0.1 / 1_000_000) + 4000 * (0.5 / 1_000_000);

afterEach(() => {
   resetChatBudget();
});

describe('chat budget', () => {
   it('allows 100 reservations in a Türkiye day and rejects the next', () => {
      const start = Date.parse('2026-12-20T10:00:00.000Z');
      for (let i = 0; i < 100; i += 1) {
         expect(reserveChatBudget(start + i)).toBe(RESERVE_COST);
         settleChatBudget(RESERVE_COST, {
            input_tokens: 0,
            output_tokens: 0,
            input_tokens_details: { cached_tokens: 0 },
         });
      }
      expect(reserveChatBudget(start + 100)).toBeNull();
   });

   it('starts a new daily allowance at midnight in Türkiye', () => {
      const beforeMidnight = Date.parse('2026-12-20T20:59:00.000Z');
      const afterMidnight = Date.parse('2026-12-20T21:00:00.000Z');
      for (let i = 0; i < 100; i += 1) {
         reserveChatBudget(beforeMidnight);
         settleChatBudget(RESERVE_COST, {
            input_tokens: 0,
            output_tokens: 0,
            input_tokens_details: { cached_tokens: 0 },
         });
      }
      expect(reserveChatBudget(beforeMidnight)).toBeNull();
      expect(reserveChatBudget(afterMidnight)).toBe(RESERVE_COST);
   });

   it('rejects a reservation that would push estimated spend over $1', () => {
      const now = Date.parse('2026-12-20T10:00:00.000Z');
      const reservation = reserveChatBudget(now);
      settleChatBudget(reservation, {
         input_tokens: 12_000_000,
         output_tokens: 0,
         input_tokens_details: { cached_tokens: 0 },
      });
      expect(estimatedSpend()).toBeGreaterThan(1 - RESERVE_COST);
      expect(reserveChatBudget(now)).toBeNull();
   });

   it('lets only one overlapping reservation use the last remaining budget', () => {
      const now = Date.parse('2026-12-20T10:00:00.000Z');
      const filled = reserveChatBudget(now);
      settleChatBudget(filled, {
         input_tokens: Math.floor((1 - RESERVE_COST) / (0.1 / 1_000_000)),
         output_tokens: 0,
         input_tokens_details: { cached_tokens: 0 },
      });
      const first = reserveChatBudget(now);
      const second = reserveChatBudget(now);
      expect(first).toBe(RESERVE_COST);
      expect(second).toBeNull();
   });

   it('replaces a reservation with the reported token cost', () => {
      const reservation = reserveChatBudget(Date.parse('2026-12-20T10:00:00.000Z'));
      expect(reservation).toBe(RESERVE_COST);
      settleChatBudget(reservation, {
         input_tokens: 1000,
         output_tokens: 100,
         input_tokens_details: { cached_tokens: 200, cache_write_tokens: 100 },
      });
      const expected =
         700 * (0.1 / 1_000_000) +
         200 * (0.01 / 1_000_000) +
         100 * (0.125 / 1_000_000) +
         100 * (0.5 / 1_000_000);
      expect(estimatedSpend()).toBeCloseTo(expected);
   });

   it('keeps the reservation when usage is missing', () => {
      const reservation = reserveChatBudget(Date.parse('2026-12-20T10:00:00.000Z'));
      settleChatBudget(reservation, undefined);
      expect(estimatedSpend()).toBeCloseTo(RESERVE_COST);
   });

   it('releases a reservation without counting spend or a daily request', () => {
      const now = Date.parse('2026-12-20T10:00:00.000Z');
      const reservation = reserveChatBudget(now);
      releaseChatBudget(reservation);
      expect(estimatedSpend()).toBe(0);
      for (let i = 0; i < 100; i += 1) {
         expect(reserveChatBudget(now)).toBe(RESERVE_COST);
         releaseChatBudget(RESERVE_COST);
      }
   });
});
