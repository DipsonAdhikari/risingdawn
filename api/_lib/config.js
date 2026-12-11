// The CWL clans and their usual rules. Staff change them each month in the staff panel (Season tab),
// so this list is only the starting point for the very first season.
//   size = players in each war (15 or 30), max = players who can sign up (15 to 40)
const M1 = { minTh: 19, maxTh: 19 }, M2 = { minTh: 18, maxTh: 19 }, M3 = { minTh: 1, maxTh: 17 };
module.exports = [
  { name: "Rising Nflation", tag: "#2C9Y229GC", size: 30, max: 32, ...M1, minWeight: 184000, maxWeight: 184999 },
  { name: "Rising Snow", tag: "#2UY8LQPUJ", size: 15, max: 17, ...M1, minWeight: 185000 },
  { name: "Rising Cowboys", tag: "#2ULRJ8J0U", size: 15, max: 17, ...M1, minWeight: 185000 },
  { name: "Rising Aura", tag: "#2UY99YRCL", size: 15, max: 17, ...M1, minWeight: 185000 },
  { name: "Rising Rush", tag: "#2U28UGJ0P", size: 30, max: 32, ...M2 },
  { name: "Rising Red", tag: "#2CJGJ2VV9", size: 30, max: 32, ...M2 },
  { name: "Rising Ranks", tag: "#2CYG9J08J", size: 30, max: 32, ...M2 },
  { name: "Rising Rants", tag: "#2CYJRVCG2", size: 30, max: 32, ...M2 },
  { name: "Rising Bloom", tag: "#2U9GUGY0J", size: 15, max: 17, ...M3 },
  { name: "Rising Genesis", tag: "#2UP9GRYV8", size: 15, max: 17, ...M3 },
  { name: "Rising Hunt", tag: "#2U28C2L2V", size: 30, max: 32, ...M3 },
  { name: "Rising Souls", tag: "#2CLUP92LU", size: 30, max: 32, ...M3 },
];
