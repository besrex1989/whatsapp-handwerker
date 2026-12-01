// Serienrechnungen — Vorschau und Erstellen.
//
// Lädt über die Edge Function bexio-recurring-preview alle Rechnungen des
// Quellmonats und zeigt alt/neu nebeneinander (nur lesen). Der Knopf
// «In Bexio erstellen» legt die ausgewählten Rechnungen über
// bexio-recurring-create als Entwurf in Bexio an — in Paketen, mit
// Fortschrittsanzeige. Gestellt und versendet wird nichts.

var _srData = null;

// Auswahl: Rechnungs-ID → true/false. Nach dem Laden sind alle gewählt.
var _srSelected = {};

// Läuft gerade ein Erstell-Vorgang? Sperrt Knöpfe und Häkchen.
var _srCreating = false;

// Stellen von Entwürfen: Auswahl (Vorlage-ID → true/false) und Sperre.
// Entwürfe sind standardmässig NICHT gewählt — Stellen verbucht die
// Rechnung in Bexio und soll eine bewusste Entscheidung sein.
var _srIssueSelected = {};
var _srIssuing = false;

// Bexio-Status «Entwurf».
var SR_STATUS_DRAFT = 7;

// Ist die neue Rechnung zu dieser Vorlage ein Entwurf, der gestellt werden kann?
function srIsDraft(inv) {
  return !!(inv.already_created && inv.already_created.id &&
    Number(inv.already_created.status_id) === SR_STATUS_DRAFT);
}

// Rechnungen pro Aufruf von bexio-recurring-create (Server-Limit: 10).
var SR_BATCH_SIZE = 5;

function srMonthString(date) {
  var m = date.getMonth() + 1;
  return date.getFullYear() + "-" + (m < 10 ? "0" + m : "" + m);
}

// "2026-10" + 3 → "2027-01"
function srAddMonths(ym, delta) {
  var parts = String(ym).split("-");
  var idx = Number(parts[0]) * 12 + (Number(parts[1]) - 1) + delta;
  var m = (idx % 12) + 1;
  return Math.floor(idx / 12) + "-" + (m < 10 ? "0" + m : "" + m);
}

function srMonthDelta(fromYm, toYm) {
  var a = String(fromYm).split("-"), b = String(toYm).split("-");
  return (Number(b[0]) - Number(a[0])) * 12 + (Number(b[1]) - Number(a[1]));
}

function srIsoDate(date) {
  var m = date.getMonth() + 1, d = date.getDate();
  return date.getFullYear() + "-" + (m < 10 ? "0" + m : m) + "-" + (d < 10 ? "0" + d : d);
}

// "01.10.2026 – 31.12.2026"
function srRangeLabel(from, to) {
  return srFormatDate(from) + " – " + srFormatDate(to);
}

// Erklärt unter den Eingabefeldern, in welchem Monat die neuen
// Rechnungen landen.
function srUpdateRangeHint() {
  var el = document.getElementById("sr-range-hint");
  if (!el) return;
  var from = document.getElementById("sr-source-from").value;
  var to = document.getElementById("sr-source-to").value;
  var target = document.getElementById("sr-target-month").value;
  if (!from || !to || !/^\d{4}-\d{2}$/.test(target) || from > to) { el.textContent = ""; return; }

  var first = from.slice(0, 7), last = to.slice(0, 7);
  if (srTargetInRange(first, last, target)) {
    el.textContent = "Der Zielmonat darf nicht im Vorlage-Zeitraum liegen.";
    return;
  }
  var source = first === last
    ? "Rechnungen von " + srMonthLabel(first)
    : "Alle Rechnungen von " + srMonthLabel(first) + " bis " + srMonthLabel(last);
  el.textContent = source + " werden neu auf " + srMonthLabel(target) + " datiert.";
}

// Liegt der Zielmonat innerhalb des Vorlage-Zeitraums (Monate)?
function srTargetInRange(firstYm, lastYm, targetYm) {
  return srMonthDelta(firstYm, targetYm) >= 0 && srMonthDelta(targetYm, lastYm) >= 0;
}

function srMonthLabel(ym) {
  var parts = String(ym).split("-");
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
  return d.toLocaleDateString("de-CH", { month: "long", year: "numeric" });
}

function srEscape(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Bexio liefert HTML (<br />, <strong>, Entities). Für die Anzeige in
// reinen Text umwandeln. DOMParser-Dokumente sind inert: keine Scripts,
// keine Bild-Requests.
function srHtmlToText(html) {
  if (!html) return "";
  var prepared = String(html)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n");
  var doc = new DOMParser().parseFromString(prepared, "text/html");
  return (doc.body.textContent || "").replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

// Neuer Text mit Markierung der geänderten Wörter. Die Ersetzung lässt
// die Wortanzahl normalerweise gleich → Vergleich Wort für Wort. Weicht
// die Anzahl ab, zeigen wir den Text ohne Markierung.
function srHighlight(oldText, newText) {
  var oldTokens = oldText.split(/(\s+)/);
  var newTokens = newText.split(/(\s+)/);
  if (oldTokens.length !== newTokens.length) return srEscape(newText);
  var out = "";
  for (var i = 0; i < newTokens.length; i++) {
    if (newTokens[i] !== oldTokens[i]) {
      out += "<mark>" + srEscape(newTokens[i]) + "</mark>";
    } else {
      out += srEscape(newTokens[i]);
    }
  }
  return out;
}

function srFormatDate(iso) {
  if (!iso) return "—";
  var p = String(iso).slice(0, 10).split("-");
  if (p.length !== 3) return iso;
  return p[2] + "." + p[1] + "." + p[0];
}

function srFormatAmount(value) {
  var n = Number(value);
  if (value == null || isNaN(n)) return "—";
  return n.toLocaleString("de-CH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function srShowMessage(text, isError) {
  var el = document.getElementById("sr-message");
  if (!text) { el.style.display = "none"; return; }
  el.textContent = text;
  el.className = "sr-message" + (isError ? " error" : "");
  el.style.display = "block";
}

// Hängt an die aktuelle Meldung einen Link zum Dashboard (Abo abschliessen).
function srAppendDashboardLink() {
  var el = document.getElementById("sr-message");
  var link = document.createElement("a");
  link.href = "dashboard.html";
  link.textContent = "Zum Dashboard";
  el.appendChild(document.createTextNode(" "));
  el.appendChild(link);
}

function srTextRow(label, pair, metaHtml) {
  var oldText = srHtmlToText(pair.old);
  var newText = srHtmlToText(pair["new"]);
  if (!oldText && !newText) return "";
  return '<div class="sr-row">' +
    '<div class="sr-row-label">' + srEscape(label) + (metaHtml || "") + "</div>" +
    '<div class="sr-old">' + srEscape(oldText) + "</div>" +
    '<div class="sr-new">' + srHighlight(oldText, newText) + "</div>" +
    "</div>";
}

function srRenderInvoice(inv) {
  var newTitle = srHtmlToText(inv.title["new"]) || "(ohne Titel)";
  var oldTitle = srHtmlToText(inv.title.old) || "(ohne Titel)";
  var badge = inv.text_changed ? "" : '<span class="sr-badge">Kein Monat erkannt</span>';
  if (inv.already_created) {
    badge += '<span class="sr-badge done">' +
      (inv.just_issued ? "Gestellt" : inv.just_created ? "Erstellt" : "Bereits erstellt") +
      (inv.already_created.document_nr ? ": " + srEscape(inv.already_created.document_nr) : "") +
      (inv.already_created.status ? " (" + srEscape(inv.already_created.status) + ")" : "") + "</span>";
  }
  if (inv.skipped_total != null) {
    badge += '<span class="sr-badge">Ohne Zeiterfassung erstellt · Total neu ' +
      srEscape(srFormatAmount(inv.skipped_total)) + "</span>";
  } else if (inv.ignored_positions > 0 && !inv.already_created) {
    badge += '<span class="sr-badge">Zeiterfassung wird ausgelassen</span>';
  }
  if (inv.total_warning) {
    badge += '<span class="sr-badge">Total weicht ab: ' + srEscape(srFormatAmount(inv.total_warning)) + "</span>";
  }
  if (inv.issue_error) {
    badge += '<span class="sr-badge error">Stellen fehlgeschlagen: ' + srEscape(inv.issue_error) + "</span>";
  }
  if (inv.date_error && !inv.already_created) {
    badge += '<span class="sr-badge error">' + srEscape(inv.date_error) + "</span>";
  }
  if (inv.create_error) {
    badge += '<span class="sr-badge error">Fehler: ' + srEscape(inv.create_error) + "</span>";
  }

  var rows = '<div class="sr-row head"><div></div>' +
    "<div>Bisher (" + srEscape(srMonthLabel(inv.source_month)) + ")</div>" +
    "<div>Neu (" + srEscape(srMonthLabel(inv.target_month)) + ")</div></div>";

  rows += '<div class="sr-row">' +
    '<div class="sr-row-label">Rechnungsdatum</div>' +
    '<div class="sr-old">' + srEscape(srFormatDate(inv.valid_from.old)) + "</div>" +
    '<div class="sr-new">' + srHighlight(srFormatDate(inv.valid_from.old), srFormatDate(inv.valid_from["new"])) + "</div></div>";
  rows += '<div class="sr-row">' +
    '<div class="sr-row-label">Zahlbar bis</div>' +
    '<div class="sr-old">' + srEscape(srFormatDate(inv.valid_to.old)) + "</div>" +
    '<div class="sr-new">' + srHighlight(srFormatDate(inv.valid_to.old), srFormatDate(inv.valid_to["new"])) + "</div></div>";

  rows += srTextRow("Titel", inv.title);
  rows += srTextRow("Kopftext", inv.header);
  for (var i = 0; i < inv.positions.length; i++) {
    var p = inv.positions[i];
    var meta = "";
    if (p.unit_price != null && p.amount != null) {
      meta = '<span class="sr-pos-meta">' + srEscape(srFormatAmount(p.amount)) + " × " +
        srEscape(srFormatAmount(p.unit_price)) + "</span>";
    }
    if (p.ignored) {
      // Position aus der Bexio-Zeiterfassung: kommt nicht in die neue Rechnung.
      rows += '<div class="sr-row">' +
        '<div class="sr-row-label">Position ' + (i + 1) + meta + "</div>" +
        '<div class="sr-old">' + srEscape(srHtmlToText(p.text.old) || "(Zeiterfassung)") + "</div>" +
        '<div class="sr-new sr-ignored">Wird ausgelassen (Zeiterfassung)</div></div>';
      continue;
    }
    rows += srTextRow("Position " + (i + 1), p.text, meta);
  }
  rows += srTextRow("Fusstext", inv.footer);

  return '<details class="sr-item' + (inv.text_changed ? "" : " unchanged") + '">' +
    "<summary>" +
    (srIsDraft(inv)
      // Entwurf: das Häkchen wählt ihn zum Stellen aus.
      ? '<input type="checkbox" class="sr-check sr-check-issue" aria-label="Entwurf zum Stellen auswählen"' +
        ' title="Entwurf zum Stellen auswählen" data-mode="issue" data-id="' + srEscape(inv.id) + '"' +
        (_srIssueSelected[inv.id] ? " checked" : "") +
        (_srCreating || _srIssuing ? " disabled" : "") +
        ' onclick="event.stopPropagation()" onchange="srToggle(this)">'
      : '<input type="checkbox" class="sr-check" aria-label="Rechnung auswählen" data-id="' + srEscape(inv.id) + '"' +
        (_srSelected[inv.id] && !inv.date_error ? " checked" : "") +
        (inv.already_created || inv.date_error || _srCreating || _srIssuing ? " disabled" : "") +
        ' onclick="event.stopPropagation()" onchange="srToggle(this)">') +
    '<div class="sr-item-contact">' + srEscape(inv.contact_name) +
    '<div class="sr-item-nr">Vorlage ' + srEscape(inv.document_nr) +
    (inv.status ? " · " + srEscape(inv.status) : "") +
    (_srData.multi_month
      ? ' · <span class="sr-month-tag">' + srEscape(srMonthLabel(inv.source_month)) + " → " +
        srEscape(srMonthLabel(inv.target_month)) + "</span>"
      : "") + "</div></div>" +
    '<div class="sr-item-title">' + srHighlight(oldTitle, newTitle) + badge + "</div>" +
    '<div class="sr-item-total">' + srEscape(srFormatAmount(inv.total)) + "</div>" +
    "</summary>" +
    '<div class="sr-detail">' + rows + "</div>" +
    "</details>";
}

// Abgleich mit Bexio: zeigt, was die Schnittstelle insgesamt geliefert
// hat und welche Rechnungen laut Schnittstelle nicht im Vorlagemonat
// liegen. Hilft, wenn in Bexio mehr Rechnungen sichtbar sind als hier.
function srRenderDiagnostics(data) {
  var d = data.diagnostics;
  if (!d) return "";

  var months = Object.keys(d.by_month || {}).sort().reverse();
  var monthRows = "";
  for (var i = 0; i < months.length; i++) {
    var label = /^\d{4}-\d{2}$/.test(months[i]) ? srMonthLabel(months[i]) : months[i];
    monthRows += "<tr><td>" + srEscape(label) + '</td><td class="num">' + d.by_month[months[i]] + "</td></tr>";
  }

  var outsideRows = "";
  var outside = d.outside || [];
  for (var j = 0; j < outside.length; j++) {
    var o = outside[j];
    outsideRows += "<tr><td>" + srEscape(o.document_nr) + "</td><td>" + srEscape(srFormatDate(o.date)) +
      "</td><td>" + srEscape(o.status) + "</td><td>" + srEscape(srHtmlToText(o.title)) +
      '</td><td class="num">' + srEscape(srFormatAmount(o.total)) + "</td></tr>";
  }

  var html = '<details class="sr-diag"><summary>Abgleich mit Bexio</summary>' +
    '<p class="help-text">Bexio hat über die Schnittstelle insgesamt <strong>' + d.list_total +
    "</strong> Rechnung(en) geliefert, davon <strong>" + d.in_month_list + "</strong> mit Rechnungsdatum im Zeitraum " +
    srEscape(srRangeLabel(data.source_from, data.source_to)) + " (inkl. stornierte)." + (d.list_truncated ? " Die Liste wurde wegen ihrer Grösse gekürzt." : "") + "</p>";

  if (monthRows) {
    html += '<table class="sr-diag-table"><thead><tr><th>Rechnungsdatum im</th><th class="num">Anzahl</th></tr></thead><tbody>' +
      monthRows + "</tbody></table>";
  }
  if (outsideRows) {
    html += '<p class="help-text">Rechnungen, die laut Schnittstelle nicht im Zeitraum ' +
      srEscape(srRangeLabel(data.source_from, data.source_to)) + " liegen:</p>" +
      '<table class="sr-diag-table"><thead><tr><th>Nr.</th><th>Datum</th><th>Status</th><th>Titel</th><th class="num">Total</th></tr></thead><tbody>' +
      outsideRows + "</tbody></table>";
  }
  return html + "</details>";
}

function srRender() {
  var summaryEl = document.getElementById("sr-summary");
  var listEl = document.getElementById("sr-list");
  var data = _srData;
  if (!data) { summaryEl.style.display = "none"; listEl.innerHTML = ""; return; }

  var s = data.summary;
  if (s.total === 0) {
    summaryEl.style.display = "none";
    listEl.innerHTML = "";
    srShowMessage("Im Zeitraum " + srRangeLabel(data.source_from, data.source_to) +
      " wurden in Bexio keine Rechnungen gefunden.", false);
    return;
  }

  var sum = 0;
  for (var i = 0; i < data.invoices.length; i++) sum += Number(data.invoices[i].total) || 0;

  var onlyUnchangedEl = document.getElementById("sr-only-unchanged");
  var onlyUnchanged = onlyUnchangedEl ? onlyUnchangedEl.checked : false;

  var html = "<h3>Vorschau " + srEscape(srRangeLabel(data.source_from, data.source_to)) + " → " +
    srEscape(srMonthLabel(data.target_month)) + "</h3>" +
    '<div class="sr-stats">' +
    '<div class="sr-stat"><div class="sr-stat-value">' + s.total + '</div><div class="sr-stat-label">Rechnungen</div></div>' +
    '<div class="sr-stat"><div class="sr-stat-value">' + s.text_changed + '</div><div class="sr-stat-label">Text angepasst</div></div>' +
    '<div class="sr-stat' + (s.text_unchanged > 0 ? " warn" : "") + '"><div class="sr-stat-value">' + s.text_unchanged +
    '</div><div class="sr-stat-label">Kein Monat erkannt</div></div>' +
    '<div class="sr-stat"><div class="sr-stat-value">' + srEscape(srFormatAmount(sum)) + '</div><div class="sr-stat-label">Summe Total</div></div>' +
    "</div>";

  var notes = [];
  if (s.text_unchanged > 0) {
    notes.push("Bei " + s.text_unchanged + " Rechnung(en) wurde im Text keine Monatsangabe gefunden. " +
      "Diese würden mit unverändertem Text kopiert – bitte prüfen.");
  }
  var ignoredInvoices = 0;
  for (var g = 0; g < data.invoices.length; g++) {
    if (data.invoices[g].ignored_positions > 0 && !data.invoices[g].already_created) ignoredInvoices++;
  }
  if (ignoredInvoices > 0) {
    notes.push("Bei " + ignoredInvoices + " Rechnung(en) werden Positionen aus der Bexio-Zeiterfassung ausgelassen. " +
      "Die übrige Rechnung wird kopiert; die Stunden verrechnen Sie im Entwurf in Bexio.");
  }
  if (data.invoice_date || data.due_date) {
    var fixed = [];
    if (data.invoice_date) fixed.push("Rechnungsdatum " + srFormatDate(data.invoice_date));
    if (data.due_date) fixed.push("zahlbar bis " + srFormatDate(data.due_date));
    notes.push("Festes Datum für alle Rechnungen: " + fixed.join(", ") + "." +
      (data.invoice_date && !data.due_date ? " Die Zahlungsfrist in Tagen wird aus der jeweiligen Vorlage übernommen." : ""));
  }
  var dateErrors = 0;
  for (var de = 0; de < data.invoices.length; de++) {
    if (data.invoices[de].date_error && !data.invoices[de].already_created) dateErrors++;
  }
  if (dateErrors > 0) {
    notes.push("Bei " + dateErrors + " Rechnung(en) läge «Zahlbar bis» vor dem Rechnungsdatum. " +
      "Diese können nicht gewählt werden – bitte auch ein Rechnungsdatum angeben oder «Zahlbar bis» anpassen.");
  }
  var doneCount = 0;
  for (var a = 0; a < data.invoices.length; a++) if (data.invoices[a].already_created) doneCount++;
  if (doneCount > 0) {
    notes.push(doneCount + " Rechnung(en) wurden für den Zielzeitraum bereits erstellt und können nicht nochmals gewählt werden.");
  }
  if (s.canceled_skipped > 0) {
    notes.push(s.canceled_skipped + " stornierte Rechnung(en) wurden ausgelassen.");
  }
  if (s.truncated) {
    notes.push("Es gibt mehr Rechnungen als auf einmal angezeigt werden können. Die Liste ist gekürzt.");
  }
  for (var n = 0; n < notes.length; n++) {
    html += '<p class="help-text sr-summary-note">' + srEscape(notes[n]) + "</p>";
  }

  html += '<div class="sr-summary-actions">' +
    '<span id="sr-selection-info" class="sr-selection-info"></span>' +
    '<button class="btn btn-outline sr-btn-small" onclick="srSelectAll(true)">Alle</button>' +
    '<button class="btn btn-outline sr-btn-small" onclick="srSelectAll(false)">Keine</button>' +
    (s.text_unchanged > 0 && s.text_changed > 0
      ? '<button class="btn btn-outline sr-btn-small" onclick="srSelectChangedOnly()">Nur mit angepasstem Text</button>'
      : "") +
    "</div>";
  html += '<div class="sr-summary-actions">' +
    '<button id="sr-create-btn" class="btn btn-primary" onclick="srCreateSelected()">In Bexio erstellen</button>' +
    '<span class="help-text" style="margin-top: 0;">Legt Entwürfe in Bexio an. Gestellt und versendet wird nichts.</span>' +
    "</div>";
  var draftCount = 0;
  for (var dc = 0; dc < data.invoices.length; dc++) if (srIsDraft(data.invoices[dc])) draftCount++;
  if (draftCount > 0) {
    html += '<div class="sr-summary-actions sr-issue-block">' +
      '<span id="sr-issue-info" class="sr-selection-info"></span>' +
      '<button class="btn btn-outline sr-btn-small" onclick="srSelectDrafts(true)">Alle Entwürfe</button>' +
      '<button class="btn btn-outline sr-btn-small" onclick="srSelectDrafts(false)">Keine</button>' +
      "</div>";
    html += '<div class="sr-summary-actions">' +
      '<button id="sr-issue-btn" class="btn btn-outline" onclick="srIssueSelected()">Entwürfe stellen</button>' +
      '<span class="help-text" style="margin-top: 0;">Stellt die gewählten Entwürfe in Bexio (sie werden verbucht). Versendet wird nichts.</span>' +
      "</div>";
  }
  if (s.text_unchanged > 0) {
    html += '<div class="sr-summary-actions"><label class="sr-filter">' +
      '<input type="checkbox" id="sr-only-unchanged"' + (onlyUnchanged ? " checked" : "") +
      ' onchange="srRender()"> Nur Rechnungen ohne erkannten Monat anzeigen</label></div>';
  }

  html += srRenderDiagnostics(data);

  summaryEl.innerHTML = html;
  summaryEl.style.display = "block";

  var items = "";
  for (var j = 0; j < data.invoices.length; j++) {
    if (onlyUnchanged && data.invoices[j].text_changed) continue;
    items += srRenderInvoice(data.invoices[j]);
  }
  listEl.innerHTML = items;
  srUpdateSelectionInfo();
}

// Zähler und Summe der Auswahl aktualisieren, ohne die Liste neu zu
// zeichnen (aufgeklappte Rechnungen bleiben offen).
function srUpdateSelectionInfo() {
  if (!_srData) return;
  var count = 0, sum = 0;
  for (var i = 0; i < _srData.invoices.length; i++) {
    var inv = _srData.invoices[i];
    if (_srSelected[inv.id] && !inv.date_error) { count++; sum += Number(inv.total) || 0; }
  }
  var infoEl = document.getElementById("sr-selection-info");
  if (infoEl) {
    infoEl.textContent = count + " von " + _srData.invoices.length + " ausgewählt · Summe " + srFormatAmount(sum);
  }
  var btn = document.getElementById("sr-create-btn");
  if (btn) {
    btn.textContent = _srCreating ? "Wird erstellt …"
      : count === 1 ? "1 Rechnung in Bexio erstellen" : count + " Rechnungen in Bexio erstellen";
    btn.disabled = _srCreating || _srIssuing || count === 0 || !!_srData.dates_invalid;
  }

  // Entwürfe zum Stellen
  var drafts = 0, draftsSelected = 0;
  for (var d = 0; d < _srData.invoices.length; d++) {
    if (!srIsDraft(_srData.invoices[d])) continue;
    drafts++;
    if (_srIssueSelected[_srData.invoices[d].id]) draftsSelected++;
  }
  var issueInfo = document.getElementById("sr-issue-info");
  if (issueInfo) {
    issueInfo.textContent = draftsSelected + " von " + drafts + (drafts === 1 ? " Entwurf" : " Entwürfen") + " ausgewählt";
  }
  var issueBtn = document.getElementById("sr-issue-btn");
  if (issueBtn) {
    issueBtn.textContent = _srIssuing ? "Wird gestellt …"
      : draftsSelected === 1 ? "1 Entwurf stellen" : draftsSelected + " Entwürfe stellen";
    issueBtn.disabled = _srCreating || _srIssuing || draftsSelected === 0;
  }
}

function srToggle(checkbox) {
  var map = checkbox.getAttribute("data-mode") === "issue" ? _srIssueSelected : _srSelected;
  map[checkbox.getAttribute("data-id")] = checkbox.checked;
  srUpdateSelectionInfo();
}

// Alle Entwürfe zum Stellen wählen oder abwählen.
function srSelectDrafts(value) {
  if (!_srData || _srCreating || _srIssuing) return;
  for (var i = 0; i < _srData.invoices.length; i++) {
    var inv = _srData.invoices[i];
    _srIssueSelected[inv.id] = srIsDraft(inv) ? value : false;
  }
  var boxes = document.querySelectorAll(".sr-check-issue");
  for (var j = 0; j < boxes.length; j++) {
    boxes[j].checked = !!_srIssueSelected[boxes[j].getAttribute("data-id")];
  }
  srUpdateSelectionInfo();
}

// Stellt die gewählten Entwürfe in Bexio. Läuft wie das Erstellen in
// Paketen. Der Server stellt nur Rechnungen, die über die
// Serienrechnungen erstellt wurden und noch Entwurf sind.
async function srIssueSelected() {
  if (!_srData || _srCreating || _srIssuing) return;

  var rows = [];
  for (var i = 0; i < _srData.invoices.length; i++) {
    var inv = _srData.invoices[i];
    if (srIsDraft(inv) && _srIssueSelected[inv.id]) rows.push(inv);
  }
  if (rows.length === 0) return;

  var question = (rows.length === 1 ? "1 Entwurf" : rows.length + " Entwürfe") +
    " in Bexio stellen?\n\nDie Rechnungen werden damit verbucht und gelten als offen. Versendet wird nichts.";
  if (!confirm(question)) return;

  _srIssuing = true;
  var issued = 0, already = 0, failed = 0;
  var fatal = "";
  srRender();

  try {
    var ctx = await srGetContext();
    if (!ctx) return;

    for (var start = 0; start < rows.length; start += SR_BATCH_SIZE) {
      var batch = rows.slice(start, start + SR_BATCH_SIZE);
      srShowMessage("Entwürfe werden in Bexio gestellt: " + start + " von " + rows.length +
        " erledigt. Bitte das Fenster nicht schliessen …", false);

      var ids = [];
      for (var b = 0; b < batch.length; b++) ids.push(batch[b].already_created.id);

      var resp = await fetch(SUPABASE_URL + "/functions/v1/bexio-recurring-issue", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": SUPABASE_ANON_KEY,
          "Authorization": "Bearer " + ctx.accessToken,
        },
        body: JSON.stringify({ tenant_id: ctx.tenantId, invoice_ids: ids }),
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok) {
        fatal = data.error || ("Fehler (HTTP " + resp.status + ")");
        break;
      }

      var results = data.results || [];
      for (var r = 0; r < results.length; r++) {
        var res = results[r];
        var target = null;
        for (var t = 0; t < batch.length; t++) {
          if (String(batch[t].already_created.id) === String(res.invoice_id)) target = batch[t];
        }
        if (!target) continue;
        target.issue_error = "";
        if (res.status === "issued" || res.status === "already") {
          target.already_created.status_id = res.status_id;
          target.already_created.status = res.status_label || "Gestellt";
          if (res.document_nr) target.already_created.document_nr = res.document_nr;
          target.just_issued = res.status === "issued";
          _srIssueSelected[target.id] = false;
          if (res.status === "issued") issued++; else already++;
        } else {
          target.issue_error = res.error || "Unbekannter Fehler";
          failed++;
        }
      }
      srRender();
    }
  } catch (err) {
    console.error("[srIssueSelected] exception:", err);
    fatal = "Netzwerkfehler: " + err.message;
  } finally {
    _srIssuing = false;
    srRender();
  }

  var parts = [issued + (issued === 1 ? " Entwurf" : " Entwürfe") + " in Bexio gestellt."];
  if (already > 0) parts.push(already + " waren bereits gestellt.");
  if (failed > 0) parts.push(failed + " konnten nicht gestellt werden (siehe rote Markierung in der Liste).");
  if (fatal) parts.push("Abgebrochen: " + fatal + " Bereits gestellte Rechnungen bleiben gestellt.");
  srShowMessage(parts.join(" "), failed > 0 || !!fatal);
}

function srApplySelection(fn) {
  if (!_srData || _srCreating || _srIssuing) return;
  for (var i = 0; i < _srData.invoices.length; i++) {
    var inv = _srData.invoices[i];
    // Bereits erstellte Rechnungen sind nie wählbar.
    _srSelected[inv.id] = inv.already_created || inv.date_error ? false : fn(inv);
  }
  var boxes = document.querySelectorAll(".sr-check:not(.sr-check-issue)");
  for (var j = 0; j < boxes.length; j++) {
    boxes[j].checked = !!_srSelected[boxes[j].getAttribute("data-id")];
  }
  srUpdateSelectionInfo();
}

function srSelectAll(value) {
  srApplySelection(function () { return value; });
}

function srSelectChangedOnly() {
  srApplySelection(function (inv) { return inv.text_changed; });
}

// Tenant-ID und Access-Token des angemeldeten Users. Leitet bei
// fehlender Session auf die Login-Seite um und liefert dann null.
async function srGetContext() {
  var sessionResult = await supabase.auth.getSession();
  var session = sessionResult.data.session;
  if (!session) { window.location.href = "login.html"; return null; }

  var tenantResult = await supabase
    .from("tenants").select("id")
    .ilike("email", escapeLikePattern(session.user.email))
    .limit(1).maybeSingle();
  if (tenantResult.error || !tenantResult.data) {
    srShowMessage("Konto nicht gefunden.", true);
    return null;
  }
  return { tenantId: tenantResult.data.id, accessToken: session.access_token };
}

function srFindInvoice(id) {
  for (var i = 0; i < _srData.invoices.length; i++) {
    if (String(_srData.invoices[i].id) === String(id)) return _srData.invoices[i];
  }
  return null;
}

// Erstellt die ausgewählten Rechnungen als Entwurf in Bexio. Läuft in
// Paketen, damit die Edge Function nicht ins Timeout läuft und der
// Fortschritt sichtbar ist. Bricht ein Paket ab, bleiben die bereits
// erstellten Rechnungen bestehen; ein erneuter Klick erstellt nur die
// fehlenden (Doppel-Schutz auf dem Server).
async function srCreateSelected() {
  if (!_srData || _srCreating || _srIssuing) return;
  // Die Felder gelten so, wie sie jetzt dastehen.
  if (!srApplyDates()) {
    srRender();
    srShowMessage("«Zahlbar bis» liegt vor dem Rechnungsdatum.", true);
    return;
  }

  var ids = [];
  for (var i = 0; i < _srData.invoices.length; i++) {
    var inv = _srData.invoices[i];
    if (_srSelected[inv.id] && !inv.already_created && !inv.date_error) ids.push(inv.id);
  }
  if (ids.length === 0) return;

  var targetLabel = "für " + srMonthLabel(_srData.target_month);
  var question = (ids.length === 1 ? "1 Rechnung" : ids.length + " Rechnungen") +
    " " + targetLabel + " als Entwurf in Bexio erstellen?";
  if (_srData.invoice_date) question += "\nRechnungsdatum: " + srFormatDate(_srData.invoice_date);
  if (_srData.due_date) question += "\nZahlbar bis: " + srFormatDate(_srData.due_date);
  if (!confirm(question)) return;

  _srCreating = true;
  var created = 0, existed = 0, failed = 0, warned = 0, skippedInvoices = 0;
  var fatal = "";
  srRender();

  try {
    var ctx = await srGetContext();
    if (!ctx) return;

    for (var start = 0; start < ids.length; start += SR_BATCH_SIZE) {
      var batch = ids.slice(start, start + SR_BATCH_SIZE);
      srShowMessage("Rechnungen werden in Bexio erstellt: " + start + " von " + ids.length +
        " erledigt. Bitte das Fenster nicht schliessen …", false);

      var resp = await fetch(SUPABASE_URL + "/functions/v1/bexio-recurring-create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": SUPABASE_ANON_KEY,
          "Authorization": "Bearer " + ctx.accessToken,
        },
        body: JSON.stringify({
          tenant_id: ctx.tenantId,
          source_from: _srData.source_from,
          source_to: _srData.source_to,
          target_month: _srData.target_month,
          // Feste Daten laut Eingabefeldern (srApplyDates hält sie aktuell).
          invoice_date: _srData.invoice_date || null,
          due_date: _srData.due_date || null,
          invoice_ids: batch,
        }),
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok) {
        fatal = data.error || ("Fehler (HTTP " + resp.status + ")");
        break;
      }

      var results = data.results || [];
      for (var r = 0; r < results.length; r++) {
        var res = results[r];
        var target = srFindInvoice(res.source_id);
        if (!target) continue;
        target.create_error = "";
        if (res.status === "created" || res.status === "exists") {
          target.already_created = {
            id: res.new_id, document_nr: res.new_document_nr, status_id: SR_STATUS_DRAFT, status: "Entwurf",
          };
          target.just_created = res.status === "created";
          _srSelected[target.id] = false;
          if (res.status === "created") {
            created++;
            if (res.skipped_positions > 0) {
              // Total weicht absichtlich ab → eigener Hinweis statt Warnung.
              target.skipped_total = res.new_total;
              skippedInvoices++;
            } else if (res.total_matches === false) {
              target.total_warning = res.new_total;
              warned++;
            }
          } else {
            existed++;
          }
        } else {
          target.create_error = res.error || "Unbekannter Fehler";
          failed++;
        }
      }
      srRender();
    }
  } catch (err) {
    console.error("[srCreateSelected] exception:", err);
    fatal = "Netzwerkfehler: " + err.message;
  } finally {
    _srCreating = false;
    srRender();
  }

  var parts = [created + " Rechnung(en) als Entwurf in Bexio erstellt."];
  if (existed > 0) parts.push(existed + " waren bereits vorhanden.");
  if (skippedInvoices > 0) {
    parts.push("Bei " + skippedInvoices + " wurden Positionen aus der Zeiterfassung ausgelassen – Stunden bitte in Bexio verrechnen.");
  }
  if (warned > 0) parts.push("Bei " + warned + " weicht das Total von der Vorlage ab – bitte in Bexio prüfen.");
  if (failed > 0) parts.push(failed + " konnten nicht erstellt werden (siehe rote Markierung in der Liste).");
  if (fatal) parts.push("Abgebrochen: " + fatal + " Bereits erstellte Rechnungen bleiben bestehen; ein erneuter Klick erstellt nur die fehlenden.");
  srShowMessage(parts.join(" "), failed > 0 || !!fatal);
}

// "2026-12-01" + 9 Tage → "2026-12-10" (UTC, ohne Zeitzonen-Effekte)
function srAddDays(iso, days) {
  var d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Wendet die Felder «Rechnungsdatum» / «Zahlbar bis» auf die geladene
// Vorschau an. Gleiche Regel wie auf dem Server (shiftedDates):
//   Rechnungsdatum = festes Datum, sonst gleicher Tag im Zielmonat
//   Zahlbar bis    = festes Datum, sonst Rechnungsdatum + Frist der Vorlage
// Liefert false, wenn die Eingabe ungültig ist.
function srApplyDates() {
  if (!_srData) return true;
  var invoiceDate = document.getElementById("sr-invoice-date").value || "";
  var dueDate = document.getElementById("sr-due-date").value || "";
  var invalid = !!(invoiceDate && dueDate && dueDate < invoiceDate);

  _srData.invoice_date = invoiceDate || null;
  _srData.due_date = dueDate || null;
  _srData.dates_invalid = invalid;

  for (var i = 0; i < _srData.invoices.length; i++) {
    var inv = _srData.invoices[i];
    // Ältere Server-Antwort ohne Grundlage: nichts neu rechnen.
    if (inv.shifted_from === undefined) continue;
    var newFrom = invoiceDate || inv.shifted_from || "";
    var newTo = dueDate || (newFrom && inv.term_days != null ? srAddDays(newFrom, inv.term_days) : "");
    inv.valid_from["new"] = newFrom;
    inv.valid_to["new"] = newTo;
    // Die Auswahl bleibt erhalten: eine Rechnung mit Datumsfehler ist nur
    // vorübergehend gesperrt und zählt wieder, sobald das Datum stimmt.
    inv.date_error = newFrom && newTo && newTo < newFrom ? "«Zahlbar bis» liegt vor dem Rechnungsdatum." : "";
  }
  return !invalid;
}

// Rechnungsdatum oder «Zahlbar bis» wurde geändert: Vorschau sofort
// nachführen, damit erstellt wird, was in den Feldern steht.
function srDatesChanged() {
  if (!_srData || _srCreating || _srIssuing) return;
  var ok = srApplyDates();
  srRender();
  srShowMessage(ok ? "" : "«Zahlbar bis» liegt vor dem Rechnungsdatum.", !ok);
}

async function loadRecurringPreview() {
  var sourceFrom = document.getElementById("sr-source-from").value;
  var sourceTo = document.getElementById("sr-source-to").value;
  var targetMonth = document.getElementById("sr-target-month").value;
  var invoiceDate = document.getElementById("sr-invoice-date").value;
  var dueDate = document.getElementById("sr-due-date").value;
  var btn = document.getElementById("sr-load-btn");

  if (_srCreating || _srIssuing) return;
  if (!sourceFrom || !sourceTo || !targetMonth) {
    srShowMessage("Bitte Von-Datum, Bis-Datum und Zielmonat wählen.", true);
    return;
  }
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) {
    srShowMessage("Bitte den Zielmonat im Format JJJJ-MM angeben, z. B. 2027-01.", true);
    return;
  }
  if (sourceFrom > sourceTo) {
    srShowMessage("Das Von-Datum liegt nach dem Bis-Datum.", true);
    return;
  }
  if (srTargetInRange(sourceFrom.slice(0, 7), sourceTo.slice(0, 7), targetMonth)) {
    srShowMessage("Der Zielmonat darf nicht im Vorlage-Zeitraum liegen.", true);
    return;
  }
  if (invoiceDate && dueDate && dueDate < invoiceDate) {
    srShowMessage("«Zahlbar bis» liegt vor dem Rechnungsdatum.", true);
    return;
  }

  _srData = null;
  srRender();
  srShowMessage("Rechnungen werden aus Bexio geladen. Das kann bei vielen Rechnungen bis zu einer Minute dauern …", false);
  btn.disabled = true;

  try {
    var sessionResult = await supabase.auth.getSession();
    var session = sessionResult.data.session;
    if (!session) { window.location.href = "login.html"; return; }

    var tenantResult = await supabase
      .from("tenants").select("id")
      .ilike("email", escapeLikePattern(session.user.email))
      .limit(1).maybeSingle();
    if (tenantResult.error || !tenantResult.data) {
      srShowMessage("Konto nicht gefunden.", true);
      return;
    }

    var resp = await fetch(SUPABASE_URL + "/functions/v1/bexio-recurring-preview", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": "Bearer " + session.access_token,
      },
      body: JSON.stringify({
        tenant_id: tenantResult.data.id,
        source_from: sourceFrom,
        source_to: sourceTo,
        target_month: targetMonth,
        invoice_date: invoiceDate || null,
        due_date: dueDate || null,
      }),
    });

    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok) {
      srShowMessage(data.error || ("Fehler (HTTP " + resp.status + ")"), true);
      if (data.error_code === "subscription_required") srAppendDashboardLink();
      return;
    }

    srShowMessage("", false);
    _srData = data;
    // Felder können sich während des Ladens geändert haben → nachführen.
    srApplyDates();
    // Mehrere Vorlagemonate → pro Rechnung anzeigen, welcher Monat zu welchem wird.
    _srData.multi_month = data.source_from.slice(0, 7) !== data.source_to.slice(0, 7);
    _srSelected = {};
    _srIssueSelected = {};
    for (var k = 0; k < data.invoices.length; k++) {
      _srSelected[data.invoices[k].id] = !data.invoices[k].already_created && !data.invoices[k].date_error;
    }
    srRender();
  } catch (err) {
    console.error("[loadRecurringPreview] exception:", err);
    srShowMessage("Netzwerkfehler: " + err.message, true);
  } finally {
    btn.disabled = false;
  }
}

async function initSerienrechnungen() {
  var user = await checkAuth();
  if (!user) { window.location.href = "login.html"; return; }

  var emailEl = document.getElementById("user-email");
  if (emailEl) emailEl.textContent = user.email;

  // Standard: Vormonat → aktueller Monat.
  var now = new Date();
  var prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  var prevLast = new Date(now.getFullYear(), now.getMonth(), 0);
  document.getElementById("sr-source-from").value = srIsoDate(prev);
  document.getElementById("sr-source-to").value = srIsoDate(prevLast);
  document.getElementById("sr-target-month").value = srMonthString(now);
  srUpdateRangeHint();
}

initSerienrechnungen();
