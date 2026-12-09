'use strict';
/* =========================================================
   tydo — погода (Open-Meteo, CC BY 4.0)

   Інтерфейс (TabixWeather):
     update(settings)  — показати/сховати плашку #weather для settings.city
                         (кеш 20 хв, автооновлення)
     bindCitySearch(input, list, getCity, onPick)
                       — пошук міста з підказками; onPick({ name, region, lat, lon })

   Залежності: material.js (TabixMaterial), i18n.js (TabixI18n), platform.js (сховище для кешу).
   ========================================================= */
const TabixWeather = (() => {
const $ = (s) => document.querySelector(s);
// Код погоди WMO → вид значка; підпис береться з перекладів (i18n.js, ключі wmo.<код>).
const WMO = {
  0: 'clear', 1: 'partly', 2: 'partly', 3: 'cloudy', 45: 'fog', 48: 'fog',
  51: 'drizzle', 53: 'drizzle', 55: 'drizzle', 56: 'sleet', 57: 'sleet',
  61: 'rain', 63: 'rain', 65: 'rain', 66: 'sleet', 67: 'sleet',
  71: 'snow', 73: 'snow', 75: 'snow', 77: 'snow', 80: 'rain', 81: 'rain', 82: 'rain',
  85: 'snow', 86: 'snow', 95: 'thunder', 96: 'thunder', 99: 'thunder'
};
const tr = TabixI18n.t;
// Значок погоди — з набору Google Material Symbols (material.js); колір задає newtab.css за видом.
function weatherSvg(kind, isDay) {
  const name = !isDay && (kind === 'clear' || kind === 'partly') ? kind + '-night' : kind;
  return TabixMaterial.svg(TabixMaterial.has(name) ? name : 'cloudy');
}
// Клік по погоді — прогноз Google для цього міста (одне джерело для всіх; ADR 0010).
function weatherUrl(c) {
  return 'https://www.google.com/search?hl=' + TabixI18n.lang + '&q=' + encodeURIComponent(tr('weather.query') + ' ' + c.name);
}
const WEATHER_TTL = 20 * 60 * 1000;
let weatherTimer = null;
async function fetchWeather(c) {
  const key = c.lat.toFixed(3) + ',' + c.lon.toFixed(3);
  const cached = (await TabixPlatform.storage.local.get('weatherCache')).weatherCache;
  if (cached && cached.key === key && Date.now() - cached.t < WEATHER_TTL) return cached.data;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&current=temperature_2m,apparent_temperature,weather_code,is_day&timezone=auto`;
  let r;
  try { r = await fetch(url); } catch (e) { r = null; }
  if (!r || !r.ok) {
    // немає мережі: показуємо останні відомі дані, якщо їм не більше 6 годин
    if (cached && cached.key === key && Date.now() - cached.t < 6 * 3600 * 1000) return cached.data;
    throw new Error('weather ' + (r ? r.status : 'offline'));
  }
  const data = (await r.json()).current;
  const entry = { key, t: Date.now(), data };
  TabixPlatform.storage.local.set({ weatherCache: entry });
  return data;
}
async function update(settings) {
  lastSettings = settings;
  const el = $('#weather');
  clearTimeout(weatherTimer);
  if (!settings.weather || !settings.city) { el.hidden = true; return; }
  const c = settings.city;
  el.hidden = false;
  el.href = weatherUrl(c);
  $('#w-city').textContent = c.name;
  try {
    const w = await fetchWeather(c);
    const kind = WMO[w.weather_code] || 'cloudy';
    const label = tr('wmo.' + (w.weather_code in WMO ? w.weather_code : 3));
    const t = Math.round(w.temperature_2m), f = Math.round(w.apparent_temperature);
    const fmt = (n) => (n < 0 ? '−' + Math.abs(n) : String(n)) + '°';
    setSvg($('#w-icon'), weatherSvg(kind, w.is_day === 1));
    $('#w-icon').dataset.kind = kind;
    $('#w-temp').textContent = fmt(t);
    el.title = `${c.name} · ${label} · ${tr('weather.feels', { t: fmt(f) })}`;
    el.setAttribute('aria-label', tr('weather.aria', { city: c.name, t: fmt(t), label }));
  } catch {
    $('#w-temp').textContent = '—';
    el.title = `${c.name} · ${tr('weather.noData')}`;
  }
  weatherTimer = setTimeout(() => update(settings), WEATHER_TTL);
}
// мережа повернулась — оновлюємо погоду одразу, не чекаючи 20 хвилин
let lastSettings = null;
if (typeof window !== 'undefined') window.addEventListener('online', () => { if (lastSettings) update(lastSettings); });


/* Пошук міста в налаштуваннях */
function bindCitySearch(cityInput, cityList, getCity, onPick) {
let cityTimer = null, cityResults = [], cityActive = -1;
function renderCityList() {
  cityList.textContent = '';
  cityResults.forEach((c, i) => {
    const li = document.createElement('li');
    li.className = i === cityActive ? 'active' : '';
    li.textContent = c.name;
    const sm = document.createElement('small');
    sm.textContent = [c.region, c.country].filter(Boolean).join(', ');
    li.append(sm);
    li.addEventListener('mousedown', (e) => { e.preventDefault(); pickCity(c); });
    cityList.append(li);
  });
  cityList.hidden = cityResults.length === 0;
}
function pickCity(c) {
  const city = { name: c.name, region: c.region || '', lat: c.lat, lon: c.lon };
  cityResults = []; renderCityList();
  cityInput.value = c.name; cityInput.blur();
  onPick(city);
}
// Firefox: місто, яке людина шукає, — це її місце; спершу питаємо згоду (у Chrome і Edge одразу «так»)
let cityConsent = null;
const askCityConsent = () => {
  if (cityConsent === null) cityConsent = TabixPlatform.dataConsent(['locationInfo']).then((ok) => { if (!ok) { cityConsent = null; cityInput.blur(); } return ok; });
};
cityInput.addEventListener('pointerdown', askCityConsent);
cityInput.addEventListener('keydown', askCityConsent); // перехід із клавіатури (Tab)
cityInput.addEventListener('input', () => {
  clearTimeout(cityTimer);
  const q = cityInput.value.trim();
  if (q.length < 2) { cityResults = []; renderCityList(); return; }
  cityTimer = setTimeout(async () => {
    if (!(await (cityConsent || TabixPlatform.dataConsent(['locationInfo'])))) return;
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=${TabixI18n.lang}&format=json`);
      const d = await r.json();
      cityResults = (d.results || []).map((x) => ({ name: x.name, region: x.admin1, country: x.country, lat: x.latitude, lon: x.longitude }));
      cityActive = cityResults.length ? 0 : -1;
      renderCityList();
    } catch { cityResults = []; renderCityList(); }
  }, 300);
});
cityInput.addEventListener('keydown', (e) => {
  if (!cityResults.length) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); cityActive = (cityActive + 1) % cityResults.length; renderCityList(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); cityActive = (cityActive - 1 + cityResults.length) % cityResults.length; renderCityList(); }
  if (e.key === 'Enter') { e.preventDefault(); pickCity(cityResults[Math.max(0, cityActive)]); }
  if (e.key === 'Escape') { e.stopPropagation(); cityResults = []; renderCityList(); }
});
cityInput.addEventListener('blur', () => setTimeout(() => {
  cityResults = []; renderCityList();
  if (getCity()) cityInput.value = getCity().name;
}, 150));
}

return { update, bindCitySearch };
})();
