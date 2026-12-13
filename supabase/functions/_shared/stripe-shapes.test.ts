// Tests für stripe-shapes.ts. Ausführen mit:
//   node --test supabase/functions/_shared/stripe-shapes.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  invoiceFirstPriceId,
  invoiceSubscriptionId,
  normalizeEvent,
  relatedKind,
  subscriptionPeriodEnd,
} from "./stripe-shapes.ts";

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

test("Ereignis: Snapshot-Form", () => {
  const e = normalizeEvent({ id: "evt_1", object: "event", type: "invoice.paid", data: { object: { id: "in_1", object: "invoice" } } });
  assert.equal(e.type, "invoice.paid");
  assert.equal(e.object.id, "in_1");
  assert.equal(e.related, null);
});

test("Ereignis: Thin-Form mit v1.-Präfix und Verweis", () => {
  const e = normalizeEvent({
    id: "evt_2", object: "v2.core.event", type: "v1.checkout.session.completed",
    related_object: { id: "cs_live_abc", type: "checkout.session", url: "/v1/checkout/sessions/cs_live_abc" },
  });
  assert.equal(e.type, "checkout.session.completed");
  assert.equal(e.object, null);
  assert.deepEqual(e.related, { id: "cs_live_abc", type: "checkout.session" });

  assert.equal(normalizeEvent({ type: "v1.customer.subscription.deleted", related_object: { id: "sub_1", type: "subscription" } }).type, "customer.subscription.deleted");
  // weder Objekt noch Verweis
  assert.deepEqual(normalizeEvent({ type: "v1.invoice.paid" }), { type: "invoice.paid", object: null, related: null });
  assert.deepEqual(normalizeEvent(null), { type: "", object: null, related: null });
});

test("Verweis: Art des Objekts", () => {
  assert.equal(relatedKind({ id: "cs_live_1", type: "checkout.session" }), "checkout_session");
  assert.equal(relatedKind({ id: "sub_1", type: "subscription" }), "subscription");
  assert.equal(relatedKind({ id: "in_1", type: "invoice" }), "invoice");
  // ID-Präfix genügt, Typ unbekannt
  assert.equal(relatedKind({ id: "in_1", type: "" }), "invoice");
  // unbekanntes Präfix, Typ hilft
  assert.equal(relatedKind({ id: "x_1", type: "checkout.session" }), "checkout_session");
  assert.equal(relatedKind({ id: "cus_1", type: "customer" }), null);
});
