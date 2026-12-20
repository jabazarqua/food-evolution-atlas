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
    activeGeorgiaOverlay: false,
    compareEpochA: DATA.epochs[0].id,
    compareEpochB: DATA.epochs[DATA.epochs.length - 1].id,
  };

  let map = null;
  let epochLayerGroup = null;
  let trailLayerGroup = null;
  let georgiaLayerGroup = null;
  let routeMarkerIndex = new Map();
  let georgiaMarkerIndex = new Map();
  let deferredInstallPrompt = null;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatEpochOrder(order) {
    return String(order ?? 0).padStart(2, "0");
  }

  function getMaxEpochOrder() {
    return DATA.epochs.reduce((max, ep) => Math.max(max, Number(ep.order ?? 0)), 0);
  }

  function getEpochById(id) {
    return DATA.epochs.find((ep) => ep.id === id) || DATA.epochs[0];
  }

  function getTrailById(id) {
    if (!id) return null;
    return (
      DATA.food_trails.find(
        (t) => t.id === id || t.id === `trail_${id}` || `trail_${t.id}` === id
      ) || null
    );
  }

  function renderClaimBadgesSafe(claimRefs, label) {
    if (
      window.FoodEvolutionUI &&
      typeof window.FoodEvolutionUI.renderClaimBadges === "function"
    ) {
      return window.FoodEvolutionUI.renderClaimBadges(claimRefs, label);
    }
    return "";
  }

  function initHeaderMeta() {
    document.getElementById("app-title").textContent = DATA.meta.title;
    document.getElementById("app-subtitle").textContent = DATA.meta.subtitle;
    document.getElementById("app-overview").textContent = DATA.meta.overview;

    const pillsHost = document.getElementById("sources-pills");
    pillsHost.innerHTML = (DATA.meta.sources_used || [])
      .map((s) => `<span class="source-pill">${escapeHtml(s)}</span>`)
      .join("");

    const evoSources = DATA.meta.evolution_sources;
    const evoWrap = document.getElementById("evolution-sources-wrap");
    const evoHost = document.getElementById("evolution-sources-pills");
    if (evoWrap && evoHost && Array.isArray(evoSources) && evoSources.length > 0) {
      evoWrap.classList.remove("is-hidden");
      evoHost.innerHTML = evoSources
        .map((s) => `<span class="source-pill source-pill-verified">✓ ${escapeHtml(s)}</span>`)
        .join("");
    }
  }

  function attachBaseTiles(targetMap) {
    const baseLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      {
        attribution: "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
        maxZoom: 16,
      }
    ).addTo(targetMap);

    const refLayer = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      {
        opacity: 0.55,
        maxZoom: 16,
      }
    ).addTo(targetMap);

    let fallbackApplied = false;
    baseLayer.once("tileerror", () => {
      if (fallbackApplied || !targetMap) return;
      fallbackApplied = true;
      targetMap.removeLayer(baseLayer);
      targetMap.removeLayer(refLayer);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        className: "osm-positron-fallback",
        maxZoom: 19,
      }).addTo(targetMap);
    });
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
      maxZoom: 9,
      worldCopyJump: true,
    });

    attachBaseTiles(map);

    epochLayerGroup = L.layerGroup().addTo(map);
    trailLayerGroup = L.layerGroup().addTo(map);
    georgiaLayerGroup = L.layerGroup().addTo(map);
  }

  function createNodeIcon(role) {
    let cls = "cwhf-marker cwhf-marker-hub";
    if (role === "origin") cls = "cwhf-marker cwhf-marker-origin";
    else if (role === "georgia") cls = "cwhf-marker cwhf-marker-georgia";
    else if (role === "gene") cls = "cwhf-marker cwhf-marker-gene";
    else if (role === "hpylori") cls = "cwhf-marker cwhf-marker-hpylori";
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
    if (georgiaLayerGroup) georgiaLayerGroup.clearLayers();
    routeMarkerIndex.clear();
    georgiaMarkerIndex.clear();

    const clearBtn = document.getElementById("btn-clear-trail");
    const trailLegend = document.getElementById("legend-trail-item");
    const georgiaLegend = document.getElementById("legend-georgia-item");
    const georgiaQuickBtn = document.getElementById("btn-toggle-georgia-map");
    const epoch = getEpochById(state.activeEpochId);
    const popupOpts = { maxWidth: 270 };

    if (georgiaQuickBtn) {
      georgiaQuickBtn.classList.toggle("is-active", state.activeGeorgiaOverlay);
      georgiaQuickBtn.setAttribute("aria-pressed", state.activeGeorgiaOverlay ? "true" : "false");
    }

    if (state.activeGeorgiaOverlay) {
      const geNodes = (DATA.evolution_layers && DATA.evolution_layers.georgia_nodes) || [];
      clearBtn.classList.remove("is-hidden");
      trailLegend.classList.add("is-hidden");
      if (georgiaLegend) georgiaLegend.classList.remove("is-hidden");

      const boundsPts = [];
      geNodes.forEach((node, idx) => {
        if (typeof node.lat !== "number" || typeof node.lng !== "number") return;
        const claimsHtml = renderClaimBadgesSafe(node.claim_refs);
        const marker = L.marker([node.lat, node.lng], {
          icon: createNodeIcon("georgia"),
        }).bindPopup(
          `<h4 class="popup-title">🇬🇪 ${escapeHtml(node.site_ka)}</h4>` +
            `<span class="popup-role">${escapeHtml(node.period_ka || "")}${node.category_ka ? ` • ${escapeHtml(node.category_ka)}` : ""}</span>` +
            `<p class="popup-detail">${escapeHtml(node.summary_ka || "")}</p>` +
            (node.evidence_ka
              ? `<p class="popup-detail popup-evidence"><strong>მტკიცებულება:</strong> ${escapeHtml(node.evidence_ka)}</p>`
              : "") +
            (claimsHtml ? `<div class="popup-claims">${claimsHtml}</div>` : ""),
          popupOpts
        );
        marker.addTo(georgiaLayerGroup);
        georgiaMarkerIndex.set(idx, marker);
        boundsPts.push([node.lat, node.lng]);
      });

      if (boundsPts.length === 1) {
        map.setView(boundsPts[0], 7);
      } else if (boundsPts.length > 1) {
        map.fitBounds(L.latLngBounds(boundsPts), { padding: [40, 40], maxZoom: 7 });
      } else {
        map.setView([41.8, 44.2], 7);
      }
      return;
    }

    if (georgiaLegend) georgiaLegend.classList.add("is-hidden");

    if (state.activeTrailId) {
      const trail = getTrailById(state.activeTrailId);
      if (!trail || !trail.origin) return;

      clearBtn.classList.remove("is-hidden");
      trailLegend.classList.remove("is-hidden");

      const trailColor = trail.color || "#c85a32";
      const boundsPts = [[trail.origin.lat, trail.origin.lng]];
      const originClaims = renderClaimBadgesSafe(trail.claim_refs);

      const originMarker = L.marker([trail.origin.lat, trail.origin.lng], {
        icon: createNodeIcon("origin"),
      }).bindPopup(
        `<h4 class="popup-title">${trail.icon ? `${escapeHtml(trail.icon)} ` : ""}${escapeHtml(trail.name)} — ${escapeHtml(trail.origin.name)}</h4>` +
          `<span class="popup-role">სამშობლო / წარმოშობის კერა • ${escapeHtml(trail.origin.period)}</span>` +
          `<p class="popup-detail">${escapeHtml(trail.evolutionary_impact)}</p>` +
          (originClaims ? `<div class="popup-claims">${originClaims}</div>` : ""),
        popupOpts
      );
      originMarker.addTo(trailLayerGroup);

      (trail.routes || []).forEach((route, idx) => {
        const arc = buildArcPoints([trail.origin.lat, trail.origin.lng], [route.lat, route.lng], 36);
        L.polyline(arc, {
          color: trailColor,
          weight: 2.6,
          opacity: 0.86,
          dashArray: "7 5",
        }).addTo(trailLayerGroup);

        const midIdx = Math.floor(arc.length * 0.6);
        const angle = computeArrowAngle(arc[midIdx - 1], arc[midIdx + 1]);
        const arrowIcon = L.divIcon({
          className: "",
          html: `<div class="cwhf-trail-arrow" style="color:${escapeHtml(trailColor)};transform: rotate(${angle.toFixed(1)}deg);">➤</div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        });
        L.marker(arc[midIdx], { icon: arrowIcon, interactive: false }).addTo(trailLayerGroup);

        const routeClaims = renderClaimBadgesSafe(route.claim_refs);
        const destMarker = L.marker([route.lat, route.lng], {
          icon: createNodeIcon("hub"),
        }).bindPopup(
          `<h4 class="popup-title">${escapeHtml(trail.name)} → ${escapeHtml(route.to_name)}</h4>` +
            `<span class="popup-role">${escapeHtml(route.period)}</span>` +
            `<p class="popup-detail">${escapeHtml(route.impact)}</p>` +
            (routeClaims ? `<div class="popup-claims">${routeClaims}</div>` : ""),
          popupOpts
        );
        destMarker.addTo(trailLayerGroup);
        routeMarkerIndex.set(idx, destMarker);
        boundsPts.push([route.lat, route.lng]);
      });

      map.fitBounds(L.latLngBounds(boundsPts), { padding: [36, 36], maxZoom: 5 });
      return;
    }

    clearBtn.classList.add("is-hidden");
    trailLegend.classList.add("is-hidden");

    const boundsPts = [];
    (epoch.map_nodes || []).forEach((node) => {
      const roleLabel =
        node.role === "origin" ? "წარმოშობის კერა (Origin)" : "ისტორიული / გავრცელების კვანძი (Hub)";
      const nodeClaims = renderClaimBadgesSafe(node.claim_refs);
      const marker = L.marker([node.lat, node.lng], {
        icon: createNodeIcon(node.role),
      }).bindPopup(
        `<h4 class="popup-title">${escapeHtml(node.name)}</h4>` +
          `<span class="popup-role">${escapeHtml(roleLabel)}</span>` +
          `<p class="popup-detail">${escapeHtml(node.detail)}</p>` +
          (nodeClaims ? `<div class="popup-claims">${nodeClaims}</div>` : ""),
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

  function renderGeorgiaOverlayCard() {
    const host = document.getElementById("georgia-overlay-card");
    if (!host) return;
    if (!state.activeGeorgiaOverlay) {
      host.classList.add("is-hidden");
      host.innerHTML = "";
      return;
    }

    const geNodes = (DATA.evolution_layers && DATA.evolution_layers.georgia_nodes) || [];
    const wheatNote = DATA.evolution_layers && DATA.evolution_layers.georgian_wheat_note;
    host.classList.remove("is-hidden");
    host.innerHTML = `
      <div class="trail-card-top">
        <div>
          <h3>🇬🇪 საქართველოს ფენა — კავკასიის საკვანძო კერები</h3>
          <span class="trail-meta-pill georgia-meta-pill">${geNodes.length} არქეოლოგიური და ევოლუციური კერა</span>
        </div>
        <div class="georgia-overlay-actions">
          <button type="button" class="btn-open-full-georgia" id="btn-open-full-georgia">სრული ჩანართი →</button>
          <button type="button" class="btn-close-trail" id="btn-close-georgia-overlay">დახურვა ✕</button>
        </div>
      </div>
      <div class="trail-routes-list">
        ${geNodes
          .map(
            (n, idx) => `
          <button type="button" class="route-stop-btn georgia-stop-btn" data-ge-idx="${idx}">
            <div class="route-stop-head">
              <span>${escapeHtml(n.site_ka)}</span>
              <span class="route-stop-period">${escapeHtml(n.period_ka || "")}</span>
            </div>
            <div class="route-stop-impact">${escapeHtml(n.summary_ka || "")}</div>
          </button>
        `
          )
          .join("")}
      </div>
      ${
        wheatNote
          ? `<div class="georgian-wheat-box">
              <div class="georgian-wheat-head">🌾 ${escapeHtml(wheatNote.title_ka || "ქართული ხორბალი")}</div>
              <p>${escapeHtml(wheatNote.summary_ka || "")}</p>
              ${renderClaimBadgesSafe(wheatNote.claim_refs)}
            </div>`
          : ""
      }
    `;

    const closeBtn = document.getElementById("btn-close-georgia-overlay");
    if (closeBtn) {
      closeBtn.addEventListener("click", () => {
        state.activeGeorgiaOverlay = false;
        renderGeorgiaOverlayCard();
        renderMapLayers();
      });
    }
    const fullBtn = document.getElementById("btn-open-full-georgia");
    if (fullBtn) {
      fullBtn.addEventListener("click", () => switchView("georgia"));
    }

    host.querySelectorAll(".georgia-stop-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-ge-idx"));
        const marker = georgiaMarkerIndex.get(idx);
        if (marker && map) {
          map.panTo(marker.getLatLng(), { animate: true });
          marker.openPopup();
        }
      });
    });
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

    const wheatNote = trail.georgian_wheat_note;
    const wheatBlock = wheatNote
      ? `
      <div class="georgian-wheat-box">
        <div class="georgian-wheat-head">🇬🇪 ${escapeHtml(wheatNote.title_ka || "ქართული ხორბლის ევოლუციური კვალი")}</div>
        <p>${escapeHtml(wheatNote.summary_ka || "")}</p>
        ${renderClaimBadgesSafe(wheatNote.claim_refs)}
      </div>
    `
      : "";

    const extraImpacts =
      trail.biological_impact || trail.cultural_impact
        ? `
      <div class="trail-dual-impacts">
        ${
          trail.biological_impact
            ? `<div class="trail-subimpact"><strong>ბიოლოგიური გავლენა:</strong> ${escapeHtml(trail.biological_impact)}</div>`
            : ""
        }
        ${
          trail.cultural_impact
            ? `<div class="trail-subimpact"><strong>კულტურული გავლენა:</strong> ${escapeHtml(trail.cultural_impact)}</div>`
            : ""
        }
      </div>
    `
        : "";

    host.classList.remove("is-hidden");
    host.innerHTML = `
      <div class="trail-card-top">
        <div>
          <h3>${trail.icon ? `${escapeHtml(trail.icon)} ` : ""}${escapeHtml(trail.name)} — გლობალური კვალი</h3>
          <span class="trail-meta-pill">${escapeHtml(trail.category || "")}</span>
        </div>
        <button type="button" class="btn-close-trail" id="btn-close-trail-card">დახურვა ✕</button>
      </div>
      ${
        trail.origin
          ? `<div class="trail-origin-box">
              <strong>სამშობლო:</strong> ${escapeHtml(trail.origin.name)} (${escapeHtml(trail.origin.period)})
            </div>`
          : ""
      }
      <p class="trail-impact-text">${escapeHtml(trail.summary || trail.evolutionary_impact || "")}</p>
      ${extraImpacts}
      <div class="trail-routes-list">
        ${(trail.routes || [])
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
      ${wheatBlock}
      ${renderClaimBadgesSafe(trail.claim_refs, "ვერიფიცირებული წყაროები:")}
      <p class="trail-source-ref"><strong>წყარო:</strong> ${escapeHtml(trail.source_ref || "")}</p>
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
        const label = t.icon ? `${t.icon} ${t.name}` : t.name;
        return `<button type="button" class="trail-chip${activeCls}" data-trail-id="${escapeHtml(t.id)}">${escapeHtml(label)}</button>`;
      })
      .join("");

    host.querySelectorAll(".trail-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const clickedId = btn.getAttribute("data-trail-id");
        state.activeGeorgiaOverlay = false;
        state.activeTrailId = state.activeTrailId === clickedId ? null : clickedId;
        renderTrailsBar();
        renderTrailCard();
        renderGeorgiaOverlayCard();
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
    document.getElementById("mobile-epoch-badge").textContent = `ეპოქა ${formatEpochOrder(epoch.order)} / ${formatEpochOrder(getMaxEpochOrder())}`;
    document.getElementById("mobile-epoch-period").textContent = epoch.period;
    document.getElementById("mobile-epoch-title").textContent = epoch.title;
    document.getElementById("mobile-epoch-thesis").textContent = epoch.short_thesis;
  }

  function renderInspector(epoch) {
    const host = document.getElementById("epoch-inspector");
    const layers = DATA.evolution_layers || null;

    const matchingGeNodes =
      layers && Array.isArray(layers.georgia_nodes)
        ? layers.georgia_nodes.filter((n) => n.epoch_id === epoch.id)
        : [];
    const matchingLoci =
      layers && layers.gene_culture && Array.isArray(layers.gene_culture.loci)
        ? layers.gene_culture.loci.filter(
            (l) => Array.isArray(l.epoch_ids) && l.epoch_ids.includes(epoch.id)
          )
        : [];

    const georgiaInlineBlock = matchingGeNodes.length
      ? `
        <div class="inspector-evo-callout callout-georgia">
          <div class="callout-head">
            <h4>🇬🇪 საქართველოს კერები ამ ეპოქაში</h4>
            <button type="button" class="btn-inline-link" data-jump-view="georgia">საქართველოს ფენა →</button>
          </div>
          ${matchingGeNodes
            .map(
              (n) => `
            <div class="callout-item">
              <div class="callout-item-title"><strong>${escapeHtml(n.site_ka)}</strong> · <span>${escapeHtml(n.period_ka || "")}</span></div>
              <p>${escapeHtml(n.summary_ka || "")}</p>
              ${renderClaimBadgesSafe(n.claim_refs)}
            </div>
          `
            )
            .join("")}
        </div>
      `
      : "";

    const lociInlineBlock = matchingLoci.length
      ? `
        <div class="inspector-evo-callout callout-gene">
          <div class="callout-head">
            <h4>🧬 დაკავშირებული გენი–კულტურის ადაპტაციები</h4>
            <button type="button" class="btn-inline-link" data-jump-view="gene-culture">ყველა გენი →</button>
          </div>
          <div class="tag-list">
            ${matchingLoci
              .map(
                (l) =>
                  `<button type="button" class="inline-locus-chip" data-jump-view="gene-culture" data-locus-id="${escapeHtml(l.id)}"><strong>${escapeHtml(l.gene)}</strong> — ${escapeHtml(l.selective_food_ka || l.title_ka)}</button>`
              )
              .join("")}
          </div>
        </div>
      `
      : "";

    const debateBlock = epoch.debate && epoch.debate.has_debate
      ? `
        <details class="inspector-accordion" open>
          <summary>
            <span>სამეცნიერო დისკუსია</span>
            <span class="accordion-chevron">▼</span>
          </summary>
          <div class="accordion-body">
            <p class="debate-topic">${escapeHtml(epoch.debate.topic)}</p>
            ${(epoch.debate.perspectives || [])
              .map(
                (p) => `
              <div class="perspective-card">
                <div class="perspective-label">${escapeHtml(p.label)}</div>
                <p class="perspective-text">${escapeHtml(p.text)}</p>
                ${Array.isArray(p.claim_refs) && p.claim_refs.length ? renderClaimBadgesSafe(p.claim_refs) : ""}
              </div>
            `
              )
              .join("")}
          </div>
        </details>
      `
      : "";

    const epochCitations = Array.isArray(epoch.citations) ? epoch.citations : [];
    const citationsBlock = epochCitations.length
      ? `
      <details class="inspector-accordion" open>
        <summary>
          <span>პირველწყაროები — ${epochCitations.length} მითითება</span>
          <span class="accordion-chevron">▼</span>
        </summary>
        <div class="accordion-body">
          ${epochCitations
            .map(
              (c) => `
            <div class="citation-card">
              <div class="citation-source">${escapeHtml(c.source)}</div>
              <p class="citation-excerpt">${escapeHtml(c.excerpt)}</p>
              ${
                Array.isArray(c.claim_refs) && c.claim_refs.length
                  ? renderClaimBadgesSafe(c.claim_refs)
                  : c.claim_ref
                    ? renderClaimBadgesSafe([c.claim_ref])
                    : ""
              }
            </div>
          `
            )
            .join("")}
        </div>
      </details>
    `
      : "";

    host.innerHTML = `
      <div>
        <div class="inspector-eyebrow">
          <span class="epoch-badge">ეპოქა ${formatEpochOrder(epoch.order)} / ${formatEpochOrder(getMaxEpochOrder())}</span>
          <span class="period-badge">${escapeHtml(epoch.period)}</span>
        </div>
        <h2 class="inspector-title">${escapeHtml(epoch.title)}</h2>
      </div>

      <blockquote class="thesis-quote">${escapeHtml(epoch.short_thesis)}</blockquote>
      <p class="inspector-summary">${escapeHtml(epoch.summary)}</p>
      ${renderClaimBadgesSafe(epoch.claim_refs, "ვერიფიცირებული მტკიცებები:")}

      <div>
        <h3 class="section-label">ძირითადი რაციონი</h3>
        <div class="tag-list">
          ${(epoch.dominant_foods || []).map((f) => `<span class="tag-item">${escapeHtml(f)}</span>`).join("")}
        </div>
      </div>

      <div>
        <h3 class="section-label">საკვანძო ტექნოლოგიები</h3>
        <div class="tag-list">
          ${(epoch.key_technologies || []).map((t) => `<span class="tag-item tag-tech">${escapeHtml(t)}</span>`).join("")}
        </div>
      </div>

      <div class="tradeoff-columns">
        <div class="tradeoff-panel panel-gains">
          <h4>რა მოვიგეთ</h4>
          <ul class="clean-list">
            ${(epoch.tradeoffs?.gains || []).map((g) => `<li>${escapeHtml(g)}</li>`).join("")}
          </ul>
        </div>
        <div class="tradeoff-panel panel-costs">
          <h4>რა დავკარგეთ / რისკები</h4>
          <ul class="clean-list">
            ${(epoch.tradeoffs?.costs || []).map((c) => `<li>${escapeHtml(c)}</li>`).join("")}
          </ul>
        </div>
      </div>

      <div class="diseases-panel">
        <h4>დამახასიათებელი დეფიციტები და დაავადებები</h4>
        <ul class="clean-list">
          ${(epoch.tradeoffs?.health_diseases || []).map((d) => `<li>${escapeHtml(d)}</li>`).join("")}
        </ul>
      </div>

      ${georgiaInlineBlock}
      ${lociInlineBlock}
      ${debateBlock}
      ${citationsBlock}
    `;

    host.querySelectorAll("[data-jump-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetView = btn.getAttribute("data-jump-view");
        const locusId = btn.getAttribute("data-locus-id");
        switchView(targetView);
        if (
          locusId &&
          window.FoodEvolutionUI &&
          typeof window.FoodEvolutionUI.focusLocus === "function"
        ) {
          window.FoodEvolutionUI.focusLocus(locusId);
        }
      });
    });
  }

  function renderStepper() {
    const host = document.getElementById("epoch-stepper");
    const currentIdx = DATA.epochs.findIndex((e) => e.id === state.activeEpochId);
    host.style.setProperty("--epoch-count", String(DATA.epochs.length));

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
              <span class="step-num">${formatEpochOrder(ep.order)}</span>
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
    state.activeGeorgiaOverlay = false;

    if (state.currentView !== "atlas") {
      switchView("atlas");
    }

    const epoch = getEpochById(epochId);
    renderStepper();
    renderMobileContext(epoch);
    renderTrailsBar();
    renderTrailCard();
    renderGeorgiaOverlayCard();
    renderMapLayers();
    renderAtlasMetrics(epoch);
    renderInspector(epoch);
  }

  function selectTrail(trailId) {
    const resolved = getTrailById(trailId);
    if (!resolved) return;
    state.activeGeorgiaOverlay = false;
    state.activeTrailId = resolved.id;
    if (state.currentView !== "atlas") {
      switchView("atlas");
    }
    renderTrailsBar();
    renderTrailCard();
    renderGeorgiaOverlayCard();
    renderMapLayers();
    const mapCard = document.querySelector(".map-card");
    if (mapCard) mapCard.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function toggleGeorgiaOverlay(forceState) {
    const next = typeof forceState === "boolean" ? forceState : !state.activeGeorgiaOverlay;
    state.activeGeorgiaOverlay = next;
    if (next) state.activeTrailId = null;
    if (state.currentView !== "atlas") {
      switchView("atlas");
    }
    renderTrailsBar();
    renderTrailCard();
    renderGeorgiaOverlayCard();
    renderMapLayers();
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
      .map((ep) => `<option value="${escapeHtml(ep.id)}">${formatEpochOrder(ep.order)}. ${escapeHtml(ep.title)} (${escapeHtml(ep.period)})</option>`)
      .join("");

    selA.innerHTML = optsHtml;
    selB.innerHTML = optsHtml;
    selA.value = state.compareEpochA;
    selB.value = state.compareEpochB;
  }

  function renderCompareView() {
    const epA = getEpochById(state.compareEpochA);
    const epB = getEpochById(state.compareEpochB);

    document.getElementById("compare-legend-a").textContent = `${formatEpochOrder(epA.order)}. ${epA.title}`;
    document.getElementById("compare-legend-b").textContent = `${formatEpochOrder(epB.order)}. ${epB.title}`;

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
              <span class="epoch-badge">${tag} • ${formatEpochOrder(epoch.order)}</span>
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

          ${
            epoch.citations && epoch.citations[0]
              ? `<div class="citation-card">
                  <div class="citation-source">${escapeHtml(epoch.citations[0].source)}</div>
                  <p class="citation-excerpt">${escapeHtml(epoch.citations[0].excerpt)}</p>
                </div>`
              : ""
          }
        </article>
      `
      )
      .join("");
  }

  const VIEW_CONTAINERS = {
    atlas: "atlas-view",
    compare: "compare-view",
    "gene-culture": "gene-culture-view",
    "log-time": "log-time-view",
    microbiome: "microbiome-view",
    georgia: "georgia-view",
  };

  function switchView(viewName) {
    if (!VIEW_CONTAINERS[viewName]) viewName = "atlas";
    state.currentView = viewName;

    const stepperBar = document.getElementById("epoch-stepper-bar");
    const mobileContext = document.getElementById("mobile-context-bar");

    Object.entries(VIEW_CONTAINERS).forEach(([key, elId]) => {
      const el = document.getElementById(elId);
      if (el) el.classList.toggle("is-hidden", key !== viewName);
    });

    const isAtlas = viewName === "atlas";
    if (stepperBar) stepperBar.classList.toggle("is-hidden", !isAtlas);
    if (mobileContext) mobileContext.classList.toggle("is-hidden", !isAtlas);

    document.querySelectorAll(".view-tab").forEach((btn) => {
      const active = btn.getAttribute("data-view") === viewName;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    if (viewName === "compare") {
      renderCompareView();
    } else if (viewName === "atlas") {
      if (map) {
        requestAnimationFrame(() => {
          map.invalidateSize();
          renderMapLayers();
        });
        setTimeout(() => {
          if (map) map.invalidateSize();
        }, 120);
      }
    } else if (
      window.FoodEvolutionUI &&
      typeof window.FoodEvolutionUI.onViewActivated === "function"
    ) {
      window.FoodEvolutionUI.onViewActivated(viewName);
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
    document.querySelectorAll(".view-tab").forEach((tabBtn) => {
      tabBtn.addEventListener("click", () => {
        const viewName = tabBtn.getAttribute("data-view");
        if (viewName) switchView(viewName);
      });
    });

    document.getElementById("btn-prev-epoch").addEventListener("click", () => stepEpoch(-1));
    document.getElementById("btn-next-epoch").addEventListener("click", () => stepEpoch(1));

    document.getElementById("btn-clear-trail").addEventListener("click", () => {
      state.activeTrailId = null;
      state.activeGeorgiaOverlay = false;
      renderTrailsBar();
      renderTrailCard();
      renderGeorgiaOverlayCard();
      renderMapLayers();
    });

    const georgiaQuickBtn = document.getElementById("btn-toggle-georgia-map");
    if (georgiaQuickBtn) {
      georgiaQuickBtn.addEventListener("click", () => toggleGeorgiaOverlay());
    }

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
        if (
          window.FoodEvolutionUI &&
          typeof window.FoodEvolutionUI.closeClaimModal === "function"
        ) {
          window.FoodEvolutionUI.closeClaimModal();
        }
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

  window.FoodEvolutionAtlas = {
    DATA,
    escapeHtml,
    formatEpochOrder,
    getEpochById,
    getTrailById,
    selectEpoch,
    selectTrail,
    switchView,
    toggleGeorgiaOverlay,
    attachBaseTiles,
    createNodeIcon,
    buildArcPoints,
    computeArrowAngle,
    rerenderInspector() {
      renderInspector(getEpochById(state.activeEpochId));
      renderTrailCard();
      renderGeorgiaOverlayCard();
    },
  };

  function bootstrap() {
    initHeaderMeta();
    initMap();
    renderCompareSelectors();
    bindGlobalEvents();
    initPWA();
    selectEpoch(state.activeEpochId);
    if (window.FoodEvolutionUI && typeof window.FoodEvolutionUI.init === "function") {
      window.FoodEvolutionUI.init();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
})();
