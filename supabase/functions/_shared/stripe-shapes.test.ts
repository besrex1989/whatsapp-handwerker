// Tests für stripe-shapes.ts. Ausführen mit:
//   node --test supabase/functions/_shared/stripe-shapes.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceFirstPriceId, invoiceSubscriptionId, subscriptionPeriodEnd } from "./stripe-shapes.ts";

test("Abo-Periodenende: alte und neue Form", () => {
  assert.equal(subscriptionPeriodEnd({ current_period_end: 1800000000 }), 1800000000);
  assert.equal(subscriptionPeriodEnd({ items: { data: [{ current_period_end: 1800000000 }] } }), 1800000000);
  // mehrere Positionen: spätestes Ende
  assert.equal(subscriptionPeriodEnd({ items: { data: [{ current_period_end: 10 }, { current_period_end: 30 }, {}] } }), 30);
  // alte Form hat Vorrang
  assert.equal(subscriptionPeriodEnd({ current_period_end: 5, items: { data: [{ current_period_end: 9 }] } }), 5);
  assert.equal(subscriptionPeriodEnd({ items: { data: [] } }), null);
  assert.equal(subscriptionPeriodEnd({}), null);
  assert.equal(subscriptionPeriodEnd(null), null);
});

test("Abo einer Rechnung: alte und neue Form", () => {
  assert.equal(invoiceSubscriptionId({ subscription: "sub_alt" }), "sub_alt");
  assert.equal(invoiceSubscriptionId({ subscription: { id: "sub_obj" } }), "sub_obj");
  assert.equal(invoiceSubscriptionId({ parent: { type: "subscription_details", subscription_details: { subscription: "sub_neu" } } }), "sub_neu");
  assert.equal(invoiceSubscriptionId({ parent: { subscription_details: { subscription: { id: "sub_neu_obj" } } } }), "sub_neu_obj");
  assert.equal(invoiceSubscriptionId({ subscription: null, parent: null }), null);
  assert.equal(invoiceSubscriptionId({}), null);
});

test("Preis der ersten Rechnungszeile: alte und neue Form", () => {
  assert.equal(invoiceFirstPriceId({ lines: { data: [{ price: { id: "price_alt" } }] } }), "price_alt");
  assert.equal(invoiceFirstPriceId({ lines: { data: [{ pricing: { type: "price_details", price_details: { price: "price_neu", product: "prod_x" } } }] } }), "price_neu");
  assert.equal(invoiceFirstPriceId({ lines: { data: [] } }), null);
  assert.equal(invoiceFirstPriceId({ lines: { data: [{}] } }), null);
  assert.equal(invoiceFirstPriceId({}), null);
});
