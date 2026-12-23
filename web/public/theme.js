// Runs before the first paint so a chosen theme never flashes the other one.
// src/lib/theme.ts owns the setting; this only applies it early.
try {
  var mode = localStorage.getItem('accretion:theme')
  if (mode === 'light' || mode === 'dark') document.documentElement.dataset.mode = mode
} catch (e) {}
