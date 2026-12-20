(function () {
  "use strict";

  const atlas = window.FoodEvolutionAtlas;
  if (!atlas || !atlas.DATA) {
    return;
  }

  const DATA = atlas.DATA;
  const escapeHtml = atlas.escapeHtml;

  let initialized = false;
  let gcMap = null;
  let gcLayerGroup = null;
  let gcMarkerByKey = new Map();
  let gcFilter = "ALL";

  let hpMap = null;
  let hpLayerGroup = null;
  let hpMarkerByIdx = new Map();

  let geMap = null;
  let geLayerGroup = null;
  let geMarkerByIdx = new Map();
  let geCategoryFilter = "ALL";

  let activeLogMilestoneIdx = 0;

  const renderedViews = new Set();

  function getLayers() {
    return DATA.evolution_layers && typeof DATA.evolution_layers === "object"
      ? DATA.evolution_layers
      : null;
  }

  function getLedger() {
    const layers = getLayers();
    return layers && layers.claim_ledger && typeof layers.claim_ledger === "object"
      ? layers.claim_ledger
      : {};
  }

  function getStatusMeta(status) {
    switch (status) {
      case "VERIFIED":
        return {
          cls: "status-verified",
          icon: "✓",
          shortLabel: "დადასტურებული",
          fullLabel: "პირველწყაროთი დადასტურებული (VERIFIED)",
        };
      case "SYNTHESIS":
        return {
          cls: "status-synthesis",
          icon: "◈",
          shortLabel: "სინთეზი",
          fullLabel: "წყაროებზე დაფუძნებული სინთეზი (SYNTHESIS)",
        };
      case "GAP":
        return {
          cls: "status-gap",
          icon: "◌",
          shortLabel: "ხარვეზი (GAP)",
          fullLabel: "კორპუსში წყარო არ არის (GAP)",
        };
      default:
        return {
          cls: "status-unknown",
          icon: "•",
          shortLabel: status || "REF",
          fullLabel: status || "მითითება",
        };
    }
  }

  function renderClaimBadges(claimRefs, label) {
    if (!Array.isArray(claimRefs) || claimRefs.length === 0) return "";
    const ledger = getLedger();
    const uniqueRefs = Array.from(new Set(claimRefs.filter(Boolean)));
    if (!uniqueRefs.length) return "";

    const pills = uniqueRefs
      .map((cid) => {
        const entry = ledger[cid];
        const status = entry ? entry.status : "VERIFIED";
        const meta = getStatusMeta(status);
        const histTag = entry && entry.historical_idea_only ? " 📜" : "";
        const title = entry
          ? `${cid} — ${meta.fullLabel}${entry.source_file ? ` · ${entry.source_file}` : ""}`
          : `${cid} — წყაროს ნახვა`;
        return `<button type="button" class="claim-badge-btn ${meta.cls}" data-claim-id="${escapeHtml(cid)}" title="${escapeHtml(title)}"><span class="claim-badge-icon">${meta.icon}</span><span>${escapeHtml(cid)}${histTag}</span></button>`;
      })
      .join("");

    return `
      <div class="claim-badges-row">
        ${label ? `<span class="claim-badges-label">🔍 ${escapeHtml(label)}</span>` : ""}
        ${pills}
      </div>
    `;
  }

  function openClaimModal(claimId) {
    const modal = document.getElementById("claim-modal");
    const badgesEl = document.getElementById("claim-modal-badges");
    const titleEl = document.getElementById("claim-modal-title");
    const bodyEl = document.getElementById("claim-modal-body");
    if (!modal || !badgesEl || !titleEl || !bodyEl) return;

    const ledger = getLedger();
    const entry = ledger[claimId];

    if (!entry) {
      badgesEl.innerHTML = `<span class="claim-status-pill status-unknown">${escapeHtml(claimId)}</span>`;
      titleEl.textContent = "მტკიცება რეესტრში ვერ მოიძებნა";
      bodyEl.innerHTML = `<p class="modal-intro">მტკიცება <strong>${escapeHtml(claimId)}</strong> მიმდინარე <code>claim_ledger</code>-ში არ არის ჩატვირთული.</p>`;
      modal.classList.remove("is-hidden");
      return;
    }

    const st = getStatusMeta(entry.status);
    badgesEl.innerHTML = `
      <span class="claim-id-pill">${escapeHtml(entry.claim_id)}</span>
      <span class="claim-status-pill ${st.cls}">${st.icon} ${escapeHtml(st.fullLabel)}</span>
      ${
        entry.historical_idea_only
          ? `<span class="claim-status-pill status-historical">📜 იდეების ისტორია (historical_idea_only)</span>`
          : ""
      }
    `;

    titleEl.textContent =
      entry.status === "GAP"
        ? "კორპუსის ხარვეზი — პატიოსანი მონიშვნა"
        : entry.status === "SYNTHESIS"
          ? "სინთეზური ინტერპრეტაცია"
          : "ვერიფიცირებული პირველწყარო და ციტატა";

    let html = "";

    if (entry.historical_idea_only) {
      html += `
        <div class="claim-historical-warning">
          <strong>ისტორიული წყაროს შენიშვნა:</strong> ეს ჩანაწერი ეყრდნობა XIX საუკუნის კლასიკურ ნაშრომს (დარვინი / დე კანდოლი) და გამოიყენება <em>მხოლოდ იდეების ისტორიისთვის</em>, არა თანამედროვე ფაქტობრივ მტკიცებულებად.
        </div>
      `;
    }

    if (entry.georgian_text) {
      html += `
        <div class="claim-ka-box">
          <div class="claim-section-kicker">ქართული მტკიცება</div>
          <p>${escapeHtml(entry.georgian_text)}</p>
        </div>
      `;
    }

    if (entry.status === "VERIFIED") {
      const cites =
        Array.isArray(entry.citations) && entry.citations.length > 0
          ? entry.citations
          : entry.source_file || entry.verbatim_quote
            ? [
                {
                  source_file: entry.source_file,
                  locator: entry.locator,
                  verbatim_quote: entry.verbatim_quote,
                  pmcid: entry.pmcid,
                },
              ]
            : [];

      html += `<div class="claim-citations-list">`;
      cites.forEach((c, i) => {
        html += `
          <div class="claim-verbatim-card">
            <div class="claim-cite-meta">
              <span class="claim-source-file">📄 ${escapeHtml(c.source_file || "უცნობი ფაილი")}</span>
              ${c.locator ? `<span class="claim-locator-pill">${escapeHtml(c.locator)}</span>` : ""}
              ${c.pmcid ? `<span class="claim-pmcid-pill">${escapeHtml(c.pmcid)}</span>` : ""}
            </div>
            <blockquote class="claim-verbatim-quote">“${escapeHtml(c.verbatim_quote || "")}”</blockquote>
            ${cites.length > 1 ? `<div class="claim-cite-idx">ციტატა ${i + 1} / ${cites.length}</div>` : ""}
          </div>
        `;
      });
      html += `</div>`;
    } else if (entry.status === "SYNTHESIS") {
      const parents = Array.isArray(entry.derived_from_claims) ? entry.derived_from_claims : [];
      html += `
        <div class="claim-synthesis-box">
          <div class="claim-section-kicker">საფუძველი (დადასტურებული მშობელი მტკიცებები)</div>
          <p class="claim-synthesis-hint">ეს დასკვნა წარმოადგენს მკაფიოდ მონიშნულ სინთეზს შემდეგ ვერიფიცირებულ ფაქტებზე დაყრდნობით (დააკლიკეთ თითოეულს ზუსტი ციტატის სანახავად):</p>
          ${renderClaimBadges(parents)}
        </div>
      `;
    } else if (entry.status === "GAP") {
      html += `
        <div class="claim-gap-box">
          <div class="claim-section-kicker">რატომ არის მონიშნული როგორც GAP</div>
          <p>${escapeHtml(entry.gap_note || "ლოკალურ ვერიფიცირებულ კორპუსში პირველადი წყარო არ დევს; მონაცემი შეგნებულად არ შეივსო დაუდასტურებელი მეხსიერებით.")}</p>
        </div>
      `;
    }

    if (entry.clinical_rag_note) {
      html += `
        <div class="claim-clinical-note">
          <strong>🩺 კლინიკური RAG გადამოწმება:</strong> ${escapeHtml(entry.clinical_rag_note)}
        </div>
      `;
    }

    html += `
      <div class="claim-modal-footer-meta">
        <span>მოდული: <code>${escapeHtml(entry.module_id || "—")}</code></span>
        <span>სტატუსი: <strong>${escapeHtml(entry.status)}</strong></span>
      </div>
    `;

    bodyEl.innerHTML = html;
    modal.classList.remove("is-hidden");
  }

  function closeClaimModal() {
    const modal = document.getElementById("claim-modal");
    if (modal) modal.classList.add("is-hidden");
  }

  // =========================================================================
  // 1) Gene–Culture Coevolution View
  // =========================================================================
  function renderGeneCultureView() {
    const host = document.getElementById("gene-culture-view");
    const layers = getLayers();
    const gc = layers && layers.gene_culture;
    if (!host || !gc || !Array.isArray(gc.loci) || !gc.loci.length) return;

    const loci = gc.loci;
    const verifiedCount = loci.filter((l) => l.status !== "GAP").length;
    const gapCount = loci.filter((l) => l.status === "GAP").length;
    const adna = gc.adna_overview;

    host.innerHTML = `
      <section class="card evo-hero-card">
        <div class="card-header">
          <div>
            <p class="eyebrow">მოდული 01 • ვერიფიცირებული გენომური ადაპტაციები</p>
            <h2 class="card-title">🧬 ${escapeHtml(gc.title_ka || "გენებისა და კულტურის თანაევოლუცია")}</h2>
            <p class="card-subtitle">როგორ შეცვალა აგრარულმა, პასტორალურმა და კულინარიულმა ნიშებმა ადამიანის გენომი — წყაროების ზუსტი გადამოწმებით</p>
          </div>
          <div class="evo-filter-group" role="group" aria-label="სტატუსის ფილტრი">
            <button type="button" class="evo-filter-pill is-active" data-gc-filter="ALL">ყველა (${loci.length})</button>
            <button type="button" class="evo-filter-pill" data-gc-filter="VERIFIED">✓ დადასტურებული (${verifiedCount})</button>
            ${
              gapCount > 0
                ? `<button type="button" class="evo-filter-pill" data-gc-filter="GAP">◌ GAP ხარვეზი (${gapCount})</button>`
                : ""
            }
          </div>
        </div>

        ${
          adna
            ? `
          <div class="adna-banner">
            <div class="adna-banner-title">🦴 ${escapeHtml(adna.title_ka || "უძველესი დნმ (aDNA) მიმოხილვა")}</div>
            <p class="adna-banner-text">${escapeHtml(adna.summary_ka || "")}</p>
            ${renderClaimBadges(adna.claim_refs, "წყაროები:")}
          </div>
        `
            : ""
        }
      </section>

      <section class="card gc-map-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">ალელებისა და გენომური კვლევების გეოგრაფიული კერები</h3>
            <p class="card-subtitle">დააკლიკეთ მარკერს რუკაზე ან აირჩიეთ კერა ქვემოთ მოცემულ გენის ბარათში</p>
          </div>
          <span class="legend-item"><span class="dot dot-gene"></span> გენი–კულტურის კვლევის კერა</span>
        </div>
        <div id="gc-map" class="sub-leaflet-map" role="region" aria-label="გენი-კულტურის კერების რუკა"></div>
      </section>

      <section id="gc-loci-grid" class="gc-loci-grid"></section>
    `;

    host.querySelectorAll("[data-gc-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        gcFilter = btn.getAttribute("data-gc-filter") || "ALL";
        host.querySelectorAll("[data-gc-filter]").forEach((b) => {
          b.classList.toggle("is-active", b === btn);
        });
        renderGeneLociCards();
        renderGeneHotspotsMap();
      });
    });

    initGeneMap();
    renderGeneLociCards();
    renderGeneHotspotsMap();
    renderedViews.add("gene-culture");
  }

  function initGeneMap() {
    const el = document.getElementById("gc-map");
    if (!el || typeof L === "undefined") return;
    if (gcMap) {
      gcMap.remove();
      gcMap = null;
    }
    gcMap = L.map(el, {
      center: [30, 25],
      zoom: 2,
      minZoom: 2,
      maxZoom: 7,
      worldCopyJump: true,
    });
    atlas.attachBaseTiles(gcMap);
    gcLayerGroup = L.layerGroup().addTo(gcMap);
  }

  function getFilteredLoci() {
    const loci = (getLayers()?.gene_culture?.loci || []).slice();
    if (gcFilter === "VERIFIED") return loci.filter((l) => l.status !== "GAP");
    if (gcFilter === "GAP") return loci.filter((l) => l.status === "GAP");
    return loci;
  }

  function renderGeneHotspotsMap() {
    if (!gcMap || !gcLayerGroup) return;
    gcLayerGroup.clearLayers();
    gcMarkerByKey.clear();

    const loci = getFilteredLoci();
    const bounds = [];
    loci.forEach((locus) => {
      (locus.map_hotspots || []).forEach((hs, idx) => {
        if (typeof hs.lat !== "number" || typeof hs.lng !== "number") return;
        const key = `${locus.id}::${idx}`;
        const marker = L.marker([hs.lat, hs.lng], {
          icon: atlas.createNodeIcon("gene"),
        }).bindPopup(
          `<h4 class="popup-title">🧬 ${escapeHtml(locus.gene)} — ${escapeHtml(hs.name)}</h4>` +
            `<span class="popup-role">${escapeHtml(locus.selective_food_ka || locus.title_ka)}</span>` +
            `<p class="popup-detail">${escapeHtml(hs.detail_ka || "")}</p>` +
            `<div class="popup-claims">${renderClaimBadges(locus.claim_refs)}</div>`,
          { maxWidth: 270 }
        );
        marker.addTo(gcLayerGroup);
        gcMarkerByKey.set(key, marker);
        bounds.push([hs.lat, hs.lng]);
      });
    });

    if (bounds.length === 1) {
      gcMap.setView(bounds[0], 4);
    } else if (bounds.length > 1) {
      gcMap.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 4 });
    }
  }

  function renderGeneLociCards() {
    const grid = document.getElementById("gc-loci-grid");
    if (!grid) return;
    const loci = getFilteredLoci();

    grid.innerHTML = loci
      .map((locus) => {
        const isGap = locus.status === "GAP";
        const st = getStatusMeta(locus.status || "VERIFIED");

        const epochChips = (locus.epoch_ids || [])
          .map((eid) => {
            const ep = DATA.epochs.find((e) => e.id === eid);
            const label = ep
              ? `ეპოქა ${atlas.formatEpochOrder(ep.order)}`
              : eid;
            return `<button type="button" class="cross-link-chip" data-nav-epoch="${escapeHtml(eid)}">🕰️ ${escapeHtml(label)}</button>`;
          })
          .join("");

        const trailChips = (locus.trail_ids || [])
          .map((tid) => {
            const tr = atlas.getTrailById(tid);
            const label = tr ? `${tr.icon ? `${tr.icon} ` : ""}${tr.name}` : tid;
            return `<button type="button" class="cross-link-chip cross-link-trail" data-nav-trail="${escapeHtml(tid)}">🗺️ ${escapeHtml(label)}</button>`;
          })
          .join("");

        const hotspotChips = (locus.map_hotspots || [])
          .map(
            (hs, idx) =>
              `<button type="button" class="hotspot-chip" data-gc-hotspot="${escapeHtml(`${locus.id}::${idx}`)}">📍 ${escapeHtml(hs.name)}</button>`
          )
          .join("");

        return `
          <article class="card locus-card ${isGap ? "is-gap-card" : ""}" id="locus-card-${escapeHtml(locus.id)}">
            <div class="locus-card-top">
              <div class="locus-gene-wrap">
                <span class="gene-symbol-pill">${escapeHtml(locus.gene)}</span>
                <span class="claim-status-pill ${st.cls}">${st.icon} ${isGap ? "GAP • წყარო არ გვაქვს" : st.shortLabel}</span>
              </div>
              ${
                locus.selection_timeline_ka
                  ? `<span class="period-badge">${escapeHtml(locus.selection_timeline_ka)}</span>`
                  : ""
              }
            </div>

            <h3 class="locus-title">${escapeHtml(locus.title_ka)}</h3>

            ${
              locus.selective_food_ka
                ? `<div class="locus-selective-food"><strong>სელექციური საკვები / ნიშა:</strong> ${escapeHtml(locus.selective_food_ka)}</div>`
                : ""
            }

            <p class="locus-mechanism">${escapeHtml(locus.mechanism_ka || "")}</p>

            ${
              locus.clinical_link_ka
                ? `<div class="locus-clinical-box">
                    <span class="locus-clinical-kicker">🩺 კლინიკური კავშირი</span>
                    <p>${escapeHtml(locus.clinical_link_ka)}</p>
                  </div>`
                : ""
            }

            ${
              hotspotChips
                ? `<div class="locus-subrow">
                    <span class="locus-subrow-label">რუკის კერები:</span>
                    <div class="tag-list">${hotspotChips}</div>
                  </div>`
                : ""
            }

            ${
              epochChips || trailChips
                ? `<div class="locus-subrow">
                    <span class="locus-subrow-label">ბმა ატლასთან:</span>
                    <div class="tag-list">${epochChips}${trailChips}</div>
                  </div>`
                : ""
            }

            ${renderClaimBadges(locus.claim_refs, "წყაროები:")}
          </article>
        `;
      })
      .join("");

    grid.querySelectorAll("[data-nav-epoch]").forEach((btn) => {
      btn.addEventListener("click", () => atlas.selectEpoch(btn.getAttribute("data-nav-epoch")));
    });
    grid.querySelectorAll("[data-nav-trail]").forEach((btn) => {
      btn.addEventListener("click", () => atlas.selectTrail(btn.getAttribute("data-nav-trail")));
    });
    grid.querySelectorAll("[data-gc-hotspot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-gc-hotspot");
        const marker = gcMarkerByKey.get(key);
        const mapCard = document.querySelector(".gc-map-card");
        if (mapCard) mapCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
        if (marker && gcMap) {
          gcMap.flyTo(marker.getLatLng(), Math.max(gcMap.getZoom(), 4), { duration: 0.55 });
          setTimeout(() => marker.openPopup(), 250);
        }
      });
    });
  }

  function focusLocus(locusId) {
    setTimeout(() => {
      const card = document.getElementById(`locus-card-${locusId}`);
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        card.classList.add("is-highlighted");
        setTimeout(() => card.classList.remove("is-highlighted"), 1800);
      }
    }, 120);
  }

  // =========================================================================
  // 2) Log-Time & 24-Hour Mismatch Clock + History of Ideas
  // =========================================================================
  function parseClock24hToFraction(clockStr, yearsAgo, maxYears) {
    if (typeof clockStr === "string") {
      const m = clockStr.match(/(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?/);
      if (m) {
        const hh = Number(m[1]);
        const mm = Number(m[2]);
        const ss = m[3] ? Number(m[3]) : 0;
        return Math.min(1, Math.max(0, (hh * 3600 + mm * 60 + ss) / 86400));
      }
    }
    if (typeof yearsAgo === "number" && maxYears > 0) {
      return Math.min(1, Math.max(0, 1 - yearsAgo / maxYears));
    }
    return 0;
  }

  function formatYearsAgoKa(years) {
    if (years === null || years === undefined || Number.isNaN(Number(years))) return "";
    const n = Number(years);
    if (n >= 1_000_000) {
      const m = n / 1_000_000;
      return `~${Number.isInteger(m) ? m : m.toFixed(1)} მლნ წლის წინ`;
    }
    if (n >= 1_000) {
      return `~${n.toLocaleString("en-US")} წლის წინ`;
    }
    if (n === 0) return "დღეს (0 წ.)";
    return `~${n} წლის წინ`;
  }

  function renderClock24hSVG(milestones, activeIdx, maxYears) {
    const cx = 170;
    const cy = 170;
    const r = 122;

    const hourTicks = [];
    for (let h = 0; h < 24; h += 1) {
      const angle = -Math.PI / 2 + (h / 24) * 2 * Math.PI;
      const isMajor = h % 6 === 0;
      const rIn = isMajor ? r - 12 : r - 6;
      const x1 = cx + rIn * Math.cos(angle);
      const y1 = cy + rIn * Math.sin(angle);
      const x2 = cx + r * Math.cos(angle);
      const y2 = cy + r * Math.sin(angle);
      hourTicks.push(
        `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${isMajor ? "#2d6a4f" : "#cfc4b0"}" stroke-width="${isMajor ? 2.2 : 1.2}" />`
      );
      if (isMajor) {
        const lx = cx + (r + 18) * Math.cos(angle);
        const ly = cy + (r + 18) * Math.sin(angle) + 4;
        const lbl = h === 0 ? "00:00 / 24:00" : `${String(h).padStart(2, "0")}:00`;
        hourTicks.push(
          `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#48524c">${lbl}</text>`
        );
      }
    }

    // Highlight final ~3 minutes slice (Neolithic -> Today) in terracotta near 24:00
    const sliceStartAngle = -Math.PI / 2 + 0.985 * 2 * Math.PI;
    const sliceEndAngle = -Math.PI / 2 + 2 * Math.PI;
    const sx1 = cx + r * Math.cos(sliceStartAngle);
    const sy1 = cy + r * Math.sin(sliceStartAngle);
    const sx2 = cx + r * Math.cos(sliceEndAngle);
    const sy2 = cy + r * Math.sin(sliceEndAngle);

    const active = milestones[activeIdx] || milestones[0];
    const activeFrac = active
      ? parseClock24hToFraction(active.clock_24h, active.years_ago, maxYears)
      : 0;
    const handAngle = -Math.PI / 2 + activeFrac * 2 * Math.PI;
    const hx = cx + (r - 18) * Math.cos(handAngle);
    const hy = cy + (r - 18) * Math.sin(handAngle);

    const dots = milestones
      .map((m, idx) => {
        const frac = parseClock24hToFraction(m.clock_24h, m.years_ago, maxYears);
        // Slightly stagger closely packed 23:58+ dots radially so every dot is clickable
        const radialOffset = frac > 0.97 ? ((idx % 3) - 1) * 9 : 0;
        const angle = -Math.PI / 2 + frac * 2 * Math.PI;
        const dx = cx + (r + radialOffset) * Math.cos(angle);
        const dy = cy + (r + radialOffset) * Math.sin(angle);
        const isAct = idx === activeIdx;
        const fill = frac > 0.97 ? "#c85a32" : "#2d6a4f";
        return `
          <g class="clock-dot-group" data-log-idx="${idx}" style="cursor:pointer;">
            <circle cx="${dx.toFixed(1)}" cy="${dy.toFixed(1)}" r="${isAct ? 9 : 6}" fill="${fill}" stroke="#ffffff" stroke-width="2">
              <title>${escapeHtml(m.clock_24h || "")} — ${escapeHtml(m.label_ka || "")}</title>
            </circle>
          </g>
        `;
      })
      .join("");

    return `
      <svg viewBox="0 0 340 340" class="clock24-svg" role="img" aria-label="24-საათიანი ევოლუციური შეუსაბამობის საათი">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="#faf8f5" stroke="#cfc4b0" stroke-width="2" />
        <circle cx="${cx}" cy="${cy}" r="${r - 22}" fill="none" stroke="#ece6da" stroke-width="1" stroke-dasharray="4 4" />
        <path d="M ${cx} ${cy} L ${sx1.toFixed(1)} ${sy1.toFixed(1)} A ${r} ${r} 0 0 1 ${sx2.toFixed(1)} ${sy2.toFixed(1)} Z" fill="#c85a32" fill-opacity="0.28" />
        ${hourTicks.join("")}
        <line x1="${cx}" y1="${cy}" x2="${hx.toFixed(1)}" y2="${hy.toFixed(1)}" stroke="#c85a32" stroke-width="2.6" stroke-linecap="round" />
        <circle cx="${cx}" cy="${cy}" r="5" fill="#1f2421" />
        ${dots}
        <text x="${cx}" y="${cy + 34}" text-anchor="middle" font-size="16" font-weight="700" fill="#1f2421">${escapeHtml(active?.clock_24h || "24:00")}</text>
        <text x="${cx}" y="${cy + 52}" text-anchor="middle" font-size="11" fill="#6f7872">${escapeHtml(formatYearsAgoKa(active?.years_ago))}</text>
      </svg>
    `;
  }

  function renderLogTimeView() {
    const host = document.getElementById("log-time-view");
    const layers = getLayers();
    if (!host || !layers) return;

    const milestones = Array.isArray(layers.log_timeline) ? layers.log_timeline : [];
    const ideas = Array.isArray(layers.historical_ideas) ? layers.historical_ideas : [];
    if (!milestones.length && !ideas.length) return;

    const maxYears = milestones.reduce(
      (mx, m) => Math.max(mx, Number(m.years_ago || 0)),
      1
    );
    const logMax = Math.max(1, Math.log10(Math.max(10, maxYears)));
    const logMin = 1; // 10^1 = 10 years ago

    function logPercent(years) {
      const val = Math.max(10, Number(years || 10));
      const lv = Math.log10(val);
      const frac = (logMax - lv) / Math.max(0.001, logMax - logMin);
      return Math.min(97, Math.max(3, frac * 100));
    }

    const activeM = milestones[activeLogMilestoneIdx] || milestones[0] || null;

    const logRulerTicks = [];
    for (let exp = Math.ceil(logMax); exp >= 1; exp -= 1) {
      const yVal = Math.pow(10, exp);
      if (yVal > maxYears * 1.4) continue;
      const pct = logPercent(yVal);
      const lbl =
        exp >= 6 ? `10^${exp} წ.` : exp === 5 ? "100 ათ." : exp === 4 ? "10 ათ." : exp === 3 ? "1,000 წ." : `${yVal} წ.`;
      logRulerTicks.push(
        `<span class="log-tick" style="left:${pct.toFixed(1)}%">${lbl}</span>`
      );
    }

    host.innerHTML = `
      ${
        milestones.length
          ? `
        <section class="card evo-hero-card">
          <div class="card-header">
            <div>
              <p class="eyebrow">მოდული 02 • დროის მასშტაბი და ევოლუციური შეუსაბამობა</p>
              <h2 class="card-title">⏳ ლოგარითმული დრო და 24-საათიანი შეუსაბამობის საათი</h2>
              <p class="card-subtitle">ადამიანის ევოლუციის ხაზოვანი და ლოგარითმული შედარება — რატომ ხვდება აგრარული და ინდუსტრიული კვება 24-საათიანი დღის ბოლო წუთებში</p>
            </div>
          </div>

          <div class="log-clock-grid">
            <div class="clock-panel">
              <h3 class="section-label">24-საათიანი ევოლუციური საათი</h3>
              <div id="clock24-host">${renderClock24hSVG(milestones, activeLogMilestoneIdx, maxYears)}</div>
              <p class="clock-caption">ტერაკოტას სექტორი (23:57–24:00) მოიცავს მიწათმოქმედებისა და ინდუსტრიული კვების მთელ პერიოდს.</p>
            </div>

            <div class="log-detail-panel">
              <div class="log-ruler-wrap">
                <h3 class="section-label">ლოგარითმული შკალა (log₁₀ წლების წინ → დღეს)</h3>
                <div class="log-ruler-track">
                  <div class="log-ruler-line"></div>
                  ${milestones
                    .map((m, idx) => {
                      const pct = logPercent(m.years_ago);
                      const actCls = idx === activeLogMilestoneIdx ? " is-active" : "";
                      return `<button type="button" class="log-node-btn${actCls}" style="left:${pct.toFixed(1)}%" data-log-idx="${idx}" title="${escapeHtml(m.label_ka)} (${escapeHtml(m.clock_24h || "")})"><span class="log-node-dot"></span></button>`;
                    })
                    .join("")}
                </div>
                <div class="log-ruler-ticks">${logRulerTicks.join("")}</div>
              </div>

              ${
                activeM
                  ? `
                <div class="log-active-card" id="log-active-card">
                  <div class="log-active-top">
                    <span class="clock-badge">🕒 ${escapeHtml(activeM.clock_24h || "—")}</span>
                    <span class="period-badge">${escapeHtml(formatYearsAgoKa(activeM.years_ago))}</span>
                  </div>
                  <h3>${escapeHtml(activeM.label_ka)}</h3>
                  <p>${escapeHtml(activeM.detail_ka || "")}</p>
                  ${renderClaimBadges(activeM.claim_refs, "ვერიფიცირებული წყარო:")}
                </div>
              `
                  : ""
              }

              <div class="log-milestones-list">
                ${milestones
                  .map(
                    (m, idx) => `
                  <button type="button" class="log-milestone-row${idx === activeLogMilestoneIdx ? " is-active" : ""}" data-log-idx="${idx}">
                    <span class="log-row-clock">${escapeHtml(m.clock_24h || "—")}</span>
                    <span class="log-row-label">${escapeHtml(m.label_ka)}</span>
                    <span class="log-row-years">${escapeHtml(formatYearsAgoKa(m.years_ago))}</span>
                  </button>
                `
                  )
                  .join("")}
              </div>
            </div>
          </div>
        </section>
      `
          : ""
      }

      ${
        ideas.length
          ? `
        <section class="card historical-ideas-section">
          <div class="card-header">
            <div>
              <p class="eyebrow eyebrow-sepia">📜 იდეების ისტორია • კლასიკური XIX საუკუნის ტექსტები</p>
              <h2 class="card-title">ჩარლზ დარვინი (1868) და ალფონს დე კანდოლი (1884)</h2>
              <p class="card-subtitle">როგორ დაიბადა კულტურული მცენარეებისა და ცხოველების მოშინაურების ევოლუციური თეორია</p>
            </div>
            <span class="claim-status-pill status-historical">📜 იდეების ისტორია</span>
          </div>

          <div class="historical-epistemic-banner">
            <strong>ეპისტემური საზღვარი:</strong> ამ ბლოკის ციტატები ასახავს XIX საუკუნის სამეცნიერო იდეების ისტორიას და ატლასში მკაცრად გამიჯნულია თანამედროვე არქეოგენომური/კლინიკური ფაქტებისგან.
          </div>

          <div class="historical-ideas-grid">
            ${ideas
              .map(
                (item) => `
              <article class="historical-idea-card">
                <div class="historical-idea-head">
                  <span class="historical-author">${escapeHtml(item.author)}</span>
                  <span class="historical-year">${escapeHtml(item.year)}</span>
                </div>
                <div class="historical-work">${escapeHtml(item.work)}</div>
                <p class="historical-idea-text">${escapeHtml(item.idea_ka)}</p>
                ${renderClaimBadges(item.claim_refs, "კლასიკური ტექსტი:")}
              </article>
            `
              )
              .join("")}
          </div>
        </section>
      `
          : ""
      }
    `;

    host.querySelectorAll("[data-log-idx]").forEach((el) => {
      el.addEventListener("click", () => {
        const idx = Number(el.getAttribute("data-log-idx"));
        if (!Number.isNaN(idx)) {
          activeLogMilestoneIdx = idx;
          renderLogTimeView();
        }
      });
    });

    renderedViews.add("log-time");
  }

  // =========================================================================
  // 3) Microbiome & GI Mismatch + H. pylori Phylogeography View
  // =========================================================================
  function renderMicrobiomeCurveSVG(stages) {
    if (!stages.length) return "";
    const w = 680;
    const h = 150;
    const padX = 56;
    const stepX = stages.length > 1 ? (w - padX * 2) / (stages.length - 1) : 0;

    // Conceptual declining richness curve from ancestral foraging to urban industrial
    const points = stages.map((st, idx) => {
      const frac = stages.length > 1 ? idx / (stages.length - 1) : 0;
      const x = padX + idx * stepX;
      // Smooth non-linear decline (high -> mid -> low)
      const y = 32 + Math.pow(frac, 1.35) * 76;
      return { x, y, st };
    });

    const pathD = points
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");
    const areaD = `${pathD} L ${points[points.length - 1].x.toFixed(1)} ${h - 24} L ${points[0].x.toFixed(1)} ${h - 24} Z`;

    return `
      <svg viewBox="0 0 ${w} ${h}" class="microbiome-curve-svg" role="img" aria-label="მიკრობიომის მრავალფეროვნების ევოლუციური ტრაექტორია">
        <defs>
          <linearGradient id="mbAreaGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#2d6a4f" stop-opacity="0.22" />
            <stop offset="100%" stop-color="#c85a32" stop-opacity="0.22" />
          </linearGradient>
          <linearGradient id="mbLineGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#2d6a4f" />
            <stop offset="100%" stop-color="#c85a32" />
          </linearGradient>
        </defs>
        <line x1="${padX}" y1="${h - 24}" x2="${w - padX}" y2="${h - 24}" stroke="#ded6c6" stroke-width="1.2" />
        <path d="${areaD}" fill="url(#mbAreaGrad)" />
        <path d="${pathD}" fill="none" stroke="url(#mbLineGrad)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
        ${points
          .map(
            (p, idx) => `
          <g class="mb-svg-node">
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="7" fill="${idx === points.length - 1 ? "#c85a32" : "#2d6a4f"}" stroke="#ffffff" stroke-width="2">
              <title>ეტაპი 0${idx + 1}: ${escapeHtml(p.st.stage_ka)}</title>
            </circle>
            <text x="${p.x.toFixed(1)}" y="${(h - 7).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#48524c">ეტაპი 0${idx + 1}</text>
          </g>
        `
          )
          .join("")}
      </svg>
    `;
  }

  function renderMicrobiomeView() {
    const host = document.getElementById("microbiome-view");
    const layers = getLayers();
    if (!host || !layers) return;

    const curve = Array.isArray(layers.microbiome_curve) ? layers.microbiome_curve : [];
    const cards = Array.isArray(layers.mismatch_cards) ? layers.mismatch_cards : [];
    const hp = layers.h_pylori_phylogeography || null;
    if (!curve.length && !cards.length && !hp) return;

    host.innerHTML = `
      <section class="card evo-hero-card">
        <div class="card-header">
          <div>
            <p class="eyebrow">მოდული 03 • ნაწლავის მიკრობიომი და ევოლუციური მედიცინა</p>
            <h2 class="card-title">🦠 მიკრობიომის ევოლუცია და გასტროენტეროლოგიური შეუსაბამობა</h2>
            <p class="card-subtitle">როგორ შეცვალა ბოჭკოს შემცირებამ, ურბანიზაციამ და სუბსისტენციის ცვლილებამ მიკრობული მრავალფეროვნება და GI დაავადებების პროფილი</p>
          </div>
        </div>

        ${
          curve.length
            ? `
          <div class="microbiome-curve-wrap">
            <h3 class="section-label">მიკრობული მრავალფეროვნების ტრაექტორია სუბსისტენციის ეტაპებზე</h3>
            ${renderMicrobiomeCurveSVG(curve)}
            <div class="microbiome-stages-grid">
              ${curve
                .map((st, idx) => {
                  const ep = st.epoch_id ? DATA.epochs.find((e) => e.id === st.epoch_id) : null;
                  return `
                    <article class="mb-stage-card">
                      <div class="mb-stage-top">
                        <span class="mb-stage-num">ეტაპი 0${idx + 1}</span>
                        ${
                          ep
                            ? `<button type="button" class="cross-link-chip" data-nav-epoch="${escapeHtml(ep.id)}">ეპოქა ${atlas.formatEpochOrder(ep.order)}</button>`
                            : ""
                        }
                      </div>
                      <h4>${escapeHtml(st.stage_ka)}</h4>
                      <p class="mb-stage-summary">${escapeHtml(st.summary_ka || "")}</p>
                      ${
                        st.key_taxa_note_ka
                          ? `<div class="mb-taxa-box"><strong>საკვანძო ტაქსონები:</strong> ${escapeHtml(st.key_taxa_note_ka)}</div>`
                          : ""
                      }
                      ${renderClaimBadges(st.claim_refs)}
                    </article>
                  `;
                })
                .join("")}
            </div>
          </div>
        `
            : ""
        }
      </section>

      ${
        cards.length
          ? `
        <section class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">გასტროენტეროლოგიური შეუსაბამობის (Mismatch) ბარათები</h3>
              <p class="card-subtitle">წინაპრული ადაპტაცია vs. თანამედროვე გარემო — თითოეული მტკიცება მიბმულია ვერიფიცირებულ წყაროზე</p>
            </div>
          </div>
          <div class="mismatch-cards-grid">
            ${cards
              .map((c) => {
                const st = getStatusMeta(c.status || "VERIFIED");
                const epChips = (c.epoch_ids || [])
                  .map((eid) => {
                    const ep = DATA.epochs.find((e) => e.id === eid);
                    const lbl = ep ? `ეპოქა ${atlas.formatEpochOrder(ep.order)}` : eid;
                    return `<button type="button" class="cross-link-chip" data-nav-epoch="${escapeHtml(eid)}">🕰️ ${escapeHtml(lbl)}</button>`;
                  })
                  .join("");
                return `
                  <article class="mismatch-card ${c.status === "GAP" ? "is-gap-card" : ""}">
                    <div class="mismatch-card-head">
                      <h4>${escapeHtml(c.condition_ka)}</h4>
                      <span class="claim-status-pill ${st.cls}">${st.icon} ${escapeHtml(st.shortLabel)}</span>
                    </div>
                    <div class="mismatch-trio">
                      <div class="mismatch-box box-ancestral">
                        <span class="mismatch-kicker">წინაპრული კონტექსტი</span>
                        <p>${escapeHtml(c.ancestral_context_ka || "")}</p>
                      </div>
                      <div class="mismatch-box box-modern">
                        <span class="mismatch-kicker">თანამედროვე ტრიგერი</span>
                        <p>${escapeHtml(c.modern_trigger_ka || "")}</p>
                      </div>
                    </div>
                    <div class="mismatch-mechanism">
                      <strong>მექანიზმი:</strong> ${escapeHtml(c.mechanism_ka || "")}
                    </div>
                    ${epChips ? `<div class="tag-list">${epChips}</div>` : ""}
                    ${renderClaimBadges(c.claim_refs, "წყაროები:")}
                  </article>
                `;
              })
              .join("")}
          </div>
        </section>
      `
          : ""
      }

      ${
        hp
          ? `
        <section class="card hp-section-card">
          <div class="card-header">
            <div>
              <h3 class="card-title">🗺️ ${escapeHtml(hp.title_ka || "Helicobacter pylori-ს ფილოგეოგრაფია და მიგრაცია")}</h3>
              <p class="card-subtitle">${escapeHtml(hp.summary_ka || "")}</p>
            </div>
            <span class="legend-item"><span class="dot dot-hpylori"></span> H. pylori შტამის კერა</span>
          </div>

          ${renderClaimBadges(hp.claim_refs, "ფილოგეოგრაფიის წყარო:")}

          <div class="hp-layout">
            <div id="hp-map" class="sub-leaflet-map" role="region" aria-label="H. pylori მიგრაციის რუკა"></div>
            <div class="hp-strains-list">
              ${(hp.nodes || [])
                .map(
                  (node, idx) => `
                <button type="button" class="hp-strain-btn" data-hp-idx="${idx}">
                  <div class="hp-strain-head">
                    <strong>${escapeHtml(node.name)}</strong>
                    <span class="hp-strain-pill">${escapeHtml(node.strain_ka || "")}</span>
                  </div>
                  <p>${escapeHtml(node.detail_ka || "")}</p>
                </button>
              `
                )
                .join("")}
            </div>
          </div>
        </section>
      `
          : ""
      }
    `;

    host.querySelectorAll("[data-nav-epoch]").forEach((btn) => {
      btn.addEventListener("click", () => atlas.selectEpoch(btn.getAttribute("data-nav-epoch")));
    });

    if (hp && Array.isArray(hp.nodes) && hp.nodes.length) {
      initHpyloriMap(hp);
      host.querySelectorAll("[data-hp-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.getAttribute("data-hp-idx"));
          const marker = hpMarkerByIdx.get(idx);
          if (marker && hpMap) {
            hpMap.flyTo(marker.getLatLng(), Math.max(hpMap.getZoom(), 3), { duration: 0.5 });
            setTimeout(() => marker.openPopup(), 220);
          }
        });
      });
    }

    renderedViews.add("microbiome");
  }

  function initHpyloriMap(hp) {
    const el = document.getElementById("hp-map");
    if (!el || typeof L === "undefined") return;
    if (hpMap) {
      hpMap.remove();
      hpMap = null;
    }
    hpMap = L.map(el, {
      center: [22, 22],
      zoom: 2,
      minZoom: 2,
      maxZoom: 6,
      worldCopyJump: true,
    });
    atlas.attachBaseTiles(hpMap);
    hpLayerGroup = L.layerGroup().addTo(hpMap);
    hpMarkerByIdx.clear();

    const nodes = (hp.nodes || []).filter(
      (n) => typeof n.lat === "number" && typeof n.lng === "number"
    );
    if (!nodes.length) return;

    // Choose origin node (first node mentioning Africa / East Africa, else index 0)
    let originIdx = nodes.findIndex((n) =>
      `${n.name} ${n.strain_ka} ${n.detail_ka}`.toLowerCase().match(/africa|აფრიკ/)
    );
    if (originIdx < 0) originIdx = 0;
    const origin = nodes[originIdx];

    const bounds = [];
    nodes.forEach((node, idx) => {
      if (idx !== originIdx) {
        const arc = atlas.buildArcPoints([origin.lat, origin.lng], [node.lat, node.lng], 32);
        L.polyline(arc, {
          color: "#9c6b1c",
          weight: 2.3,
          opacity: 0.8,
          dashArray: "6 5",
        }).addTo(hpLayerGroup);

        const midIdx = Math.floor(arc.length * 0.6);
        const angle = atlas.computeArrowAngle(arc[midIdx - 1], arc[midIdx + 1]);
        const arrowIcon = L.divIcon({
          className: "",
          html: `<div class="cwhf-trail-arrow" style="color:#9c6b1c;transform: rotate(${angle.toFixed(1)}deg);">➤</div>`,
          iconSize: [16, 16],
          iconAnchor: [8, 8],
        });
        L.marker(arc[midIdx], { icon: arrowIcon, interactive: false }).addTo(hpLayerGroup);
      }

      const marker = L.marker([node.lat, node.lng], {
        icon: atlas.createNodeIcon(idx === originIdx ? "origin" : "hpylori"),
      }).bindPopup(
        `<h4 class="popup-title">🦠 ${escapeHtml(node.name)}</h4>` +
          `<span class="popup-role">${escapeHtml(node.strain_ka || "")}</span>` +
          `<p class="popup-detail">${escapeHtml(node.detail_ka || "")}</p>` +
          `<div class="popup-claims">${renderClaimBadges(hp.claim_refs)}</div>`,
        { maxWidth: 265 }
      );
      marker.addTo(hpLayerGroup);
      hpMarkerByIdx.set(idx, marker);
      bounds.push([node.lat, node.lng]);
    });

    if (bounds.length > 1) {
      hpMap.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 4 });
    } else if (bounds.length === 1) {
      hpMap.setView(bounds[0], 4);
    }
  }

  // =========================================================================
  // 4) Georgia Layer View
  // =========================================================================
  function renderGeorgiaView() {
    const host = document.getElementById("georgia-view");
    const layers = getLayers();
    if (!host || !layers) return;

    const nodes = Array.isArray(layers.georgia_nodes) ? layers.georgia_nodes : [];
    const wheatNote = layers.georgian_wheat_note || null;
    const wineTrail = atlas.getTrailById("wine");
    if (!nodes.length && !wheatNote && !wineTrail) return;

    const categories = Array.from(
      new Set(nodes.map((n) => n.category_ka).filter(Boolean))
    );

    host.innerHTML = `
      <section class="card evo-hero-card georgia-hero-card">
        <div class="card-header">
          <div>
            <p class="eyebrow">მოდული 04 • სამხრეთ კავკასიისა და საქართველოს ევოლუციური ფენა</p>
            <h2 class="card-title">🇬🇪 საქართველო კვების ევოლუციის რუკაზე</h2>
            <p class="card-subtitle">დმანისის ადრეული ჰომინინებიდან გადაჭრილი გორის ნეოლითურ მეღვინეობამდე, შულავერი-შომუს კულტურასა და პურის ხორბლის გენეტიკურ კერამდე</p>
          </div>
          <div class="evo-filter-group" role="group" aria-label="კატეგორიის ფილტრი">
            <button type="button" class="evo-filter-pill is-active" data-ge-cat="ALL">ყველა (${nodes.length})</button>
            ${categories
              .map(
                (cat) =>
                  `<button type="button" class="evo-filter-pill" data-ge-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="georgia-main-grid">
          <div class="georgia-map-panel">
            <div id="ge-map" class="sub-leaflet-map georgia-leaflet-map" role="region" aria-label="საქართველოს კვების ევოლუციის კერების რუკა"></div>
            <div class="map-legend">
              <span class="legend-item"><span class="dot dot-georgia"></span> საქართველოს არქეოლოგიური / ევოლუციური კერა</span>
            </div>
          </div>

          <div class="georgia-spotlights">
            ${
              wineTrail
                ? `
              <div class="georgia-spotlight-card spotlight-wine">
                <div class="spotlight-top">
                  <h3>${escapeHtml(wineTrail.icon || "🍷")} ${escapeHtml(wineTrail.name)}</h3>
                  <button type="button" class="btn-inline-link" data-nav-trail="${escapeHtml(wineTrail.id)}">გლობალურ რუკაზე →</button>
                </div>
                <p>${escapeHtml(wineTrail.summary || wineTrail.evolutionary_impact || "")}</p>
                ${renderClaimBadges(wineTrail.claim_refs, "მეღვინეობის წყარო:")}
              </div>
            `
                : ""
            }
            ${
              wheatNote
                ? `
              <div class="georgia-spotlight-card spotlight-wheat">
                <div class="spotlight-top">
                  <h3>🌾 ${escapeHtml(wheatNote.title_ka || "ქართული ხორბალი")}</h3>
                  <button type="button" class="btn-inline-link" data-nav-trail="${escapeHtml(wheatNote.trail_id || "wheat")}">ხორბლის კვალზე →</button>
                </div>
                <p>${escapeHtml(wheatNote.summary_ka || "")}</p>
                ${renderClaimBadges(wheatNote.claim_refs, "ხორბლის წყარო:")}
              </div>
            `
                : ""
            }
          </div>
        </div>
      </section>

      <section id="georgia-nodes-grid" class="georgia-nodes-grid"></section>
    `;

    host.querySelectorAll("[data-ge-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        geCategoryFilter = btn.getAttribute("data-ge-cat") || "ALL";
        host.querySelectorAll("[data-ge-cat]").forEach((b) => {
          b.classList.toggle("is-active", b === btn);
        });
        renderGeorgiaNodesGrid();
        renderGeorgiaMapMarkers();
      });
    });

    host.querySelectorAll("[data-nav-trail]").forEach((btn) => {
      btn.addEventListener("click", () => atlas.selectTrail(btn.getAttribute("data-nav-trail")));
    });

    initGeorgiaMap();
    renderGeorgiaNodesGrid();
    renderGeorgiaMapMarkers();
    renderedViews.add("georgia");
  }

  function initGeorgiaMap() {
    const el = document.getElementById("ge-map");
    if (!el || typeof L === "undefined") return;
    if (geMap) {
      geMap.remove();
      geMap = null;
    }
    geMap = L.map(el, {
      center: [41.8, 44.2],
      zoom: 7,
      minZoom: 4,
      maxZoom: 11,
      worldCopyJump: true,
    });
    atlas.attachBaseTiles(geMap);
    geLayerGroup = L.layerGroup().addTo(geMap);
  }

  function getFilteredGeorgiaNodes() {
    const nodes = (getLayers()?.georgia_nodes || []).slice();
    if (geCategoryFilter === "ALL") return nodes;
    return nodes.filter((n) => n.category_ka === geCategoryFilter);
  }

  function renderGeorgiaMapMarkers() {
    if (!geMap || !geLayerGroup) return;
    geLayerGroup.clearLayers();
    geMarkerByIdx.clear();

    const nodes = getFilteredGeorgiaNodes();
    const bounds = [];
    nodes.forEach((node, idx) => {
      if (typeof node.lat !== "number" || typeof node.lng !== "number") return;
      const marker = L.marker([node.lat, node.lng], {
        icon: atlas.createNodeIcon("georgia"),
      }).bindPopup(
        `<h4 class="popup-title">🇬🇪 ${escapeHtml(node.site_ka)}</h4>` +
          `<span class="popup-role">${escapeHtml(node.period_ka || "")}${node.category_ka ? ` • ${escapeHtml(node.category_ka)}` : ""}</span>` +
          `<p class="popup-detail">${escapeHtml(node.summary_ka || "")}</p>` +
          (node.evidence_ka
            ? `<p class="popup-detail popup-evidence"><strong>მტკიცებულება:</strong> ${escapeHtml(node.evidence_ka)}</p>`
            : "") +
          `<div class="popup-claims">${renderClaimBadges(node.claim_refs)}</div>`,
        { maxWidth: 270 }
      );
      marker.addTo(geLayerGroup);
      geMarkerByIdx.set(idx, marker);
      bounds.push([node.lat, node.lng]);
    });

    if (bounds.length === 1) {
      geMap.setView(bounds[0], 8);
    } else if (bounds.length > 1) {
      geMap.fitBounds(L.latLngBounds(bounds), { padding: [42, 42], maxZoom: 8 });
    } else {
      geMap.setView([41.8, 44.2], 7);
    }
  }

  function renderGeorgiaNodesGrid() {
    const grid = document.getElementById("georgia-nodes-grid");
    if (!grid) return;
    const nodes = getFilteredGeorgiaNodes();

    grid.innerHTML = nodes
      .map((node, idx) => {
        const ep = node.epoch_id ? DATA.epochs.find((e) => e.id === node.epoch_id) : null;
        return `
          <article class="card georgia-site-card">
            <div class="georgia-site-top">
              <span class="epoch-badge">${escapeHtml(node.category_ka || "საქართველო")}</span>
              <span class="period-badge">${escapeHtml(node.period_ka || "")}</span>
            </div>
            <h3 class="georgia-site-title">${escapeHtml(node.site_ka)}</h3>
            <p class="georgia-site-summary">${escapeHtml(node.summary_ka || "")}</p>
            ${
              node.evidence_ka
                ? `<div class="georgia-evidence-box"><strong>არქეოლოგიური / გენეტიკური მტკიცებულება:</strong> ${escapeHtml(node.evidence_ka)}</div>`
                : ""
            }
            <div class="georgia-site-actions">
              <button type="button" class="hotspot-chip" data-ge-focus="${idx}">📍 რუკაზე ჩვენება</button>
              ${
                ep
                  ? `<button type="button" class="cross-link-chip" data-nav-epoch="${escapeHtml(ep.id)}">🕰️ ეპოქა ${atlas.formatEpochOrder(ep.order)}</button>`
                  : ""
              }
            </div>
            ${renderClaimBadges(node.claim_refs, "წყაროები:")}
          </article>
        `;
      })
      .join("");

    grid.querySelectorAll("[data-ge-focus]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-ge-focus"));
        const marker = geMarkerByIdx.get(idx);
        const mapPanel = document.querySelector(".georgia-map-panel");
        if (mapPanel) mapPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
        if (marker && geMap) {
          geMap.flyTo(marker.getLatLng(), 8, { duration: 0.55 });
          setTimeout(() => marker.openPopup(), 250);
        }
      });
    });

    grid.querySelectorAll("[data-nav-epoch]").forEach((btn) => {
      btn.addEventListener("click", () => atlas.selectEpoch(btn.getAttribute("data-nav-epoch")));
    });
  }

  // =========================================================================
  // Activation & Lifecycle
  // =========================================================================
  function revealAvailableTabs() {
    const layers = getLayers();
    if (!layers) return;

    const hasGene = Boolean(
      layers.gene_culture && Array.isArray(layers.gene_culture.loci) && layers.gene_culture.loci.length
    );
    const hasLog = Boolean(
      (Array.isArray(layers.log_timeline) && layers.log_timeline.length) ||
        (Array.isArray(layers.historical_ideas) && layers.historical_ideas.length)
    );
    const hasMicrobiome = Boolean(
      (Array.isArray(layers.mismatch_cards) && layers.mismatch_cards.length) ||
        (Array.isArray(layers.microbiome_curve) && layers.microbiome_curve.length) ||
        (layers.h_pylori_phylogeography &&
          Array.isArray(layers.h_pylori_phylogeography.nodes) &&
          layers.h_pylori_phylogeography.nodes.length)
    );
    const hasGeorgia = Boolean(
      (Array.isArray(layers.georgia_nodes) && layers.georgia_nodes.length) ||
        layers.georgian_wheat_note
    );

    const toggle = (id, show) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle("is-hidden", !show);
    };

    toggle("btn-view-gene-culture", hasGene);
    toggle("btn-view-log-time", hasLog);
    toggle("btn-view-microbiome", hasMicrobiome);
    toggle("btn-view-georgia", hasGeorgia);
    toggle("btn-toggle-georgia-map", hasGeorgia && Array.isArray(layers.georgia_nodes) && layers.georgia_nodes.length > 0);
  }

  function onViewActivated(viewName) {
    if (viewName === "gene-culture") {
      if (!renderedViews.has("gene-culture")) renderGeneCultureView();
      if (gcMap) {
        requestAnimationFrame(() => {
          gcMap.invalidateSize();
          renderGeneHotspotsMap();
        });
      }
    } else if (viewName === "log-time") {
      if (!renderedViews.has("log-time")) renderLogTimeView();
    } else if (viewName === "microbiome") {
      if (!renderedViews.has("microbiome")) renderMicrobiomeView();
      if (hpMap) {
        requestAnimationFrame(() => {
          hpMap.invalidateSize();
        });
      }
    } else if (viewName === "georgia") {
      if (!renderedViews.has("georgia")) renderGeorgiaView();
      if (geMap) {
        requestAnimationFrame(() => {
          geMap.invalidateSize();
          renderGeorgiaMapMarkers();
        });
      }
    }
  }

  function bindClaimModalEvents() {
    // Delegated click handler catches badges everywhere, including inside Leaflet popups & modals
    document.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest(".claim-badge-btn") : null;
      if (!btn) return;
      const cid = btn.getAttribute("data-claim-id");
      if (cid) {
        e.preventDefault();
        openClaimModal(cid);
      }
    });

    const closeBtn = document.getElementById("btn-close-claim-modal");
    const backdrop = document.getElementById("claim-modal");
    if (closeBtn) closeBtn.addEventListener("click", closeClaimModal);
    if (backdrop) {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeClaimModal();
      });
    }
  }

  function init() {
    if (initialized) return;
    initialized = true;
    bindClaimModalEvents();
    revealAvailableTabs();
    // Re-render inspector & active trail once UI helper is mounted so claim badges appear immediately
    if (typeof atlas.rerenderInspector === "function") {
      atlas.rerenderInspector();
    }
  }

  window.FoodEvolutionUI = {
    init,
    onViewActivated,
    renderClaimBadges,
    openClaimModal,
    closeClaimModal,
    focusLocus,
  };

  if (document.readyState !== "loading") {
    init();
  }
})();
