(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const grid = $("#grid");
  const chipsEl = $("#chips");
  const searchEl = $("#search");
  const countEl = $("#count");
  const contentHitsEl = $("#contentHits");
  const calcListEl = $("#calcList");

  const state = { filter: "all", q: "" };

  // The card search above only matches a tool's own title/subtitle/summary
  // — it can't find a term that's only mentioned inside a node's text deep
  // in one tool's diagram. search_index.json (built by
  // tools/gen_search_index.py from every tool's own content.js) covers
  // that: one entry per node, across every tool, searched here regardless
  // of the active category chip — the point of this box is "find this term
  // anywhere in the atlas," not just within the currently-filtered
  // category. Loaded once, best-effort: the rest of the page works
  // identically if this never resolves (slow network, offline, the file
  // unreachable) — content hits just stay empty.
  let SEARCH_INDEX = null;
  fetch("assets/search_index.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      SEARCH_INDEX = (data && data.entries) || [];
      renderContentHits();
    })
    .catch(() => {
      SEARCH_INDEX = [];
    });

  // The standalone "Calculators" section below the grid — same registry the
  // tools themselves fetch (cross-origin, from this hub) to activate a
  // calculator next to a matching glossary term. Here it's same-origin, so
  // this just reads the file directly and lists every entry, with no
  // dependency on any specific tool's content.js. Best-effort, same
  // contract as SEARCH_INDEX above: nothing else on the page depends on
  // this resolving.
  let CALCULATORS = null;
  fetch("assets/calculators.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      CALCULATORS = (data && data.calculators) || {};
      renderCalculators();
    })
    .catch(() => {
      CALCULATORS = {};
      renderCalculators();
    });

  // Groups default to CLOSED on a first visit — with 8 categories across a
  // growing tool count, defaulting to open meant scrolling past every
  // other category's full card grid just to reach the last one. A viewer
  // opens the category they want via its arrow; which categories they've
  // opened is remembered (key = "opened", not "collapsed") so a return
  // visit keeps their open panels open rather than re-collapsing them.
  function loadOpened() {
    try {
      const raw = localStorage.getItem("atlas_opened_groups");
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveOpened(map) {
    try {
      localStorage.setItem("atlas_opened_groups", JSON.stringify(map));
    } catch (e) {
      /* private browsing / storage disabled — ignore */
    }
  }

  const RECENT_KEY = "atlas_recent_views";
  const RECENT_MAX = 5;

  function loadRecent() {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function recordView(id) {
    try {
      const next = [id, ...loadRecent().filter((x) => x !== id)].slice(0, RECENT_MAX);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch (e) {
      /* private browsing / storage disabled — ignore */
    }
  }

  function fmtDate(iso) {
    const d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }

  function renderChips() {
    const specs = Object.keys(SPECIALTIES);
    const opts = [["all", "All"]].concat(specs.map((k) => [k, SPECIALTIES[k].short]));
    chipsEl.innerHTML = opts
      .map(
        ([k, label]) =>
          `<button class="chip" type="button" data-filter="${k}" aria-pressed="${state.filter === k}">${label}</button>`
      )
      .join("");
  }

  function matches(tool) {
    if (state.filter !== "all" && tool.specialty !== state.filter) return false;
    if (!state.q) return true;
    const hay = (tool.title + " " + tool.subtitle + " " + tool.summary).toLowerCase();
    return hay.includes(state.q.toLowerCase());
  }

  function cardHtml(tool) {
    const spec = SPECIALTIES[tool.specialty];
    return `
      <a class="card" data-id="${tool.id}" href="${tool.url}" target="_blank" rel="noopener">
        <img class="card__thumb" src="${tool.thumb}" alt="" loading="lazy">
        <div class="card__body">
          <span class="card__tag ${spec.tagClass}">${spec.short}</span>
          <h2>${tool.title}<br>${tool.subtitle}</h2>
          <p class="card__summary">${tool.summary}</p>
          <div class="card__meta">
            <span>added ${fmtDate(tool.added)}</span>
            <span>↗ open tool</span>
          </div>
        </div>
      </a>`;
  }

  // Collapsible for the same reason the category groups below are: on a
  // small phone screen, 2-3 full recent-tool cards at the very top pushed
  // everything else off the first screenful. Reuses the exact same
  // <details class="group">/.group__grid markup (and so the same generic
  // "toggle" listener and opened-state persistence further down) as a
  // category group, with reserved key "recent" (never a real specialty
  // key — see assets/data.js SPECIALTIES) — closed by default on a first
  // visit, same as every category, and remembered the same way afterward.
  function recentHtml(opened) {
    const items = loadRecent()
      .map((id) => TOOLS.find((t) => t.id === id))
      .filter(Boolean);
    if (!items.length) return "";
    return `
      <details class="group recent" data-key="recent"${opened["recent"] === true ? " open" : ""}>
        <summary class="group__summary">
          <span class="group__title">Recently viewed</span>
          <span class="group__count">${items.length} tool${items.length === 1 ? "" : "s"}</span>
        </summary>
        <div class="group__grid">${items.map(cardHtml).join("")}</div>
      </details>`;
  }

  function groupHtml(group, isOpen) {
    return `
      <details class="group" data-key="${group.key}"${isOpen ? " open" : ""}>
        <summary class="group__summary">
          <span class="group__title">${group.label}</span>
          <span class="group__count">${group.items.length} tool${group.items.length === 1 ? "" : "s"}</span>
        </summary>
        <div class="group__grid">${group.items.map(cardHtml).join("")}</div>
      </details>`;
  }

  // Grouped-by-category view (collapsible sections) is used when browsing
  // everything with no active search — this is what keeps the atlas legible
  // as more tools and categories are added. A search or a single-category
  // chip narrows things down enough that a flat result list reads better.
  function render() {
    const grouped = state.filter === "all" && !state.q;

    if (grouped) {
      const opened = loadOpened();
      const groups = Object.keys(SPECIALTIES)
        .map((k) => ({
          key: k,
          label: SPECIALTIES[k].label,
          items: TOOLS.filter((t) => t.specialty === k).sort((a, b) => (a.added < b.added ? 1 : -1))
        }))
        .filter((g) => g.items.length);

      grid.classList.add("grid--grouped");
      grid.innerHTML = recentHtml(opened) + groups.map((g) => groupHtml(g, opened[g.key] === true)).join("");
      countEl.textContent = `${TOOLS.length} tool${TOOLS.length === 1 ? "" : "s"} in the atlas, across ${groups.length} categor${groups.length === 1 ? "y" : "ies"}`;
      return;
    }

    grid.classList.remove("grid--grouped");
    const items = TOOLS.filter(matches).sort((a, b) => (a.added < b.added ? 1 : -1));
    grid.innerHTML = items.map(cardHtml).join("");

    if (state.q) {
      countEl.textContent = `${items.length} match${items.length === 1 ? "" : "es"} for "${state.q}"`;
    } else {
      const label = SPECIALTIES[state.filter] ? SPECIALTIES[state.filter].short : "atlas";
      countEl.textContent = `${items.length} tool${items.length === 1 ? "" : "s"} in ${label}`;
    }

    if (!items.length) {
      grid.insertAdjacentHTML(
        "beforeend",
        `<p class="empty">No tool matches "${state.q}".</p>`
      );
    }
  }

  // A short run of plain text around the match, so a hit shows *why* it
  // matched instead of just a tool name. No HTML escaping here — same as
  // every other string in this file (card titles, summaries); the source
  // text is our own authored content.js prose, never user input.
  function snippet(text, q) {
    const idx = text.toLowerCase().indexOf(q);
    if (idx === -1) return text.slice(0, 160) + (text.length > 160 ? "…" : "");
    const start = Math.max(0, idx - 50);
    const end = Math.min(text.length, idx + q.length + 110);
    return (start > 0 ? "…" : "") + text.slice(start, end).trim() + (end < text.length ? "…" : "");
  }

  function contentHitHtml(entry, q) {
    return `
      <a class="content-hit" href="${entry.url}#node-${entry.nodeId}" target="_blank" rel="noopener">
        <span class="content-hit__tool">${entry.title} → ${entry.nodeLabel}</span>
        <span class="content-hit__snippet">${snippet(entry.text, q)}</span>
      </a>`;
  }

  // Independent of the card grid above and of the category chip — this
  // searches node text across every tool in the atlas, no matter what's
  // currently filtered, because "find this term anywhere" is the whole
  // point. Content written in English (house convention), so a query only
  // matches text spelled the same way.
  function renderContentHits() {
    if (!state.q || !SEARCH_INDEX || !SEARCH_INDEX.length) {
      contentHitsEl.hidden = true;
      contentHitsEl.innerHTML = "";
      return;
    }
    const q = state.q.toLowerCase();
    const hits = SEARCH_INDEX.filter(
      (e) => e.type === "node" && (e.text.toLowerCase().includes(q) || (e.nodeLabel || "").toLowerCase().includes(q))
    );
    if (!hits.length) {
      contentHitsEl.hidden = true;
      contentHitsEl.innerHTML = "";
      return;
    }
    contentHitsEl.hidden = false;
    const shown = hits.slice(0, 40);
    contentHitsEl.innerHTML =
      `<h2 class="content-hits__title">Found inside ${hits.length} box${hits.length === 1 ? "" : "es"}${hits.length > shown.length ? " (showing first " + shown.length + ")" : ""}</h2>` +
      `<div class="content-hits__list">${shown.map((e) => contentHitHtml(e, q)).join("")}</div>`;
  }

  // ---- Standalone calculators section ----
  // Same `calculators.json` registry and the same `additive-score` rendering
  // logic the tool repos use (see anticoagulant-reversal-protocol/assets/
  // app.js's renderCalculatorInto/renderAdditiveScoreCalculator) — ported
  // here rather than shared via a <script>, since each repo is independently
  // deployed and the registry (not the renderer) is the one thing meant to
  // be shared. A `calc.type` other than "additive-score" falls through to a
  // plain message instead of breaking, so a future calculator type here
  // never needs this section rewritten, only a new branch added.
  function calcCardHtml(calc) {
    return `
      <div class="calc-card">
        <div class="calc-card__head">
          <h3 class="calc-card__title">${calc.title}</h3>
          <button type="button" class="calc-trigger" data-calc="${calc.id}">🧮 Open/close calculator</button>
        </div>
        <p class="calc-card__meta">${calc.maxScore ? "Max score " + calc.maxScore : ""}${calc.lastVerified ? " · last verified " + fmtDate(calc.lastVerified) : ""}</p>
        <div class="calc-mount" id="calc-mount-${calc.id}" hidden></div>
      </div>`;
  }

  function renderCalculators() {
    if (!calcListEl) return;
    if (!CALCULATORS) {
      calcListEl.innerHTML = `<p class="calc-list__empty">Loading calculators…</p>`;
      return;
    }
    const keys = Object.keys(CALCULATORS);
    if (!keys.length) {
      calcListEl.innerHTML = `<p class="calc-list__empty">No calculators published yet.</p>`;
      return;
    }
    calcListEl.innerHTML = keys.map((k) => calcCardHtml(CALCULATORS[k])).join("");
  }

  // No calculator here ever persists a value (no localStorage, no
  // module-level cache) — closing one discards it, reopening always starts
  // blank, so a value never carries over from one patient to the next.
  function renderCalculatorInto(mountEl, calc) {
    const isOpen = !mountEl.hidden;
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
    const box = document.createElement("div");
    box.className = "calc-box";

    // Plain items are independent checkboxes; an item with kind: "radio" is
    // a mutually-exclusive set of options (e.g. CHA₂DS₂-VASc's age bands)
    // rendered as a labelled group sharing one unique `name`.
    const list = document.createElement("div");
    list.className = "calc-items";
    let idx = 0;
    calc.items.forEach((item) => {
      if (item.kind === "radio") {
        const fs = document.createElement("fieldset");
        fs.className = "calc-radio-group";
        const legend = document.createElement("legend");
        legend.textContent = item.label + (item.needsAuthor ? " *" : "");
        fs.appendChild(legend);
        const groupName = "calc-" + calc.id + "-group-" + idx++;
        item.options.forEach((opt) => {
          const row = document.createElement("label");
          row.className = "calc-item calc-item--radio";
          const rb = document.createElement("input");
          rb.type = "radio";
          rb.name = groupName;
          rb.dataset.points = String(opt.points);
          row.appendChild(rb);
          const span = document.createElement("span");
          span.textContent = opt.label;
          row.appendChild(span);
          fs.appendChild(row);
        });
        list.appendChild(fs);
      } else {
        const row = document.createElement("label");
        row.className = "calc-item";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.dataset.points = String(item.points);
        cb.id = "calc-" + calc.id + "-" + idx++;
        row.appendChild(cb);
        const span = document.createElement("span");
        span.textContent = item.label + (item.needsAuthor ? " *" : "");
        row.appendChild(span);
        list.appendChild(row);
      }
    });
    box.appendChild(list);

    const total = document.createElement("p");
    total.className = "calc-total";
    function updateTotal() {
      let sum = 0;
      list.querySelectorAll("input[type=checkbox]:checked, input[type=radio]:checked").forEach((el) => {
        sum += Number(el.dataset.points) || 0;
      });
      total.textContent = "Total: " + sum + (calc.maxScore ? " / " + calc.maxScore : "");
    }
    list.addEventListener("change", updateTotal);
    updateTotal();
    box.appendChild(total);

    if (calc.interpretation) {
      const note = document.createElement("p");
      note.className = "calc-note";
      note.textContent = calc.interpretation;
      box.appendChild(note);
    }
    if (calc.items.some((item) => item.needsAuthor)) {
      const flag = document.createElement("p");
      flag.className = "calc-flag";
      flag.textContent =
        "* Exact threshold wording is ambiguous across sources for this item; flagged for author confirmation.";
      box.appendChild(flag);
    }
    if (calc.source && calc.source.text) {
      const src = document.createElement("p");
      src.className = "calc-source";
      src.innerHTML =
        calc.source.text +
        (calc.source.url
          ? ' <a href="' + calc.source.url + '" target="_blank" rel="noopener">' + calc.source.url + "</a>"
          : "");
      box.appendChild(src);
    }

    mountEl.innerHTML = "";
    mountEl.appendChild(box);
  }

  /* ---- burn-fluid-tbsa: Parkland / ABA body-region picker ----
     Ported from calculator-widget.js's copy of the same calc.type (see
     that file's own comment for the design rationale, including the
     explicit-save workflow, two-column layout and editable override)
     — duplicated here rather than shared, same as
     renderAdditiveScoreCalculator above, since this hub is
     independently deployed from every tool repo. */
  const BURN_SVGNS = "http://www.w3.org/2000/svg";

  const BURN_PROPORTIONS = {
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

  const burnAgeBandToTemplate = (ageBandId) => (ageBandId === "adult" ? "adult" : "pediatric");

  // A rounded-rect attribute helper: rx/ry are capped to a fraction of the
  // smaller side so a narrow segment (a forearm) doesn't turn into a
  // stadium/pill shape. Used throughout burnBuildShapes below to soften
  // the figure's corners.
  function burnRoundedRectAttrs(x, y, w, h, roundFrac) {
    const r = Math.min(w, h) * (roundFrac == null ? 0.32 : roundFrac);
    return { x, y, width: w, height: h, rx: r, ry: r };
  }

  // One original, schematic body outline per age template, built from
  // scratch for this calculator — not traced from any printed
  // Lund-Browder chart or reference image. Rounded-rect limbs and a
  // curved (quadratic-Bezier) trunk outline keep the figure from reading
  // as sharp-cornered blocks. Front and back views reuse the same
  // outline; only the trunk accessory (genitalia vs. buttocks) and which
  // regionId the trunk itself maps to differ between the two.
  function burnBuildShapes(p, view) {
    const cx = 100;
    const shapes = [];

    shapes.push({ regionId: "head", side: null, tag: "ellipse",
      attrs: { cx, cy: p.headCy, rx: p.headR, ry: p.headR * 1.05 } });
    shapes.push({ regionId: "neck", side: null, tag: "rect",
      attrs: burnRoundedRectAttrs(cx - p.neckHalfW, p.neckTop, p.neckHalfW * 2, p.neckBot - p.neckTop, 0.4) });

    // Trunk: rounded shoulders with a gentle inward taper to the waist,
    // drawn with quadratic-Bezier corners instead of sharp miters.
    const shoulderCurve = (p.waistY - p.shoulderY) * 0.18;
    const trunkPath = [
      "M", cx - p.trunkHalfWTop, p.shoulderY + shoulderCurve,
      "Q", cx - p.trunkHalfWTop, p.shoulderY, cx - p.trunkHalfWTop * 0.6, p.shoulderY,
      "L", cx + p.trunkHalfWTop * 0.6, p.shoulderY,
      "Q", cx + p.trunkHalfWTop, p.shoulderY, cx + p.trunkHalfWTop, p.shoulderY + shoulderCurve,
      "L", cx + p.trunkHalfWBot, p.waistY - shoulderCurve * 0.5,
      "Q", cx + p.trunkHalfWBot, p.waistY, cx + p.trunkHalfWBot * 0.85, p.waistY,
      "L", cx - p.trunkHalfWBot * 0.85, p.waistY,
      "Q", cx - p.trunkHalfWBot, p.waistY, cx - p.trunkHalfWBot, p.waistY - shoulderCurve * 0.5,
      "Z"
    ].join(" ");
    shapes.push({ regionId: view === "front" ? "trunk-ant" : "trunk-post", side: null, tag: "path", attrs: { d: trunkPath } });

    if (view === "front") {
      shapes.push({ regionId: "genitalia", side: null, tag: "rect",
        attrs: burnRoundedRectAttrs(cx - 6, p.hipAccessoryY0, 12, p.hipAccessoryY1 - p.hipAccessoryY0, 0.3) });
    } else {
      shapes.push({ regionId: "buttock", side: "L", tag: "rect",
        attrs: burnRoundedRectAttrs(cx - p.trunkHalfWBot, p.hipAccessoryY0, p.trunkHalfWBot - 2, p.hipAccessoryY1 - p.hipAccessoryY0, 0.3) });
      shapes.push({ regionId: "buttock", side: "R", tag: "rect",
        attrs: burnRoundedRectAttrs(cx + 2, p.hipAccessoryY0, p.trunkHalfWBot - 2, p.hipAccessoryY1 - p.hipAccessoryY0, 0.3) });
    }

    [["L", -1], ["R", 1]].forEach(([side, dir]) => {
      const armCx = cx + dir * (p.trunkHalfWTop + p.armGap + p.upperArmHalfW);
      shapes.push({ regionId: "upper-arm", side, tag: "rect",
        attrs: burnRoundedRectAttrs(armCx - p.upperArmHalfW, p.shoulderY, p.upperArmHalfW * 2, p.upperArmBot - p.shoulderY, 0.35) });
      shapes.push({ regionId: "forearm", side, tag: "rect",
        attrs: burnRoundedRectAttrs(armCx - p.forearmHalfW, p.upperArmBot, p.forearmHalfW * 2, p.forearmBot - p.upperArmBot, 0.35) });
      shapes.push({ regionId: "hand", side, tag: "ellipse",
        attrs: { cx: armCx, cy: (p.forearmBot + p.handBot) / 2, rx: p.handHalfW, ry: (p.handBot - p.forearmBot) / 2 } });
    });

    [["L", -1], ["R", 1]].forEach(([side, dir]) => {
      const legInnerX = cx + dir * 3;
      const legCx = cx + dir * (3 + p.thighHalfW);
      const thighAttrs = dir < 0
        ? burnRoundedRectAttrs(legCx - p.thighHalfW, p.waistY, p.thighHalfW * 2 - 3, p.thighBot - p.waistY, 0.28)
        : burnRoundedRectAttrs(legInnerX, p.waistY, p.thighHalfW * 2 - 3, p.thighBot - p.waistY, 0.28);
      shapes.push({ regionId: "thigh", side, tag: "rect", attrs: thighAttrs });
      const lowerLegAttrs = dir < 0
        ? burnRoundedRectAttrs(legCx - p.lowerLegHalfW, p.thighBot, p.lowerLegHalfW * 2, p.lowerLegBot - p.thighBot, 0.3)
        : burnRoundedRectAttrs(legInnerX + (p.thighHalfW - p.lowerLegHalfW), p.thighBot, p.lowerLegHalfW * 2, p.lowerLegBot - p.thighBot, 0.3);
      shapes.push({ regionId: "lower-leg", side, tag: "rect", attrs: lowerLegAttrs });
      shapes.push({ regionId: "foot", side, tag: "ellipse",
        attrs: { cx: legCx, cy: (p.lowerLegBot + p.footBot) / 2, rx: p.footHalfW, ry: (p.footBot - p.lowerLegBot) / 2 } });
    });

    return shapes;
  }

  const burnRegionDef = (calc, regionId) => calc.regions.find((r) => r.id === regionId) || null;
  const burnRegionFullPct = (calc, regionId, ageBandId) => {
    const def = burnRegionDef(calc, regionId);
    if (!def) return 0;
    return def.pctByAge ? def.pctByAge[ageBandId] : def.pct;
  };
  const burnRegionViewMaxPct = (calc, regionId, ageBandId) => {
    const def = burnRegionDef(calc, regionId);
    const full = burnRegionFullPct(calc, regionId, ageBandId);
    return def.splitAcrossViews ? full / 2 : full;
  };
  const burnRegionLabel = (calc, regionId) => {
    const def = burnRegionDef(calc, regionId);
    return def ? def.label : regionId;
  };
  const burnIsCompleteMark = (m) => !!(m && m.degree && m.fraction);
  const burnDegreeDef = (calc, degreeId) => calc.degreeOptions.find((d) => d.id === degreeId);
  // The chart-derived contribution %, before any manual override.
  const burnAutoContribPct = (calc, m, ageBandId) => burnRegionViewMaxPct(calc, m.regionId, ageBandId) * (m.fraction / 100);
  // What actually feeds the TBSA/fluid totals: the clinician's manual
  // override when one has been entered, otherwise the auto-computed value.
  const burnEffectiveContribPct = (calc, m, ageBandId) =>
    (m.overridePct != null) ? m.overridePct : burnAutoContribPct(calc, m, ageBandId);

  function burnSourceEl(src, prefixText) {
    const p = document.createElement("p");
    p.className = "calc-source";
    p.innerHTML =
      (prefixText ? prefixText + " " : "") + src.text +
      (src.url
        ? ' <a href="' + src.url + '" target="_blank" rel="noopener">' + src.url + "</a>"
        : " (no stable online link)");
    return p;
  }

  function renderBurnFluidCalculator(mountEl, calc) {
    const state = {
      ageBand: calc.defaultAgeBand || calc.ageBands[0].id,
      view: "front",
      weightKg: null,
      marks: {},       // key -> committed { degree, fraction, regionId, side, view, overridePct }
      draft: null,     // in-progress, not-yet-saved selection for state.editingKey
      editingKey: null
    };

    const box = document.createElement("div");
    box.className = "calc-box";

    const controlsRow = document.createElement("div");
    controlsRow.className = "calc-burn-controls";

    const ageLabel = document.createElement("label");
    ageLabel.textContent = "Age band: ";
    const ageSelect = document.createElement("select");
    calc.ageBands.forEach((ab) => {
      const opt = document.createElement("option");
      opt.value = ab.id; opt.textContent = ab.label;
      if (ab.id === state.ageBand) opt.selected = true;
      ageSelect.appendChild(opt);
    });
    ageSelect.addEventListener("change", () => { state.ageBand = ageSelect.value; redraw(); });
    ageLabel.appendChild(ageSelect);
    controlsRow.appendChild(ageLabel);

    const weightLabel = document.createElement("label");
    weightLabel.textContent = "Weight (kg): ";
    const weightInput = document.createElement("input");
    weightInput.type = "number";
    weightInput.min = "0";
    weightInput.step = "0.1";
    weightInput.addEventListener("input", () => {
      const v = parseFloat(weightInput.value);
      state.weightKg = (isFinite(v) && v > 0) ? v : null;
      updateTotals();
    });
    weightLabel.appendChild(weightInput);
    controlsRow.appendChild(weightLabel);

    // Two-column layout: diagram + region editor on the left, the live
    // marked-regions table, running totals, warnings and citations on the
    // right. Stacks to a single column on narrow (mobile) viewports via
    // style.css's media query. min-width:0 on both columns is
    // load-bearing — without it a flex child's default min-width:auto lets
    // an un-wrapped long citation URL force the column wider than its
    // container even though overflow-wrap is also set on .calc-note/
    // .calc-source.
    const layout = document.createElement("div");
    layout.className = "calc-burn-layout";
    const colLeft = document.createElement("div");
    colLeft.className = "calc-burn-col calc-burn-col--left";
    const colRight = document.createElement("div");
    colRight.className = "calc-burn-col calc-burn-col--right";

    colLeft.appendChild(controlsRow);

    const tabs = document.createElement("div");
    tabs.className = "calc-burn-tabs";
    const frontBtn = document.createElement("button"); frontBtn.type = "button"; frontBtn.textContent = "Front";
    const backBtn = document.createElement("button"); backBtn.type = "button"; backBtn.textContent = "Back";
    function setView(v) {
      state.view = v;
      frontBtn.classList.toggle("active", v === "front");
      backBtn.classList.toggle("active", v === "back");
      state.editingKey = null; state.draft = null;
      redraw();
    }
    frontBtn.addEventListener("click", () => setView("front"));
    backBtn.addEventListener("click", () => setView("back"));
    frontBtn.classList.add("active");
    tabs.appendChild(frontBtn); tabs.appendChild(backBtn);
    colLeft.appendChild(tabs);

    const diagramWrap = document.createElement("div");
    diagramWrap.className = "calc-burn-diagram";
    colLeft.appendChild(diagramWrap);

    const legend = document.createElement("div");
    legend.className = "calc-burn-legend";
    calc.degreeOptions.forEach((d) => {
      const item = document.createElement("span");
      item.className = "calc-burn-legend-item deg" + d.id;
      item.textContent = d.label;
      legend.appendChild(item);
    });
    colLeft.appendChild(legend);

    const editor = document.createElement("div");
    editor.className = "calc-burn-editor";
    colLeft.appendChild(editor);

    const markedTableWrap = document.createElement("div");
    colRight.appendChild(markedTableWrap);

    const totalsEl = document.createElement("div");
    totalsEl.className = "calc-burn-totals";
    colRight.appendChild(totalsEl);

    // Shown only when the marked 2nd+3rd-degree TBSA falls below the
    // extent at which formula-based IV resuscitation is the standard
    // approach (adult/paediatric thresholds come from calc data, sourced
    // from the same ABA 2024 guideline already cited below) — the
    // formula still computes a number below that extent, but it isn't a
    // clinical indication to start resuscitation at that size.
    const thresholdNoteEl = document.createElement("p");
    thresholdNoteEl.className = "calc-note";
    colRight.appendChild(thresholdNoteEl);

    const ageTenNoteEl = document.createElement("p");
    ageTenNoteEl.className = "calc-note";
    colRight.appendChild(ageTenNoteEl);

    const flagEl = document.createElement("p");
    flagEl.className = "calc-flag";
    flagEl.textContent = "⚠ " + calc.comorbidityWarning;
    colRight.appendChild(flagEl);

    const tbsaNote = document.createElement("p");
    tbsaNote.className = "calc-note";
    tbsaNote.textContent = calc.tbsaExclusionNote;
    colRight.appendChild(tbsaNote);

    colRight.appendChild(burnSourceEl(calc.tbsaSource, "TBSA chart:"));
    calc.formulas.forEach((f) => {
      colRight.appendChild(burnSourceEl(f.source, f.label + ":"));
      if (f.secondarySource) colRight.appendChild(burnSourceEl(f.secondarySource, "Plain-language summary:"));
    });

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "calc-burn-opt calc-burn-opt--reset";
    resetBtn.textContent = "Reset all";
    resetBtn.addEventListener("click", () => { state.marks = {}; state.editingKey = null; state.draft = null; redraw(); });
    colRight.appendChild(resetBtn);

    layout.appendChild(colLeft);
    layout.appendChild(colRight);
    box.appendChild(layout);

    mountEl.innerHTML = "";
    mountEl.appendChild(box);

    function openEditorFor(shape) {
      const key = shape.regionId + ":" + (shape.side || "mid") + ":" + state.view;
      state.editingKey = key;
      const existing = state.marks[key];
      state.draft = existing
        ? { degree: existing.degree, fraction: existing.fraction }
        : { degree: null, fraction: null };
      redraw();
    }

    function drawDiagram() {
      diagramWrap.innerHTML = "";
      const p = BURN_PROPORTIONS[burnAgeBandToTemplate(state.ageBand)];
      const svg = document.createElementNS(BURN_SVGNS, "svg");
      svg.setAttribute("viewBox", "0 0 200 " + p.viewH);
      svg.setAttribute("class", "calc-burn-svg");
      burnBuildShapes(p, state.view).forEach((shape) => {
        const el = document.createElementNS(BURN_SVGNS, shape.tag);
        Object.keys(shape.attrs).forEach((k) => el.setAttribute(k, shape.attrs[k]));
        const key = shape.regionId + ":" + (shape.side || "mid") + ":" + state.view;
        el.setAttribute("class", "calc-burn-region");
        el.setAttribute("data-key", key);
        const mark = state.marks[key];
        if (burnIsCompleteMark(mark)) {
          el.classList.add("has-value");
          el.classList.add("deg" + mark.degree);
        }
        if (state.editingKey === key) el.classList.add("editing");
        el.addEventListener("click", () => openEditorFor(shape));
        const title = document.createElementNS(BURN_SVGNS, "title");
        title.textContent = burnRegionLabel(calc, shape.regionId) +
          (shape.side ? " (" + (shape.side === "L" ? "left" : "right") + ")" : "") + " — " + state.view;
        el.appendChild(title);
        svg.appendChild(el);
      });
      diagramWrap.appendChild(svg);
    }

    function saveDraft(regionId, side, view) {
      if (!state.draft || !state.draft.degree || !state.draft.fraction) return;
      const key = regionId + ":" + (side || "mid") + ":" + view;
      state.marks[key] = {
        degree: state.draft.degree, fraction: state.draft.fraction,
        regionId, side, view, overridePct: null
      };
      redraw();
    }

    function drawEditor() {
      editor.innerHTML = "";
      if (!state.editingKey) {
        editor.textContent = "Click a body region above to mark burn degree and extent.";
        return;
      }
      const parts = state.editingKey.split(":");
      // The key's side segment is "mid" for an unpaired region; normalize
      // back to null so every consumer of a mark's .side can use one plain
      // truthy check.
      const regionId = parts[0], side = (parts[1] === "mid" ? null : parts[1]), view = parts[2];
      const label = burnRegionLabel(calc, regionId) + (side ? " (" + (side === "L" ? "left" : "right") + ")" : "") + " — " + view;
      const heading = document.createElement("div");
      heading.appendChild(document.createElement("strong")).textContent = "Editing: ";
      heading.appendChild(document.createTextNode(label));
      editor.appendChild(heading);

      const draft = state.draft || { degree: null, fraction: null };

      const degRow = document.createElement("div");
      degRow.className = "calc-burn-editor__row";
      calc.degreeOptions.forEach((d) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "calc-burn-opt" + (draft.degree === d.id ? " selected" : "");
        b.textContent = d.label;
        b.addEventListener("click", () => { draft.degree = d.id; redraw(); });
        degRow.appendChild(b);
      });
      editor.appendChild(degRow);

      const fracRow = document.createElement("div");
      fracRow.className = "calc-burn-editor__row";
      calc.fractionOptions.forEach((f) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "calc-burn-opt" + (draft.fraction === f ? " selected" : "");
        b.textContent = f + "%";
        b.addEventListener("click", () => { draft.fraction = f; redraw(); });
        fracRow.appendChild(b);
      });
      editor.appendChild(fracRow);

      const actionRow = document.createElement("div");
      actionRow.className = "calc-burn-editor__row";
      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "calc-burn-opt calc-burn-opt--primary";
      saveBtn.textContent = state.marks[state.editingKey] ? "Update" : "Save";
      saveBtn.disabled = !(draft.degree && draft.fraction);
      saveBtn.addEventListener("click", () => saveDraft(regionId, side, view));
      actionRow.appendChild(saveBtn);

      if (state.marks[state.editingKey]) {
        const clearBtn = document.createElement("button");
        clearBtn.type = "button"; clearBtn.className = "calc-burn-opt calc-burn-opt--reset";
        clearBtn.textContent = "Clear this region";
        clearBtn.addEventListener("click", () => {
          delete state.marks[state.editingKey];
          state.draft = { degree: null, fraction: null };
          redraw();
        });
        actionRow.appendChild(clearBtn);
      }
      editor.appendChild(actionRow);
    }

    function drawMarkedTable() {
      markedTableWrap.innerHTML = "";
      const keys = Object.keys(state.marks).filter((k) => burnIsCompleteMark(state.marks[k]));
      if (!keys.length) {
        const empty = document.createElement("p");
        empty.className = "calc-note";
        empty.textContent = "No regions saved yet.";
        markedTableWrap.appendChild(empty);
        return;
      }
      const table = document.createElement("table");
      table.className = "calc-burn-marked";
      const thead = document.createElement("tr");
      ["Region", "View", "Degree", "Extent", "Contributes %"].forEach((h) => {
        const th = document.createElement("th"); th.textContent = h; thead.appendChild(th);
      });
      table.appendChild(thead);
      keys.forEach((key) => {
        const m = state.marks[key];
        const tr = document.createElement("tr");
        const label = burnRegionLabel(calc, m.regionId) + (m.side ? " (" + m.side + ")" : "");
        const degLabel = burnDegreeDef(calc, m.degree).label;
        [label, m.view, degLabel, m.fraction + "%"].forEach((val) => {
          const td = document.createElement("td"); td.textContent = val; tr.appendChild(td);
        });
        const overrideTd = document.createElement("td");
        const overrideInput = document.createElement("input");
        overrideInput.type = "number"; overrideInput.min = "0"; overrideInput.max = "100"; overrideInput.step = "0.1";
        overrideInput.className = "calc-burn-override-input";
        overrideInput.value = burnEffectiveContribPct(calc, m, state.ageBand).toFixed(1);
        overrideInput.title = "Auto-computed from extent; type to override manually";
        overrideInput.addEventListener("input", () => {
          const v = parseFloat(overrideInput.value);
          m.overridePct = isFinite(v) ? v : null;
          updateTotals();
        });
        overrideTd.appendChild(overrideInput);
        tr.appendChild(overrideTd);
        table.appendChild(tr);
      });
      markedTableWrap.appendChild(table);
    }

    function updateTotals() {
      let tbsaFluid = 0, tbsaFirstDegree = 0;
      const completeKeys = Object.keys(state.marks).filter((k) => burnIsCompleteMark(state.marks[k]));
      completeKeys.forEach((key) => {
        const m = state.marks[key];
        const contrib = burnEffectiveContribPct(calc, m, state.ageBand);
        if (burnDegreeDef(calc, m.degree).countsTowardFluid) tbsaFluid += contrib;
        else tbsaFirstDegree += contrib;
      });

      totalsEl.innerHTML = "";
      const line = (text) => {
        totalsEl.appendChild(document.createTextNode(text));
        totalsEl.appendChild(document.createElement("br"));
      };
      line("TBSA (2nd+3rd degree): " + tbsaFluid.toFixed(1) + "%");
      line("1st-degree area (excluded from fluid calc): " + tbsaFirstDegree.toFixed(1) + "%");

      if (state.weightKg && tbsaFluid > 0) {
        calc.formulas.forEach((f) => {
          const total24 = f.mlPerKgPerPctTbsa * state.weightKg * tbsaFluid;
          if (f.firstPeriodFraction) {
            const firstPart = total24 * f.firstPeriodFraction;
            const secondPart = total24 - firstPart;
            line(f.label + ": " + Math.round(total24) + " mL over " + f.periodHours + "h — " +
              Math.round(firstPart) + " mL in first " + f.firstPeriodHours + "h (from time of injury), " +
              Math.round(secondPart) + " mL over remaining " + (f.periodHours - f.firstPeriodHours) + "h");
          } else {
            line(f.label + ": ~" + Math.round(total24) + " mL over " + f.periodHours + "h starting estimate — titrate to urine output " + f.titrateToUrineOutput);
          }
        });
      } else {
        line("Enter weight and save at least one 2nd/3rd-degree region to calculate fluid volumes.");
      }

      const threshold = state.ageBand === "adult" ? calc.resuscitationThresholdAdultPct : calc.resuscitationThresholdPediatricPct;
      const belowThreshold = completeKeys.length > 0 && threshold != null && tbsaFluid < threshold;
      thresholdNoteEl.style.display = belowThreshold ? "" : "none";
      thresholdNoteEl.textContent = belowThreshold ? calc.belowResuscitationThresholdNote : "";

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

  if (calcListEl) {
    renderCalculators();
    calcListEl.addEventListener("click", (e) => {
      const btn = e.target.closest(".calc-trigger");
      if (!btn) return;
      const calc = CALCULATORS && CALCULATORS[btn.dataset.calc];
      const mount = document.getElementById("calc-mount-" + btn.dataset.calc);
      if (calc && mount) renderCalculatorInto(mount, calc);
    });
  }

  chipsEl.addEventListener("click", (e) => {
    const b = e.target.closest("[data-filter]");
    if (!b) return;
    state.filter = b.dataset.filter;
    renderChips();
    render();
  });
  searchEl.addEventListener("input", (e) => {
    state.q = e.target.value.trim();
    render();
    renderContentHits();
  });
  // "toggle" does not bubble, so this only sees it via the capture phase —
  // the listener stays on #grid itself, so it survives every re-render.
  grid.addEventListener(
    "toggle",
    (e) => {
      const d = e.target.closest(".group");
      if (!d) return;
      const opened = loadOpened();
      opened[d.dataset.key] = d.open;
      saveOpened(opened);
    },
    true
  );
  // Event delegation: works for cards in the recent strip, the grouped
  // sections, and flat search/filter results alike, across every re-render.
  grid.addEventListener("click", (e) => {
    const card = e.target.closest(".card[data-id]");
    if (!card) return;
    recordView(card.dataset.id);
  });

  renderChips();
  render();
  renderContentHits();
})();
