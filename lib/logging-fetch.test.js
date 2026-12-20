// @ts-check
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLoggingFetch } from './logging-fetch.js';

afterEach(() => {
   vi.restoreAllMocks();
});

/** @returns {import('vitest').MockInstance[]} */
function spyConsole() {
   return [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'error').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
      vi.spyOn(console, 'info').mockImplementation(() => {}),
   ];
}

/** @param {import('vitest').MockInstance[]} spies */
function loggedText(spies) {
   return spies.flatMap((spy) => spy.mock.calls).flat().map(String).join('\n');
}

describe('createLoggingFetch', () => {
   it('returns the response untouched and records nothing', async () => {
      const spies = spyConsole();
      const baseFetch = vi.fn().mockResolvedValue(
         new Response('{"id":"resp_1","text":"private reading"}', { status: 200 })
      );
      const loggingFetch = createLoggingFetch(baseFetch);

      const res = await loggingFetch('https://api.example.com/v1/responses', {
         method: 'POST',
         body: '{"prompt":"private question"}',
         headers: { Authorization: 'Bearer secret' },
      });

      expect(await res.json()).toEqual({
         id: 'resp_1',
         text: 'private reading',
      });
      expect(baseFetch).toHaveBeenCalledWith(
         'https://api.example.com/v1/responses',
         expect.objectContaining({ method: 'POST' })
      );
      expect(loggedText(spies)).toBe('');
   });

   it('rethrows a failed request and records nothing', async () => {
      const spies = spyConsole();
      const baseFetch = vi
         .fn()
         .mockRejectedValue(new Error('private question failed'));

      await expect(
         createLoggingFetch(baseFetch)('https://example.com/x', {
            method: 'POST',
            body: '{"prompt":"private question"}',
         })
      ).rejects.toThrow('private question failed');
      expect(loggedText(spies)).toBe('');
   });
});
