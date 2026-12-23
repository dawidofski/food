// A made-up diary for the emulator test: sixty days, and today with the figures the widgets were designed with.
const day = (back) => { const d = new Date(); d.setDate(d.getDate() - back); return d; };
const at = (back, h) => { const d = day(back); d.setHours(h, 0, 0, 0); return d.toISOString(); };
const pad = (n) => String(n).padStart(2, '0');
export const key = (back) => { const d = day(back); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const none = { processedMeat: false, redMeat: false, sweetDrink: false, alcohol: false, novaGroup: 1, refinedGrain: false, vegetable: true, fruit: false, legume: false, oilyFish: false };

function entry(id, back, hour, meal, rawText, [energyKcal, proteinG, carbG, fatG]) {
  const nutrients = { energyKcal, proteinG, carbG, fatG, fibreG: energyKcal * 0.014, sodiumMg: energyKcal * 0.8, satFatG: energyKcal * 0.009, addedSugarsG: energyKcal * 0.004 };
  return {
    id, at: at(back, hour), meal, rawText, resolution: 'local', items: [{ source: 'dataset', foodId: '1', grams: 100, classification: none }],
    nutrients, coverage: Object.fromEntries(Object.keys(nutrients).map((k) => [k, 'known'])), classification: none, fped: { vegCupEq: energyKcal / 900, fruitCupEq: energyKcal / 1500, wholeGrainOzEq: 0 },
    warningsShown: [], userAction: 'added', state: 'active',
  };
}

export function diary() {
  const entries = [
    entry('t1', 0, 0, 'breakfast', '80 g oats, a banana', [412, 24, 58, 12]),
    entry('t2', 0, 0, 'lunch', 'lentils with rice', [764, 52, 74, 24]),
    entry('t3', 0, 0, 'snack', 'yoghurt', [100, 8, 16, 5]),
  ];
  const healthDays = [];
  for (let back = 1; back <= 60; back++) {
    const short = back % 3 === 0;
    // The sleep that ended that morning, so a short one comes before a day of eating more.
    if (back > 1) healthDays.push({ date: key(back), sleepMinutes: short ? 330 + (back % 7) * 5 : 450 + (back % 5) * 6, steps: 5000 + (back % 9) * 700 });
    const more = short ? 1.3 : 1;
    const wave = 1 + (back % 4) * 0.02;
    entries.push(entry(`b${back}`, back, 8, 'breakfast', 'oats', [400 * wave, 20, 55, 10]), entry(`l${back}`, back, 13, 'lunch', 'lentils', [700 * wave, 45, 80, 20]), entry(`d${back}`, back, 20, 'dinner', 'rice and fish', [850 * more * wave, 45, 90, 25 * more]));
  }
  return {
    format: 'food-diary-export', version: 1, exportedAt: new Date().toISOString(), entries, customFoods: [], batches: [], healthDays, savedMeals: [],
    profile: { heightCm: 175, dob: '1990-01-01', sex: 'unspecified', activityLevel: 'light', flaggedAllergens: [], conditions: [], weightLog: [{ date: key(30), kg: 74 }], overrides: { energyKcal: 2200, proteinG: 126 } },
    settings: {},
  };
}
