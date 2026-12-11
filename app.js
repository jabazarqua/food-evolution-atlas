(function () {
  "use strict";

  const DATA = window.FOOD_EVOLUTION_DATA;
  if (!DATA || !Array.isArray(DATA.epochs) || !Array.isArray(DATA.food_trails)) {
    throw new Error("FOOD_EVOLUTION_DATA არ არის ჩატვირთული ან სტრუქტურა არასწორია.");
  }

  const METRIC_DEFS = [
    {
      key: "caloric_stability",
      lines: ["კალორიული", "სტაბილურობა"],
      fullLabel: "კალორიული სტაბილურობა",
      kind: "positive",
    },
    {
      key: "diet_diversity",
      lines: ["რაციონის", "მრავალფეროვნება"],
      fullLabel: "რაციონის მრავალფეროვნება",
      kind: "positive",
    },
    {
      key: "population_capacity",
      lines: ["დემოგრაფიული", "ტევადობა"],
      fullLabel: "დემოგრაფიული ტევადობა",
      kind: "positive",
    },
    {
      key: "deficiency_risk",
      lines: ["დეფიციტის", "რისკი"],
      fullLabel: "დეფიციტის რისკი",
      kind: "risk",
    },
    {
      key: "surfeit_chronic_risk",
      lines: ["სიჭარბის /", "ქრონიკული რისკი"],
      fullLabel: "სიჭარბის / ქრონიკული რისკი",
      kind: "risk",
    },
  ];

  const state = {
    currentView: "atlas",
    activeEpochId: DATA.epochs[0].id,
    activeTrailId: null,
    compareEpochA: DATA.epochs[0].id,
    compareEpochB: DATA.epochs[DATA.epochs.length - 1].id,
  };

  let map = null;
  let epochLayerGroup = null;
  let trailLayerGroup = null;
  let routeMarkerIndex = new Map();
  let deferredInstallPrompt = null;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getEpochById(id) {
    return DATA.epochs.find((ep) => ep.id === id) || DATA.epochs[0];
  }

  function getTrailById(id) {
    return DATA.food_trails.find((t) => t.id === id) || null;
  }

  function initHeaderMeta() {
    document.getElementById("app-title").textContent = DATA.meta.title;
    document.getElementById("app-subtitle").textContent = DATA.meta.subtitle;
    document.getElementById("app-overview").textContent = DATA.meta.overview;

    const pillsHost = document.getElementById("sources-pills");
    pillsHost.innerHTML = DATA.meta.sources_used
      .map((s) => `<span class="source-pill">${escapeHtml(s)}</span>`)
      .join("");
  }

  function initMap() {
    if (typeof L === "undefined") {
      document.getElementById("map").innerHTML =
        '<div style="padding:24px;color:#9f4220;">Leaflet ბიბლიოთეკა ვერ ჩაიტვირთა.</div>';
      return;
    }

    map = L.map("map", {
      center: [24, 15],
      zoom: 2,
      minZoom: 2,
      maxZoom: 7,
      worldCopyJump: true,
    });

    const baseLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      {
        attribution: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
        maxZoom: 16,
      }
    ).addTo(map);

    const refLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      {
        opacity: 0.55,
        maxZoom: 16,
      }
    ).addTo(map);

    let fallbackApplied = false;
    baseLayer.once("tileerror", () => {
      if (fallbackApplied || !map) return;
      fallbackApplied = true;
      map.removeLayer(baseLayer);
      map.removeLayer(refLayer);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        className: "osm-positron-fallback",
        maxZoom: 19,
      }).addTo(map);
    });

    epochLayerGroup = L.layerGroup().addTo(map);
    trailLayerGroup = L.layerGroup().addTo(map);
  }

  function createNodeIcon(role) {
    const cls = role === "origin" ? "cwhf-marker cwhf-marker-origin" : "cwhf-marker cwhf-marker-hub";
    return L.divIcon({
      className: "",
      html: `<div class="${cls}"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
      popupAnchor: [0, -10],
    });
  }

  function buildArcPoints(fromLatLng, toLatLng, steps) {
    const [lat1, lng1] = fromLatLng;
    const [lat2, lng2] = toLatLng;
    const dLat = lat2 - lat1;
    const dLng = lng2 - lng1;
    const dist = Math.hypot(dLat, dLng);

    const midLat = (lat1 + lat2) / 2;
    const midLng = (lng1 + lng2) / 2;

    const offsetMag = Math.min(18, Math.max(4, dist * 0.2));
    const ctrlLat = Math.max(-78, Math.min(78, midLat + offsetMag));
    const ctrlLng = midLng;

    const pts = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const omt = 1 - t;
      const lat = omt * omt * lat1 + 2 * omt * t * ctrlLat + t * t * lat2;
      const lng = omt * omt * lng1 + 2 * omt * t * ctrlLng + t * t * lng2;
      pts.push([lat, lng]);
    }
    return pts;
  }

  function computeArrowAngle(p1, p2) {
    const dy = -(p2[0] - p1[0]);
    const dx = p2[1] - p1[1];
    return (Math.atan2(dy, dx) * 180) / Math.PI;
  }

  function renderMapLayers() {
    if (!map || !epochLayerGroup || !trailLayerGroup) return;

    epochLayerGroup.clearLayers();
    trailLayerGroup.clearLayers();
    routeMarkerIndex.clear();

    const clearBtn = document.getElementById("btn-clear-trail");
    const trailLegend = document.getElementById("legend-trail-item");
    const epoch = getEpochById(state.activeEpochId);
    const popupOpts = { maxWidth: 255 };

    if (state.activeTrailId) {
      const trail = getTrailById(state.activeTrailId);
      if (!trail) return;

      clearBtn.classList.remove("is-hidden");
      trailLegend.classList.remove("is-hidden");

      const boundsPts = [[trail.origin.lat, trail.origin.lng]];

      const originMarker = L.marker([trail.origin.lat, trail.origin.lng], {
        icon: createNodeIcon("origin"),
      }).bindPopup(
        `<h4 class="popup-title">${escapeHtml(trail.name)} — ${escapeHtml(trail.origin.name)}</h4>` +
          `<span class="popup-role">სამშობლო / წარმოშობის კერა • ${escapeHtml(trail.origin.period)}</span>` +
          `<p class="popup-detail">${escapeHtml(trail.evolutionary_impact)}</p>`,
        popupOpts
      );
      originMarker.addTo(trailLayerGroup);

      trail.routes.forEach((route, idx) => {
        const arc = buildArcPoints([trail.origin.lat, trail.origin.lng], [route.lat, route.lng], 36);
        L.polyline(arc, {
          color: "#c85a32",
          weight: 2.6,
          opacity: 0.86,
          dashArray: "7 5",
        }).addTo(trailLayerGroup);

        const midIdx = Math.floor(arc.length * 0.6);
        const angle = computeArrowAngle(arc[midIdx - 1], arc[midIdx + 1]);
        const arrowIcon = L.divIcon({
          className: "",
          html: `<div class="cwhf-trail-arrow" style="transform: rotate(${angle.toFixed(1)}deg);">➤</div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        });
        L.marker(arc[midIdx], { icon: arrowIcon, interactive: false }).addTo(trailLayerGroup);

        const destMarker = L.marker([route.lat, route.lng], {
          icon: createNodeIcon("hub"),
        }).bindPopup(
          `<h4 class="popup-title">${escapeHtml(trail.name)} → ${escapeHtml(route.to_name)}</h4>` +
            `<span class="popup-role">${escapeHtml(route.period)}</span>` +
            `<p class="popup-detail">${escapeHtml(route.impact)}</p>`,
          popupOpts
        );
        destMarker.addTo(trailLayerGroup);
        routeMarkerIndex.set(idx, destMarker);
        boundsPts.push([route.lat, route.lng]);
      });

      map.fitBounds(L.latLngBounds(boundsPts), { padding: [36, 36], maxZoom: 4 });
      return;
    }

    clearBtn.classList.add("is-hidden");
    trailLegend.classList.add("is-hidden");

    const boundsPts = [];
    epoch.map_nodes.forEach((node) => {
      const roleLabel =
        node.role === "origin" ? "წარმოშობის კერა (Origin)" : "ისტორიული / გავრცელების კვანძი (Hub)";
      const marker = L.marker([node.lat, node.lng], {
        icon: createNodeIcon(node.role),
      }).bindPopup(
        `<h4 class="popup-title">${escapeHtml(node.name)}</h4>` +
          `<span class="popup-role">${escapeHtml(roleLabel)}</span>` +
          `<p class="popup-detail">${escapeHtml(node.detail)}</p>`,
        popupOpts
      );
      marker.addTo(epochLayerGroup);
      boundsPts.push([node.lat, node.lng]);
    });

    if (boundsPts.length === 1) {
      map.setView(boundsPts[0], 4);
    } else if (boundsPts.length > 1) {
      map.fitBounds(L.latLngBounds(boundsPts), { padding: [38, 38], maxZoom: 4 });
    }
  }

  function renderTrailCard() {
    const host = document.getElementById("trail-card");
    if (!state.activeTrailId) {
      host.classList.add("is-hidden");
      host.innerHTML = "";
      return;
    }

    const trail = getTrailById(state.activeTrailId);
    if (!trail) {
      host.classList.add("is-hidden");
      return;
    }

    host.classList.remove("is-hidden");
    host.innerHTML = `
      <div class="trail-card-top">
        <div>
          <h3>${escapeHtml(trail.name)} — გლობალური კვალი</h3>
          <span class="trail-meta-pill">${escapeHtml(trail.category)}</span>
        </div>
        <button type="button" class="btn-close-trail" id="btn-close-trail-card">დახურვა ✕</button>
      </div>
      <div class="trail-origin-box">
        <strong>სამშობლო:</strong> ${escapeHtml(trail.origin.name)} (${escapeHtml(trail.origin.period)})
      </div>
      <p class="trail-impact-text">${escapeHtml(trail.evolutionary_impact)}</p>
      <div class="trail-routes-list">
        ${trail.routes
          .map(
            (r, idx) => `
          <button type="button" class="route-stop-btn" data-route-idx="${idx}">
            <div class="route-stop-head">
              <span>${escapeHtml(r.to_name)}</span>
              <span class="route-stop-period">${escapeHtml(r.period)}</span>
            </div>
            <div class="route-stop-impact">${escapeHtml(r.impact)}</div>
          </button>
        `
          )
          .join("")}
      </div>
      <p class="trail-source-ref"><strong>წყარო:</strong> ${escapeHtml(trail.source_ref)}</p>
    `;

    document.getElementById("btn-close-trail-card").addEventListener("click", () => {
      state.activeTrailId = null;
      renderTrailsBar();
      renderTrailCard();
      renderMapLayers();
    });

    host.querySelectorAll(".route-stop-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-route-idx"));
        const marker = routeMarkerIndex.get(idx);
        if (marker && map) {
          map.panTo(marker.getLatLng(), { animate: true });
          marker.openPopup();
        }
      });
    });
  }

  function renderTrailsBar() {
    const host = document.getElementById("food-trails-chips");
    host.innerHTML = DATA.food_trails
      .map((t) => {
        const activeCls = state.activeTrailId === t.id ? " is-active" : "";
        return `<button type="button" class="trail-chip${activeCls}" data-trail-id="${escapeHtml(t.id)}">${escapeHtml(t.name)}</button>`;
      })
      .join("");

    host.querySelectorAll(".trail-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const clickedId = btn.getAttribute("data-trail-id");
        state.activeTrailId = state.activeTrailId === clickedId ? null : clickedId;
        renderTrailsBar();
        renderTrailCard();
        renderMapLayers();
      });
    });
  }

  function renderRadarSVG(container, datasets, options) {
    const vbWidth = options.width || 520;
    const vbHeight = options.height || 350;
    const cx = vbWidth / 2;
    const cy = vbHeight / 2 + 8;
    const radius = options.radius || 100;
    const levels = [20, 40, 60, 80, 100];
    const n = METRIC_DEFS.length;

    function polarPoint(index, val) {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / n;
      const r = (val / 100) * radius;
      return {
        x: cx + r * Math.cos(angle),
        y: cy + r * Math.sin(angle),
        angle,
      };
    }

    const gridPolygons = levels
      .map((lvl) => {
        const pts = METRIC_DEFS.map((_, i) => {
          const p = polarPoint(i, lvl);
          return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        }).join(" ");
        return `<polygon points="${pts}" fill="none" stroke="#ded6c6" stroke-width="1" />`;
      })
      .join("");

    const spokes = METRIC_DEFS.map((_, i) => {
      const p = polarPoint(i, 100);
      return `<line x1="${cx}" y1="${cy}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" stroke="#ded6c6" stroke-width="1" />`;
    }).join("");

    const scaleTicks = levels
      .map((lvl) => {
        const y = cy - (lvl / 100) * radius;
        return `<text x="${(cx + 5).toFixed(1)}" y="${(y + 3).toFixed(1)}" font-size="10" fill="#7c857f">${lvl}</text>`;
      })
      .join("");

    const labels = METRIC_DEFS.map((m, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const labelR = radius + 22;
      const lx = cx + labelR * Math.cos(angle);
      const ly = cy + labelR * Math.sin(angle);
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      let anchor = "middle";
      if (cosA > 0.25) anchor = "start";
      else if (cosA < -0.25) anchor = "end";

      const baseOffsetY = sinA < -0.5 ? -10 : sinA > 0.5 ? 10 : 0;
      const tspans = m.lines
        .map(
          (line, lineIdx) =>
            `<tspan x="${lx.toFixed(1)}" dy="${lineIdx === 0 ? 0 : 14}">${escapeHtml(line)}</tspan>`
        )
        .join("");

      return `<text x="${lx.toFixed(1)}" y="${(ly + baseOffsetY).toFixed(1)}" text-anchor="${anchor}" font-size="12.5" font-weight="600" fill="#2c332f">${tspans}</text>`;
    }).join("");

    const dataLayers = datasets
      .map((ds) => {
        const pts = METRIC_DEFS.map((m, i) => {
          const val = Number(ds.epoch.metrics[m.key] ?? 0);
          return { ...polarPoint(i, val), val, label: m.fullLabel };
        });

        const polyStr = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        const circles = pts
          .map(
            (p) =>
              `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="${ds.stroke}" stroke="#ffffff" stroke-width="1.6"><title>${escapeHtml(ds.epoch.title)} — ${escapeHtml(p.label)}: ${p.val}/100</title></circle>`
          )
          .join("");

        return `
          <g class="radar-series">
            <polygon points="${polyStr}" fill="${ds.fill}" fill-opacity="${ds.fillOpacity}" stroke="${ds.stroke}" stroke-width="2.4" stroke-linejoin="round" />
            ${circles}
          </g>
        `;
      })
      .join("");

    container.innerHTML = `
      <svg viewBox="0 0 ${vbWidth} ${vbHeight}" role="img" aria-label="კვების ევოლუციის 5-ღერძიანი დიაგრამა">
        ${gridPolygons}
        ${spokes}
        ${scaleTicks}
        ${dataLayers}
        ${labels}
      </svg>
    `;
  }

  function renderAtlasMetrics(epoch) {
    const radarHost = document.getElementById("atlas-radar");
    renderRadarSVG(
      radarHost,
      [
        {
          epoch,
          stroke: "#2d6a4f",
          fill: "#2d6a4f",
          fillOpacity: 0.24,
        },
      ],
      { width: 520, height: 350, radius: 100 }
    );

    const barsHost = document.getElementById("atlas-bars");
    barsHost.innerHTML = METRIC_DEFS.map((m) => {
      const val = Number(epoch.metrics[m.key] ?? 0);
      const fillCls = m.kind === "risk" ? "fill-risk" : "fill-positive";
      return `
        <div class="metric-bar-row">
          <div class="metric-bar-head">
            <span>${escapeHtml(m.fullLabel)}</span>
            <span>${val} / 100</span>
          </div>
          <div class="metric-bar-track">
            <div class="metric-bar-fill ${fillCls}" style="width: ${val}%"></div>
          </div>
        </div>
      `;
    }).join("");

    document.getElementById("metrics-note").textContent = epoch.metrics_note;
  }

  function renderMobileContext(epoch) {
    document.getElementById("mobile-epoch-badge").textContent = `ეპოქა 0${epoch.order} / 0${DATA.epochs.length}`;
    document.getElementById("mobile-epoch-period").textContent = epoch.period;
    document.getElementById("mobile-epoch-title").textContent = epoch.title;
    document.getElementById("mobile-epoch-thesis").textContent = epoch.short_thesis;
  }

  function renderInspector(epoch) {
    const host = document.getElementById("epoch-inspector");

    const debateBlock = epoch.debate && epoch.debate.has_debate
      ? `
        <details class="inspector-accordion" open>
          <summary>
            <span>სამეცნიერო დისკუსია (CWHF)</span>
            <span class="accordion-chevron">▼</span>
          </summary>
          <div class="accordion-body">
            <p class="debate-topic">${escapeHtml(epoch.debate.topic)}</p>
            ${epoch.debate.perspectives
              .map(
                (p) => `
              <div class="perspective-card">
                <div class="perspective-label">${escapeHtml(p.label)}</div>
                <p class="perspective-text">${escapeHtml(p.text)}</p>
              </div>
            `
              )
              .join("")}
          </div>
        </details>
      `
      : "";

    const citationsBlock = `
      <details class="inspector-accordion" open>
        <summary>
          <span>პირველწყაროები (CWHF) — ${epoch.citations.length} მითითება</span>
          <span class="accordion-chevron">▼</span>
        </summary>
        <div class="accordion-body">
          ${epoch.citations
            .map(
              (c) => `
            <div class="citation-card">
              <div class="citation-source">${escapeHtml(c.source)}</div>
              <p class="citation-excerpt">${escapeHtml(c.excerpt)}</p>
            </div>
          `
            )
            .join("")}
        </div>
      </details>
    `;

    host.innerHTML = `
      <div>
        <div class="inspector-eyebrow">
          <span class="epoch-badge">ეპოქა 0${epoch.order} / 0${DATA.epochs.length}</span>
          <span class="period-badge">${escapeHtml(epoch.period)}</span>
        </div>
        <h2 class="inspector-title">${escapeHtml(epoch.title)}</h2>
      </div>

      <blockquote class="thesis-quote">${escapeHtml(epoch.short_thesis)}</blockquote>
      <p class="inspector-summary">${escapeHtml(epoch.summary)}</p>

      <div>
        <h3 class="section-label">ძირითადი რაციონი</h3>
        <div class="tag-list">
          ${epoch.dominant_foods.map((f) => `<span class="tag-item">${escapeHtml(f)}</span>`).join("")}
        </div>
      </div>

      <div>
        <h3 class="section-label">საკვანძო ტექნოლოგიები</h3>
        <div class="tag-list">
          ${epoch.key_technologies.map((t) => `<span class="tag-item tag-tech">${escapeHtml(t)}</span>`).join("")}
        </div>
      </div>

      <div class="tradeoff-columns">
        <div class="tradeoff-panel panel-gains">
          <h4>რა მოვიგეთ</h4>
          <ul class="clean-list">
            ${epoch.tradeoffs.gains.map((g) => `<li>${escapeHtml(g)}</li>`).join("")}
          </ul>
        </div>
        <div class="tradeoff-panel panel-costs">
          <h4>რა დავკარგეთ / რისკები</h4>
          <ul class="clean-list">
            ${epoch.tradeoffs.costs.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}
          </ul>
        </div>
      </div>

      <div class="diseases-panel">
        <h4>დამახასიათებელი დეფიციტები და დაავადებები (CWHF IV / VI)</h4>
        <ul class="clean-list">
          ${epoch.tradeoffs.health_diseases.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}
        </ul>
      </div>

      ${debateBlock}
      ${citationsBlock}
    `;
  }

  function renderStepper() {
    const host = document.getElementById("epoch-stepper");
    const currentIdx = DATA.epochs.findIndex((e) => e.id === state.activeEpochId);

    host.innerHTML = DATA.epochs
      .map((ep) => {
        const activeCls = ep.id === state.activeEpochId ? " is-active" : "";
        return `
          <button
            type="button"
            class="epoch-step-btn${activeCls}"
            data-epoch-id="${escapeHtml(ep.id)}"
            role="tab"
            aria-selected="${ep.id === state.activeEpochId ? "true" : "false"}"
          >
            <div class="step-meta-row">
              <span class="step-num">0${ep.order}</span>
              <span class="step-period">${escapeHtml(ep.period)}</span>
            </div>
            <div class="step-title">${escapeHtml(ep.title)}</div>
          </button>
        `;
      })
      .join("");

    document.getElementById("btn-prev-epoch").disabled = currentIdx <= 0;
    document.getElementById("btn-next-epoch").disabled = currentIdx >= DATA.epochs.length - 1;

    host.querySelectorAll(".epoch-step-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectEpoch(btn.getAttribute("data-epoch-id"));
      });
    });

    // Smoothly center active chip horizontally without jumping vertical scroll
    const activeBtn = host.querySelector(".epoch-step-btn.is-active");
    if (activeBtn && host.scrollWidth > host.clientWidth) {
      const targetLeft = activeBtn.offsetLeft - host.clientWidth / 2 + activeBtn.clientWidth / 2;
      host.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
    }
  }

  function selectEpoch(epochId) {
    if (!epochId) return;
    state.activeEpochId = epochId;
    state.activeTrailId = null;

    if (state.currentView !== "atlas") {
      switchView("atlas");
    }

    const epoch = getEpochById(epochId);
    renderStepper();
    renderMobileContext(epoch);
    renderTrailsBar();
    renderTrailCard();
    renderMapLayers();
    renderAtlasMetrics(epoch);
    renderInspector(epoch);
  }

  function stepEpoch(delta) {
    const idx = DATA.epochs.findIndex((e) => e.id === state.activeEpochId);
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < DATA.epochs.length) {
      selectEpoch(DATA.epochs[nextIdx].id);
    }
  }

  function renderCompareSelectors() {
    const selA = document.getElementById("select-epoch-a");
    const selB = document.getElementById("select-epoch-b");
    const optsHtml = DATA.epochs
      .map((ep) => `<option value="${escapeHtml(ep.id)}">0${ep.order}. ${escapeHtml(ep.title)} (${escapeHtml(ep.period)})</option>`)
      .join("");

    selA.innerHTML = optsHtml;
    selB.innerHTML = optsHtml;
    selA.value = state.compareEpochA;
    selB.value = state.compareEpochB;
  }

  function renderCompareView() {
    const epA = getEpochById(state.compareEpochA);
    const epB = getEpochById(state.compareEpochB);

    document.getElementById("compare-legend-a").textContent = `0${epA.order}. ${epA.title}`;
    document.getElementById("compare-legend-b").textContent = `0${epB.order}. ${epB.title}`;

    renderRadarSVG(
      document.getElementById("compare-radar"),
      [
        { epoch: epA, stroke: "#2d6a4f", fill: "#2d6a4f", fillOpacity: 0.2 },
        { epoch: epB, stroke: "#c85a32", fill: "#c85a32", fillOpacity: 0.2 },
      ],
      { width: 520, height: 350, radius: 100 }
    );

    const diffHost = document.getElementById("compare-metrics-diff");
    diffHost.innerHTML = METRIC_DEFS.map((m) => {
      const valA = Number(epA.metrics[m.key] ?? 0);
      const valB = Number(epB.metrics[m.key] ?? 0);
      const delta = valB - valA;
      const deltaStr = delta > 0 ? `+${delta}` : `${delta}`;

      return `
        <div class="diff-row">
          <div class="diff-row-head">
            <span>${escapeHtml(m.fullLabel)}</span>
            <span class="diff-delta">სხვაობა (B − A): ${deltaStr}</span>
          </div>
          <div class="diff-bars-pair">
            <div class="diff-bar-line">
              <span style="width:18px;font-weight:700;color:#1f4d39;">A</span>
              <div class="metric-bar-track">
                <div class="metric-bar-fill" style="width:${valA}%;background:#2d6a4f;"></div>
              </div>
              <span class="diff-val">${valA}</span>
            </div>
            <div class="diff-bar-line">
              <span style="width:18px;font-weight:700;color:#9f4220;">B</span>
              <div class="metric-bar-track">
                <div class="metric-bar-fill" style="width:${valB}%;background:#c85a32;"></div>
              </div>
              <span class="diff-val">${valB}</span>
            </div>
          </div>
        </div>
      `;
    }).join("");

    const colsHost = document.getElementById("compare-side-by-side");
    colsHost.innerHTML = [
      { epoch: epA, tag: "ეპოქა A", cls: "compare-col-a" },
      { epoch: epB, tag: "ეპოქა B", cls: "compare-col-b" },
    ]
      .map(
        ({ epoch, tag, cls }) => `
        <article class="card compare-col-card ${cls}">
          <div>
            <div class="inspector-eyebrow">
              <span class="epoch-badge">${tag} • 0${epoch.order}</span>
              <span class="period-badge">${escapeHtml(epoch.period)}</span>
            </div>
            <h3 class="inspector-title">${escapeHtml(epoch.title)}</h3>
          </div>

          <blockquote class="thesis-quote">${escapeHtml(epoch.short_thesis)}</blockquote>

          <div>
            <h4 class="section-label">ძირითადი რაციონი</h4>
            <div class="tag-list">
              ${epoch.dominant_foods.map((f) => `<span class="tag-item">${escapeHtml(f)}</span>`).join("")}
            </div>
          </div>

          <div>
            <h4 class="section-label">საკვანძო ტექნოლოგიები</h4>
            <div class="tag-list">
              ${epoch.key_technologies.map((t) => `<span class="tag-item tag-tech">${escapeHtml(t)}</span>`).join("")}
            </div>
          </div>

          <div class="tradeoff-panel panel-gains">
            <h4>რა მოვიგეთ</h4>
            <ul class="clean-list">
              ${epoch.tradeoffs.gains.map((g) => `<li>${escapeHtml(g)}</li>`).join("")}
            </ul>
          </div>

          <div class="tradeoff-panel panel-costs">
            <h4>რა დავკარგეთ / რისკები</h4>
            <ul class="clean-list">
              ${epoch.tradeoffs.costs.map((c) => `<li>${escapeHtml(c)}</li>`).join("")}
            </ul>
          </div>

          <div class="diseases-panel">
            <h4>დაავადებებისა და დეფიციტების პროფილი</h4>
            <ul class="clean-list">
              ${epoch.tradeoffs.health_diseases.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}
            </ul>
          </div>

          <div class="citation-card">
            <div class="citation-source">${escapeHtml(epoch.citations[0].source)}</div>
            <p class="citation-excerpt">${escapeHtml(epoch.citations[0].excerpt)}</p>
          </div>
        </article>
      `
      )
      .join("");
  }

  function switchView(viewName) {
    state.currentView = viewName;
    const atlasEl = document.getElementById("atlas-view");
    const compareEl = document.getElementById("compare-view");
    const stepperBar = document.getElementById("epoch-stepper-bar");
    const mobileContext = document.getElementById("mobile-context-bar");
    const btnAtlas = document.getElementById("btn-view-atlas");
    const btnCompare = document.getElementById("btn-view-compare");

    if (viewName === "compare") {
      atlasEl.classList.add("is-hidden");
      stepperBar.classList.add("is-hidden");
      mobileContext.classList.add("is-hidden");
      compareEl.classList.remove("is-hidden");
      btnAtlas.classList.remove("is-active");
      btnAtlas.setAttribute("aria-pressed", "false");
      btnCompare.classList.add("is-active");
      btnCompare.setAttribute("aria-pressed", "true");
      renderCompareView();
    } else {
      compareEl.classList.add("is-hidden");
      atlasEl.classList.remove("is-hidden");
      stepperBar.classList.remove("is-hidden");
      mobileContext.classList.remove("is-hidden");
      btnCompare.classList.remove("is-active");
      btnCompare.setAttribute("aria-pressed", "false");
      btnAtlas.classList.add("is-active");
      btnAtlas.setAttribute("aria-pressed", "true");

      if (map) {
        requestAnimationFrame(() => {
          map.invalidateSize();
          renderMapLayers();
        });
        setTimeout(() => {
          if (map) map.invalidateSize();
        }, 120);
      }
    }
  }

  function openInstallModal() {
    const modal = document.getElementById("install-modal");
    modal.classList.remove("is-hidden");
  }

  function closeInstallModal() {
    const modal = document.getElementById("install-modal");
    modal.classList.add("is-hidden");
  }

  function initPWA() {
    const installBtn = document.getElementById("btn-install-app");
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

    if (isStandalone && installBtn) {
      installBtn.classList.add("is-hidden");
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      if (installBtn) installBtn.classList.add("is-hidden");
      closeInstallModal();
    });

    if (installBtn) {
      installBtn.addEventListener("click", async () => {
        if (deferredInstallPrompt) {
          deferredInstallPrompt.prompt();
          await deferredInstallPrompt.userChoice;
          deferredInstallPrompt = null;
        } else {
          openInstallModal();
        }
      });
    }

    const closeBtn = document.getElementById("btn-close-install-modal");
    const modalBackdrop = document.getElementById("install-modal");
    if (closeBtn) closeBtn.addEventListener("click", closeInstallModal);
    if (modalBackdrop) {
      modalBackdrop.addEventListener("click", (e) => {
        if (e.target === modalBackdrop) closeInstallModal();
      });
    }

    // Register Service Worker only on HTTP(S)/localhost, preserving zero errors on file://
    const canRegisterSW =
      "serviceWorker" in navigator &&
      (window.location.protocol === "https:" ||
        window.location.hostname === "localhost" ||
        window.location.hostname === "127.0.0.1");

    if (canRegisterSW) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      });
    }
  }

  function bindGlobalEvents() {
    document.getElementById("btn-view-atlas").addEventListener("click", () => switchView("atlas"));
    document.getElementById("btn-view-compare").addEventListener("click", () => switchView("compare"));

    document.getElementById("btn-prev-epoch").addEventListener("click", () => stepEpoch(-1));
    document.getElementById("btn-next-epoch").addEventListener("click", () => stepEpoch(1));

    document.getElementById("btn-clear-trail").addEventListener("click", () => {
      state.activeTrailId = null;
      renderTrailsBar();
      renderTrailCard();
      renderMapLayers();
    });

    document.querySelectorAll(".quick-jump-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        const selector = pill.getAttribute("data-target");
        const targetEl = selector && document.querySelector(selector);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    document.getElementById("select-epoch-a").addEventListener("change", (e) => {
      state.compareEpochA = e.target.value;
      renderCompareView();
    });

    document.getElementById("select-epoch-b").addEventListener("change", (e) => {
      state.compareEpochB = e.target.value;
      renderCompareView();
    });

    document.getElementById("btn-swap-compare").addEventListener("click", () => {
      const tmp = state.compareEpochA;
      state.compareEpochA = state.compareEpochB;
      state.compareEpochB = tmp;
      document.getElementById("select-epoch-a").value = state.compareEpochA;
      document.getElementById("select-epoch-b").value = state.compareEpochB;
      renderCompareView();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeInstallModal();
        return;
      }
      if (state.currentView !== "atlas") return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        stepEpoch(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepEpoch(-1);
      }
    });
  }

  function bootstrap() {
    initHeaderMeta();
    initMap();
    renderCompareSelectors();
    bindGlobalEvents();
    initPWA();
    selectEpoch(state.activeEpochId);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
})();
