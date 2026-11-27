import {
  searchPlaces, fetchAir, band, BANDS, windows, pmToAqi, hourLabel, airSummary,
  dailyDose, weeklyEmissions, localPlan, localAnswer, COMMUTE,
} from "./engine.js";
import { initScene } from "./scene.js";

let scene3d = null;
try { scene3d = initScene(document.getElementById("scene")); } catch (e) { console.warn("3D scene off:", e); }
if (!scene3d) document.documentElement.classList.add("no-3d");

const TILT = ".tilt, .cards li, .swaps li, .planet > div";
/* Cards tilt toward the pointer (desktop only, off for reduced motion) */
if (matchMedia("(hover: hover) and (pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  document.addEventListener("pointermove", (e) => {
    const card = e.target.closest?.(TILT);
    if (!card) return;
    const r = card.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    const k = Math.min(6, 1400 / Math.max(r.width, r.height)); // big panels tilt less
    card.style.setProperty("--rx", `${(-y * k).toFixed(2)}deg`);
    card.style.setProperty("--ry", `${(x * k).toFixed(2)}deg`);
    card.classList.add("tilting");
  });
  document.addEventListener("pointerout", (e) => {
    const card = e.target.closest?.(TILT);
    if (card && !card.contains(e.relatedTarget)) {
      card.classList.remove("tilting");
      card.style.removeProperty("--rx");
      card.style.removeProperty("--ry");
    }
  });
}

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

const state = {
  place: { name: "New Delhi, Delhi, India", short: "New Delhi", lat: 28.6139, lon: 77.209 },
  air: null,
  ai: false,
  chat: [],
};

/* ---------- Profile ---------- */
const BOOL_FIELDS = ["children", "elderly", "asthma", "heart", "pregnant", "outdoorWorker", "exercise", "purifier", "burning", "incense", "smoker"];

function readProfile() {
  const p = {};
  for (const k of BOOL_FIELDS) p[k] = $("p-" + k).checked;
  p.commute = $("p-commute").value;
  p.km = Math.max(0, Math.min(100, +$("p-km").value || 0));
  p.days = Math.max(0, Math.min(7, +$("p-days").value || 0));
  p.fuel = $("p-fuel").value;
  p.budget = $("p-budget").value;
  p.language = $("p-language").value;
  return p;
}

function profileText(p) {
  const who = ["children", "elderly", "asthma", "heart", "pregnant", "outdoorWorker"].filter((k) => p[k]);
  const habits = [];
  if (p.exercise) habits.push("exercises outdoors");
  if (p.purifier) habits.push("owns an air purifier"); else habits.push("no air purifier");
  if (p.burning) habits.push("burns coal/wood/waste for warmth");
  if (p.incense) habits.push("uses incense or mosquito coils");
  if (p.smoker) habits.push("someone smokes at home");
  const budget = { low: "under Rs 2,000", mid: "Rs 2,000-10,000", high: "over Rs 10,000" }[p.budget];
  return [
    `Household includes: ${who.length ? who.join(", ") : "healthy adults only"}.`,
    `Commute: ${COMMUTE[p.commute].label}, ${p.km} km one way, ${p.days} days/week.`,
    `Cooking fuel: ${p.fuel}. Budget for fixes: ${budget}.`,
    `Habits: ${habits.join("; ")}.`,
  ].join("\n");
}

/* ---------- Place search ---------- */
$("searchForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("placeInput").value.trim();
  if (!q) return;
  const list = $("placeResults");
  list.replaceChildren(el("li", "muted", "Searching…"));
  list.hidden = false;
  try {
    const places = await searchPlaces(q);
    list.replaceChildren();
    if (!places.length) {
      list.append(el("li", "muted", "No match. Try a nearby city name."));
      return;
    }
    for (const p of places) {
      const li = el("li");
      const b = el("button", null, p.name);
      b.type = "button";
      b.addEventListener("click", () => {
        list.hidden = true;
        $("placeInput").value = "";
        loadPlace(p);
      });
      li.append(b);
      list.append(li);
    }
    list.querySelector("button")?.focus();
  } catch {
    list.replaceChildren(el("li", "muted", "Search is unavailable. Check your connection and try again."));
  }
});
document.addEventListener("click", (e) => {
  if (!$("searchForm").contains(e.target)) $("placeResults").hidden = true;
});

$("locateBtn").addEventListener("click", () => {
  if (!navigator.geolocation) return;
  $("locateBtn").disabled = true;
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      $("locateBtn").disabled = false;
      const { latitude: lat, longitude: lon } = pos.coords;
      loadPlace({ name: "Your location", short: "your area", lat, lon });
    },
    () => {
      $("locateBtn").disabled = false;
      $("bandTone").textContent = "Location access was blocked. Search for your city instead.";
    },
    { timeout: 10000 }
  );
});

/* ---------- Load + render air ---------- */
async function loadPlace(place) {
  state.place = place;
  $("placeName").textContent = place.name;
  $("bandLabel").textContent = "Fetching live data";
  try {
    state.air = await fetchAir(place.lat, place.lon);
  } catch {
    $("bandLabel").textContent = "Couldn't load air data";
    $("bandTone").textContent = "The free data service didn't respond. Try again in a minute.";
    return;
  }
  try { localStorage.setItem("saans.place", JSON.stringify(place)); } catch {}
  renderNow();
  renderChart();
  renderImpact();
  $("planSection").hidden = true;
}

function renderNow() {
  const a = state.air;
  const b = band(a.aqi);
  $("nowCard").dataset.band = b.key;
  scene3d?.setAir(a.aqi, a.pm25);
  $("aqiNum").textContent = a.aqi;
  $("bandLabel").textContent = b.label;
  $("bandTone").textContent = b.tone;
  const cigs = a.pm25 / 22;
  const cig = $("cigLine");
  cig.replaceChildren(
    "Breathing this air for a full day is like smoking about ",
    el("b", null, cigs < 1 ? "less than 1" : cigs.toFixed(1)),
    cigs >= 1 && cigs < 1.5 ? " cigarette." : " cigarettes."
  );

  const rows = [
    ["PM2.5", a.pm25, "µg/m³", a.pm25 > 35],
    ["PM10", a.pm10, "µg/m³", a.pm10 > 100],
    ["NO₂", a.no2, "µg/m³", a.no2 > 80],
    ["Ozone", a.o3, "µg/m³", a.o3 > 100],
    ["Wind", a.wind, "km/h", a.wind != null && a.wind < 6],
    ["Mixing height", a.mixing != null ? Math.round(a.mixing) : null, "m", a.mixing != null && a.mixing < 300],
  ];
  const dl = $("readings");
  dl.replaceChildren();
  for (const [k, v, u, flag] of rows) {
    const d = el("div", flag ? "flag" : null);
    d.append(el("dt", null, k));
    const dd = el("dd", null, v == null ? "–" : String(v));
    dd.append(" ", el("small", null, u));
    d.append(dd);
    dl.append(d);
  }
  const trapped = a.mixing != null && a.mixing < 300 && (a.wind ?? 99) < 8;
  const note = el("div", "note");
  note.append(el("dt", null, "Why it's bad today"));
  note.append(el("dd", null, trapped
    ? `Calm wind and a low mixing layer (${Math.round(a.mixing)} m) act like a lid: smoke from traffic, stoves and burning stays near the ground.`
    : a.aqi > 150
      ? "Pollution is high even with some mixing. Winter nights cool the ground and trap smoke; mornings and late evenings are usually worst."
      : "Air is mixing reasonably well right now. Watch the evening forecast below."));
  dl.append(note);
}

function renderChart() {
  const hours = state.air.hours.slice(0, 24);
  const svg = $("chart");
  const W = 760, H = 190, padL = 34, padR = 10, padT = 30, padB = 26;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const max = Math.max(100, Math.ceil(Math.max(...hours.map((h) => h.pm25)) / 50) * 50);
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const bw = (W - padL - padR) / hours.length;
  const ns = "http://www.w3.org/2000/svg";
  const mk = (t, attrs, text) => {
    const n = document.createElementNS(ns, t);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text != null) n.textContent = text;
    return n;
  };
  svg.replaceChildren();
  for (let v = 0; v <= max; v += max > 300 ? 100 : 50) {
    svg.append(mk("line", { x1: padL, x2: W - padR, y1: y(v), y2: y(v), class: "grid-line" }));
    svg.append(mk("text", { x: padL - 6, y: y(v) + 4, "text-anchor": "end" }, v));
  }
  const css = getComputedStyle(document.documentElement);
  const { best, worst } = windows(state.air.hours);
  hours.forEach((h, i) => {
    const x = padL + i * bw + 2;
    const hourAqi = pmToAqi(h.pm25);
    const color = css.getPropertyValue("--" + band(hourAqi).key).trim();
    // 3D column: front face, lit top, shaded side
    const w = Math.max(2, bw - 9), d = 6, top = y(h.pm25), base = y(0);
    const g = mk("g", { class: "col3d" });
    const front = mk("rect", { x, y: top, width: w, height: Math.max(1, base - top), fill: color });
    const lid = mk("polygon", { points: `${x},${top} ${x + d},${top - d} ${x + w + d},${top - d} ${x + w},${top}`, fill: color });
    lid.style.fill = `color-mix(in srgb, ${color} 62%, white)`;
    const side = mk("polygon", { points: `${x + w},${top} ${x + w + d},${top - d} ${x + w + d},${base - d} ${x + w},${base}`, fill: color });
    side.style.fill = `color-mix(in srgb, ${color} 62%, black)`;
    g.append(front, side, lid, mk("title", {}, `${hourLabel(h.time)}: PM2.5 ${h.pm25} µg/m³ (hourly AQI ≈ ${hourAqi})`));
    svg.append(g);
    if (i % 3 === 0) svg.append(mk("text", { x: x + bw / 2 - 2, y: H - 8, "text-anchor": "middle" }, hourLabel(h.time)));
    if (h.time === best.time) svg.append(mk("text", { x: x + bw / 2 - 2, y: y(h.pm25) - 12, "text-anchor": "middle", class: "best-label" }, "best"));
    if (h.time === worst.time) svg.append(mk("text", { x: x + bw / 2 - 2, y: y(h.pm25) - 12, "text-anchor": "middle", class: "worst-label" }, "worst"));
  });
  svg.append(mk("text", { x: padL, y: 12 }, "PM2.5 µg/m³"));
  $("fcNote").textContent = `Cleanest daytime hour ${hourLabel(best.time)} (PM2.5 ${Math.round(best.pm25)}) · worst ${hourLabel(worst.time)} (PM2.5 ${Math.round(worst.pm25)}). Bar colour = hourly AQI band.`;

  const legend = $("legend");
  legend.replaceChildren();
  let lo = 0;
  for (const b of BANDS) {
    const s = el("span", null, `${b.label} ${lo}${b.max === Infinity ? "+" : "–" + b.max}`);
    s.style.setProperty("--c", css.getPropertyValue("--" + b.key));
    legend.append(s);
    lo = b.max + 1;
  }
}

/* ---------- Impact simulator ---------- */
function readActions() {
  const a = {};
  document.querySelectorAll("[data-act]").forEach((i) => {
    a[i.dataset.act] = i.checked && !i.closest("li").hidden;
  });
  a.commuteTo = $("a-commuteTo").value;
  return a;
}

function renderImpact() {
  if (!state.air) return;
  const p = readProfile();
  // show only actions that apply to this household
  const show = {
    exercise: p.exercise,
    commuter: p.commute !== "home" && p.km > 0,
    burnOrIncense: p.burning || p.incense,
    biomass: p.fuel === "biomass",
  };
  document.querySelectorAll("[data-needs]").forEach((li) => (li.hidden = !show[li.dataset.needs]));
  $("a-purifier").closest("li").hidden = p.purifier;

  const before = dailyDose(state.air, p, {});
  const after = dailyDose(state.air, p, readActions());
  const em = weeklyEmissions(p, readActions());
  const cut = Math.max(0, 1 - after.total / before.total);

  $("doseBefore").textContent = fmtDose(before.total);
  $("doseAfter").textContent = fmtDose(after.total);
  $("cigBefore").textContent = `≈ ${before.cigarettes.toFixed(1)} cigarettes`;
  $("cigAfter").textContent = `≈ ${after.cigarettes.toFixed(1)} cigarettes`;
  $("meterFill").style.width = `${Math.round(cut * 100)}%`;
  const line = $("cutLine");
  if (cut < 0.01) {
    line.textContent = "Switch on a few actions to see how much of today's PM2.5 dose you can avoid.";
  } else {
    line.replaceChildren(
      "You breathe in ",
      el("b", null, `${Math.round(cut * 100)}% less`),
      ` PM2.5 today. That's ${(before.cigarettes - after.cigarettes).toFixed(1)} fewer cigarettes' worth for each person who follows the plan.`
    );
  }
  $("co2Val").textContent = em.co2.toFixed(1);
  $("pmVal").textContent = em.pmGrams.toFixed(0);
}
const fmtDose = (ug) => (ug >= 1000 ? `${(ug / 1000).toFixed(2)} mg` : `${Math.round(ug)} µg`);

$("actions").addEventListener("change", renderImpact);
$("profileForm").addEventListener("change", renderImpact);
$("profileForm").addEventListener("input", (e) => {
  if (e.target.type === "number") renderImpact();
});

/* ---------- Plan ---------- */
$("profileForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.air) return;
  const p = readProfile();
  const btn = $("planBtn");
  btn.disabled = true;
  btn.textContent = state.ai ? "Saans is writing your plan…" : "Building your plan…";
  showPlanLoading();

  let plan = null, source = "offline";
  if (state.ai) {
    try {
      const r = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ place: state.place.name, air: airSummary(state.air), profile: profileText(p), language: p.language }),
      });
      if (r.ok) {
        plan = (await r.json()).plan;
        source = "ai";
      }
    } catch { /* fall through to offline plan */ }
  }
  if (!plan) plan = localPlan(state.air, p, state.place.short || state.place.name);
  renderPlan(plan, source);
  btn.disabled = false;
  btn.textContent = "Make today's plan";
});

function showPlanLoading() {
  const s = $("planSection");
  s.hidden = false;
  $("planSummary").replaceChildren(el("div", "skeleton"), el("div", "skeleton"));
  ["planRoutine", "planIndoor", "planSwaps", "planHealth"].forEach((id) => $(id).replaceChildren(el("li", "skeleton")));
  $("planCommunity").textContent = "";
  s.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
}

function renderPlan(plan, source) {
  const tag = $("planSource");
  tag.textContent = source === "ai" ? "Written by AI from live data" : "Offline guidance (AI not connected)";
  tag.className = "tag" + (source === "ai" ? "" : " offline");
  $("planSummary").textContent = str(plan.summary);

  const r = $("planRoutine");
  r.replaceChildren();
  for (const it of arr(plan.routine)) {
    const li = el("li");
    li.append(el("span", "t-time", str(it.time)));
    const body = el("div", "t-body");
    body.append(el("span", "t-title", str(it.title)), el("span", null, str(it.detail)));
    if (it.why) body.append(el("span", "t-why", str(it.why)));
    li.append(body);
    r.append(li);
  }
  const ind = $("planIndoor");
  ind.replaceChildren();
  for (const it of arr(plan.indoor)) {
    const li = el("li");
    li.append(el("b", null, str(it.title)), el("span", null, str(it.detail)));
    if (it.impact) li.append(el("span", "imp", str(it.impact)));
    ind.append(li);
  }
  const sw = $("planSwaps");
  sw.replaceChildren();
  for (const it of arr(plan.swaps)) {
    const li = el("li");
    const line = el("div", "swap-line");
    line.append(el("span", "swap-from", str(it.from)), el("span", null, "→"), el("span", "swap-to", str(it.to)));
    li.append(line);
    if (it.impact) li.append(el("span", "imp", str(it.impact)));
    sw.append(li);
  }
  const he = $("planHealth");
  he.replaceChildren();
  for (const it of arr(plan.health)) {
    const li = el("li");
    li.append(el("b", null, str(it.who)), el("span", null, str(it.advice)));
    he.append(li);
  }
  $("planCommunity").textContent = str(plan.community);
  $("planCommunity").hidden = !plan.community;
}
const arr = (v) => (Array.isArray(v) ? v.slice(0, 8) : []);
const str = (v) => (v == null ? "" : String(v));

/* ---------- Chat ---------- */
$("suggest").addEventListener("click", (e) => {
  if (e.target.matches(".pill")) ask(e.target.textContent);
});
$("chatForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("chatInput").value.trim();
  if (q) ask(q);
});

async function ask(q) {
  if (!state.air) return;
  $("chatInput").value = "";
  const log = $("chatLog");
  log.append(el("div", "msg user", q));
  const pending = el("div", "msg bot thinking", "Thinking…");
  log.append(pending);
  log.scrollTop = log.scrollHeight;
  state.chat.push({ role: "user", content: q });
  const p = readProfile();

  let reply = null;
  if (state.ai) {
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: state.chat, place: state.place.name, air: airSummary(state.air), profile: profileText(p), language: p.language }),
      });
      if (r.ok) reply = (await r.json()).reply;
    } catch { /* offline answer below */ }
  }
  if (!reply) reply = localAnswer(q, state.air, p);
  state.chat.push({ role: "assistant", content: reply });
  pending.classList.remove("thinking");
  pending.textContent = reply;
  log.scrollTop = log.scrollHeight;
}

/* ---------- Boot ---------- */
async function checkAi() {
  const s = $("aiStatus");
  try {
    const r = await fetch("/api/health");
    const j = r.ok ? await r.json() : { ai: false };
    state.ai = Boolean(j.ai);
    state.provider = j.provider;
  } catch {
    state.ai = false;
  }
  const name = { gemini: "Google Gemini", claude: "Claude" }[state.provider] || "AI";
  s.className = "ai-status " + (state.ai ? "on" : "off");
  s.textContent = state.ai ? `AI assistant connected (${name})` : "AI not connected: using built-in guidance";
}

let saved = null;
try { saved = JSON.parse(localStorage.getItem("saans.place") || "null"); } catch {}
checkAi();
loadPlace(saved && typeof saved.lat === "number" ? saved : state.place);
