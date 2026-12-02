// TripPack visitor app
"use strict";
// A photo that fails to load is hidden (replaces the old inline onerror attribute)
document.addEventListener("error", e => { if (e.target && e.target.tagName === "IMG")
    e.target.classList.add("broken"); }, true);
const $ = s => document.querySelector(s), view = $("#view"), status_ = $("#status");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const load = k => { try {
    return JSON.parse(localStorage.getItem(k));
}
catch {
    return null;
} };
const save = (k, v) => { try {
    localStorage.setItem(k, JSON.stringify(v));
}
catch { } };
const safeUrl = u => /^https?:\/\//i.test(u) ? u : "";
let SLUG = load("trippack:dest"), pack = null, tab = "places", filter = "all", q = "", map = null, dests = load("trippack:dests") || [];
let trip = (load("trippack:trip") || []).filter(t => typeof t === "object"); // [{id,day}]
let calendarDate = new Date();
const savedTripStart = load("trippack:trip-start");
let selectedDate = typeof savedTripStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(savedTripStart) ? savedTripStart : dateKey(calendarDate);
if (selectedDate !== dateKey(calendarDate)) calendarDate = new Date(Number(selectedDate.slice(0, 4)), Number(selectedDate.slice(5, 7)) - 1, Number(selectedDate.slice(8, 10)));
// ---- usage events: queued offline, sent when online ----
function track(id, type) { const e = load("trippack:ev") || []; e.push({ place_id: id, type }); save("trippack:ev", e); flush(); }
async function flush() {
    const e = load("trippack:ev") || [];
    if (!e.length || !navigator.onLine)
        return;
    try {
        const r = await fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(e) });
        if (r.ok)
            save("trippack:ev", []);
    }
    catch { }
}
// ---- sync ----
async function boot() {
    try {
        dests = await (await fetch("/api/destinations", { cache: "no-store" })).json();
        save("trippack:dests", dests);
    }
    catch { }
    if (!SLUG || !dests.some(d => d.slug === SLUG))
        SLUG = (dests[0] || {}).slug;
    $("#dest").innerHTML = dests.map(d => `<option value="${esc(d.slug)}" ${d.slug === SLUG ? "selected" : ""}>${esc(d.name)}</option>`).join("");
    $("#dest").onchange = e => { SLUG = e.target.value; save("trippack:dest", SLUG); sync(); };
    sync();
}
function today() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function isActive(a, t) { if (!a.yearly)
    return a.start_date <= t && t <= a.end_date; const m = t.slice(5), s = a.start_date.slice(5), e = a.end_date.slice(5); return s <= e ? (m >= s && m <= e) : (m >= s || m <= e); }
function alertsHtml(placeId) { const t = today(); return (pack.alerts || []).filter(a => isActive(a, t) && (placeId == null || a.place_id === placeId)).map(a => `<div class="alert ${a.level === "warning" ? "warning" : ""}" role="note"><b>${esc(a.title)}</b>${esc(a.message)}</div>`).join(""); }
async function prefetchAudio(p) { for (const pl of p.places) {
    for (const u of (pl.images || [])) {
        try {
            await fetch(u);
        }
        catch { }
    }
    for (const a of (pl.audio || [])) {
        try {
            await fetch(a.url);
        }
        catch { }
    }
} }
async function sync() {
    if (!SLUG) {
        status_.textContent = "No destinations yet. Connect once to download.";
        render();
        return;
    }
    pack = load("trippack:" + SLUG);
    try {
        const v = await (await fetch(`/api/pack/${SLUG}/version`, { cache: "no-store" })).json();
        if (!pack || v.version > pack.version) {
            pack = await (await fetch(`/api/pack/${SLUG}`, { cache: "no-store" })).json();
            save("trippack:" + SLUG, pack);
            status_.textContent = `${pack.destination.name} pack updated. Saving photos and audio…`;
            render();
            await prefetchAudio(pack);
            status_.textContent = `${pack.destination.name} pack saved. Works offline.`;
        }
        else
            status_.textContent = `${pack.destination.name} pack is up to date. Works offline.`;
    }
    catch {
        status_.textContent = pack ? `Offline. Using saved ${pack.destination.name} pack.` : "Offline and no pack saved yet. Connect once to download.";
    }
    render();
    flush();
}
function render() {
    document.querySelectorAll("nav button").forEach(b => b.setAttribute("aria-selected", b.dataset.t === tab));
    if (map) {
        map.remove();
        map = null;
    }
    if (!pack) {
        view.innerHTML = '<div class="empty"><h2>No pack yet</h2><p>Connect to the internet once to download the destination pack.</p></div>';
        return;
    }
    ({ places: renderPlaces, map: renderMap, trip: renderTrip, tools: renderTools, sos: renderSos })[tab]();
}
function dateKey(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function parseDate(value) { const parts = value.split("-").map(Number); return new Date(parts[0], parts[1] - 1, parts[2]); }
function dateLabel(value, options) { return parseDate(value).toLocaleDateString(undefined, options); }
const img = (p, c) => `<img class="${c}" loading="lazy" alt="${esc(p.name)}" src="${esc(p.images[0])}">`;
const card = p => `<div class="place" tabindex="0" data-id="${p.id}">${(p.images || [])[0] ? img(p, "thumb") : ""}<h3>${esc(p.name)}${p.featured ? '<span class="badge">Featured</span>' : ""}</h3><p>${esc(p.category)}. ${esc(p.description)}</p></div>`;
const bind = () => document.querySelectorAll(".place").forEach(el => { el.onclick = () => detail(+el.dataset.id); el.onkeydown = e => { if (e.key === "Enter")
    detail(+el.dataset.id); }; });
function renderPlaces() {
    const cats = ["all", ...new Set(pack.places.map(p => p.category))];
    view.innerHTML = alertsHtml(null) + `<div class="row"><input id="q" placeholder="Search places" value="${esc(q)}" aria-label="Search places"><select id="f" aria-label="Category">${cats.map(c => `<option ${c === filter ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div><div id="list"></div>`;
    $("#q").oninput = e => { q = e.target.value; list(); };
    $("#f").onchange = e => { filter = e.target.value; list(); };
    list();
}
function list() {
    const items = pack.places.filter(p => (filter === "all" || p.category === filter) && (p.name + p.description).toLowerCase().includes(q.toLowerCase()));
    $("#list").innerHTML = items.length ? items.map(card).join("") : '<div class="empty">No places match. Clear the search or pick another category.</div>';
    bind();
}
function detail(id) {
    const p = pack.places.find(x => x.id === id);
    if (!p)
        return;
    track(id, "view");
    const inTrip = trip.find(t => t.id === id), site = safeUrl(p.website);
    view.innerHTML = `<button class="btn" id="back">Back</button><h2>${esc(p.name)}${p.featured ? '<span class="badge">Featured</span>' : ""}</h2>${alertsHtml(id)}${(p.images || []).length ? `<div class="gallery">${p.images.map(u => `<img loading="lazy" alt="${esc(p.name)}" src="${esc(u)}">`).join("")}</div>` : ""}<p>${esc(p.description)}</p>
  <dl><dt>Hours</dt><dd>${esc(p.hours || "Not listed")}</dd><dt>Fee</dt><dd>${esc(p.fee || "Not listed")}</dd><dt>Tips</dt><dd>${esc(p.tips || "None yet")}</dd></dl>
  ${(p.audio || []).map(a => `<div class="lang">Audio guide: ${esc(a.lang)}</div><audio controls preload="none" src="${esc(a.url)}" class="player"></audio>`).join("")}
  ${p.category === "lodging" || site ? `<div class="note">${site ? "Bookings and prices are handled on the owner's own website." : "No website listed yet."}</div>` : ""}
  <p class="actions"><button class="btn alt" id="tg">${inTrip ? "Remove from my trip" : "Add to my trip"}</button>
  ${site ? `<a class="btn" id="web" target="_blank" rel="noopener" href="${esc(site)}">${p.category === "lodging" ? "Visit website to book" : "Visit website"}</a>` : ""}
  ${p.phone ? `<a class="btn" id="call" href="tel:${esc(p.phone)}">Call</a>` : ""}
  <a class="btn" id="dir" href="geo:${p.lat},${p.lng}?q=${p.lat},${p.lng}">Directions</a></p>`;
    $("#back").onclick = render;
    $("#tg").onclick = () => { trip = inTrip ? trip.filter(t => t.id !== id) : [...trip, { id, day: 1 }]; save("trippack:trip", trip); detail(id); };
    [["web", "website"], ["call", "call"], ["dir", "directions"]].forEach(([e, t]) => { const el = $("#" + e); if (el)
        el.onclick = () => track(id, t); });
    document.querySelectorAll("audio").forEach(a => a.onplay = () => track(id, "audio"));
}
function renderMap() {
    view.innerHTML = '<div id="map"></div><p><button class="btn" id="dl">Save this map area for offline</button> <span id="dlmsg"></span></p>';
    if (typeof L === "undefined") {
        $("#map").innerHTML = '<div class="empty">Map library not loaded yet. Connect once to save it.</div>';
        return;
    }
    const d = pack.destination;
    map = L.map("map").setView([d.lat, d.lng], d.zoom);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 17, attribution: "© OpenStreetMap" }).addTo(map);
    pack.places.forEach(p => L.marker([p.lat, p.lng]).addTo(map).bindPopup(`<b>${esc(p.name)}</b><br>${esc(p.category)}`));
    if (pack.places.length)
        map.fitBounds(pack.places.map(p => [p.lat, p.lng]), { padding: [30, 30] });
    $("#dl").onclick = saveTiles;
}
async function saveTiles() {
    const lat = pack.places.map(p => p.lat), lng = pack.places.map(p => p.lng), pad = .01;
    const b = { s: Math.min(...lat) - pad, n: Math.max(...lat) + pad, w: Math.min(...lng) - pad, e: Math.max(...lng) + pad };
    const tx = (lo, z) => Math.floor((lo + 180) / 360 * 2 ** z), ty = (la, z) => Math.floor((1 - Math.log(Math.tan(la * Math.PI / 180) + 1 / Math.cos(la * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
    const urls = [];
    for (const z of [12, 13, 14, 15])
        for (let x = tx(b.w, z); x <= tx(b.e, z); x++)
            for (let y = ty(b.n, z); y <= ty(b.s, z); y++)
                urls.push(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
    const l = urls.slice(0, 150);
    let n = 0;
    for (const u of l) {
        try {
            await fetch(u, { mode: "no-cors" });
        }
        catch { }
        $("#dlmsg").textContent = `Saving ${++n}/${l.length}`;
    }
    $("#dlmsg").textContent = `Saved ${l.length} map tiles.`;
}
function renderTrip() {
    const items = trip.map(t => ({ ...t, p: pack.places.find(p => p.id === t.id) })).filter(t => t.p);
    if (!items.length) {
        view.innerHTML = '<div class="empty"><h2>Your trip is empty</h2><p>Open a place and choose Add to my trip. Then pick a day for each stop.</p></div>';
        return;
    }
    const days = [...new Set(items.map(t => t.day))].sort((a, b) => a - b);
    view.innerHTML = "<h2>My trip</h2><p class=\"note\">Plan your stops by day, then see them on the calendar in Tools.</p>" + days.map(d => `<div class="day">Day ${d}</div>` + items.filter(t => t.day === d).map(t => `<div class="place static" data-id="${t.id}"><h3>${esc(t.p.name)}</h3><p>${esc(t.p.hours || "")}</p>
   <p class="mt-s"><label class="lang">Day <select class="mini" data-day="${t.id}">${[1, 2, 3, 4, 5, 6, 7].map(n => `<option ${n === t.day ? "selected" : ""}>${n}</option>`).join("")}</select></label>
   <button class="btn mini" data-open="${t.id}">Open</button> <button class="btn mini" data-rm="${t.id}">Remove</button></p></div>`).join("")).join("");
    document.querySelectorAll("[data-day]").forEach(s => s.onchange = () => { trip.find(t => t.id == s.dataset.day).day = +s.value; save("trippack:trip", trip); renderTrip(); });
    document.querySelectorAll("[data-open]").forEach(b => b.onclick = () => detail(+b.dataset.open));
    document.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => { trip = trip.filter(t => t.id != b.dataset.rm); save("trippack:trip", trip); renderTrip(); });
}
const CURRENCIES = ["ZMW", "USD", "EUR", "GBP", "ZAR", "BWP", "KES", "TZS", "UGX", "AUD", "CAD", "INR", "CNY"];
let currencyRequest = 0;
let weatherRequest = 0;
function addDays(value, amount) {
    const d = parseDate(value);
    d.setDate(d.getDate() + amount);
    return dateKey(d);
}
function nthWeekday(year, month, weekday, occurrence) {
    const first = new Date(year, month, 1);
    return dateKey(new Date(year, month, 1 + (weekday - first.getDay() + 7) % 7 + (occurrence - 1) * 7));
}
function easterSunday(year) {
    const a = year % 19, b = Math.floor(year / 100), c = year % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = (h + l - 7 * m + 114) % 31 + 1;
    return dateKey(new Date(year, month - 1, day));
}
function zambianPublicHolidays(year) {
    const easter = easterSunday(year), heroesDay = nthWeekday(year, 6, 1, 1);
    return [
        [dateKey(new Date(year, 0, 1)), "New Year's Day"],
        [dateKey(new Date(year, 2, 8)), "International Women's Day"],
        [dateKey(new Date(year, 2, 12)), "Youth Day"],
        [addDays(easter, -2), "Good Friday"],
        [addDays(easter, -1), "Holy Saturday"],
        [addDays(easter, 1), "Easter Monday"],
        [dateKey(new Date(year, 4, 1)), "Labour Day"],
        [dateKey(new Date(year, 4, 25)), "Africa Freedom Day"],
        [heroesDay, "Heroes' Day"],
        [addDays(heroesDay, 1), "Unity Day"],
        [nthWeekday(year, 7, 1, 1), "Farmers' Day"],
        [dateKey(new Date(year, 9, 24)), "Independence Day"],
        [dateKey(new Date(year, 11, 25)), "Christmas Day"]
    ];
}
function renderTools() {
    const storedStart = load("trippack:trip-start");
    const startDate = typeof storedStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(storedStart) ? storedStart : dateKey(new Date());
    const monthStart = new Date(calendarDate.getFullYear(), calendarDate.getMonth(), 1);
    const offset = (monthStart.getDay() + 6) % 7;
    const itineraryDays = new Set(trip.map(t => {
        const d = new Date(parseDate(startDate).getTime());
        d.setDate(d.getDate() + Math.max(0, Math.min(6, Number(t.day) - 1)));
        return dateKey(d);
    }));
    const firstCell = new Date(monthStart.getTime());
    firstCell.setDate(firstCell.getDate() - offset);
    const lastCell = new Date(firstCell.getTime());
    lastCell.setDate(lastCell.getDate() + 41);
    const holidaysByDate = new Map();
    for (let year = firstCell.getFullYear(); year <= lastCell.getFullYear(); year++) {
        zambianPublicHolidays(year).forEach(([date, name]) => holidaysByDate.set(date, name));
    }
    const cells = Array.from({ length: 42 }, (_, i) => {
        const d = new Date(firstCell.getTime());
        d.setDate(d.getDate() + i);
        const key = dateKey(d);
        const holiday = holidaysByDate.get(key);
        return `<button type="button" class="calendar-day${d.getMonth() === calendarDate.getMonth() ? "" : " outside"}${key === selectedDate ? " selected" : ""}${itineraryDays.has(key) ? " has-trip" : ""}${holiday ? " has-holiday" : ""}" data-date="${key}" aria-label="${dateLabel(key, { dateStyle: "full" })}${holiday ? `, ${esc(holiday)}, Zambia public holiday` : ""}${itineraryDays.has(key) ? ", itinerary planned" : ""}"${holiday ? ` title="${esc(holiday)}"` : ""} aria-pressed="${key === selectedDate}">${d.getDate()}${itineraryDays.has(key) ? '<span aria-hidden="true">•</span>' : ""}</button>`;
    }).join("");
    const selectedDay = Math.round((parseDate(selectedDate) - parseDate(startDate)) / 86400000) + 1;
    const scheduled = selectedDay >= 1 && selectedDay <= 7 ? trip.filter(t => Number(t.day) === selectedDay).map(t => pack.places.find(p => p.id === t.id)).filter(Boolean) : [];
    const selectedHoliday = holidaysByDate.get(selectedDate);
    const calendarEvents = [
        selectedHoliday ? `<div class="holiday-event"><b>Zambia public holiday</b><span>${esc(selectedHoliday)}</span></div>` : "",
        ...scheduled.map(p => `<button type="button" class="place calendar-place" data-open="${p.id}"><b>${esc(p.name)}</b><span>${esc(p.hours || "Opening hours not listed")}</span></button>`)
    ].join("");
    const currencies = CURRENCIES.map(c => `<option value="${c}">${c}</option>`).join("");
    view.innerHTML = `<h2>Travel tools</h2>
      <section class="tool-card" aria-labelledby="calendar-title"><div class="tool-heading"><h3 id="calendar-title">Trip calendar</h3><label class="start-date">Trip starts<input id="trip-start" type="date" value="${esc(startDate)}"></label></div>
      <div class="calendar-controls"><button type="button" class="btn mini" id="month-prev" aria-label="Previous month">‹</button><b>${calendarDate.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b><button type="button" class="btn mini" id="month-next" aria-label="Next month">›</button><button type="button" class="btn mini" id="month-today">Today</button></div>
      <div class="calendar-grid calendar-weekdays" aria-hidden="true">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => `<span>${d}</span>`).join("")}</div>
      <div class="calendar-grid">${cells}</div>
      <div class="calendar-legend"><span><i class="holiday-key"></i>Zambian public holiday</span><span><i class="trip-key"></i>Planned stop</span></div>
      <p class="note">${dateLabel(selectedDate, { dateStyle: "full" })}${itineraryDays.has(selectedDate) ? ` · Day ${selectedDay} of your trip` : ""}</p>
      <div id="calendar-events">${calendarEvents || '<p class="empty">No trip stops or public holidays on this date.</p>'}</div></section>
      <section class="tool-card" aria-labelledby="currency-title"><h3 id="currency-title">Currency converter</h3><div class="tool-fields">
      <label>Amount<input id="currency-amount" type="number" min="0" step="any" value="1" inputmode="decimal"></label>
      <label>From<select id="currency-from">${currencies}</select></label><button type="button" class="btn mini swap-currency" id="currency-swap" aria-label="Swap currencies">⇄</button>
      <label>To<select id="currency-to">${currencies}</select></label></div>
      <p id="currency-result" class="tool-result" role="status">Loading exchange rate…</p><p id="currency-note" class="note">Rates from <a href="https://www.exchangerate-api.com/" target="_blank" rel="noopener">ExchangeRate-API</a>.</p></section>
      <section class="tool-card" aria-labelledby="weather-title"><div class="tool-heading"><h3 id="weather-title">Weather in ${esc(pack.destination.name)}</h3><button type="button" class="btn mini" id="weather-refresh">Refresh</button></div>
      <div id="weather-result" role="status" aria-live="polite"><p class="note">Loading current weather…</p></div><p class="note">Weather from <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>. Requires an internet connection to refresh.</p></section>`;
    $("#trip-start").onchange = e => {
        if (!e.target.value) return;
        save("trippack:trip-start", e.target.value);
        selectedDate = e.target.value;
        calendarDate = parseDate(selectedDate);
        renderTools();
    };
    $("#month-prev").onclick = () => { calendarDate = new Date(calendarDate.getFullYear(), calendarDate.getMonth() - 1, 1); renderTools(); };
    $("#month-next").onclick = () => { calendarDate = new Date(calendarDate.getFullYear(), calendarDate.getMonth() + 1, 1); renderTools(); };
    $("#month-today").onclick = () => { calendarDate = new Date(); selectedDate = dateKey(calendarDate); renderTools(); };
    document.querySelectorAll("[data-date]").forEach(b => b.onclick = () => {
        selectedDate = b.dataset.date;
        renderTools();
    });
    document.querySelectorAll("[data-open]").forEach(b => b.onclick = () => detail(+b.dataset.open));
    $("#currency-from").value = "USD";
    $("#currency-to").value = "ZMW";
    $("#currency-from").onchange = updateCurrency;
    $("#currency-to").onchange = updateCurrency;
    $("#currency-amount").oninput = updateCurrency;
    $("#currency-swap").onclick = () => {
        const from = $("#currency-from"), to = $("#currency-to"), current = from.value;
        from.value = to.value; to.value = current; updateCurrency();
    };
    $("#weather-refresh").onclick = () => loadWeather(true);
    updateCurrency();
    loadWeather(false);
}
async function updateCurrency() {
    const requestId = ++currencyRequest;
    const amount = Number($("#currency-amount").value), from = $("#currency-from").value, to = $("#currency-to").value;
    const result = $("#currency-result"), note = $("#currency-note");
    if (!Number.isFinite(amount) || amount < 0) {
        result.textContent = "Enter a valid non-negative amount.";
        return;
    }
    if (from === to) {
        result.textContent = `${amount.toLocaleString()} ${from} = ${amount.toLocaleString()} ${to}`;
        note.textContent = "Same-currency conversion.";
        return;
    }
    const key = `trippack:rates:${from}`;
    const cachedRate = load(key);
    if (cachedRate && cachedRate.rates && Number.isFinite(cachedRate.rates[to]) && Date.now() - cachedRate.time < 60 * 60 * 1000) {
        result.textContent = `${amount.toLocaleString()} ${from} = ${(amount * cachedRate.rates[to]).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${to}`;
        note.textContent = `Saved rate from ${new Date(cachedRate.time).toLocaleString()}.`;
        return;
    }
    result.textContent = "Loading exchange rate…";
    let refreshed = false;
    try {
        let data;
        try {
            const response = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`, { cache: "no-store" });
            if (!response.ok) throw new Error("Exchange-rate service returned an error.");
            data = await response.json();
            if (data.result !== "success" || !data.rates || !Number.isFinite(data.rates[to])) throw new Error("Exchange rate unavailable.");
            save(key, { rates: data.rates, time: Date.now() });
            refreshed = true;
        } catch (error) {
            data = load(key);
            if (!data || !data.rates || !Number.isFinite(data.rates[to])) throw error;
        }
        if (requestId !== currencyRequest) return;
        result.textContent = `${amount.toLocaleString()} ${from} = ${(amount * data.rates[to]).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${to}`;
        if (refreshed) note.textContent = `Rate updated ${new Date(data.time).toLocaleString()}.`;
        else note.textContent = `Showing saved rates from ${new Date(data.time).toLocaleString()}; could not refresh.`;
    } catch (error) {
        if (requestId !== currencyRequest) return;
        result.textContent = "Exchange rate unavailable. Connect to the internet and try again.";
        note.textContent = error.message || "Could not load exchange rate.";
    }
}
const WEATHER_CODES = { 0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Rime fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Heavy freezing drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Heavy freezing rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Rain showers", 81: "Rain showers", 82: "Heavy rain showers", 85: "Snow showers", 86: "Heavy snow showers", 95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with heavy hail" };
async function loadWeather(force) {
    const requestId = ++weatherRequest, slug = SLUG;
    const result = $("#weather-result"), d = pack.destination, key = `trippack:weather:${slug}`;
    if (!result) return;
    const cached = load(key);
    if (!navigator.onLine) {
        if (cached) renderWeather(cached, "Saved weather (offline; may be out of date).");
        else result.innerHTML = '<p class="note">Weather needs an internet connection and is not available offline yet.</p>';
        return;
    }
    if (cached && !force && Date.now() - cached.time < 15 * 60 * 1000) {
        renderWeather(cached, `Updated ${new Date(cached.time).toLocaleTimeString()}.`);
        return;
    }
    result.innerHTML = '<p class="note">Loading current weather…</p>';
    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(d.lat)}&longitude=${encodeURIComponent(d.lng)}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&timezone=auto`;
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) throw new Error("Weather service returned an error.");
        const data = await response.json();
        if (!data.current || !Number.isFinite(data.current.temperature_2m)) throw new Error("Weather data is incomplete.");
        if (requestId !== weatherRequest || slug !== SLUG) return;
        const weather = { current: data.current, units: data.current_units, time: Date.now() };
        save(key, weather);
        renderWeather(weather, `Updated ${new Date(weather.time).toLocaleTimeString()}.`);
    } catch (error) {
        if (requestId !== weatherRequest || slug !== SLUG) return;
        if (cached) renderWeather(cached, `Could not refresh; showing saved weather from ${new Date(cached.time).toLocaleString()}.`);
        else result.innerHTML = `<p class="note">${esc(error.message || "Weather could not be loaded.")} Check your connection and try again.</p>`;
    }
}
function renderWeather(data, message) {
    const root = $("#weather-result");
    if (!root) return;
    const c = data.current, u = data.units || {};
    root.innerHTML = `<div class="weather-main"><b>${esc(String(Math.round(c.temperature_2m)))}${esc(u.temperature_2m || "°")}</b><span>${esc(WEATHER_CODES[c.weather_code] || "Current conditions")}</span></div>
      <div class="weather-details"><span>Feels like <b>${esc(String(Math.round(c.apparent_temperature)))}${esc(u.apparent_temperature || "°")}</b></span><span>Humidity <b>${esc(String(c.relative_humidity_2m))}${esc(u.relative_humidity_2m || "%")}</b></span><span>Wind <b>${esc(String(c.wind_speed_10m))} ${esc(u.wind_speed_10m || "")}</b></span><span>Precipitation <b>${esc(String(c.precipitation))} ${esc(u.precipitation || "mm")}</b></span></div><p class="note">${esc(message)}</p>`;
}
function renderSos() {
    view.innerHTML = "<h2>Emergency</h2>" + pack.emergency.map(e => `<div class="sos"><div>${esc(e.label)}</div>${e.phone ? `<a href="tel:${esc(e.phone)}">${esc(e.phone)}</a>` : ""}<div class="sos-note">${esc(e.note)}</div></div>`).join("");
}
document.querySelectorAll("nav button").forEach(b => b.onclick = () => { tab = b.dataset.t; render(); });
if ("serviceWorker" in navigator) {
    const had = navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !window._rl) {
        window._rl = 1;
        location.reload();
    } });
    navigator.serviceWorker.register("/sw.js");
}
window.addEventListener("online", () => { sync(); flush(); });
boot();
