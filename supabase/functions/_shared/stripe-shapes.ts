// stripe-shapes — liest Felder aus Stripe-Objekten unabhängig von der
// API-Version.
//
// Hintergrund: Die Form der Webhook-Ereignisse hängt von der API-Version
// des Webhook-Endpunkts in Stripe ab, nicht von der Version, die wir im
// SDK angeben. Ein neu angelegtes Stripe-Konto (oder ein neu angelegter
// Endpunkt) liefert die aktuelle Version. Seit 2025-03-31.basil sind drei
// Felder umgezogen, die der stripe-webhook braucht:
//
//   subscription.current_period_end   → subscription.items.data[].current_period_end
//   invoice.subscription              → invoice.parent.subscription_details.subscription
//   invoice.lines.data[].price.id     → invoice.lines.data[].pricing.price_details.price
//
// Ohne diese Helfer bliebe «Nächste Abrechnung» leer und bezahlte
// Rechnungen würden keinem Tenant zugeordnet. Rein (keine Imports), damit
// die Datei im Node-Test läuft.

function idOf(value: unknown): string | null {
  if (typeof value === "string" && value) return value;
  if (value && typeof value === "object" && typeof (value as any).id === "string") return (value as any).id;
  return null;
}

// Ende der laufenden Abrechnungsperiode als Unix-Sekunden, oder null.
export function subscriptionPeriodEnd(sub: any): number | null {
  if (typeof sub?.current_period_end === "number") return sub.current_period_end;
  const items = Array.isArray(sub?.items?.data) ? sub.items.data : [];
  let latest: number | null = null;
  for (const item of items) {
    const end = item?.current_period_end;
    if (typeof end === "number" && (latest === null || end > latest)) latest = end;
  }
  return latest;
}

// ID des Abos, zu dem eine Rechnung gehört, oder null (Einzelrechnung).
export function invoiceSubscriptionId(invoice: any): string | null {
  return idOf(invoice?.subscription) ||
    idOf(invoice?.parent?.subscription_details?.subscription) ||
    null;
}

// Preis-ID der ersten Rechnungszeile, oder null.
export function invoiceFirstPriceId(invoice: any): string | null {
  const line = Array.isArray(invoice?.lines?.data) ? invoice.lines.data[0] : null;
  if (!line) return null;
  return idOf(line.price) || idOf(line.pricing?.price_details?.price) || null;
}

// ---------- Ereignis-Formen ----------
//
// Ein Webhook-Ziel in Stripe liefert je nach Einstellung
//   - «Snapshot»-Ereignisse: type "invoice.paid", das Objekt steckt in
//     data.object (klassische Form), oder
//   - «Thin»-Ereignisse: type "v1.invoice.paid", KEIN data.object, nur ein
//     Verweis in related_object { id, type, url }. Das Objekt muss über
//     die API nachgeladen werden.
// Im neuen Stripe-Konto kam die Thin-Form an; der Webhook erkannte den Typ
// nicht und tat nichts (Zahlung durch, Plan blieb «Trial»).

export interface NormalizedEvent {
  // Typ ohne Präfix, z. B. "invoice.paid".
  type: string;
  // Objekt, falls im Ereignis enthalten (Snapshot), sonst null.
  object: any | null;
  // Verweis aufs Objekt (Thin), sonst null.
  related: { id: string; type: string } | null;
}

export function normalizeEvent(event: any): NormalizedEvent {
  const rawType = String(event?.type || "");
  const type = rawType.indexOf("v1.") === 0 ? rawType.slice(3) : rawType;
  const object = event?.data?.object && typeof event.data.object === "object" ? event.data.object : null;
  const rel = event?.related_object;
  const related = !object && rel && typeof rel.id === "string" && rel.id
    ? { id: rel.id, type: String(rel.type || "") }
    : null;
  return { type, object, related };
}

// Welche Art Objekt hinter einem Verweis steckt. Zuerst nach dem
// ID-Präfix (stabil), dann nach dem von Stripe genannten Typ.
export function relatedKind(related: { id: string; type: string }): "checkout_session" | "subscription" | "invoice" | null {
  if (related.id.indexOf("cs_") === 0) return "checkout_session";
  if (related.id.indexOf("sub_") === 0) return "subscription";
  if (related.id.indexOf("in_") === 0) return "invoice";
  if (related.type === "checkout.session") return "checkout_session";
  if (related.type === "subscription") return "subscription";
  if (related.type === "invoice") return "invoice";
  return null;
}
