import { describe, it, expect } from 'vitest';
import request from 'supertest';
import '../public/js/calculator.js';
import { createDatabase } from '../src/db/repo.js';
import { createApp } from '../src/server.js';

const { press, toCents } = globalThis.ghrubCalculator;
const type = (keys) => [...keys].reduce(press, '');

describe('shopping calculator', () => {
  it.each([
    ['2×24.99', 4998],
    ['24.99×2+15.50', 6548],
    ['100−2×24.99', 5002],
    ['0.746×89.99', 6713],
    ['10÷4', 250],
    ['1.005', 101],
    ['24.99×', 2499],
    ['10−20', -1000],
  ])('works out %s', (keys, cents) => {
    expect(toCents(type(keys))).toBe(cents);
  });

  it('has no answer for nothing, or for dividing by zero', () => {
    expect(toCents('')).toBeNull();
    expect(toCents(type('5÷0'))).toBeNull();
  });

  it('forgives mistyped keys', () => {
    expect(type('×5')).toBe('5');
    expect(type('5+×3')).toBe('5×3');
    expect(type('1.2.3')).toBe('1.23');
    expect(type('.5')).toBe('0.5');
    expect(type('007')).toBe('7');
    expect(type('25⌫')).toBe('2');
    expect(type('25C')).toBe('');
  });

  it('is on the trip page, with the totals it needs, and stays correct after a change', async () => {
    const db = await createDatabase(':memory:');
    const app = await createApp(db);
    const trip = await db.createTrip({ name: 'Shop', budget_cents: 50000 });
    const page = await request(app).get(`/trips/${trip.id}`);
    expect(page.text).toContain('id="sheet-calculator"');
    expect(page.text).toContain('data-subtotal-cents="0"');
    expect(page.text).toContain('data-budget-cents="50000"');

    const added = await request(app)
      .post(`/trips/${trip.id}/items`)
      .type('form')
      .send({ item_name: 'Milk', est: '24.99' });
    expect(added.text).toContain('data-subtotal-cents="2499"');
  });
});
