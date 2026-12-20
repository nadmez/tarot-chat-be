// @ts-check
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@lib/openai', () => ({
   getOpenAI: () => ({ responses: { create } }),
}));

import { createApp } from '../../app.js';
import { resetChatLimits } from './rate-limit.js';
import {
   reserveChatBudget,
   resetChatBudget,
   settleChatBudget,
} from './budget.js';

const app = createApp();

const READING = {
   opening: 'Welcome, dear friend.',
   card_readings: ['First card text.', 'Second card text.', 'Third card text.'],
   closing: 'Trust your path.',
};

/** @param {string} [id] */
const openaiReply = (id = 'resp_1') => ({
   id,
   output_text: JSON.stringify(READING),
});

/**
 * @param {string | object} body
 * @param {string} [lang]
 */
const postChat = (body, lang = 'en') =>
   request(app).post('/api/chat').set('Accept-Language', lang).send(body);

afterEach(() => {
   resetChatLimits();
   resetChatBudget();
   vi.useRealTimers();
});

describe('POST /api/chat global budget', () => {
   const valid = () => ({ prompt: 'Hi', conversationId: randomUUID() });
   const reserveCost =
      8000 * (0.1 / 1_000_000) + 4000 * (0.5 / 1_000_000);

   it('returns 503 without calling OpenAI when the daily budget is exhausted', async () => {
      const now = Date.now();
      for (let i = 0; i < 100; i += 1) {
         const reservation = reserveChatBudget(now);
         settleChatBudget(reservation, {
            input_tokens: 0,
            output_tokens: 0,
            input_tokens_details: { cached_tokens: 0 },
         });
      }

      const blocked = await postChat(valid(), 'tr');
      expect(blocked.status).toBe(503);
      expect(blocked.body).toEqual({
         error: 'Sohbet şu anda kullanılamıyor. Lütfen daha sonra tekrar deneyin.',
      });
      expect(create).not.toHaveBeenCalled();
   });

   it('does not consume the personal allowance when the global budget blocks a request', async () => {
      create.mockResolvedValue(openaiReply());
      const reservation = reserveChatBudget();
      settleChatBudget(reservation, {
         input_tokens: 12_000_000,
         output_tokens: 0,
         input_tokens_details: { cached_tokens: 0 },
      });

      const blocked = await postChat(valid());
      expect(blocked.status).toBe(503);
      expect(blocked.body).toEqual({
         error: 'Chat is unavailable right now. Please try again later.',
      });

      resetChatBudget();
      for (let i = 0; i < 3; i += 1) {
         const res = await postChat(valid());
         expect(res.status).toBe(200);
      }
      expect(create).toHaveBeenCalledTimes(3);
   });

   it('returns 503 when estimated monthly spend has reached $1', async () => {
      const reservation = reserveChatBudget();
      settleChatBudget(reservation, {
         input_tokens: 12_000_000,
         output_tokens: 0,
         input_tokens_details: { cached_tokens: 0 },
      });

      const blocked = await postChat(valid());
      expect(blocked.status).toBe(503);
      expect(create).not.toHaveBeenCalled();
      expect(reserveCost).toBeGreaterThan(0);
   });
});

describe('POST /api/chat rate limits', () => {
   const valid = () => ({ prompt: 'Hi', conversationId: randomUUID() });

   it('rejects the fourth valid message in a minute without calling OpenAI', async () => {
      create.mockResolvedValue(openaiReply());

      for (let i = 0; i < 3; i += 1) {
         const res = await postChat(valid());
         expect(res.status).toBe(200);
      }

      const blocked = await postChat(valid(), 'tr');
      expect(blocked.status).toBe(429);
      expect(blocked.body).toEqual({
         error: 'Çok fazla istek gönderildi. Lütfen daha sonra tekrar deneyin.',
      });
      expect(create).toHaveBeenCalledTimes(3);
   });

   it('does not count an invalid request against the allowance', async () => {
      create.mockResolvedValue(openaiReply());

      for (let i = 0; i < 4; i += 1) {
         const invalid = await postChat({ prompt: '', conversationId: randomUUID() });
         expect(invalid.status).toBe(400);
      }

      const res = await postChat(valid());
      expect(res.status).toBe(200);
      expect(create).toHaveBeenCalledTimes(1);
   });

   it('counts a valid request even when OpenAI fails', async () => {
      create.mockRejectedValue(new Error('boom'));

      for (let i = 0; i < 3; i += 1) {
         const failed = await postChat(valid());
         expect(failed.status).toBe(500);
      }

      const blocked = await postChat(valid());
      expect(blocked.status).toBe(429);
      expect(blocked.body).toEqual({
         error: 'Too many requests. Please try again later.',
      });
      expect(create).toHaveBeenCalledTimes(3);
   });

   it('ignores a forged forwarded address and uses the connection address', async () => {
      create.mockResolvedValue(openaiReply());

      for (let i = 0; i < 3; i += 1) {
         const res = await postChat(valid());
         expect(res.status).toBe(200);
      }

      const blocked = await request(app)
         .post('/api/chat')
         .set('Accept-Language', 'en')
         .set('X-Forwarded-For', '198.51.100.20')
         .send(valid());
      expect(blocked.status).toBe(429);
      expect(create).toHaveBeenCalledTimes(3);
   });
});

describe('POST /api/chat', () => {
   it('returns the reply, response id and 3 cards', async () => {
      create.mockResolvedValue(openaiReply());

      const res = await postChat({
         prompt: '  Will I travel?  ',
         conversationId: randomUUID(),
      });

      expect(res.status).toBe(200);
      const [c1, c2, c3] = res.body.cards;
      expect(res.body.message).toBe(
         [
            'Welcome, dear friend.',
            `**1. ${c1.name}**\nFirst card text.`,
            `**2. ${c2.name}**\nSecond card text.`,
            `**3. ${c3.name}**\nThird card text.`,
            'Trust your path.',
         ].join('\n\n')
      );
      expect(res.body.id).toBe('resp_1');
      expect(res.body.cards).toHaveLength(3);
      expect(create).toHaveBeenCalledWith(
         expect.objectContaining({
            model: 'gpt-6-luna',
            input: 'Will I travel?',
            temperature: 0.5,
            previous_response_id: undefined,
            max_output_tokens: 4000,
            reasoning: { effort: 'none' },
         })
      );
   });

   it("puts the drawn cards and today's date in the instructions", async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const today = new Date(2026, 9, 3, 12, 0, 0);
      vi.setSystemTime(today);
      create.mockResolvedValue(openaiReply());

      const res = await postChat({
         prompt: 'Hello',
         conversationId: randomUUID(),
      });

      const { instructions } = create.mock.calls[0][0];
      expect(instructions).toContain(today.toDateString());
      expect(instructions).not.toContain('{{');
      for (const card of res.body.cards) {
         expect(instructions).toContain(card.name);
      }
   });

   it('lists the drawn cards as numbered slots in the instructions', async () => {
      create.mockResolvedValue(openaiReply());

      const res = await postChat({ prompt: 'Hi', conversationId: randomUUID() });

      const { instructions } = create.mock.calls[0][0];
      res.body.cards.forEach((/** @type {{ name: string }} */ card, /** @type {number} */ i) => {
         expect(instructions).toContain(`Card ${i + 1}: ${card.name}`);
      });
   });

   it('asks for a strict JSON reading with one array item per drawn card', async () => {
      create.mockResolvedValue(openaiReply());

      const res = await postChat({ prompt: 'Hi', conversationId: randomUUID() });

      const { text } = create.mock.calls[0][0];
      const count = res.body.cards.length;
      expect(text.format).toMatchObject({
         type: 'json_schema',
         strict: true,
         schema: {
            type: 'object',
            properties: {
               card_readings: {
                  type: 'array',
                  items: { type: 'string' },
                  minItems: count,
                  maxItems: count,
               },
            },
            required: ['opening', 'card_readings', 'closing'],
            additionalProperties: false,
         },
      });
   });

   it('takes card names only from the drawn cards, never from the model', async () => {
      create.mockResolvedValue({
         id: 'resp_1',
         output_text: JSON.stringify({
            ...READING,
            card_readings: ['Text.', 'Text.', 'Text.'],
         }),
      });

      const res = await postChat({ prompt: 'Hi', conversationId: randomUUID() });

      const headings = res.body.message.match(/\*\*\d\. (.+?)\*\*/g);
      expect(headings).toEqual(
         res.body.cards.map(
            (/** @type {{ name: string }} */ card, /** @type {number} */ i) =>
               `**${i + 1}. ${card.name}**`
         )
      );
   });

   it('answers 500 when the model output is not a valid reading', async () => {
      create.mockResolvedValue({ id: 'resp_1', output_text: 'not json' });

      const res = await postChat({ prompt: 'Hi', conversationId: randomUUID() });

      expect(res.status).toBe(500);
   });

   it('answers 500 when the model stops at the output token cap', async () => {
      create.mockResolvedValue({
         ...openaiReply('resp_cut'),
         status: 'incomplete',
         incomplete_details: { reason: 'max_output_tokens' },
      });

      const res = await postChat(
         { prompt: 'Hi', conversationId: randomUUID() },
         'tr'
      );

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Yanıt oluşturulamadı' });
   });

   it('does not continue a conversation from an incomplete reading', async () => {
      const conversationId = randomUUID();
      create
         .mockResolvedValueOnce({
            ...openaiReply('resp_cut'),
            status: 'incomplete',
            incomplete_details: { reason: 'max_output_tokens' },
         })
         .mockResolvedValueOnce(openaiReply('resp_after'));

      const failed = await postChat({ prompt: 'One', conversationId });
      expect(failed.status).toBe(500);
      await postChat({ prompt: 'Two', conversationId });

      expect(create.mock.calls[1][0].previous_response_id).toBeUndefined();
   });

   it('answers 500 when the model returns a different number of readings than cards', async () => {
      create.mockResolvedValue({
         id: 'resp_1',
         output_text: JSON.stringify({ ...READING, card_readings: ['Only one.'] }),
      });

      const res = await postChat({ prompt: 'Hi', conversationId: randomUUID() });

      expect(res.status).toBe(500);
   });

   it('chains follow-ups of the same conversation via previous_response_id', async () => {
      const conversationId = randomUUID();
      create
         .mockResolvedValueOnce(openaiReply('resp_a'))
         .mockResolvedValueOnce(openaiReply('resp_b'));

      await postChat({ prompt: 'First', conversationId });
      await postChat({ prompt: 'Second', conversationId });

      expect(create.mock.calls[0][0].previous_response_id).toBeUndefined();
      expect(create.mock.calls[1][0].previous_response_id).toBe('resp_a');
   });

   it('keeps conversations separate', async () => {
      create.mockResolvedValue(openaiReply('resp_x'));

      await postChat({ prompt: 'One', conversationId: randomUUID() });
      await postChat({ prompt: 'Two', conversationId: randomUUID() });

      expect(create.mock.calls[1][0].previous_response_id).toBeUndefined();
   });

   it('answers 500 in the request language when OpenAI fails', async () => {
      create.mockRejectedValue(new Error('boom'));

      const en = await postChat({ prompt: 'Hi', conversationId: randomUUID() });
      expect(en.status).toBe(500);
      expect(en.body).toEqual({ error: 'Failed to generate a response' });

      const tr = await postChat(
         { prompt: 'Hi', conversationId: randomUUID() },
         'tr'
      );
      expect(tr.status).toBe(500);
      expect(tr.body).toEqual({ error: 'Yanıt oluşturulamadı' });
   });

   it('does not poison the conversation chain after a failed call', async () => {
      const conversationId = randomUUID();
      create
         .mockResolvedValueOnce(openaiReply('resp_ok'))
         .mockRejectedValueOnce(new Error('boom'))
         .mockResolvedValueOnce(openaiReply('resp_after'));

      await postChat({ prompt: 'One', conversationId });
      const failed = await postChat({ prompt: 'Two', conversationId });
      expect(failed.status).toBe(500);
      await postChat({ prompt: 'Three', conversationId });

      // the failed call still chained from resp_ok, and the next one too
      expect(create.mock.calls[2][0].previous_response_id).toBe('resp_ok');
   });
});

describe('POST /api/chat validation', () => {
   const valid = () => ({ prompt: 'Hi', conversationId: randomUUID() });

   it.each([
      ['an empty prompt', { prompt: '' }],
      ['a whitespace-only prompt', { prompt: '   ' }],
   ])('rejects %s with the English message', async (_label, override) => {
      const res = await postChat({ ...valid(), ...override });
      expect(res.status).toBe(400);
      expect(res.body.properties.prompt.errors).toContain(
         'Prompt cannot be empty'
      );
      expect(create).not.toHaveBeenCalled();
   });

   it('rejects a prompt longer than 1000 characters (Turkish message)', async () => {
      const res = await postChat(
         { ...valid(), prompt: 'a'.repeat(1001) },
         'tr'
      );
      expect(res.status).toBe(400);
      expect(res.body.properties.prompt.errors).toContain(
         'İstem çok uzun (maksimum 1000 karakter)'
      );
   });

   it('accepts a prompt of exactly 1000 characters', async () => {
      create.mockResolvedValue(openaiReply());
      const res = await postChat({ ...valid(), prompt: 'a'.repeat(1000) });
      expect(res.status).toBe(200);
   });

   it('translates messages into real text, never raw keys', async () => {
      const res = await postChat({ ...valid(), prompt: '' });
      const messages = JSON.stringify(res.body);
      expect(messages).not.toContain('server.errors');
   });

   it.each([
      ['a missing prompt', { conversationId: randomUUID() }],
      ['a missing conversationId', { prompt: 'Hi' }],
      ['a non-UUID conversationId', { prompt: 'Hi', conversationId: 'nope' }],
      ['a numeric prompt', { prompt: 42, conversationId: randomUUID() }],
   ])('rejects %s', async (_label, body) => {
      const res = await postChat(body);
      expect(res.status).toBe(400);
      expect(create).not.toHaveBeenCalled();
   });

   it('rejects a request without a body', async () => {
      const res = await request(app).post('/api/chat');
      expect(res.status).toBe(400);
   });

   it('rejects malformed JSON with 400 and keeps serving', async () => {
      const res = await request(app)
         .post('/api/chat')
         .set('Content-Type', 'application/json')
         .send('{bad');
      expect(res.status).toBe(400);

      const next = await request(app).get('/api/hello');
      expect(next.status).toBe(200);
   });
});

describe('language handling under concurrency', () => {
   it('keeps each request in its own language while another request is in flight', async () => {
      /** @type {(reason: Error) => void} */
      let failSlowRequest = () => {};
      create.mockImplementationOnce(
         () =>
            new Promise((_resolve, reject) => {
               failSlowRequest = reject;
            })
      );

      // English request waits on OpenAI...
      const slow = postChat(
         { prompt: 'Hi', conversationId: randomUUID() },
         'en'
      ).then((res) => res);
      await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1));

      // ...while a Turkish request is handled completely
      const other = await request(app)
         .get('/api/hello')
         .set('Accept-Language', 'tr');
      expect(other.body.message).toBe('Sunucudan Yeniden Merhaba');

      failSlowRequest(new Error('boom'));
      const res = await slow;
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Failed to generate a response' });
   });
});
