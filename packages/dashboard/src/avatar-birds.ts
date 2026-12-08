import { type Animal, animal, circle, mirror, oval, stroke } from "./avatar-shapes";

const r1 = (n: number) => Math.round(n * 10) / 10;
const at = (cx: number, cy: number, r: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  return `${r1(cx + r * Math.cos(a))} ${r1(cy - r * Math.sin(a))}`;
};
const spikes = (cx: number, cy: number, inner: number, outer: number, from: number, to: number, count: number) => {
  const step = (to - from) / count;
  const points = Array.from({ length: count }, (_, i) => `L${at(cx, cy, outer, from + step * (i + 0.5))}L${at(cx, cy, inner, from + step * (i + 1))}`);
  return `M${cx} ${cy}L${at(cx, cy, inner, from)}${points.join("")}Z`;
};
const quills = (cx: number, cy: number, from: number, to: number, count: number, len: readonly number[]) =>
  Array.from({ length: count }, (_, i) => {
    const deg = from + ((to - from) * i) / (count - 1);
    const r = len[i % len.length] ?? 28;
    return `M${at(cx, cy, 10, deg + 9)}L${at(cx, cy, r, deg)}L${at(cx, cy, 10, deg - 9)}Z`;
  }).join("");
const tips = (cx: number, cy: number, from: number, to: number, count: number, len: readonly number[]) =>
  Array.from({ length: count }, (_, i) => {
    const deg = from + ((to - from) * i) / (count - 1);
    const r = len[i % len.length] ?? 28;
    return `M${at(cx, cy, r - 8, deg + 2.4)}L${at(cx, cy, r, deg)}L${at(cx, cy, r - 8, deg - 2.4)}Z`;
  }).join("");

export const BIRDS: readonly Animal[] = [
  animal("owl", {
    body: mirror((x) => `M${x(-0.5)} 14Q${x(8)} 14 ${x(15)} 12L${x(19)} 3L${x(22)} 18Q${x(26)} 30 ${x(24)} 46Q${x(18)} 60 ${x(-0.5)} 62Z`),
    tone: mirror((x) => circle(x(9.5), 29, 9.5)),
    shade: `M32 33L28.5 37L32 46L35.5 37Z` + mirror((x) => `M${x(-0.5)} 20L${x(8)} 18L${x(18)} 22L${x(9)} 21Z`) + mirror((x) => `M${x(6)} 50L${x(9)} 53L${x(12)} 50L${x(9)} 52Z`),
    holes: mirror((x) => circle(x(9.5), 29.5, 4.5)),
  }),
  animal("eagle", {
    body: `M38 18Q50 16 56 24Q59 31 55 39Q53 34 49 33L38 33ZM40 33L50 33Q48 37 41 37Z`,
    tone: `M14 60Q8 42 13 28Q18 15 30 12Q37 11 41 17L41 35Q37 40 36 46Q37 54 42 60Z`,
    shade: `M0 64L0 52Q8 56 14 50L18 56L22 49L27 56L31 50L35 57L40 53L44 64ZM22 24L39 20L41 25L28 27Z`,
    holes: circle(33, 27.5, 2.3) + oval(45, 23, 1.6, 1.1),
  }),
  animal("hawk", {
    body: `M10 64Q5 42 13 27Q21 13 34 12Q45 13 47 22L47 33Q43 40 43 46Q46 56 52 64Z`,
    tone: `M26 64Q28 46 36 39L46 36Q43 44 45 50Q49 58 52 64ZM20 22Q30 17 42 20L41 23.5Q30 22 21 26Z`,
    shade: `M43 19Q52 19 55 27Q56 33 53 36Q52 31 47 30L43 30ZM34 30L39 31L35 41Z` + [oval(41, 47, 1.4, 2.4), oval(45, 54, 1.4, 2.4), oval(36, 53, 1.4, 2.4), oval(41, 60, 1.4, 2.4), oval(32, 61, 1.4, 2.4)].join(""),
    holes: circle(36, 27.5, 2.4),
  }),
  animal("raven", {
    body: circle(41, 19, 10) + `M34 12Q20 18 13 32Q8 44 1 57L9 62L18 54Q34 50 43 38L41 36L46 36Q50 28 50 22Z`,
    shade: `M47 11L64 21Q61 25 56 25L48 28ZM22 31Q36 26 41 33Q34 45 13 53Q15 40 22 31Z`,
    lines: [stroke(`M30 46L29 58M35 43L36 57`, 2)],
    holes: circle(44, 17, 2),
  }),
  animal("parrot", {
    body: `M6 64Q2 42 11 27Q20 9 36 9Q44 10 47 16L46 36Q38 46 42 64Z`,
    tone: `M26 26Q28 18 36 18Q41 20 40 30Q38 37 31 37Q25 34 26 26ZM41 15Q54 12 58 26Q60 39 50 47Q51 36 46 33L41 34Z`,
    shade: `M41 34Q47 34 48 38Q45 43 41 41ZM28.5 29.5L36 31L36 32.5L28.5 31ZM30 33L37 34.5L36.5 36L30.5 34.5Z`,
    holes: circle(36, 26, 2.5),
  }),
  animal("penguin", {
    body: mirror((x) => `M${x(-0.5)} 5Q${x(13)} 5 ${x(16)} 20Q${x(22)} 36 ${x(20)} 56L${x(-0.5)} 63ZM${x(18)} 30Q${x(28)} 42 ${x(27)} 56Q${x(20)} 48 ${x(17)} 42Z`),
    tone: mirror((x) => `M${x(-0.5)} 17Q${x(4)} 11 ${x(9)} 13Q${x(14)} 17 ${x(12)} 26Q${x(16)} 40 ${x(14)} 56L${x(-0.5)} 60Z`),
    shade: `M28.5 23L35.5 23L32 29Z`,
    holes: mirror((x) => circle(x(6), 20, 2)),
  }),
  animal("flamingo", {
    body: circle(26, 16, 7.5) + `M30 10L46 13Q53 15 52 24Q51 30 48 33L46 24Q45 20 40 20L31 21Z`,
    shade: `M47 22Q51 22 51 25Q50 30 48 33L46 26Z`,
    lines: [stroke(`M22 64C20 52 10 42 14 32C17 24 24 26 24 18`, 8)],
    holes: circle(26, 14, 1.8),
  }),
  animal("peacock", {
    body: circle(32, 44, 31),
    tone: [oval(8, 36, 3.6, 4.4), oval(12, 21, 3.6, 4.4), oval(22, 11, 3.6, 4.4), oval(42, 11, 3.6, 4.4), oval(52, 21, 3.6, 4.4), oval(56, 36, 3.6, 4.4), oval(18, 33, 3, 3.6), oval(46, 33, 3, 3.6)].join(""),
    shade:
      [circle(8, 36, 2), circle(12, 21, 2), circle(22, 11, 2), circle(42, 11, 2), circle(52, 21, 2), circle(56, 36, 2), circle(18, 33, 1.6), circle(46, 33, 1.6)].join("") +
      circle(32, 24, 5.5) +
      mirror((x) => `M${x(-0.5)} 26L${x(4)} 28Q${x(6)} 40 ${x(9)} 64L${x(-0.5)} 64ZM${x(-0.5)} 19L${x(4)} 12L${x(1)} 19Z`) +
      circle(32, 12, 1.6) +
      mirror((x) => circle(x(4), 12, 1.6)),
    lines: [stroke(mirror((x) => `M${x(2.5)} 23.5L${x(2.6)} 23.6`), 2.2)],
    holes: `M32 26L30 29L32 31L34 29Z`,
  }),
  animal("rooster", {
    body: `M8 64Q6 44 14 31Q20 19 31 18Q41 18 43 26L43 34Q38 42 40 50L45 57L40 57L43 64Z`,
    tone: `M42 24L54 29L42 34Z`,
    shade: `M18 23Q15 15 20 13Q22 5 27 9Q30 2 34 8Q38 4 40 11Q45 12 42 21Q30 15 18 23ZM38 33Q46 34 46 43Q44 50 39 46Q36 39 38 33ZM12 48L18 46L16 54L22 52L20 60L26 58L25 64L10 64Z`,
    holes: circle(34, 25.5, 2.2),
  }),
  animal("duck", {
    body: `M5 36Q4 30 9 29L14 36Q22 37 30 35L44 35Q57 37 57 47Q55 58 37 58L20 58Q8 56 5 36Z` + circle(38, 22, 11.5),
    tone: `M47 21Q55 20 60 24Q61 29 57 30L47 29ZM18 43Q31 38 43 44Q34 51 21 49Z`,
    shade: `M47 25.5L60 26L59 27L47 27Z`,
    holes: circle(41, 18.5, 2.2),
  }),
  animal("swan", {
    body: `M6 44Q4 36 12 38Q20 42 30 42L44 42Q58 44 58 52Q54 60 36 60L16 60Q6 58 6 44Z` + circle(36, 15, 5.5),
    tone: `M16 47Q27 30 44 43Q34 52 16 51ZM40 12L53 21L52 23L40 19Z`,
    shade: `M39 12L43 11L43 17L39 18Z`,
    lines: [stroke(`M47 46C55 36 44 32 34 26C29 22 31 16 35 14`, 6)],
    holes: circle(35, 14, 1.4),
  }),
  animal("pelican", {
    body: circle(17, 21, 10) + `M8 24L5 64L26 64Q22 42 24 28ZM9 15L2 12L8 20Z`,
    tone: `M23 14L57 23Q61 26 58 29L57 27.5L24 29Z`,
    shade: `M25 29L57 29Q52 47 37 47Q27 45 25 37Z`,
    holes: circle(18, 19, 2.1),
  }),
  animal("toucan", {
    body: circle(19, 25, 12) + `M8 28L5 64L30 64Q30 44 27 32Z`,
    tone: `M27 16Q46 11 58 21Q63 29 59 35Q47 30 29 36ZM20 33Q29 33 31 40Q29 48 20 48Z` + circle(21, 22, 4.5),
    shade: `M52 17Q62 24 59 35Q56 28 49 26ZM29 21Q42 18 55 25L54 27Q42 22 29 24Z`,
    holes: circle(21, 22, 2.2),
  }),
  animal("hummingbird", {
    body: circle(32, 26, 8) + `M26 27Q20 40 14 50L6 58L13 58L10 64L19 57Q31 46 38 31ZM37 23L61 21L37 27.5Z`,
    tone: `M28 28Q17 10 5 5Q12 22 22 33Z`,
    shade: `M34 30Q39 31 37 37Q31 37 30 32Z`,
    holes: circle(34, 23.5, 2),
  }),
  animal("phoenix", {
    body:
      circle(32, 20, 6) +
      mirror((x) => `M${x(-0.5)} 24Q${x(7)} 26 ${x(6)} 37Q${x(4)} 45 ${x(-0.5)} 49Z`) +
      mirror((x) => `M${x(5)} 30Q${x(10)} 30 ${x(13)} 24Q${x(15)} 14 ${x(11)} 6Q${x(19)} 10 ${x(18)} 20Q${x(22)} 12 ${x(20)} 3Q${x(28)} 12 ${x(24)} 24Q${x(28)} 20 ${x(29)} 13Q${x(32)} 26 ${x(23)} 36Q${x(14)} 40 ${x(5)} 39Z`) +
      mirror((x) => `M${x(2)} 44Q${x(9)} 52 ${x(16)} 62Q${x(9)} 58 ${x(5)} 61Q${x(4)} 54 ${x(-0.5)} 51Z`) +
      `M30 46Q33 56 32 64Q34 56 34 46ZM30 15Q27 7 32 1Q37 7 34 15Z` +
      mirror((x) => `M${x(3)} 16Q${x(8)} 10 ${x(9)} 4Q${x(11)} 13 ${x(5)} 18Z`),
    tone: mirror((x) => `M${x(7)} 34Q${x(13)} 32 ${x(16)} 24Q${x(19)} 18 ${x(19)} 26Q${x(22)} 22 ${x(23)} 18Q${x(25)} 28 ${x(18)} 35Z`) + `M31 13Q30 8 32 5Q34 8 33 13Z`,
    shade: `M30 22L34 22L32 26Z`,
    holes: mirror((x) => circle(x(2.6), 19, 1.3)),
  }),
  animal("vulture", {
    body: `M0 64L1 32Q5 14 17 17Q26 21 26 36Q36 41 47 41Q59 45 60 64Z`,
    tone: circle(38, 18, 8) + `M32 20Q27 30 29 42L40 42Q38 30 43 24Z`,
    shade: `M43 13Q54 13 57 22Q58 30 53 32Q52 26 48 25L43 25ZM19 47Q16 39 23 38Q25 32 31 34Q35 29 40 34Q46 32 48 38Q54 39 52 46Q45 51 35 49Q25 51 19 47Z`,
    holes: circle(39, 16.5, 1.9) + oval(49, 19, 1.4, 1),
  }),
  animal("beaver", {
    body: mirror((x) => `M${x(-0.5)} 9Q${x(17)} 9 ${x(21)} 24Q${x(26)} 38 ${x(22)} 48Q${x(14)} 58 ${x(-0.5)} 59Z` + circle(x(18), 16, 4.5)),
    tone: mirror((x) => circle(x(18), 16, 2.2)) + `M26.5 44L37.5 44L37.5 55Q32 57.5 26.5 55Z`,
    shade: mirror((x) => `M${x(-0.5)} 33Q${x(6)} 32 ${x(6)} 35.5Q${x(4)} 39 ${x(-0.5)} 39ZM${x(-0.5)} 39L${x(1)} 39L${x(1)} 43L${x(6)} 44L${x(-0.5)} 44Z`) + `M31.4 44L32.6 44L32.6 56L31.4 56Z`,
    holes: mirror((x) => circle(x(9), 25, 2.6)),
  }),
  animal("hedgehog", {
    body: spikes(28, 50, 18, 24, 180, 30, 11) + `M8 50L46 50L46 56L8 56Z`,
    tone: `M36 34Q48 32 61 45Q59 50 51 52Q40 55 33 49Z`,
    shade: circle(59.5, 45, 2.6) + circle(41, 36, 2.6) + spikes(28, 50, 9, 14, 175, 40, 7),
    holes: circle(47, 41, 1.9),
  }),
  animal("porcupine", {
    body: quills(32, 42, 170, 10, 17, [31, 25, 35, 27]) + `M8 64Q12 46 32 44Q52 46 56 64Z`,
    tone: tips(32, 42, 170, 10, 17, [31, 25, 35, 27]) + mirror((x) => `M${x(-0.5)} 26Q${x(12)} 26 ${x(13)} 40Q${x(10)} 53 ${x(-0.5)} 55Z`),
    shade: oval(32, 46, 4.5, 3.2) + mirror((x) => circle(x(12.5), 29, 2.8)),
    holes: mirror((x) => circle(x(6), 37, 2.1)),
  }),
  animal("mole", {
    body: mirror((x) => `M${x(-0.5)} 7Q${x(19)} 7 ${x(23)} 28Q${x(25)} 48 ${x(-0.5)} 56Z`),
    tone: spikes(32, 38, 4.5, 9, 90, 450, 11) + mirror((x) => `M${x(10)} 63Q${x(9)} 51 ${x(15)} 47L${x(14)} 39L${x(18)} 45L${x(19)} 36L${x(22)} 44L${x(25)} 37L${x(25)} 46L${x(29)} 43L${x(27)} 53Q${x(23)} 62 ${x(17)} 64Z`),
    holes: mirror((x) => circle(x(9), 26, 1.3) + circle(x(1.8), 38, 1.3)),
  }),
  animal("anteater", {
    body: `M2 64Q-1 36 10 27Q18 20 30 22Q46 26 60 34Q61 37 58 38Q44 37 31 41Q24 45 26 64Z` + circle(14, 23, 4),
    tone: `M0 48L22 38L28 44L4 62Z`,
    shade: `M1 54L23 41L26 43.5L3 59Z` + circle(59, 36, 1.8) + circle(14, 23, 1.8),
    holes: circle(24, 29, 1.8),
  }),
  animal("sloth", {
    body: mirror((x) => `M${x(-0.5)} 6Q${x(20)} 6 ${x(24)} 28Q${x(25)} 50 ${x(-0.5)} 58Z`),
    tone: mirror((x) => `M${x(-0.5)} 16Q${x(16)} 14 ${x(19)} 32Q${x(16)} 52 ${x(-0.5)} 53Z`),
    shade: mirror((x) => `M${x(3)} 29Q${x(8)} 23 ${x(14)} 28L${x(18)} 37Q${x(15)} 40 ${x(13)} 35Q${x(8)} 33 ${x(4)} 32Z`) + oval(32, 38, 4, 2.6) + `M25 44Q32 50 39 44Q32 47.5 25 44Z`,
    lines: [stroke(mirror((x) => `M${x(9)} 29.5L${x(9.1)} 29.6`), 4.4)],
    holes: mirror((x) => circle(x(9), 29.5, 1.2)),
  }),
  animal("kangaroo", {
    body: `M37 12Q44 7 52 11Q57 14 56 18Q52 21 45 20Q42 26 43 33Q45 43 40 50L48 57L50 61L34 61Q22 62 6 60Q4 57 9 56Q20 56 26 51Q21 40 26 29Q30 19 37 16ZM38 13L35 1L42 10ZM41 11L45 0L46 11Z`,
    tone: `M31 29Q37 27 40 34Q41 45 34 51Q28 44 31 29Z`,
    shade: circle(55, 15, 1.6),
    lines: [stroke(`M42 30L49 35L50 38`, 2.6)],
    holes: circle(47, 13.5, 1.5),
  }),
  animal("hamster", {
    body: mirror((x) => `M${x(-0.5)} 12Q${x(16)} 12 ${x(20)} 24Q${x(28)} 33 ${x(27)} 45Q${x(21)} 59 ${x(-0.5)} 59Z` + circle(x(15), 15, 5.5)),
    tone: mirror((x) => circle(x(15), 15, 3) + `M${x(-0.5)} 34Q${x(14)} 30 ${x(26)} 40Q${x(23)} 56 ${x(-0.5)} 58Z`),
    shade: `M29.5 37L34.5 37L32 40Z` + mirror((x) => `M${x(-0.5)} 40L${x(1)} 40Q${x(1)} 43 ${x(4)} 43L${x(4)} 44Q${x(-0.5)} 44 ${x(-0.5)} 41Z`),
    holes: mirror((x) => circle(x(8.5), 28, 2.6)),
  }),
  animal("seal", {
    body: mirror((x) => `M${x(-0.5)} 8Q${x(20)} 8 ${x(22)} 28Q${x(25)} 48 ${x(-0.5)} 60Z`),
    tone: mirror((x) => circle(x(5.5), 42, 6.5)),
    shade: `M28 35Q32 33 36 35Q35 39.5 32 40Q29 39.5 28 35Z` + mirror((x) => circle(x(4), 42, 0.8) + circle(x(7.5), 44, 0.8) + circle(x(6), 39.5, 0.8)),
    lines: [stroke(mirror((x) => `M${x(10)} 41L${x(25)} 38M${x(10)} 44L${x(25)} 45`), 1)],
    holes: mirror((x) => circle(x(9), 27, 4.6)),
  }),
];
