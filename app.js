"use strict";
/* Eats Log — offline-first restaurant tracker. Data lives in localStorage on this device. */

const LS_DATA = "eatslog.v1";
const LS_THEME = "eatslog.theme";

/* ---------------- state & storage ---------------- */
let places = [];   // {id,name,rating(1-5|null),cuisine,notes,timesVisited,visits:[{date,vig,minjoo}] sorted by date}
let wanted = [];   // {id,name,added(iso)}
let editingId = null;
let rangeSel = { kind: "all" };   // {kind:"all"} | {kind:"months",n} | {kind:"year",y}
let currentTab = "log";
let searchQ = "";
let placeYearSel = "all";      // "all" | "2026" | …
let placeCuisineSel = "all";   // "all" | cuisine name
let placeRatingSel = "any";    // "any" | 1-5 | "none"

function load() {
  try {
    const raw = localStorage.getItem(LS_DATA);
    if (raw) {
      const d = JSON.parse(raw);
      places = d.places || [];
      wanted = d.wanted || [];
      return;
    }
  } catch (e) { /* corrupted store — start fresh */ }
  places = [];
  wanted = [];
}
function save() {
  localStorage.setItem(LS_DATA, JSON.stringify({ v: 1, places, wanted }));
}
function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(36).slice(2));
}

/* ---------------- derived data ---------------- */
const lastVisit = (p) => p.visits[p.visits.length - 1];
const firstVisit = (p) => p.visits[0];
const lastDate = (p) => lastVisit(p).date;
const firstDate = (p) => firstVisit(p).date;
const normName = (t) => t.toLowerCase().replace(/\s+/g, " ").trim();
const findPlace = (name) => places.find((p) => normName(p.name) === normName(name));
const orderStr = (v) => [v.vig && "Vig: " + v.vig, v.minjoo && "Minjoo: " + v.minjoo].filter(Boolean).join(" · ");

function inRange(dateISO) {
  if (rangeSel.kind === "months") {
    const d = new Date();
    d.setMonth(d.getMonth() - rangeSel.n);
    return dateISO >= d.toISOString().slice(0, 10);
  }
  if (rangeSel.kind === "year") return dateISO.slice(0, 4) === rangeSel.y;
  return true;
}

/* ---------------- formatting ---------------- */
const fmtInt = (n) => n.toLocaleString("en-NZ");
const fmtNZDate = (iso) => { const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const fmtMonth = (key) => { const [y, m] = key.split("-"); return MONTHS[+m - 1] + " " + y.slice(2); };
const starStr = (n) => "★".repeat(n);
function todayISO() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/* ---------------- tiny DOM helpers ---------------- */
const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const SVGNS = "http://www.w3.org/2000/svg";
function sv(tag, attrs) {
  const n = document.createElementNS(SVGNS, tag);
  for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
  return n;
}
let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2400);
}

/* ---------------- tabs ---------------- */
function switchTab(name) {
  currentTab = name;
  document.querySelectorAll(".tab").forEach((s) => { s.hidden = s.id !== "tab-" + name; });
  document.querySelectorAll(".tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  if (name === "places") renderPlaces();
  if (name === "want") renderWanted();
  if (name === "dash") renderDash();
  if (name === "data") renderData();
  if (name === "log" && !editingId) prepLogForm();
  window.scrollTo(0, 0);
}

/* ---------------- log / edit form ---------------- */
function setStars(v) {
  document.querySelectorAll("#starSeg button").forEach((b) => {
    b.classList.toggle("lit", v != null && +b.dataset.v <= v);
    b.setAttribute("aria-checked", +b.dataset.v === v ? "true" : "false");
  });
  $("#starSeg").dataset.value = v ?? "";
}
const getStars = () => ($("#starSeg").dataset.value ? +$("#starSeg").dataset.value : null);

function setCuisine(v) {
  const sel = $("#pCuisine");
  if (v && ![...sel.options].some((o) => o.value === v)) {
    // imported cuisines may not be in the stock list — add before "Other"
    const o = document.createElement("option");
    o.value = o.textContent = v;
    sel.insertBefore(o, sel.options[sel.options.length - 1]);
  }
  sel.value = v || "";
}
const getCuisine = () => $("#pCuisine").value;

function renderNameList() {
  const dl = $("#nameList");
  dl.textContent = "";
  const names = new Set();
  for (const w of wanted) names.add(w.name);
  for (const p of places) names.add(p.name);
  for (const t of names) {
    const o = document.createElement("option");
    o.value = t;
    dl.appendChild(o);
  }
}

function prepLogForm(prefillName) {
  editingId = null;
  $("#logTitle").textContent = "Log a visit";
  $("#saveBtn").textContent = "Save";
  $("#cancelEditBtn").hidden = true;
  $("#deleteBtn").hidden = true;
  $("#editExtra").hidden = true;
  $("#logForm").reset();
  $("#pDate").value = todayISO();
  $("#pName").value = prefillName || "";
  $("#pVig").value = "";
  $("#pMinjoo").value = "";
  $("#pNotes").value = "";
  $("#notesField").hidden = true;
  $("#notesToggle").hidden = false;
  setStars(null);
  setCuisine("");
  renderNameList();
  updateRevisitHint();
}

function updateRevisitHint() {
  const hint = $("#revisitHint");
  if (editingId) { hint.hidden = true; return; }
  const p = $("#pName").value.trim() ? findPlace($("#pName").value) : null;
  if (!p) {
    const w = $("#pName").value.trim() && wanted.find((x) => normName(x.name) === normName($("#pName").value));
    hint.hidden = !w;
    if (w) hint.textContent = "On your want-to-try list — logging it will tick it off ✓";
    return;
  }
  hint.hidden = false;
  hint.textContent = "";
  hint.appendChild(el("div", null,
    `Revisit — been ${p.timesVisited}× · last ${fmtNZDate(lastDate(p))}` +
    (p.rating ? ` · rated ${starStr(p.rating)}` : "")));
  const lastOrders = orderStr(lastVisit(p));
  if (lastOrders) hint.appendChild(el("div", null, "Last time — " + lastOrders));
  if (getStars() == null && p.rating) setStars(p.rating);
  if (!getCuisine() && p.cuisine) setCuisine(p.cuisine);
}

function onSubmitLog(ev) {
  ev.preventDefault();
  const name = $("#pName").value.replace(/\s+/g, " ").trim();
  const date = $("#pDate").value;
  if (!name || !date) { toast("Add a place and date"); return; }
  const rating = getStars();
  const cuisine = getCuisine();
  const vig = $("#pVig").value.trim();
  const minjoo = $("#pMinjoo").value.trim();
  const notes = $("#pNotes").value.trim();

  if (editingId) {
    const p = places.find((x) => x.id === editingId);
    if (!p) return;
    let first = $("#eFirst").value || date;
    if (first > date) first = date;
    // keep visits (and their orders) inside the first..last window; the form's
    // orders apply to the latest visit
    const byDate = new Map();
    for (const v of p.visits) if (v.date >= first && v.date <= date) byDate.set(v.date, v);
    if (!byDate.has(first)) byDate.set(first, { date: first, vig: "", minjoo: "" });
    byDate.set(date, { date, vig, minjoo });
    p.name = name;
    p.rating = rating;
    p.cuisine = cuisine;
    p.notes = notes;
    p.visits = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    p.timesVisited = Math.max(parseInt($("#eTimes").value, 10) || 1, p.visits.length);
    save();
    toast("Place updated");
    editingId = null;
    switchTab("places");
    return;
  }

  const existing = findPlace(name);
  if (existing) {
    const same = existing.visits.find((v) => v.date === date);
    if (same) {
      if (vig) same.vig = same.vig ? same.vig + " · " + vig : vig;
      if (minjoo) same.minjoo = same.minjoo ? same.minjoo + " · " + minjoo : minjoo;
    } else {
      existing.visits = [...existing.visits, { date, vig, minjoo }].sort((a, b) => a.date.localeCompare(b.date));
    }
    existing.timesVisited = Math.max(existing.timesVisited + 1, existing.visits.length);
    if (rating != null) existing.rating = rating;
    if (cuisine) existing.cuisine = cuisine;
    if (notes) existing.notes = existing.notes ? existing.notes + " — " + notes : notes;
    save();
    toast(`Revisit logged — ${existing.name} (${existing.timesVisited}×)`);
  } else {
    places.push({
      id: uid(), name, rating, cuisine, notes,
      timesVisited: 1, visits: [{ date, vig, minjoo }],
    });
    save();
    toast(`Added — ${name}`);
  }
  const w = wanted.find((x) => normName(x.name) === normName(name));
  if (w) {
    wanted = wanted.filter((x) => x.id !== w.id);
    save();
    toast(`${name} logged & ticked off the want-to-try list ✓`);
  }
  prepLogForm();
}

function startEdit(id) {
  const p = places.find((x) => x.id === id);
  if (!p) return;
  editingId = id;
  switchTab("log");
  $("#logTitle").textContent = "Edit place";
  $("#saveBtn").textContent = "Save changes";
  $("#cancelEditBtn").hidden = false;
  $("#deleteBtn").hidden = false;
  $("#editExtra").hidden = false;
  $("#pName").value = p.name;
  $("#pDate").value = lastDate(p);
  $("#pVig").value = lastVisit(p).vig || "";
  $("#pMinjoo").value = lastVisit(p).minjoo || "";
  $("#eFirst").value = firstDate(p);
  $("#eTimes").value = p.timesVisited;
  const hint = $("#visitLogHint");
  hint.textContent = "";
  if (p.visits.length > 1) {
    hint.appendChild(el("div", null, "Logged visits:"));
    for (const v of p.visits) {
      const line = fmtNZDate(v.date) + (orderStr(v) ? " — " + orderStr(v) : "");
      hint.appendChild(el("div", null, line));
    }
  }
  setStars(p.rating);
  setCuisine(p.cuisine || "");
  $("#pNotes").value = p.notes || "";
  const hasNotes = !!(p.notes || "").trim();
  $("#notesField").hidden = !hasNotes;
  $("#notesToggle").hidden = hasNotes;
  $("#revisitHint").hidden = true;
  renderNameList();
}

/* ---------------- places list ---------------- */
function dataCuisines() {
  const count = {};
  for (const p of places) if (p.cuisine) count[p.cuisine] = (count[p.cuisine] || 0) + 1;
  return Object.keys(count).sort((a, b) => count[b] - count[a]);
}

function renderPlaceFilters() {
  const yb = $("#yearFilters");
  yb.textContent = "";
  for (const [label, v] of [["All years", "all"], ...dataYears().map((y) => [y, y])]) {
    const btn = el("button", v === placeYearSel ? "on" : null, label);
    btn.addEventListener("click", () => { placeYearSel = v; renderPlaces(); });
    yb.appendChild(btn);
  }
  const cb = $("#cuisineFilters");
  cb.textContent = "";
  const cuisines = dataCuisines();
  cb.hidden = cuisines.length < 2;
  if (!cb.hidden) {
    for (const [label, v] of [["All cuisines", "all"], ...cuisines.map((c) => [c, c])]) {
      const btn = el("button", v === placeCuisineSel ? "on" : null, label);
      btn.addEventListener("click", () => { placeCuisineSel = v; renderPlaces(); });
      cb.appendChild(btn);
    }
  }
  const rb = $("#ratingFilters");
  rb.textContent = "";
  const rdefs = [["Any rating", "any"], ["5★", 5], ["4★", 4], ["3★", 3], ["2★", 2], ["1★", 1], ["No rating", "none"]];
  for (const [label, v] of rdefs) {
    const btn = el("button", v === placeRatingSel ? "on" : null, label);
    btn.addEventListener("click", () => { placeRatingSel = v; renderPlaces(); });
    rb.appendChild(btn);
  }
}

// When a year filter is on, sort/group by each place's latest visit inside that year.
function displayDate(p) {
  if (placeYearSel === "all") return lastDate(p);
  return p.visits.filter((v) => v.date.slice(0, 4) === placeYearSel).map((v) => v.date).pop();
}

function renderPlaces() {
  renderPlaceFilters();
  const box = $("#placesList");
  box.textContent = "";
  const q = normName(searchQ);
  const list = places
    .filter((p) => !q || normName(p.name).includes(q))
    .filter((p) => placeYearSel === "all" || p.visits.some((v) => v.date.slice(0, 4) === placeYearSel))
    .filter((p) => placeCuisineSel === "all" || p.cuisine === placeCuisineSel)
    .filter((p) => placeRatingSel === "any" ||
      (placeRatingSel === "none" ? p.rating == null : p.rating === placeRatingSel))
    .sort((a, b) => displayDate(b).localeCompare(displayDate(a)) || a.name.localeCompare(b.name));
  const rated = places.filter((p) => p.rating != null).length;
  const totalVisits = places.reduce((s, p) => s + p.timesVisited, 0);
  const filtered = q || placeYearSel !== "all" || placeCuisineSel !== "all" || placeRatingSel !== "any";
  $("#placesSummary").textContent = places.length
    ? `${places.length} places · ${fmtInt(totalVisits)} visits · ${rated} rated` + (filtered ? ` · showing ${list.length}` : "")
    : "";
  if (!places.length) {
    box.appendChild(el("div", "empty", "No places yet — log your first meal out."));
    return;
  }
  if (!list.length) {
    box.appendChild(el("div", "empty", "No places match these filters."));
    return;
  }
  let month = "";
  for (const p of list) {
    const mk = displayDate(p).slice(0, 7);
    if (mk !== month) {
      month = mk;
      const [y, mo] = mk.split("-");
      box.appendChild(el("div", "month-head", MONTHS[+mo - 1] + " " + y));
    }
    const row = el("button", "movie-row");
    row.type = "button";
    const left = el("div");
    const l1 = el("div", "l1", p.name);
    if (p.cuisine) l1.appendChild(el("span", "badge", p.cuisine));
    const l2 = el("div", "l2",
      `Last ${fmtNZDate(lastDate(p))}` + (p.timesVisited > 1 ? ` · visited ${p.timesVisited}×` : ""));
    left.append(l1, l2);
    const lastOrders = orderStr(lastVisit(p));
    if (lastOrders) left.appendChild(el("div", "orders", lastOrders));
    const right = el("div", "r");
    right.appendChild(el("div", "star-line" + (p.rating ? "" : " none"), p.rating ? starStr(p.rating) : "—"));
    row.append(left, right);
    row.addEventListener("click", () => startEdit(p.id));
    box.appendChild(row);
  }
}

/* ---------------- want-to-try list ---------------- */
function renderWanted() {
  const box = $("#wtList");
  box.textContent = "";
  const list = [...wanted].sort((a, b) => b.added.localeCompare(a.added));
  $("#wtSummary").textContent = list.length
    ? `${list.length} ${list.length === 1 ? "place" : "places"} to try`
    : "";
  if (!list.length) {
    box.appendChild(el("div", "empty", "Nothing here yet — add a place you want to try."));
    return;
  }
  for (const w of list) {
    const row = el("div", "wl-row");
    const left = el("div");
    left.appendChild(el("div", "l1", w.name));
    left.appendChild(el("div", "l2", "Added " + fmtNZDate(w.added)));
    const acts = el("div", "acts");
    const went = el("button", "watch", "Been ✓");
    went.type = "button";
    went.addEventListener("click", () => {
      switchTab("log");
      prepLogForm(w.name);
      updateRevisitHint();
      $("#pDate").focus();
    });
    const del = el("button", "del", "✕");
    del.type = "button";
    del.setAttribute("aria-label", "Remove " + w.name);
    del.addEventListener("click", () => {
      wanted = wanted.filter((x) => x.id !== w.id);
      save();
      renderWanted();
      toast("Removed from want-to-try");
    });
    acts.append(went, del);
    row.append(left, acts);
    box.appendChild(row);
  }
}

function onAddWanted(ev) {
  ev.preventDefault();
  const name = $("#wtName").value.replace(/\s+/g, " ").trim();
  if (!name) return;
  const been = findPlace(name);
  if (been && !confirm(`You've already been to "${been.name}" (${been.timesVisited}×). Add it to the want-to-try list anyway?`)) {
    $("#wtName").value = "";
    return;
  }
  if (wanted.some((w) => normName(w.name) === normName(name))) {
    toast("Already on the list");
    return;
  }
  wanted.push({ id: uid(), name, added: todayISO() });
  save();
  $("#wtName").value = "";
  renderWanted();
  toast(`Added to want-to-try — ${name}`);
}

/* ---------------- dashboard ---------------- */
function dataYears() {
  const ys = new Set();
  for (const p of places) for (const v of p.visits) ys.add(v.date.slice(0, 4));
  return [...ys].sort().reverse();
}
function renderRangeChips() {
  const box = $("#rangeChips");
  box.textContent = "";
  const defs = [
    ["All", { kind: "all" }],
    ["3 mo", { kind: "months", n: 3 }],
    ["6 mo", { kind: "months", n: 6 }],
    ["12 mo", { kind: "months", n: 12 }],
    ...dataYears().map((y) => [y, { kind: "year", y }]),
  ];
  for (const [label, sel] of defs) {
    const btn = el("button", null, label);
    if (sel.kind === rangeSel.kind && sel.n === rangeSel.n && sel.y === rangeSel.y) btn.classList.add("on");
    btn.addEventListener("click", () => { rangeSel = sel; renderDash(); });
    box.appendChild(btn);
  }
}

// Visit events in range: [{date, place}]
function eventsInRange() {
  const ev = [];
  for (const p of places) for (const v of p.visits) if (inRange(v.date)) ev.push({ date: v.date, place: p });
  return ev.sort((a, b) => a.date.localeCompare(b.date));
}

function renderDash() {
  renderRangeChips();
  const events = eventsInRange();
  const inR = places.filter((p) => p.visits.some((v) => inRange(v.date)));
  renderTiles(inR, events);
  renderVisitsChart(events);
  renderRatingsChart(inR);
  renderCuisineChart(inR);
  renderInsights(inR, events);
}

function monthsSpan(events) {
  if (rangeSel.kind === "months") return rangeSel.n;
  if (rangeSel.kind === "year") {
    const y = +rangeSel.y;
    const now = new Date();
    return y === now.getFullYear() ? now.getMonth() + 1 : 12;
  }
  if (!events.length) return 0;
  const a = new Date(events[0].date), b = new Date(events[events.length - 1].date);
  return Math.max((b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + 1, 1);
}

function renderTiles(inR, events) {
  const box = $("#tiles");
  box.textContent = "";
  const rated = inR.filter((p) => p.rating != null);
  const avg = rated.length ? rated.reduce((s, p) => s + p.rating, 0) / rated.length : 0;
  const five = rated.filter((p) => p.rating === 5).length;
  const cui = {};
  for (const p of inR) if (p.cuisine) cui[p.cuisine] = (cui[p.cuisine] || 0) + 1;
  const topCui = Object.entries(cui).sort((a, b) => b[1] - a[1])[0];
  const span = monthsSpan(events);
  const pace = span ? events.length / span : 0;
  const oldestWt = [...wanted].sort((a, b) => a.added.localeCompare(b.added))[0];
  const tiles = [
    ["Places eaten at", inR.length ? fmtInt(inR.length) : "–", "", `${events.length} visit${events.length === 1 ? "" : "s"} logged`],
    ["Avg rating", rated.length ? avg.toFixed(1) : "–", "★", rated.length + " rated"],
    ["Five-star spots", rated.length ? String(five) : "–", "", rated.length ? Math.round((five / rated.length) * 100) + "% of rated" : ""],
    ["Top cuisine", topCui ? topCui[0] : "–", "", topCui ? `${topCui[1]} of ${inR.length} places` : "no cuisine data", true],
    ["Eating-out pace", pace ? pace.toFixed(1) : "–", "/mo", "visits per month"],
    ["Want to try", String(wanted.length), "", oldestWt ? "next up: " + oldestWt.name : "nothing queued", wanted.length > 0],
  ];
  for (const [label, value, unit, note, small] of tiles) {
    const t = el("div", "tile");
    t.appendChild(el("div", "t-label", label));
    const v = el("div", "t-value" + (small && String(value).length > 8 ? " small" : ""), String(value));
    if (unit) v.appendChild(el("span", "t-unit", unit));
    t.appendChild(v);
    t.appendChild(el("div", "t-note", note));
    box.appendChild(t);
  }
}

/* ---------------- chart primitives ---------------- */
function niceTicks(min, max, n = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  let step = mag;
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= step0) { step = m * mag; break; }
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) ticks.push(+v.toFixed(6));
  return { lo, hi, ticks };
}

function clearChart(box) { box.textContent = ""; }

function makeTip(box) {
  const tip = el("div", "viz-tip");
  tip.hidden = true;
  box.appendChild(tip);
  return tip;
}
function placeTip(tip, box, px, py) {
  tip.hidden = false;
  const bw = box.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
  let x = px + 12;
  if (x + tw > bw - 4) x = px - tw - 12;
  let y = py - th - 10;
  if (y < 0) y = py + 14;
  tip.style.left = Math.max(2, x) + "px";
  tip.style.top = y + "px";
}
function tipRow(tip, label, value, strongValue) {
  const r = el("div");
  if (strongValue) {
    r.appendChild(el("span", "v", value));
    if (label) { r.append(" "); r.append(label); }
  } else {
    r.append(label + (label ? " " : ""));
    r.appendChild(el("span", null, value));
  }
  tip.appendChild(r);
}

// Vertical bar chart. bars: [{label, y, tipLines}]
function barChart(box, bars, { fmtY, height = 200, maxLabels = 6 }) {
  clearChart(box);
  if (!bars.length || !bars.some((b) => b.y > 0)) {
    box.appendChild(el("div", "empty", "Not enough data in this range."));
    return;
  }
  const W = Math.max(box.clientWidth, 280), H = height;
  const M = { l: 34, r: 8, t: 12, b: 24 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const { lo, hi, ticks } = niceTicks(0, Math.max(...bars.map((b) => b.y), 1));
  const Y = (v) => M.t + (1 - (v - lo) / (hi - lo || 1)) * ih;
  const band = iw / bars.length;
  const bw = Math.min(34, Math.max(3, band - 2));

  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img" });
  for (const t of ticks) {
    svg.appendChild(sv("line", { x1: M.l, x2: W - M.r, y1: Y(t), y2: Y(t), stroke: "var(--grid)", "stroke-width": 1 }));
    const txt = sv("text", { x: M.l - 7, y: Y(t) + 3.5, "text-anchor": "end" });
    txt.textContent = fmtY(t);
    svg.appendChild(txt);
  }
  svg.appendChild(sv("line", { x1: M.l, x2: W - M.r, y1: Y(0), y2: Y(0), stroke: "var(--axis)", "stroke-width": 1 }));

  const tip = makeTip(box);
  const rects = [];
  bars.forEach((b, i) => {
    const cx = M.l + band * i + band / 2;
    const x = cx - bw / 2;
    const yTop = Y(b.y), y0 = Y(0);
    const h = Math.max(y0 - yTop, 0);
    const r = Math.min(4, bw / 2, h);
    const d = h <= 0 ? "" :
      `M ${x} ${y0} L ${x} ${yTop + r} Q ${x} ${yTop} ${x + r} ${yTop} L ${x + bw - r} ${yTop} Q ${x + bw} ${yTop} ${x + bw} ${yTop + r} L ${x + bw} ${y0} Z`;
    const path = sv("path", { d, fill: "var(--series-1)" });
    svg.appendChild(path);
    rects.push(path);
    const hit = sv("rect", { x: M.l + band * i, y: M.t, width: band, height: ih, fill: "transparent" });
    hit.addEventListener("pointermove", () => {
      rects.forEach((p) => p.setAttribute("opacity", 1));
      path.setAttribute("opacity", 0.75);
      tip.textContent = "";
      for (const l of b.tipLines) tipRow(tip, l.label, l.v, l.strong);
      const rect = svg.getBoundingClientRect();
      placeTip(tip, box, (cx / W) * rect.width, (yTop / H) * rect.height);
    });
    hit.addEventListener("pointerleave", () => { path.setAttribute("opacity", 1); tip.hidden = true; });
    svg.appendChild(hit);
  });

  const every = Math.ceil(bars.length / maxLabels);
  bars.forEach((b, i) => {
    if (i % every && i !== bars.length - 1) return;
    const txt = sv("text", { x: M.l + band * i + band / 2, y: H - 7, "text-anchor": "middle" });
    txt.textContent = b.label;
    svg.appendChild(txt);
  });
  box.appendChild(svg);
}

// Horizontal bars. rows: [{label, sub, y}]
function hbarChart(box, rows, { fmtY }) {
  clearChart(box);
  if (!rows.length) { box.appendChild(el("div", "empty", "Not enough data in this range.")); return; }
  const W = Math.max(box.clientWidth, 280);
  const rowH = 34, M = { l: 8, r: 44, t: 4, b: 4 };
  const H = M.t + M.b + rows.length * rowH;
  const iw = W - M.l - M.r;
  const maxV = Math.max(...rows.map((r) => r.y));
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img" });
  const tip = makeTip(box);
  rows.forEach((r, i) => {
    const yTop = M.t + i * rowH;
    const name = sv("text", { x: M.l, y: yTop + 12, "text-anchor": "start", fill: "var(--ink-2)" });
    name.textContent = r.label + (r.sub ? "  ·  " + r.sub : "");
    svg.appendChild(name);
    const bw = Math.max((r.y / maxV) * iw, 2);
    const bh = 10, by = yTop + 17;
    const rad = Math.min(4, bh / 2, bw);
    const d = `M ${M.l} ${by} L ${M.l + bw - rad} ${by} Q ${M.l + bw} ${by} ${M.l + bw} ${by + rad} L ${M.l + bw} ${by + bh - rad} Q ${M.l + bw} ${by + bh} ${M.l + bw - rad} ${by + bh} L ${M.l} ${by + bh} Z`;
    svg.appendChild(sv("path", { d, fill: "var(--series-1)" }));
    const val = sv("text", { x: M.l + bw + 7, y: by + bh - 1, "text-anchor": "start", class: "dl" });
    val.textContent = fmtY(r.y);
    svg.appendChild(val);
    const hit = sv("rect", { x: 0, y: yTop, width: W, height: rowH, fill: "transparent" });
    hit.addEventListener("pointermove", () => {
      tip.textContent = "";
      tipRow(tip, "", fmtY(r.y), true);
      tipRow(tip, "", r.label + (r.sub ? " · " + r.sub : ""));
      const rect = svg.getBoundingClientRect();
      placeTip(tip, box, (M.l + bw) / W * rect.width, (yTop / H) * rect.height + 10);
    });
    hit.addEventListener("pointerleave", () => { tip.hidden = true; });
    svg.appendChild(hit);
  });
  box.appendChild(svg);
}

/* ---------------- dashboard charts ---------------- */
function renderVisitsChart(events) {
  const box = $("#chartVisits");
  if (!events.length) { barChart(box, [], { fmtY: fmtInt }); return; }
  const span = monthsSpan(events);
  const byYear = span > 26;   // long ranges read better as yearly bars
  $("#visitsSub").textContent = byYear ? "visits logged per year" : "visits logged per month";
  const key = (d) => (byYear ? d.slice(0, 4) : d.slice(0, 7));
  const agg = new Map();
  for (const e of events) {
    const k = key(e.date);
    const a = agg.get(k) || { n: 0, names: [] };
    a.n++;
    if (a.names.length < 3) a.names.push(e.place.name);
    agg.set(k, a);
  }
  const keys = [...agg.keys()].sort();
  const bars = [];
  if (byYear) {
    for (let y = +keys[0]; y <= +keys[keys.length - 1]; y++) {
      const v = agg.get(String(y)) || { n: 0, names: [] };
      bars.push(mkBar(String(y), v));
    }
  } else {
    let [y, m] = keys[0].split("-").map(Number);
    const [ey, em] = keys[keys.length - 1].split("-").map(Number);
    while (y < ey || (y === ey && m <= em)) {
      const k = `${y}-${String(m).padStart(2, "0")}`;
      bars.push(mkBar(fmtMonth(k), agg.get(k) || { n: 0, names: [] }));
      m++; if (m > 12) { m = 1; y++; }
    }
  }
  function mkBar(label, v) {
    const lines = [
      { v: `${v.n} visit${v.n === 1 ? "" : "s"}`, label: "", strong: true },
      { v: label, label: "" },
    ];
    if (v.names.length) lines.push({ v: v.names.join(", ") + (v.n > 3 ? "…" : ""), label: "" });
    return { label, y: v.n, tipLines: lines };
  }
  barChart(box, bars, { fmtY: fmtInt });
}

function renderRatingsChart(inR) {
  const rated = inR.filter((p) => p.rating != null);
  const unrated = inR.length - rated.length;
  $("#ratingsSub").textContent = rated.length
    ? `how you rated the places in this range` + (unrated ? ` · ${unrated} unrated` : "")
    : "how you rated the places in this range";
  const bars = [1, 2, 3, 4, 5].map((r) => {
    const n = rated.filter((p) => p.rating === r).length;
    return {
      label: starStr(r), y: n,
      tipLines: [
        { v: `${n} place${n === 1 ? "" : "s"}`, label: "", strong: true },
        { v: `rated ${starStr(r)}`, label: "" },
      ],
    };
  });
  barChart($("#chartRatings"), rated.length ? bars : [], { fmtY: fmtInt, height: 170, maxLabels: 5 });
}

function renderCuisineChart(inR) {
  const agg = new Map();
  let unknown = 0;
  for (const p of inR) {
    if (p.cuisine) agg.set(p.cuisine, (agg.get(p.cuisine) || 0) + 1);
    else unknown++;
  }
  $("#cuisinesSub").textContent = "what you ate · number of places" +
    (unknown ? ` · ${unknown} without a cuisine` : "");
  const rows = [...agg.entries()]
    .map(([label, n]) => ({ label, sub: "", y: n }))
    .sort((a, b) => b.y - a.y)
    .slice(0, 8);
  hbarChart($("#chartCuisines"), rows, { fmtY: fmtInt });
}

function renderInsights(inR, events) {
  const ul = $("#insightsList");
  ul.textContent = "";
  const add = (emoji, frag) => {
    const li = el("li");
    li.appendChild(el("span", "em", emoji));
    const d = el("div");
    d.append(...frag);
    li.appendChild(d);
    ul.appendChild(li);
  };
  const b = (t) => el("strong", null, t);
  if (!inR.length) { add("·", ["No places in this range."]); return; }

  // most revisited
  const most = [...inR].sort((a, b2) => b2.timesVisited - a.timesVisited)[0];
  if (most && most.timesVisited > 1) {
    add("🔁", ["Most revisited: ", b(most.name), ` — ${most.timesVisited} visits`,
      most.rating ? ` (${starStr(most.rating)})` : "", "."]);
  }

  // busiest month
  const byMonth = new Map();
  for (const e of events) byMonth.set(e.date.slice(0, 7), (byMonth.get(e.date.slice(0, 7)) || 0) + 1);
  const busiest = [...byMonth.entries()].sort((a, b2) => b2[1] - a[1])[0];
  if (busiest && byMonth.size > 1) {
    const [y, m] = busiest[0].split("-");
    add("📅", ["Busiest month: ", b(MONTHS[+m - 1] + " " + y), ` with ${busiest[1]} visits.`]);
  }

  // five-star share
  const rated = inR.filter((p) => p.rating != null);
  if (rated.length >= 5) {
    const five = rated.filter((p) => p.rating === 5);
    add("⭐", [b(five.length + " of " + rated.length), ` rated places got five stars (${Math.round((five.length / rated.length) * 100)}%).`,
      five.length ? " Latest: " + five.sort((a, b2) => lastDate(b2).localeCompare(lastDate(a)))[0].name + "." : ""]);
  }

  // cuisine share
  const cui = {};
  for (const p of inR) if (p.cuisine) cui[p.cuisine] = (cui[p.cuisine] || 0) + 1;
  const top = Object.entries(cui).sort((a, b2) => b2[1] - a[1])[0];
  if (top && top[1] >= 3) {
    add("🍜", ["Most of your eating out is ", b(top[0]), ` — ${Math.round((top[1] / inR.length) * 100)}% of places in this range.`]);
  }

  // want-to-try nudge
  if (wanted.length) {
    const oldest = [...wanted].sort((a, b2) => a.added.localeCompare(b2.added))[0];
    add("🍽️", [b(String(wanted.length)), ` place${wanted.length === 1 ? "" : "s"} on the want-to-try list — `,
      b(oldest.name), ` has been waiting since ${fmtNZDate(oldest.added)}.`]);
  }
}

/* ---------------- data tab: export / import ---------------- */
/* Visit Log CSV cell: one line per visit, tab-separated date/vig/minjoo
   (tabs can't be typed on mobile keyboards, so they're safe separators). */
function visitLogCell(p) {
  return p.visits.map((v) => [v.date, v.vig || "", v.minjoo || ""].join("\t")).join("\n");
}
function toCSV() {
  const esc = (s) => { s = String(s ?? ""); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const head = "Place,Status,Rating,Cuisine,First Visit,Last Visit,Times Visited,Visit Log,Notes,Added";
  const lines = [];
  for (const p of [...places].sort((a, b) => lastDate(a).localeCompare(lastDate(b)))) {
    lines.push([esc(p.name), "visited", p.rating ?? "", esc(p.cuisine || ""), firstDate(p),
      lastDate(p), p.timesVisited, esc(visitLogCell(p)), esc(p.notes || ""), ""].join(","));
  }
  for (const w of wanted) {
    lines.push([esc(w.name), "want to try", "", "", "", "", "", "", "", w.added].join(","));
  }
  return head + "\n" + lines.join("\n") + "\n";
}
function csvFileName() {
  return "eats-log-" + new Date().toISOString().slice(0, 10) + ".csv";
}
function exportCSV() {
  const blob = new Blob([toCSV()], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = csvFileName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("CSV downloaded");
}
async function shareCSV() {
  const file = new File([toCSV()], csvFileName(), { type: "text/csv" });
  try {
    await navigator.share({ files: [file], title: "Eats Log export" });
  } catch (e) { /* user cancelled the share sheet */ }
}

function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}
function parseDateCell(s) {
  s = (s || "").replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^([A-Za-z]+) (\d{1,2}), (\d{4})$/);
  if (m) {
    const mi = MONTH_FULL.indexOf(m[1].toLowerCase());
    if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  return null;
}
function parseRatingCell(s) {
  s = (s || "").trim();
  if (!s) return null;
  const stars = (s.match(/⭐|★/g) || []).length;
  if (stars) return Math.min(stars, 5);
  const n = parseInt(s, 10);
  return n >= 1 && n <= 5 ? n : null;
}
const cleanCell = (s) => (s || "").replace(/\s+/g, " ").trim();

function importCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error("No data rows found");
  const head = rows[0].map((h) => h.toLowerCase().trim());
  const col = (...names) => {
    for (const n of names) {
      const i = head.findIndex((h) => h.startsWith(n));
      if (i >= 0) return i;
    }
    return -1;
  };
  const iName = col("place", "name", "title");
  if (iName < 0) throw new Error("No Place column found");
  const iFirst = col("first visit", "first watched"), iLast = col("last visit", "last watched"),
    iTimes = col("times visited", "times watched"), iRating = col("rating"), iCuisine = col("cuisine"),
    iStatus = col("status"), iNotes = col("notes"), iLog = col("visit log"),
    iDates = col("visit dates", "watch dates"), iAdded = col("added");

  const outPlaces = [], outWanted = [];
  for (const r of rows.slice(1)) {
    const name = cleanCell(r[iName]);
    if (!name) continue;
    const status = iStatus >= 0 ? cleanCell(r[iStatus]).toLowerCase() : "visited";
    if (status === "want to try" || status === "watchlist") {
      outWanted.push({ id: uid(), name, added: (iAdded >= 0 && parseDateCell(r[iAdded])) || todayISO() });
      continue;
    }
    const byDate = new Map();
    const addVisit = (date, vig, minjoo) => {
      if (!date) return;
      const v = byDate.get(date) || { date, vig: "", minjoo: "" };
      if (vig) v.vig = vig;
      if (minjoo) v.minjoo = minjoo;
      byDate.set(date, v);
    };
    if (iLog >= 0 && r[iLog]) {
      for (const line of r[iLog].split("\n")) {
        const [d, vig, minjoo] = line.split("\t");
        addVisit(parseDateCell(d), (vig || "").trim(), (minjoo || "").trim());
      }
    }
    if (iDates >= 0 && r[iDates]) {
      for (const d of r[iDates].split(";")) addVisit(parseDateCell(d));
    }
    let first = iFirst >= 0 ? parseDateCell(r[iFirst]) : null;
    let last = iLast >= 0 ? parseDateCell(r[iLast]) : null;
    if (first && last && first > last) [first, last] = [last, first];
    addVisit(first);
    addVisit(last);
    const visits = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    if (!visits.length) continue;
    const times = iTimes >= 0 ? parseInt(r[iTimes], 10) : NaN;
    outPlaces.push({
      id: uid(), name,
      rating: iRating >= 0 ? parseRatingCell(r[iRating]) : null,
      cuisine: iCuisine >= 0 ? cleanCell(r[iCuisine]) : "",
      notes: iNotes >= 0 ? (r[iNotes] || "").trim() : "",
      timesVisited: Math.max(Number.isFinite(times) ? times : 1, visits.length),
      visits,
    });
  }
  if (!outPlaces.length && !outWanted.length) throw new Error("No valid rows found");
  return { places: outPlaces, wanted: outWanted };
}

function renderData() {
  $("#dataSummary").textContent =
    `${places.length} places and ${wanted.length} want-to-try spots on this device.`;
  $("#shareBtn").hidden = !(navigator.share && navigator.canShare &&
    navigator.canShare({ files: [new File(["x"], "x.csv", { type: "text/csv" })] }));
}

/* ---------------- theme ---------------- */
function applyTheme() {
  const t = localStorage.getItem(LS_THEME) || "auto";
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
}
function cycleTheme() {
  const order = ["auto", "light", "dark"];
  const cur = localStorage.getItem(LS_THEME) || "auto";
  const next = order[(order.indexOf(cur) + 1) % order.length];
  localStorage.setItem(LS_THEME, next);
  applyTheme();
  toast("Theme: " + next);
  if (currentTab === "dash") renderDash();
}

/* ---------------- wire up ---------------- */
function init() {
  load();
  applyTheme();

  document.querySelectorAll(".tabbar button").forEach((b) =>
    b.addEventListener("click", () => {
      if (editingId && b.dataset.tab !== "log") { editingId = null; }
      switchTab(b.dataset.tab);
    }));

  $("#logForm").addEventListener("submit", onSubmitLog);
  $("#pName").addEventListener("input", updateRevisitHint);
  $("#pName").addEventListener("change", updateRevisitHint);
  document.querySelectorAll("#starSeg button").forEach((b) =>
    b.addEventListener("click", () => setStars(getStars() === +b.dataset.v ? null : +b.dataset.v)));
  $("#notesToggle").addEventListener("click", () => {
    $("#notesField").hidden = false;
    $("#notesToggle").hidden = true;
    $("#pNotes").focus();
  });
  $("#cancelEditBtn").addEventListener("click", () => { editingId = null; switchTab("places"); });
  $("#deleteBtn").addEventListener("click", () => {
    if (!editingId) return;
    const p = places.find((x) => x.id === editingId);
    if (confirm(`Delete "${p.name}" and its visit history?`)) {
      places = places.filter((x) => x.id !== editingId);
      save();
      editingId = null;
      toast("Place deleted");
      switchTab("places");
    }
  });

  $("#searchBox").addEventListener("input", (ev) => { searchQ = ev.target.value; renderPlaces(); });
  $("#wtForm").addEventListener("submit", onAddWanted);

  $("#themeBtn").addEventListener("click", cycleTheme);
  $("#exportBtn").addEventListener("click", exportCSV);
  $("#shareBtn").addEventListener("click", shareCSV);
  $("#importBtn").addEventListener("click", () => $("#importFile").click());
  $("#importFile").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = "";
    if (!f) return;
    try {
      const imp = importCSV(await f.text());
      const cur = places.length + wanted.length;
      const inc = imp.places.length + imp.wanted.length;
      if (confirm(`Replace the ${cur} records on this device with ${inc} imported records?`)) {
        places = imp.places;
        wanted = imp.wanted;
        save();
        toast(`Imported ${imp.places.length} places` + (imp.wanted.length ? ` + ${imp.wanted.length} want-to-try` : ""));
        renderData();
      }
    } catch (err) {
      alert("Couldn't import that file: " + err.message);
    }
  });
  $("#wipeBtn").addEventListener("click", () => {
    if (confirm("Erase ALL eats data from this device? Consider exporting a CSV first.") &&
        confirm("Really erase everything? This cannot be undone.")) {
      places = [];
      wanted = [];
      save();
      toast("All data erased");
      renderData();
    }
  });

  let rT = null;
  window.addEventListener("resize", () => {
    clearTimeout(rT);
    rT = setTimeout(() => { if (currentTab === "dash") renderDash(); }, 200);
  });

  switchTab("log");

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

init();
