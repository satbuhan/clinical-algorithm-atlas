/* =========================================================================
   Calculator widget — shared infrastructure, loaded cross-origin by every
   tool repo (same pattern as chat-widget.js). Before this file existed,
   each tool that wanted a calculator had to copy ~150 lines of rendering
   logic into its own app.js by hand (anticoagulant-reversal-protocol was
   the only one that had). This file is that logic, written once: a tool
   needs nothing beyond (1) these two <link>/<script> tags and (2) its own
   linkify() tagging each glossary term's .term-def span with
   data-term="<the exact GLOSSARY match string>". Everything else —
   fetching the shared calculators.json registry, deciding which terms
   have a matching calculator, injecting the trigger button + 🧮 badge,
   and rendering/opening/closing the calculator itself — happens here,
   automatically, for every current and future tool.

   Content is rendered lazily (a node's .term-def spans don't exist until
   that node is opened), so this can't just scan the DOM once on load — it
   watches #readoutContent for new term-def panels via MutationObserver
   and enhances each as it appears. Best-effort throughout: if
   calculators.json hasn't loaded yet, or is unreachable, or a page has no
   #readoutContent at all, the page works exactly as it did before this
   file existed — nothing here is load-bearing for the rest of the tool.
   ========================================================================= */
(function () {
  "use strict";

  var REGISTRY_URL = "https://satbuhan.github.io/clinical-algorithm-atlas/assets/calculators.json";

  var CALCULATORS = null; // null = not loaded yet, {} = loaded, empty/unreachable

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function findCalculatorForTerm(matchText) {
    if (!CALCULATORS || !matchText) return null;
    var norm = matchText.toLowerCase().trim();
    for (var key in CALCULATORS) {
      var calc = CALCULATORS[key];
      if ((calc.aliases || []).some(function (a) { return a.toLowerCase().trim() === norm; })) {
        return calc;
      }
    }
    return null;
  }

  function calculatorTriggerHtml(calc) {
    return (
      '<button type="button" class="calc-trigger" data-calc="' + calc.id + '">🧮 Open/close ' +
      escapeHtml(calc.title) + ' calculator</button>' +
      '<div class="calc-mount" id="calc-mount-' + calc.id + '" hidden></div>'
    );
  }

  /* ---- calculator rendering ----
     Generic, data-driven — add a new calc.type branch here as future
     calculator kinds are added (e.g. a weight-based dose formula); never
     write bespoke per-calculator markup/logic in any tool repo. No
     calculator here ever persists a value anywhere (no localStorage, no
     module-level cache of entered values) — deliberate, to rule out a
     value carrying over from one patient to the next. Closing a
     calculator discards it; reopening always starts blank. */
  function renderCalculatorInto(mountEl, calc) {
    var isOpen = !mountEl.hidden;
    if (isOpen) {
      mountEl.hidden = true;
      mountEl.innerHTML = "";
      return;
    }
    mountEl.hidden = false;
    if (calc.type === "additive-score") {
      renderAdditiveScoreCalculator(mountEl, calc);
    } else if (calc.type === "burn-fluid-tbsa") {
      renderBurnFluidCalculator(mountEl, calc);
    } else {
      mountEl.textContent = "This calculator type isn't supported here yet.";
    }
  }

  function renderAdditiveScoreCalculator(mountEl, calc) {
    var box = document.createElement("div");
    box.className = "calc-box";

    // Most items are independent checkboxes (one point value each, any
    // combination may be checked). An item with kind: "radio" is instead
    // a mutually-exclusive set of options with its own point values (e.g.
    // CHA₂DS₂-VASc's age bands: <65 / 65-74 / ≥75 are alternatives, never
    // cumulative) — rendered as a labelled radio group sharing one unique
    // name. Plain items with no kind default to checkbox behaviour.
    var list = document.createElement("div");
    list.className = "calc-items";
    var idx = 0;
    calc.items.forEach(function (item) {
      if (item.kind === "radio") {
        var fs = document.createElement("fieldset");
        fs.className = "calc-radio-group";
        var legend = document.createElement("legend");
        legend.textContent = item.label + (item.needsAuthor ? " *" : "");
        fs.appendChild(legend);
        var groupName = "calc-" + calc.id + "-group-" + idx++;
        item.options.forEach(function (opt) {
          var row = document.createElement("label");
          row.className = "calc-item calc-item--radio";
          var rb = document.createElement("input");
          rb.type = "radio";
          rb.name = groupName;
          rb.dataset.points = String(opt.points);
          row.appendChild(rb);
          var span = document.createElement("span");
          span.textContent = opt.label;
          row.appendChild(span);
          fs.appendChild(row);
        });
        list.appendChild(fs);
      } else {
        var row2 = document.createElement("label");
        row2.className = "calc-item";
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.dataset.points = String(item.points);
        cb.id = "calc-" + calc.id + "-" + idx++;
        row2.appendChild(cb);
        var span2 = document.createElement("span");
        span2.textContent = item.label + (item.needsAuthor ? " *" : "");
        row2.appendChild(span2);
        list.appendChild(row2);
      }
    });
    box.appendChild(list);

    var total = document.createElement("p");
    total.className = "calc-total";

    // Optional live "what does this number mean" readout. calc.tiers is an
    // array of { min, max, label, level? } — level: "high" gets the same
    // reserved alarm styling a flowchart node uses for its single most
    // critical state (see node--alarm); anything else (including omitted)
    // renders as a neutral/default tier. This is deliberately a two-level
    // visual system, not a three-colour traffic light — the project's CSS
    // only defines one semantic warning colour, and the label text itself
    // (e.g. "Stage II — intermediate risk") carries any finer distinction.
    // Boundaries and wording must come from the calculator's own cited
    // source/sourceReport, never invented here.
    var tierBadge = null;
    if (Array.isArray(calc.tiers) && calc.tiers.length) {
      tierBadge = document.createElement("p");
      tierBadge.className = "calc-tier";
    }

    function updateTotal() {
      var sum = 0;
      list.querySelectorAll("input[type=checkbox]:checked, input[type=radio]:checked").forEach(function (el) {
        sum += Number(el.dataset.points) || 0;
      });
      total.textContent = "Total: " + sum + (calc.maxScore ? " / " + calc.maxScore : "");
      if (tierBadge) {
        var tier = calc.tiers.find(function (t) {
          return sum >= t.min && sum <= t.max;
        });
        if (tier) {
          tierBadge.textContent = tier.label;
          tierBadge.className = "calc-tier" + (tier.level === "high" ? " calc-tier--high" : "");
        } else {
          tierBadge.textContent = "";
        }
      }
    }
    list.addEventListener("change", updateTotal);
    updateTotal();
    box.appendChild(total);
    if (tierBadge) box.appendChild(tierBadge);

    if (calc.interpretation) {
      var note = document.createElement("p");
      note.className = "calc-note";
      note.textContent = calc.interpretation;
      box.appendChild(note);
    }
    if (calc.items.some(function (item) { return item.needsAuthor; })) {
      var flag = document.createElement("p");
      flag.className = "calc-flag";
      flag.textContent =
        "* Exact threshold wording is ambiguous across sources for this item; flagged for author confirmation.";
      box.appendChild(flag);
    }
    if (calc.source && calc.source.text) {
      var src = document.createElement("p");
      src.className = "calc-source";
      src.innerHTML =
        escapeHtml(calc.source.text) +
        (calc.source.url
          ? ' <a href="' + calc.source.url + '" target="_blank" rel="noopener">' + calc.source.url + "</a>"
          : "");
      box.appendChild(src);
    }

    mountEl.innerHTML = "";
    mountEl.appendChild(box);
  }

  /* ---- burn-fluid-tbsa: Parkland / ABA body-region picker ----
     A clickable schematic body diagram (front/back, pediatric/adult
     proportions) where each click marks one named region's burn degree
     and extent-of-region fraction. A region worth a full Lund-Browder
     percentage that has both a front and back surface (an arm, a leg,
     the head/neck) is split in half between the two views, since the
     user marks each surface separately; a region with only one surface
     (anterior trunk, posterior trunk, buttock, genitalia) keeps its full
     percentage on its one view. Only 2nd/3rd-degree area counts toward
     either fluid formula; 1st-degree is tracked but excluded, per both
     formulas' own original derivations. Nothing here persists (no
     localStorage) — same no-carryover-between-patients rule as every
     other calculator in this file. */
  var BURN_SVGNS = "http://www.w3.org/2000/svg";

  var BURN_PROPORTIONS = {
    pediatric: {
      headCy: 42, headR: 40,
      neckTop: 82, neckBot: 90, neckHalfW: 9,
      shoulderY: 90, waistY: 166, trunkHalfWTop: 34, trunkHalfWBot: 31,
      hipAccessoryY0: 146, hipAccessoryY1: 164,
      armGap: 2, upperArmHalfW: 12, forearmHalfW: 10, handHalfW: 9,
      upperArmBot: 148, forearmBot: 196, handBot: 218,
      thighHalfW: 16, lowerLegHalfW: 12, footHalfW: 13,
      thighBot: 232, lowerLegBot: 272, footBot: 288,
      viewH: 300
    },
    adult: {
      headCy: 38, headR: 24,
      neckTop: 62, neckBot: 74, neckHalfW: 10,
      shoulderY: 74, waistY: 192, trunkHalfWTop: 42, trunkHalfWBot: 34,
      hipAccessoryY0: 172, hipAccessoryY1: 190,
      armGap: 2, upperArmHalfW: 13, forearmHalfW: 11, handHalfW: 10,
      upperArmBot: 170, forearmBot: 248, handBot: 280,
      thighHalfW: 18, lowerLegHalfW: 13, footHalfW: 14,
      thighBot: 292, lowerLegBot: 370, footBot: 388,
      viewH: 400
    }
  };

  function burnAgeBandToTemplate(ageBandId) {
    return ageBandId === "adult" ? "adult" : "pediatric";
  }

  // One original, schematic (block-figure) body outline per age template,
  // built from scratch for this calculator — not traced from any printed
  // Lund-Browder chart or reference image. Front and back views reuse the
  // same outline; only the trunk accessory (genitalia vs. buttocks) and
  // which regionId the trunk itself maps to differ between the two.
  function burnBuildShapes(p, view) {
    var cx = 100;
    var shapes = [];

    shapes.push({ regionId: "head", side: null, tag: "ellipse",
      attrs: { cx: cx, cy: p.headCy, rx: p.headR, ry: p.headR * 1.05 } });
    shapes.push({ regionId: "neck", side: null, tag: "rect",
      attrs: { x: cx - p.neckHalfW, y: p.neckTop, width: p.neckHalfW * 2, height: p.neckBot - p.neckTop } });

    var trunkPath = [
      "M", cx - p.trunkHalfWTop, p.shoulderY,
      "L", cx + p.trunkHalfWTop, p.shoulderY,
      "L", cx + p.trunkHalfWBot, p.waistY,
      "L", cx - p.trunkHalfWBot, p.waistY,
      "Z"
    ].join(" ");
    shapes.push({ regionId: view === "front" ? "trunk-ant" : "trunk-post", side: null, tag: "path",
      attrs: { d: trunkPath } });

    if (view === "front") {
      shapes.push({ regionId: "genitalia", side: null, tag: "rect",
        attrs: { x: cx - 6, y: p.hipAccessoryY0, width: 12, height: p.hipAccessoryY1 - p.hipAccessoryY0 } });
    } else {
      shapes.push({ regionId: "buttock", side: "L", tag: "rect",
        attrs: { x: cx - p.trunkHalfWBot, y: p.hipAccessoryY0, width: p.trunkHalfWBot - 2, height: p.hipAccessoryY1 - p.hipAccessoryY0 } });
      shapes.push({ regionId: "buttock", side: "R", tag: "rect",
        attrs: { x: cx + 2, y: p.hipAccessoryY0, width: p.trunkHalfWBot - 2, height: p.hipAccessoryY1 - p.hipAccessoryY0 } });
    }

    [["L", -1], ["R", 1]].forEach(function (pair) {
      var side = pair[0], dir = pair[1];
      var armCx = cx + dir * (p.trunkHalfWTop + p.armGap + p.upperArmHalfW);
      shapes.push({ regionId: "upper-arm", side: side, tag: "rect",
        attrs: { x: armCx - p.upperArmHalfW, y: p.shoulderY, width: p.upperArmHalfW * 2, height: p.upperArmBot - p.shoulderY } });
      shapes.push({ regionId: "forearm", side: side, tag: "rect",
        attrs: { x: armCx - p.forearmHalfW, y: p.upperArmBot, width: p.forearmHalfW * 2, height: p.forearmBot - p.upperArmBot } });
      shapes.push({ regionId: "hand", side: side, tag: "ellipse",
        attrs: { cx: armCx, cy: (p.forearmBot + p.handBot) / 2, rx: p.handHalfW, ry: (p.handBot - p.forearmBot) / 2 } });
    });

    [["L", -1], ["R", 1]].forEach(function (pair) {
      var side = pair[0], dir = pair[1];
      var legInnerX = cx + dir * 3;
      var legCx = cx + dir * (3 + p.thighHalfW);
      shapes.push({ regionId: "thigh", side: side, tag: "rect",
        attrs: dir < 0
          ? { x: legCx - p.thighHalfW, y: p.waistY, width: p.thighHalfW * 2 - 3, height: p.thighBot - p.waistY }
          : { x: legInnerX, y: p.waistY, width: p.thighHalfW * 2 - 3, height: p.thighBot - p.waistY } });
      shapes.push({ regionId: "lower-leg", side: side, tag: "rect",
        attrs: dir < 0
          ? { x: legCx - p.lowerLegHalfW, y: p.thighBot, width: p.lowerLegHalfW * 2, height: p.lowerLegBot - p.thighBot }
          : { x: legInnerX + (p.thighHalfW - p.lowerLegHalfW), y: p.thighBot, width: p.lowerLegHalfW * 2, height: p.lowerLegBot - p.thighBot } });
      shapes.push({ regionId: "foot", side: side, tag: "ellipse",
        attrs: { cx: legCx, cy: (p.lowerLegBot + p.footBot) / 2, rx: p.footHalfW, ry: (p.footBot - p.lowerLegBot) / 2 } });
    });

    return shapes;
  }

  function burnRegionDef(calc, regionId) {
    for (var i = 0; i < calc.regions.length; i++) {
      if (calc.regions[i].id === regionId) return calc.regions[i];
    }
    return null;
  }
  function burnRegionFullPct(calc, regionId, ageBandId) {
    var def = burnRegionDef(calc, regionId);
    if (!def) return 0;
    return def.pctByAge ? def.pctByAge[ageBandId] : def.pct;
  }
  function burnRegionViewMaxPct(calc, regionId, ageBandId) {
    var def = burnRegionDef(calc, regionId);
    var full = burnRegionFullPct(calc, regionId, ageBandId);
    return def.splitAcrossViews ? full / 2 : full;
  }
  function burnRegionLabel(calc, regionId) {
    var def = burnRegionDef(calc, regionId);
    return def ? def.label : regionId;
  }
  function burnIsCompleteMark(m) {
    return !!(m && m.degree && m.fraction);
  }
  function burnDegreeDef(calc, degreeId) {
    for (var i = 0; i < calc.degreeOptions.length; i++) {
      if (calc.degreeOptions[i].id === degreeId) return calc.degreeOptions[i];
    }
    return null;
  }

  function burnSourceEl(src, prefixText) {
    var p = document.createElement("p");
    p.className = "calc-source";
    p.innerHTML =
      escapeHtml(prefixText ? prefixText + " " : "") + escapeHtml(src.text) +
      (src.url
        ? ' <a href="' + src.url + '" target="_blank" rel="noopener">' + escapeHtml(src.url) + "</a>"
        : " (no stable online link)");
    return p;
  }

  function renderBurnFluidCalculator(mountEl, calc) {
    var state = {
      ageBand: calc.defaultAgeBand || calc.ageBands[0].id,
      view: "front",
      weightKg: null,
      marks: {},
      editingKey: null
    };

    var box = document.createElement("div");
    box.className = "calc-box";

    var controlsRow = document.createElement("div");
    controlsRow.className = "calc-burn-controls";

    var ageLabel = document.createElement("label");
    ageLabel.textContent = "Age band: ";
    var ageSelect = document.createElement("select");
    calc.ageBands.forEach(function (ab) {
      var opt = document.createElement("option");
      opt.value = ab.id; opt.textContent = ab.label;
      if (ab.id === state.ageBand) opt.selected = true;
      ageSelect.appendChild(opt);
    });
    ageSelect.addEventListener("change", function () {
      state.ageBand = ageSelect.value;
      redraw();
    });
    ageLabel.appendChild(ageSelect);
    controlsRow.appendChild(ageLabel);

    var weightLabel = document.createElement("label");
    weightLabel.textContent = "Weight (kg): ";
    var weightInput = document.createElement("input");
    weightInput.type = "number";
    weightInput.min = "0";
    weightInput.step = "0.1";
    weightInput.addEventListener("input", function () {
      var v = parseFloat(weightInput.value);
      state.weightKg = (isFinite(v) && v > 0) ? v : null;
      updateTotals();
    });
    weightLabel.appendChild(weightInput);
    controlsRow.appendChild(weightLabel);
    box.appendChild(controlsRow);

    var tabs = document.createElement("div");
    tabs.className = "calc-burn-tabs";
    var frontBtn = document.createElement("button"); frontBtn.type = "button"; frontBtn.textContent = "Front";
    var backBtn = document.createElement("button"); backBtn.type = "button"; backBtn.textContent = "Back";
    function setView(v) {
      state.view = v;
      frontBtn.classList.toggle("active", v === "front");
      backBtn.classList.toggle("active", v === "back");
      state.editingKey = null;
      redraw();
    }
    frontBtn.addEventListener("click", function () { setView("front"); });
    backBtn.addEventListener("click", function () { setView("back"); });
    frontBtn.classList.add("active");
    tabs.appendChild(frontBtn); tabs.appendChild(backBtn);
    box.appendChild(tabs);

    var diagramWrap = document.createElement("div");
    diagramWrap.className = "calc-burn-diagram";
    box.appendChild(diagramWrap);

    var legend = document.createElement("div");
    legend.className = "calc-burn-legend";
    calc.degreeOptions.forEach(function (d) {
      var item = document.createElement("span");
      item.className = "calc-burn-legend-item deg" + d.id;
      item.textContent = d.label;
      legend.appendChild(item);
    });
    box.appendChild(legend);

    var editor = document.createElement("div");
    editor.className = "calc-burn-editor";
    box.appendChild(editor);

    var markedTableWrap = document.createElement("div");
    box.appendChild(markedTableWrap);

    var totalsEl = document.createElement("div");
    totalsEl.className = "calc-burn-totals";
    box.appendChild(totalsEl);

    var ageTenNoteEl = document.createElement("p");
    ageTenNoteEl.className = "calc-note";
    box.appendChild(ageTenNoteEl);

    var flagEl = document.createElement("p");
    flagEl.className = "calc-flag";
    flagEl.textContent = "⚠ " + calc.comorbidityWarning;
    box.appendChild(flagEl);

    var tbsaNote = document.createElement("p");
    tbsaNote.className = "calc-note";
    tbsaNote.textContent = calc.tbsaExclusionNote;
    box.appendChild(tbsaNote);

    box.appendChild(burnSourceEl(calc.tbsaSource, "TBSA chart:"));
    calc.formulas.forEach(function (f) {
      box.appendChild(burnSourceEl(f.source, f.label + ":"));
      if (f.secondarySource) box.appendChild(burnSourceEl(f.secondarySource, "Plain-language summary:"));
    });

    var resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "calc-burn-opt calc-burn-opt--reset";
    resetBtn.textContent = "Reset all";
    resetBtn.addEventListener("click", function () {
      state.marks = {}; state.editingKey = null; redraw();
    });
    box.appendChild(resetBtn);

    mountEl.innerHTML = "";
    mountEl.appendChild(box);

    function openEditorFor(shape) {
      state.editingKey = shape.regionId + ":" + (shape.side || "mid") + ":" + state.view;
      redraw();
    }

    function drawDiagram() {
      diagramWrap.innerHTML = "";
      var p = BURN_PROPORTIONS[burnAgeBandToTemplate(state.ageBand)];
      var svg = document.createElementNS(BURN_SVGNS, "svg");
      svg.setAttribute("viewBox", "0 0 200 " + p.viewH);
      svg.setAttribute("class", "calc-burn-svg");
      burnBuildShapes(p, state.view).forEach(function (shape) {
        var el = document.createElementNS(BURN_SVGNS, shape.tag);
        Object.keys(shape.attrs).forEach(function (k) { el.setAttribute(k, shape.attrs[k]); });
        var key = shape.regionId + ":" + (shape.side || "mid") + ":" + state.view;
        el.setAttribute("class", "calc-burn-region");
        el.setAttribute("data-key", key);
        var mark = state.marks[key];
        if (burnIsCompleteMark(mark)) {
          el.classList.add("has-value");
          el.classList.add("deg" + mark.degree);
        }
        if (state.editingKey === key) el.classList.add("editing");
        el.addEventListener("click", function () { openEditorFor(shape); });
        var title = document.createElementNS(BURN_SVGNS, "title");
        title.textContent = burnRegionLabel(calc, shape.regionId) +
          (shape.side ? " (" + (shape.side === "L" ? "left" : "right") + ")" : "") + " — " + state.view;
        el.appendChild(title);
        svg.appendChild(el);
      });
      diagramWrap.appendChild(svg);
    }

    function commitMark(regionId, side, view, mark) {
      var key = regionId + ":" + (side || "mid") + ":" + view;
      state.marks[key] = { degree: mark.degree, fraction: mark.fraction, regionId: regionId, side: side, view: view };
      redraw();
    }

    function drawEditor() {
      editor.innerHTML = "";
      if (!state.editingKey) {
        editor.textContent = "Click a body region above to mark burn degree and extent.";
        return;
      }
      var parts = state.editingKey.split(":");
      // The key's side segment is "mid" for an unpaired region; normalize
      // back to null so every consumer of a mark's .side can use one plain
      // truthy check.
      var regionId = parts[0], side = (parts[1] === "mid" ? null : parts[1]), view = parts[2];
      var label = burnRegionLabel(calc, regionId) + (side ? " (" + (side === "L" ? "left" : "right") + ")" : "") + " — " + view;
      var heading = document.createElement("div");
      heading.appendChild(document.createElement("strong")).textContent = "Editing: ";
      heading.appendChild(document.createTextNode(label));
      editor.appendChild(heading);

      var mark = state.marks[state.editingKey] || { degree: null, fraction: null };

      var degRow = document.createElement("div");
      degRow.className = "calc-burn-editor__row";
      calc.degreeOptions.forEach(function (d) {
        var b = document.createElement("button");
        b.type = "button"; b.className = "calc-burn-opt" + (mark.degree === d.id ? " selected" : "");
        b.textContent = d.label;
        b.addEventListener("click", function () { mark.degree = d.id; commitMark(regionId, side, view, mark); });
        degRow.appendChild(b);
      });
      editor.appendChild(degRow);

      var fracRow = document.createElement("div");
      fracRow.className = "calc-burn-editor__row";
      calc.fractionOptions.forEach(function (f) {
        var b = document.createElement("button");
        b.type = "button"; b.className = "calc-burn-opt" + (mark.fraction === f ? " selected" : "");
        b.textContent = f + "%";
        b.addEventListener("click", function () { mark.fraction = f; commitMark(regionId, side, view, mark); });
        fracRow.appendChild(b);
      });
      editor.appendChild(fracRow);

      if (state.marks[state.editingKey]) {
        var clearBtn = document.createElement("button");
        clearBtn.type = "button"; clearBtn.className = "calc-burn-opt calc-burn-opt--reset";
        clearBtn.textContent = "Clear this region";
        clearBtn.addEventListener("click", function () { delete state.marks[state.editingKey]; redraw(); });
        editor.appendChild(clearBtn);
      }
    }

    function drawMarkedTable() {
      markedTableWrap.innerHTML = "";
      var keys = Object.keys(state.marks).filter(function (k) { return burnIsCompleteMark(state.marks[k]); });
      if (!keys.length) return;
      var table = document.createElement("table");
      table.className = "calc-burn-marked";
      var thead = document.createElement("tr");
      ["Region", "View", "Degree", "Extent", "Contributes"].forEach(function (h) {
        var th = document.createElement("th"); th.textContent = h; thead.appendChild(th);
      });
      table.appendChild(thead);
      keys.forEach(function (key) {
        var m = state.marks[key];
        var viewMax = burnRegionViewMaxPct(calc, m.regionId, state.ageBand);
        var contrib = viewMax * (m.fraction / 100);
        var tr = document.createElement("tr");
        var label = burnRegionLabel(calc, m.regionId) + (m.side ? " (" + m.side + ")" : "");
        var degLabel = burnDegreeDef(calc, m.degree).label;
        [label, m.view, degLabel, m.fraction + "%", contrib.toFixed(1) + "%"].forEach(function (val) {
          var td = document.createElement("td"); td.textContent = val; tr.appendChild(td);
        });
        table.appendChild(tr);
      });
      markedTableWrap.appendChild(table);
    }

    function updateTotals() {
      var tbsaFluid = 0, tbsaFirstDegree = 0;
      Object.keys(state.marks).filter(function (k) { return burnIsCompleteMark(state.marks[k]); }).forEach(function (key) {
        var m = state.marks[key];
        var contrib = burnRegionViewMaxPct(calc, m.regionId, state.ageBand) * (m.fraction / 100);
        if (burnDegreeDef(calc, m.degree).countsTowardFluid) tbsaFluid += contrib;
        else tbsaFirstDegree += contrib;
      });

      totalsEl.innerHTML = "";
      function line(text) {
        totalsEl.appendChild(document.createTextNode(text));
        totalsEl.appendChild(document.createElement("br"));
      }
      line("TBSA (2nd+3rd degree): " + tbsaFluid.toFixed(1) + "%");
      line("1st-degree area (excluded from fluid calc): " + tbsaFirstDegree.toFixed(1) + "%");

      if (state.weightKg && tbsaFluid > 0) {
        calc.formulas.forEach(function (f) {
          var total24 = f.mlPerKgPerPctTbsa * state.weightKg * tbsaFluid;
          if (f.firstPeriodFraction) {
            var firstPart = total24 * f.firstPeriodFraction;
            var secondPart = total24 - firstPart;
            line(f.label + ": " + Math.round(total24) + " mL over " + f.periodHours + "h — " +
              Math.round(firstPart) + " mL in first " + f.firstPeriodHours + "h (from time of injury), " +
              Math.round(secondPart) + " mL over remaining " + (f.periodHours - f.firstPeriodHours) + "h");
          } else {
            line(f.label + ": ~" + Math.round(total24) + " mL over " + f.periodHours + "h starting estimate — titrate to urine output " + f.titrateToUrineOutput);
          }
        });
      } else {
        line("Enter weight and mark at least one 2nd/3rd-degree region to calculate fluid volumes.");
      }

      ageTenNoteEl.style.display = state.ageBand === "10" ? "" : "none";
      ageTenNoteEl.textContent = calc.ageTenNote;
    }

    function redraw() {
      drawDiagram();
      drawEditor();
      drawMarkedTable();
      updateTotals();
    }

    redraw();
  }

  // One delegated click listener handles every calc-trigger this or any
  // future tool ever mounts — nothing to wire up per calculator.
  document.addEventListener("click", function (e) {
    var btn = e.target.closest(".calc-trigger");
    if (!btn) return;
    var mount = document.getElementById("calc-mount-" + btn.dataset.calc);
    var calc = CALCULATORS && CALCULATORS[btn.dataset.calc];
    if (!mount || !calc) return;
    renderCalculatorInto(mount, calc);
  });

  // Enhance one .term-def panel: if the shared registry has a calculator
  // aliased to its data-term, inject the trigger + mount, and drop a 🧮
  // badge on the .term button immediately before it (adjacent sibling —
  // every tool's linkify() emits the button and span back-to-back with no
  // text node between them). Idempotent: marks every panel it has already
  // looked at (calcDone), whether or not a calculator matched, so repeat
  // mutation events never double-check or double-inject.
  function enhanceTermDef(el) {
    if (!CALCULATORS) return; // registry not loaded yet — scan() retries once it is
    if (el.dataset.calcDone) return;
    el.dataset.calcDone = "1";
    var term = el.getAttribute("data-term");
    if (!term) return;
    var calc = findCalculatorForTerm(term);
    if (!calc) return;
    el.insertAdjacentHTML("beforeend", calculatorTriggerHtml(calc));
    var btn = el.previousElementSibling;
    if (btn && btn.classList.contains("term") && !btn.querySelector(".term-calc-badge")) {
      btn.insertAdjacentHTML("beforeend", ' <span class="term-calc-badge" aria-hidden="true">🧮</span>');
    }
  }

  function scan(root) {
    (root || document).querySelectorAll(".term-def[data-term]").forEach(enhanceTermDef);
  }

  // A node's term-def panels don't exist in the DOM until that node is
  // opened, so a single on-load scan isn't enough — watch the readout
  // panel for content being added and enhance it as it appears. If a tool
  // doesn't have a #readoutContent element at all, there's simply nothing
  // to observe and this is a silent no-op.
  var readoutContent = document.getElementById("readoutContent");
  if (readoutContent) {
    var observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (m) {
        m.addedNodes.forEach(function (n) {
          if (n.nodeType !== 1) return;
          if (n.matches && n.matches(".term-def[data-term]")) enhanceTermDef(n);
          if (n.querySelectorAll) scan(n);
        });
      });
    });
    observer.observe(readoutContent, { childList: true, subtree: true });
  }

  fetch(REGISTRY_URL)
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      CALCULATORS = (data && data.calculators) || {};
      scan(document); // catch any term-def panels already open before this loaded
    })
    .catch(function () {
      CALCULATORS = {};
    });
})();
