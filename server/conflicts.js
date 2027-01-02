// Two people editing the same thing: the screen sends the values it started from ("base").
// A field clashes when someone else has changed it since then to something different.
const same = (a, b) => String(a ?? '') === String(b ?? '');

function clashingFields(current, base, next, fields) {
  if (!base || typeof base !== 'object') return [];
  return fields.filter((f) => base[f] !== undefined && !same(current[f], base[f]) && !same(current[f], next[f]));
}

module.exports = { clashingFields };
