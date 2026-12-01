// bexio-recurring-issue Edge Function
//
// Serienrechnungen, Schritt 3: STELLT ENTWÜRFE IN BEXIO. Setzt die
// gewählten, über WhatsBill erstellten Rechnungs-Entwürfe auf «gestellt»
// (Bexio: issue). Damit werden sie in der Buchhaltung verbucht und gelten
// als offen. Versendet wird nichts — das macht der User in Bexio.
//
// Request:  POST { tenant_id, invoice_ids: [..] }
//           invoice_ids sind die IDs der NEUEN Rechnungen (nicht der
//           Vorlagen). Höchstens MAX_PER_CALL pro Aufruf; das Dashboard
//           ruft in Paketen auf und zeigt den Fortschritt.
// Response: { results: [{ invoice_id, status, ... }] }
//           status: "issued" | "already" | "error"
//
// Sicherungen:
//   - Gestellt werden NUR Rechnungen, die WhatsBill als Serienrechnung
//     angelegt hat (Kennzeichnung in `api_reference`). Andere Entwürfe im
//     Bexio des Users lassen sich über diese Function nicht stellen.
//   - Der Status wird direkt vor dem Stellen frisch aus Bexio gelesen.
//     Ist die Rechnung kein Entwurf mehr, passiert nichts ("already").
//
// Auth: wie bexio-recurring-create (User-JWT, Tenant gehört dem Aufrufer,
// aktives Abo oder Testphase).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  authorizeTenant,
  bexio,
  CORS_HEADERS,
  errorResponse,
  getBexioToken,
  json,
} from "../_shared/bexio-recurring.ts";
import {
  parseSeriesReference,
  STATUS_CANCELED,
  STATUS_DRAFT,
  STATUS_LABELS,
} from "../_shared/recurring-invoice.ts";

const MAX_PER_CALL = 10;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { tenant_id } = body;
    if (!tenant_id) return json({ error: "tenant_id ist erforderlich" }, 400);

    const rawIds = Array.isArray(body.invoice_ids) ? body.invoice_ids : [];
    const ids: number[] = Array.from(new Set(rawIds.map((v: unknown) => Number(v))));
    if (ids.length === 0 || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
      return json({ error: "invoice_ids muss eine Liste von Rechnungs-IDs sein." }, 400);
    }
    if (ids.length > MAX_PER_CALL) {
      return json({ error: "Höchstens " + MAX_PER_CALL + " Rechnungen pro Aufruf." }, 400);
    }

    const auth = await authorizeTenant(req, tenant_id);
    if ("response" in auth) return auth.response;
    const token = await getBexioToken(auth.tenant);

    // Nacheinander: schont das Bexio-Rate-Limit.
    const results: any[] = [];
    for (const id of ids) {
      try {
        const invoice = await bexio(token, "/kb_invoice/" + id);

        if (!parseSeriesReference(invoice.api_reference)) {
          throw new Error("Diese Rechnung wurde nicht über die Serienrechnungen erstellt.");
        }
        if (invoice.kb_item_status_id === STATUS_CANCELED) {
          throw new Error("Rechnung ist storniert.");
        }
        if (invoice.kb_item_status_id !== STATUS_DRAFT) {
          results.push({
            invoice_id: id,
            status: "already",
            document_nr: invoice.document_nr || "",
            status_id: invoice.kb_item_status_id ?? null,
            status_label: STATUS_LABELS[invoice.kb_item_status_id] || "",
          });
          continue;
        }

        await bexio(token, "/kb_invoice/" + id + "/issue", { method: "POST" });

        // Neuen Status aus Bexio lesen statt ihn anzunehmen.
        const after = await bexio(token, "/kb_invoice/" + id);
        if (after.kb_item_status_id === STATUS_DRAFT) {
          throw new Error("Bexio hat das Stellen bestätigt, die Rechnung ist aber weiterhin ein Entwurf.");
        }
        results.push({
          invoice_id: id,
          status: "issued",
          document_nr: after.document_nr || invoice.document_nr || "",
          status_id: after.kb_item_status_id ?? null,
          status_label: STATUS_LABELS[after.kb_item_status_id] || "Gestellt",
        });
      } catch (err) {
        console.error("[bexio-recurring-issue] invoice " + id + " failed:", err);
        results.push({
          invoice_id: id,
          status: "error",
          error: String((err as Error).message || err),
        });
      }
    }

    console.log("[bexio-recurring-issue] " + JSON.stringify({
      tenant: tenant_id,
      issued: results.filter((r) => r.status === "issued").length,
      already: results.filter((r) => r.status === "already").length,
      errors: results.filter((r) => r.status === "error").length,
    }));

    return json({ results }, 200);
  } catch (err) {
    return errorResponse("bexio-recurring-issue", err);
  }
});
