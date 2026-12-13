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
