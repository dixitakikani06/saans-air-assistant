// Data, impact model and offline advice engine. No AI needed for anything in this file.

/* ---------- Live data (Open-Meteo: free, no key) ---------- */

export async function searchPlaces(query) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=en&format=json`;
  const r = await fetch(url);
  if (!r.ok) throw new Error("Place search failed");
  const j = await r.json();
  return (j.results || []).map((p) => ({
    name: [p.name, p.admin1, p.country].filter(Boolean).join(", "),
    short: p.name,
    lat: p.latitude,
    lon: p.longitude,
  }));
}

export async function fetchAir(lat, lon) {
  const aq = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
    `&current=us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide,sulphur_dioxide` +
    `&hourly=us_aqi,pm2_5&forecast_days=2&timezone=auto`;
  const wx = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,wind_speed_10m` +
    `&hourly=boundary_layer_height&forecast_days=2&timezone=auto`;
  const [a, w] = await Promise.all([fetch(aq), fetch(wx)]);
  if (!a.ok) throw new Error("Air quality data unavailable");
  const air = await a.json();
  const weather = w.ok ? await w.json() : null;

  const nowIso = air.current.time;
  const times = air.hourly.time;
  let start = times.findIndex((t) => t >= nowIso.slice(0, 13));
  if (start < 0) start = 0;
  const hours = [];
  for (let i = start; i < Math.min(times.length, start + 36); i++) {
    if (air.hourly.us_aqi[i] == null) continue;
    hours.push({ time: times[i], aqi: air.hourly.us_aqi[i], pm25: air.hourly.pm2_5[i] });
  }

  let mixing = null;
  if (weather?.hourly?.boundary_layer_height) {
    const wi = weather.hourly.time.findIndex((t) => t >= nowIso.slice(0, 13));
    mixing = weather.hourly.boundary_layer_height[wi >= 0 ? wi : 0];
  }

  const c = air.current;
  return {
    time: nowIso,
    timezone: air.timezone,
    aqi: c.us_aqi,
    pm25: c.pm2_5,
    pm10: c.pm10,
    no2: c.nitrogen_dioxide,
    o3: c.ozone,
    co: c.carbon_monoxide,
    so2: c.sulphur_dioxide,
    temp: weather?.current?.temperature_2m ?? null,
    humidity: weather?.current?.relative_humidity_2m ?? null,
    wind: weather?.current?.wind_speed_10m ?? null,
    mixing,
    hours,
  };
}

/* ---------- AQI bands (US EPA scale, as served by Open-Meteo) ---------- */

export const BANDS = [
  { max: 50, key: "good", label: "Good", tone: "Air is clean. Enjoy time outside." },
  { max: 100, key: "moderate", label: "Moderate", tone: "Acceptable for most. Very sensitive people should take it easy." },
  { max: 150, key: "usg", label: "Unhealthy for sensitive groups", tone: "Children, elderly and people with asthma or heart disease should cut outdoor exertion." },
  { max: 200, key: "unhealthy", label: "Unhealthy", tone: "Everyone should reduce time outdoors. Sensitive groups stay inside." },
  { max: 300, key: "very", label: "Very unhealthy", tone: "Health alert. Keep everyone indoors with filtered air where possible." },
  { max: Infinity, key: "hazardous", label: "Hazardous", tone: "Emergency conditions. Avoid all outdoor activity." },
];
export const band = (aqi) => BANDS.find((b) => aqi <= b.max);

/** Instant US AQI from an hourly PM2.5 value (EPA 2024 breakpoints). The served us_aqi is a 24 h average. */
export function pmToAqi(pm) {
  const bp = [[0, 9, 0, 50], [9.1, 35.4, 51, 100], [35.5, 55.4, 101, 150], [55.5, 125.4, 151, 200], [125.5, 225.4, 201, 300], [225.5, 500, 301, 500]];
  const c = Math.max(0, Math.round(pm * 10) / 10);
  const row = bp.find(([lo, hi]) => c <= hi) || bp[bp.length - 1];
  const [lo, hi, alo, ahi] = row;
  return Math.round(alo + ((Math.min(c, hi) - lo) * (ahi - alo)) / (hi - lo));
}

/** Cleanest and dirtiest hours in the next 24 h by hourly PM2.5 (daytime 6-21 only for the "best"). */
export function windows(hours) {
  const next = hours.slice(0, 24);
  const daytime = next.filter((h) => {
    const hr = +h.time.slice(11, 13);
    return hr >= 6 && hr <= 21;
  });
  const pool = daytime.length ? daytime : next;
  const best = pool.reduce((a, b) => (b.pm25 < a.pm25 ? b : a), pool[0]);
  const worst = next.reduce((a, b) => (b.pm25 > a.pm25 ? b : a), next[0]);
  const meanPm = next.reduce((s, h) => s + (h.pm25 || 0), 0) / Math.max(1, next.length);
  return { best, worst, meanPm };
}

export const hourLabel = (iso) => {
  const h = +iso.slice(11, 13);
  const suffix = h < 12 ? "am" : "pm";
  return `${h % 12 === 0 ? 12 : h % 12}${suffix}`;
};

/** Text block describing the air, sent to the AI and shown in "Ask Saans". */
export function airSummary(air) {
  const w = windows(air.hours);
  const b = band(air.aqi);
  return [
    `Now: US AQI ${air.aqi} (${b.label}). PM2.5 ${air.pm25} ug/m3, PM10 ${air.pm10}, NO2 ${air.no2}, O3 ${air.o3}, CO ${air.co}, SO2 ${air.so2}.`,
    `Weather: ${air.temp ?? "?"} C, humidity ${air.humidity ?? "?"}%, wind ${air.wind ?? "?"} km/h, boundary-layer (mixing) height ${air.mixing ?? "?"} m.`,
    `Next 24h: cleanest daytime hour ${hourLabel(w.best.time)} (PM2.5 ${w.best.pm25}); worst hour ${hourLabel(w.worst.time)} (PM2.5 ${w.worst.pm25}); mean PM2.5 ${w.meanPm.toFixed(0)} ug/m3.`,
    `Hourly PM2.5 (ug/m3) from ${hourLabel(air.hours[0].time)}: ${air.hours.slice(0, 24).map((h) => Math.round(h.pm25)).join(", ")}.`,
  ].join("\n");
}

/* ---------- Impact model ---------- */
/*
  Transparent, deliberately simple daily-dose model. All factors are typical published ranges, rounded.
  dose (ug) = sum over activities of  concentration (ug/m3) x breathing rate (m3/h) x hours
  - Cigarette equivalence: 22 ug/m3 PM2.5 for 24 h ~ 1 cigarette (Berkeley Earth, 2015).
  - Winter indoor/outdoor ratio for leaky homes ~0.8; windows shut at peaks ~0.6.
  - HEPA or DIY box-fan filter sized for the room: ~70% lower PM2.5 in that room.
  - Well-fitted N95: ~60% lower inhaled dose in real-world use.
  - Commute micro-environments relative to ambient: car with recirculation 0.6, metro 0.5,
    bus 1.1, two-wheeler 1.3, walk/cycle by road 1.2.
  - Indoor sources while awake: biomass/coal/kerosene stove or heater +60 ug/m3, smoking +30, incense/mosquito coils +15.
  - Commute emissions per passenger-km (kg CO2): petrol car 0.17, two-wheeler 0.06, bus 0.03, metro 0.02, auto/CNG 0.08.
*/
export const COMMUTE = {
  car: { label: "Car", micro: 0.6, co2: 0.17, pm: 0.03 },
  twowheeler: { label: "Two-wheeler", micro: 1.3, co2: 0.06, pm: 0.02 },
  auto: { label: "Auto / CNG", micro: 1.2, co2: 0.08, pm: 0.015 },
  bus: { label: "Bus", micro: 1.1, co2: 0.03, pm: 0.004 },
  metro: { label: "Metro / train", micro: 0.5, co2: 0.02, pm: 0.001 },
  walk: { label: "Walk / cycle", micro: 1.2, co2: 0, pm: 0 },
  home: { label: "Work / study from home", micro: 0, co2: 0, pm: 0 },
};

const RATE = { sleep: 0.4, indoor: 0.6, commute: 0.8, outdoor: 1.0, exercise: 2.5 };

export function dailyDose(air, profile, actions = {}) {
  const w = windows(air.hours);
  const C = Math.max(w.meanPm, 1);
  const Cbest = Math.max(w.best.pm25 ?? C, 1);

  const io = actions.windows ? 0.6 : 0.8;
  let src = 0;
  if (profile.fuel === "biomass" && !actions.cleanCooking) src += 60;
  if (profile.burning && !actions.noBurning) src += 30;
  if (profile.smoker) src += 30;
  if (profile.incense && !actions.noBurning) src += 15;

  const indoorC = C * io + src;
  const hasPurifier = profile.purifier || actions.purifier;
  const bedroomC = hasPurifier ? C * io * 0.3 + src * 0.3 : indoorC;
  const mask = actions.mask ? 0.4 : 1;

  const mode = actions.commute && actions.commuteTo ? actions.commuteTo : profile.commute;
  const m = COMMUTE[mode] || COMMUTE.home;
  const commuteH = mode === "home" ? 0 : Math.min(4, (profile.km * 2) / speedFor(mode));
  const exerciseH = profile.exercise ? 1 : 0;
  const outdoorH = profile.outdoorWorker ? 6 : 1.5;
  const sleepH = 8;
  const indoorH = Math.max(0, 24 - sleepH - commuteH - exerciseH - outdoorH);

  const commuteMask = mode === "car" || mode === "metro" ? 1 : mask;
  let exerciseDose = 0;
  if (exerciseH) {
    exerciseDose = actions.exercise
      ? Math.min(Cbest, indoorC) * RATE.exercise * exerciseH // move to cleanest hour or indoors
      : C * mask * RATE.exercise * exerciseH;
  }

  const parts = {
    sleep: bedroomC * RATE.sleep * sleepH,
    indoor: indoorC * RATE.indoor * indoorH,
    commute: C * m.micro * commuteMask * RATE.commute * commuteH,
    outdoor: C * mask * RATE.outdoor * outdoorH,
    exercise: exerciseDose,
  };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  // Express the dose as an "equivalent 24h concentration" for a resting adult (~13 m3/day) -> cigarettes.
  const equivC = total / 13.4;
  return { total, parts, cigarettes: equivC / 22, equivC };
}

function speedFor(mode) {
  return { car: 22, twowheeler: 25, auto: 18, bus: 15, metro: 30, walk: 12 }[mode] || 20;
}

export function weeklyEmissions(profile, actions = {}) {
  const kmWeek = profile.km * 2 * profile.days;
  const before = COMMUTE[profile.commute] || COMMUTE.home;
  const afterMode = actions.commute && actions.commuteTo ? actions.commuteTo : profile.commute;
  const after = COMMUTE[afterMode] || COMMUTE.home;
  let co2 = kmWeek * (before.co2 - after.co2);
  let pm = kmWeek * (before.pm - after.pm); // grams of PM2.5 per week
  // Open burning of leaves/waste/coal: ~8 g PM2.5 per kg; a typical household burn ~2 kg/week in winter
  if (actions.noBurning && profile.burning) pm += 16;
  // ~5 g PM2.5/day from a chulha (biomass CO2 is roughly cycle-neutral; the gain is local PM)
  if (actions.cleanCooking && profile.fuel === "biomass") pm += 35;
  return { co2: Math.max(0, co2), pmGrams: Math.max(0, pm), kmWeek };
}

/* ---------- Offline plan (used when the AI is not configured or fails) ---------- */

export function localPlan(air, profile, place) {
  const b = band(air.aqi);
  const w = windows(air.hours);
  const trapped = air.mixing != null && air.mixing < 300 && (air.wind ?? 0) < 8;
  const sens = sensitiveGroups(profile);
  const high = air.aqi > 150;
  const budgetLow = profile.budget === "low";

  const summary = `${place}: AQI ${air.aqi}, ${b.label.toLowerCase()}${trapped ? ", and calm air with a low mixing layer is keeping smog trapped near the ground" : ""}. ` +
    (high
      ? `Today's priority is clean air at home: keep windows shut through the evening peak and filter the room where ${sens.length ? "the most vulnerable members" : "you"} sleep.`
      : `Use the cleaner window around ${hourLabel(w.best.time)} for anything outdoors and keep evening exposure low.`);

  const routine = [
    {
      time: "6:00-9:00",
      title: high ? "Keep windows shut, skip the dawn walk" : "Short morning walk, light pace",
      detail: high ? "Early mornings in winter are often the worst: the air near the ground is cold and still. Do stretching or yoga indoors." : "Keep it gentle and away from main roads.",
      why: `Overnight smog settles before sunrise; ${trapped ? `mixing height is only about ${Math.round(air.mixing)} m right now.` : "it lifts as the ground warms."}`,
    },
    {
      time: commuteWindow(profile),
      title: profile.commute === "home" ? "Work from home with filtered air" : `Commute: ${COMMUTE[profile.commute]?.label.toLowerCase() || "your usual way"}${high ? " with a fitted N95" : ""}`,
      detail: profile.commute === "car" ? "Set the AC to recirculate, keep windows up, and offer a seat to a neighbour going the same way." :
        profile.commute === "twowheeler" || profile.commute === "walk" ? "Choose back lanes over arterial roads; roadside PM can be 20-30% above the city average." :
        "Wait inside the station or bus shelter rather than at the roadside.",
      why: "Commuting is a short part of the day but often the highest-concentration part.",
    },
    {
      time: `${hourLabel(w.best.time)} (cleanest)`,
      title: "Air out the house for 10-15 minutes",
      detail: "Open windows on opposite sides for a quick cross-breeze, then close them again.",
      why: `Forecast PM2.5 ${Math.round(w.best.pm25)} at ${hourLabel(w.best.time)} versus ${Math.round(w.worst.pm25)} at ${hourLabel(w.worst.time)}.`,
    },
    {
      time: "16:00-18:00",
      title: sens.includes("children") ? "Indoor play for the children" : "Errands and outdoor tasks done before dusk",
      detail: "Evening traffic plus a cooling ground pushes PM2.5 up quickly after sunset.",
      why: "Most North Indian cities peak between 19:00 and 01:00 in winter.",
    },
    {
      time: "18:00-23:00",
      title: "Seal up and run the filter",
      detail: (profile.purifier ? "Run the purifier on high in the main room, then move it to the bedroom." : "Run a fan with a filter taped to it (see indoor hacks) in the bedroom with the door closed.") + (profile.fuel === "biomass" ? " Cook with the exhaust fan or window near the stove open, and keep children away from the kitchen." : ""),
      why: `Worst hour forecast: ${hourLabel(w.worst.time)}, PM2.5 ${Math.round(w.worst.pm25)}.`,
    },
    {
      time: "Night",
      title: "Sleep in the cleanest room",
      detail: "Keep the bedroom door shut with the filter running. Sleep is a third of your daily dose.",
      why: "Filtering one room overnight cuts that room's PM2.5 by roughly 60-80%.",
    },
  ];

  const indoor = [
    {
      title: profile.purifier ? "Place the purifier where you sleep" : "Build a box-fan purifier",
      detail: profile.purifier ? "Close the door, set high for 30 minutes then medium. Change the filter when it turns grey." : "Tape a MERV-13 or HEPA-type filter (about Rs 600-1,500) to the back of a table or box fan. Two to four filters in a cube works even better.",
      impact: "About 50-80% less PM2.5 in that room.",
    },
    { title: "Wet-mop, don't sweep", detail: "Dry sweeping throws settled dust back into the air. Use a damp cloth on floors and sills.", impact: "Less resuspended dust, especially for crawling children." },
    { title: "Seal the gaps", detail: "Use draught tape or rolled towels at window and door gaps on the smoggy side of the house.", impact: "Lowers how fast outdoor smog leaks in (about 0.8 to 0.6 of outdoor)." },
    { title: "Stop indoor smoke", detail: "No agarbatti, mosquito coils, dhoop or smoking indoors on smog days. Use an electric mosquito repellent instead.", impact: "Removes sources that can add 15-30 ug/m3 indoors." },
    { title: "Plants are nice, not a filter", detail: "You would need hundreds of plants to match one fan filter. Spend the money on a filter first.", impact: "Saves money for what actually works." },
  ];
  if (budgetLow) indoor[0].detail += " A single filter on an existing fan is the cheapest effective option.";

  const swaps = [];
  if (profile.commute === "car") swaps.push({ from: "Driving alone", to: "Metro, bus, or a car pool of three", impact: `Avoids about ${(profile.km * 2 * profile.days * 0.15).toFixed(0)} kg CO2 a week and cuts road traffic during smog peaks.` });
  if (profile.commute === "twowheeler") swaps.push({ from: "Two-wheeler on main roads", to: "Metro or bus on the worst days", impact: "Lower exposure for you (you breathe road exhaust directly) and about 0.04 kg CO2 less per km." });
  if (profile.fuel === "biomass") swaps.push({ from: "Wood, dung or coal cooking", to: "LPG or induction", impact: "Removes one of the biggest indoor PM2.5 sources; a chulha can push kitchen air above 500 ug/m3." });
  swaps.push({ from: "Burning leaves, waste or coal for warmth", to: "Composting, municipal pickup, and layered clothing or an electric heater", impact: "About 8 g of PM2.5 avoided per kg not burned, right where your neighbours breathe." });
  swaps.push({ from: "Idling the engine at signals and pickups", to: "Switching off when stopped for more than 10 seconds", impact: "Less fuel use and cleaner air around schools at pickup time." });
  if (swaps.length < 4) swaps.push({ from: "Many short car trips", to: "One combined trip, or walking in the cleanest hour", impact: "Fewer cold starts, which pollute more per km." });

  const health = sens.length
    ? sens.map((g) => ({ who: g, advice: HEALTH[g](air.aqi) }))
    : [{ who: "Everyone", advice: high ? "Limit outdoor exertion today and wear a fitted N95 if you must be out for long." : "Normal activity is fine; avoid long exercise along busy roads." }];

  return {
    summary,
    routine,
    indoor,
    swaps: swaps.slice(0, 4),
    health,
    community: "Ask your RWA or school to report garbage burning (many cities have a pollution-complaint app) and to shift sports and assembly indoors on days above AQI 200.",
  };
}

function commuteWindow(p) {
  return p.commute === "home" ? "9:00-17:00" : "8:00-10:00";
}

function sensitiveGroups(p) {
  return ["children", "elderly", "asthma", "heart", "pregnant", "outdoorWorker"].filter((k) => p[k]).map((k) => GROUP_LABEL[k]);
}
const GROUP_LABEL = { children: "Children", elderly: "Elderly", asthma: "Asthma / COPD", heart: "Heart condition", pregnant: "Pregnancy", outdoorWorker: "Outdoor worker" };
const HEALTH = {
  Children: (a) => a > 150 ? "No outdoor play or sports today. Children breathe more air per kg of body weight than adults." : "Outdoor play is fine in the cleaner afternoon window; skip it near busy roads.",
  Elderly: (a) => a > 150 ? "Keep walks indoors and watch for breathlessness or chest tightness." : "A short walk in the cleanest hour is fine.",
  "Asthma / COPD": (a) => a > 100 ? "Keep the reliever inhaler on you, take controller medicines as prescribed, and see a doctor if symptoms do not settle." : "Carry your reliever inhaler as usual.",
  "Heart condition": (a) => a > 150 ? "Avoid exertion and cold early-morning air. Chest pain or unusual breathlessness needs urgent care." : "Moderate activity in the cleaner hours.",
  Pregnancy: (a) => a > 150 ? "Stay in the filtered room as much as practical and avoid traffic-heavy routes." : "Prefer the cleaner hours for walks.",
  "Outdoor worker": (a) => a > 150 ? "Wear a fitted N95 (check the seal), take breaks indoors, and drink water." : "A mask helps near traffic and construction.",
};

/** Very small offline answerer for the chat box. */
export function localAnswer(q, air, profile) {
  const s = q.toLowerCase();
  const w = windows(air.hours);
  if (/(mask|n95|kn95)/.test(s)) return "A well-fitted N95 or KN95 cuts what you breathe in by roughly 60% in real use. Cloth and surgical masks do little for PM2.5. Fit matters most: pinch the nose clip and check that no air leaks at the sides when you breathe out.";
  if (/(walk|run|exercise|jog|gym|yoga)/.test(s)) return `Exercise multiplies how much air you breathe by about 2-3 times. Today the cleanest daytime hour is around ${hourLabel(w.best.time)} (PM2.5 ${Math.round(w.best.pm25)}). Above AQI 150, move workouts indoors.`;
  if (/(purifier|filter|hepa|box)/.test(s)) return "A purifier works best in a closed room sized to its CADR. On a budget, tape a MERV-13 filter to a box or table fan: it can halve PM2.5 in a bedroom for a few hundred rupees.";
  if (/(child|kid|school|baby)/.test(s)) return air.aqi > 150 ? "Keep children indoors today and let them sleep in the filtered room. If school is open, ask that sports and assembly move indoors." : "Outdoor play is fine in the cleaner afternoon hours, away from main roads.";
  if (/(window|ventilat|open)/.test(s)) return `Keep windows shut through the evening and night. Air out for 10-15 minutes around ${hourLabel(w.best.time)}, when the forecast is cleanest.`;
  if (/(plant)/.test(s)) return "Houseplants don't clean air meaningfully at room scale. A fan filter is far more effective for the money.";
  return `Right now AQI is ${air.aqi} (${band(air.aqi).label}). The AI assistant is offline, so here is the short version: filter the room you sleep in, keep windows shut at the evening peak, use the cleanest hour (${hourLabel(w.best.time)}) for anything outdoors, and wear a fitted N95 near traffic.`;
}
