// Vent réel : balises OpenWindMap, et modèle météo MET Norway quand aucune n'est proche.
const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
export const compassPoint = d => NAMES[Math.round(d / 45) % 8];

const RANGE = 30;        // km
const FRESH = 60;        // minutes
let cache = null, cachedAt = 0;

async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} : ${r.status}`);
  return r.json();
}

/** Mesure d'une balise en m/s, ou null si elle est éteinte, muette ou trop ancienne. */
export function reading(station, now = Date.now()) {
  const { measurements: m, location: l, status, meta, id } = station;
  if (!m?.date || m.wind_speed_avg === null || m.wind_heading === null || l?.latitude == null) return null;
  const age = (now - Date.parse(m.date)) / 60000;
  if (status?.state !== 'on' || age > FRESH) return null;
  const speed = m.wind_speed_avg / 3.6;
  return {
    id, name: meta.name.trim(), lat: l.latitude, lon: l.longitude, from: m.wind_heading,
    speed, gust: Math.max(speed, (m.wind_speed_max ?? 0) / 3.6), age: Math.max(0, Math.round(age)),
  };
}

export function distanceKm(lat, lon, b) {
  const dx = (b.lon - lon) * 111.3 * Math.cos(lat * Math.PI / 180), dy = (b.lat - lat) * 111.3;
  return Math.hypot(dx, dy);
}

/**
 * Vents réels autour d'un point, le plus représentatif d'abord. Une balise à la même
 * altitude compte plus qu'une balise plus proche mais au fond de la vallée.
 * altitude(lat, lon) : promesse de l'altitude du terrain.
 */
export async function realWinds(lat, lon, altitude) {
  const here = await altitude(lat, lon);
  const model = json(`meteo?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&alt=${Math.round(here)}`).then(d => {
    const now = d.properties.timeseries.findLast(s => Date.parse(s.time) <= Date.now()) ?? d.properties.timeseries[0];
    const w = now.data.instant.details;
    return { id: 'model', name: 'Prévision météo', from: w.wind_from_direction, speed: w.wind_speed, gust: w.wind_speed * 1.3, age: 0 };
  }).catch(() => null);
  const near = (async () => {
    if (!cache || Date.now() - cachedAt > 120000) {
      cache = (await json('wind?id=all')).data;
      cachedAt = Date.now();
    }
    const found = cache.map(s => reading(s)).filter(Boolean)
      .map(b => ({ ...b, km: distanceKm(lat, lon, b) })).filter(b => b.km < RANGE)
      .sort((a, b) => a.km - b.km).slice(0, 8);
    await Promise.all(found.map(async b => {
      b.alt = await altitude(b.lat, b.lon);
      b.score = b.km + Math.abs(b.alt - here) / 60;
    }));
    return found.sort((a, b) => a.score - b.score).slice(0, 5);
  })().catch(() => []);
  const [stations, forecast] = await Promise.all([near, model]);
  return [...stations, ...(forecast ? [forecast] : [])];
}

/** Dernière mesure d'une balise pendant le vol, ou null. */
export async function refresh(id) {
  try { return reading((await json(`wind?id=${id}`)).data); } catch { return null; }
}
