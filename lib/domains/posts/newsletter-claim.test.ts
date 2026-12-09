import { expect, mock, test } from 'bun:test';

// The claim is `UPDATE ... WHERE newsletterSentAt IS NULL`, so once it's set the
// same statement matches no rows - model that with a one-shot fake.
let claimed = false;

const realDb = await import('@/lib/db');
mock.module('@/lib/db', () => ({
  ...realDb,
  getD1: async () => ({
    prepare: () => ({
      bind: () => ({
        run: async () => {
          if (claimed) return { meta: { changes: 0 } };
          claimed = true;
          return { meta: { changes: 1 } };
        },
      }),
    }),
  }),
}));

const { claimNewsletterSend } = await import('./service');

test('claimNewsletterSend succeeds once, then 409s the racing caller', async () => {
  claimed = false;
  expect(await claimNewsletterSend('a-post')).toBe(true);
  expect(await claimNewsletterSend('a-post')).toBe(false);
});
