// In-memory sliding-window limiter. Fine for one always-on instance; swap for Postgres/Redis if you scale out.
const hits = new Map(); // key -> array of timestamps

function limit(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { hits.set(key, arr); return false; }
  arr.push(now);
  hits.set(key, arr);
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of hits) if (!arr.length || now - arr[arr.length - 1] > 86400_000) hits.delete(k);
}, 600_000).unref();

module.exports = { limit };
