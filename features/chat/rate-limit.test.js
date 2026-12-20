// @ts-check
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
   resetChatLimits,
   takeChatAllowance,
} from './rate-limit.js';

afterEach(() => {
   resetChatLimits();
   vi.useRealTimers();
});

/** @param {number} count @param {string} [client] @param {number} [start] */
function takeMany(count, client = '203.0.113.10', start = Date.now()) {
   return Array.from({ length: count }, (_, i) =>
      takeChatAllowance(client, start + i)
   );
}

describe('takeChatAllowance', () => {
   it('allows three messages in a minute and rejects the fourth', () => {
      const start = Date.parse('2026-12-20T10:00:00.000Z');
      expect(takeMany(3, '203.0.113.10', start)).toEqual([true, true, true]);
      expect(takeChatAllowance('203.0.113.10', start + 3)).toBe(false);
   });

   it('allows another message after the rolling minute expires', () => {
      const start = Date.parse('2026-12-20T10:00:00.000Z');
      expect(takeMany(3, '203.0.113.10', start)).toEqual([true, true, true]);
      expect(takeChatAllowance('203.0.113.10', start + 60_000)).toBe(true);
   });

   it('keeps separate allowances for different connection addresses', () => {
      const start = Date.parse('2026-12-20T10:00:00.000Z');
      expect(takeMany(3, '203.0.113.10', start)).toEqual([true, true, true]);
      expect(takeChatAllowance('203.0.113.11', start + 3)).toBe(true);
   });

   it('rejects the eleventh message on the same Türkiye day', () => {
      const start = Date.parse('2026-12-20T10:00:00.000Z');
      const allowed = Array.from({ length: 10 }, (_, i) =>
         takeChatAllowance('203.0.113.10', start + i * 61_000)
      );
      expect(allowed).toEqual(Array(10).fill(true));
      expect(
         takeChatAllowance('203.0.113.10', start + 10 * 61_000)
      ).toBe(false);
   });

   it('starts a new daily allowance at midnight in Türkiye', () => {
      const start = Date.parse('2026-12-20T20:00:00.000Z');
      const beforeMidnight = Date.parse('2026-12-20T20:59:00.000Z');
      const afterMidnight = Date.parse('2026-12-20T21:00:00.000Z');
      const allowed = Array.from({ length: 10 }, (_, i) =>
         takeChatAllowance('203.0.113.10', start + i * 61_000)
      );
      expect(allowed.every(Boolean)).toBe(true);
      expect(takeChatAllowance('203.0.113.10', beforeMidnight)).toBe(false);
      expect(takeChatAllowance('203.0.113.10', afterMidnight)).toBe(true);
   });
});
