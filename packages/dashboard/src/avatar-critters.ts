import { type Animal, animal, circle, mirror, type MirrorX, oval, stroke } from "./avatar-shapes";

type Pt = readonly [number, number];

const r1 = (n: number) => Math.round(n * 10) / 10;
const at = (pts: readonly Pt[], i: number): Pt => pts[Math.min(Math.max(i, 0), pts.length - 1)] ?? [0, 0];
const cr = ([a, b, c, d]: readonly [number, number, number, number], t: number) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

const spline = (pts: readonly Pt[]): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b, c, d] = [at(pts, i - 1), at(pts, i), at(pts, i + 1), at(pts, i + 2)];
    for (let s = 0; s < 6; s++) out.push([cr([a[0], b[0], c[0], d[0]], s / 6), cr([a[1], b[1], c[1], d[1]], s / 6)]);
  }
  out.push(at(pts, pts.length - 1));
  return out;
};

const tube = (pts: readonly Pt[], w0: number, w1: number, range: Pt = [0, 1]) => {
  const c = spline(pts);
  const n = c.length - 1;
  const left: string[] = [];
  const right: string[] = [];
  for (let i = Math.round(range[0] * n); i <= Math.round(range[1] * n); i++) {
    const p = at(c, i);
    const a = at(c, i - 1);
    const b = at(c, i + 1);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const w = (w0 + ((w1 - w0) * i) / n) / 2;
    const nx = (-(b[1] - a[1]) / len) * w;
    const ny = ((b[0] - a[0]) / len) * w;
    left.push(`${r1(p[0] + nx)} ${r1(p[1] + ny)}`);
    right.unshift(`${r1(p[0] - nx)} ${r1(p[1] - ny)}`);
  }
  return `M${left.join("L")}L${right.join("L")}Z`;
};

const P = (s: string): Pt[] => {
  const n = s.split(" ").map(Number);
  const out: Pt[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) out.push([n[i] ?? 0, n[i + 1] ?? 0]);
  return out;
};

const line = (pts: readonly Pt[]) => `M${pts.map((p) => `${r1(p[0])} ${r1(p[1])}`).join("L")}`;
const mx = (x: MirrorX, pts: readonly Pt[]): Pt[] => pts.map((p) => [x(p[0]), p[1]]);

const star = () => {
  const pts: string[] = [];
  let tips = "";
  let dots = "";
  for (let k = 0; k < 10; k++) {
    const a = ((k * 36 - 90) * Math.PI) / 180;
    const r = k % 2 === 0 ? 26 : 11;
    pts.push(`${r1(32 + Math.cos(a) * r)} ${r1(33 + Math.sin(a) * r)}`);
    if (k % 2 === 0) {
      tips += circle(r1(32 + Math.cos(a) * 25), r1(33 + Math.sin(a) * 25), 3.2);
      for (const d of [9, 15, 20]) dots += circle(r1(32 + Math.cos(a) * d), r1(33 + Math.sin(a) * d), d === 20 ? 1.4 : 1.8);
    }
  }
  return { body: `M${pts.join("L")}Z${tips}`, dots };
};

const starfish = star();

const GILLS: readonly (readonly Pt[])[] = [P("16 27 22 20 27 12"), P("18 33 25 29 30 26"), P("18 38 24 41 29 45")];

const ARMS: readonly (readonly Pt[])[] = [P("11 32 18 42 24 40 25 34"), P("8 35 12 47 20 53 23 48"), P("3 37 4 50 9 58 14 57")];

const SNAKE: readonly Pt[] = P("8 56 22 58 34 51 33 41 22 35 21 25 30 18 38 17");
const STING: readonly Pt[] = P("43 40 51 33 53 22 47 13 39 13 36 18");

export const CRITTERS: readonly Animal[] = [
  animal("walrus", {
    body: mirror((x) => `M${x(-0.5)} 9Q${x(22)} 9 ${x(24)} 32Q${x(26)} 48 ${x(28)} 64L${x(-0.5)} 64Z`),
    tone: mirror((x) => `${circle(x(7.5), 39, 8.5)}M${x(3.5)} 44L${x(11)} 44L${x(7)} 63Z`),
    shade: oval(32, 31, 5, 3) + mirror((x) => circle(x(5), 38, 1) + circle(x(10), 37, 1) + circle(x(8), 42, 1)),
    holes: mirror((x) => circle(x(11), 22, 2.3)),
  }),
  animal("whale", {
    body: "M4 38Q4 24 20 23Q36 22 46 31L48 31Q51 26 51 21Q46 19 43 15Q50 15 54 19Q57 14 61 13Q58 20 55 24Q55 33 51 38Q42 47 26 47Q7 47 4 38Z",
    tone: "M6 41Q16 47 30 47Q42 46 49 39Q32 44 6 41Z",
    shade: "M4 38Q14 41 24 39L24 40.4Q14 42.4 4.2 39.4ZM20 42Q22 52 31 53Q30 46 26 42Z",
    lines: [stroke("M15 22Q14 16 9 13M15 22Q16 16 21 13M15 22L15 13", 2.5)],
    holes: circle(15, 34, 1.7),
  }),
  animal("dolphin", {
    body: "M4 38Q9 36 13 34Q15 25 26 23Q32 22 36 22Q40 14 48 11Q44 18 46 24Q54 28 56 34L62 28Q60 38 61 46L54 40Q46 46 34 46Q20 46 15 41Q9 40 4 40ZM26 44L28 54L36 45Z",
    tone: "M14 40Q24 46 36 45Q47 44 54 39Q36 43 14 38Z",
    shade: "M4 39Q9 39 14 37.6L14 38.9Q9 40.5 4.2 40Z",
    holes: circle(19, 31.5, 1.8),
  }),
  animal("shark", {
    body: "M2 35Q10 25 26 25Q30 18 34 9Q36 18 41 26Q51 28 54 31L58 16L57 34L59 44L53 38Q46 43 30 43Q20 43 12 41Q5 39 2 35ZM22 41L16 53L32 42Z",
    tone: "M5 38Q14 42 30 42Q44 41 52 38Q30 39 5 38Z",
    shade: "M5 36.5L17 37.5Q12 42 5 36.5ZM20 30L21.6 30L20 37L18.4 37ZM23.5 30L25.1 30L23.5 37L21.9 37ZM27 30L28.6 30L27 37L25.4 37Z",
    lines: [stroke("M7 37L8.5 38.5L10 37.3L11.5 38.7L13 37.5L14.5 38.6", 1)],
    holes: circle(12, 32, 1.5),
  }),
  animal("snake", {
    body: `${tube(SNAKE, 3, 9)}M34 13Q44 9 51 14Q52 19 45 21Q37 22 34 19Z`,
    shade: [0.12, 0.26, 0.4, 0.54, 0.68, 0.82].map((t) => tube(SNAKE, 3, 9, [t, t + 0.06])).join(""),
    lines: [stroke("M51 16L56 16L59 13M56 16L59 19", 1.8)],
    holes: circle(45, 14.5, 1.5),
  }),
  animal("cobra", {
    body:
      oval(34, 56, 22, 6) +
      tube(P("32 36 33 44 42 48 46 54"), 7, 8) +
      oval(32, 10, 6.5, 6.5) +
      mirror((x) => `M${x(-0.5)} 10Q${x(13)} 10 ${x(17)} 19Q${x(20)} 28 ${x(13)} 35Q${x(7)} 40 ${x(3.5)} 42L${x(-0.5)} 42Z`),
    tone: mirror((x) => `M${x(-0.5)} 17Q${x(7)} 17 ${x(10)} 23Q${x(12)} 30 ${x(7)} 35Q${x(4)} 38 ${x(-0.5)} 39Z`),
    shade: `M14 55Q34 60 54 55L54 56.6Q34 61.6 14 56.6Z${mirror((x) => `M${x(-0.5)} 27L${x(10.5)} 26L${x(10)} 28.5L${x(-0.5)} 29.5Z`)}`,
    lines: [stroke("M32 16L32 21L30 24M32 21L34 24", 1.6)],
    holes: mirror((x) => circle(x(3.5), 9.5, 1.5)),
  }),
  animal("lizard", {
    body: oval(32, 12, 5.5, 7.5) + oval(32, 31, 7, 12) + tube(P("32 40 32 47 28 55 20 59 13 55 13 50"), 8, 1.5),
    tone: circle(32, 25, 1.6) + circle(30, 31, 1.6) + circle(34, 36, 1.6) + circle(31, 44, 1.4),
    lines: [
      stroke(
        mirror((x) => line(mx(x, P("4 22 13 20 15 12"))) + line(mx(x, P("4 37 13 40 14 49")))),
        3,
      ),
    ],
    holes: mirror((x) => circle(x(3.4), 9, 1.4)),
  }),
  animal("chameleon", {
    body:
      "M5 31Q6 22 13 19L21 11L26 20Q34 13 44 18Q50 24 48 32Q46 40 36 41L22 41Q12 39 5 33Z" +
      tube(P("44 34 53 37 58 45 54 53 47 53 46 47 51 45"), 7, 2.5),
    tone: `${circle(14, 26, 5.5)}M16 36Q30 40 44 34Q32 37 16 34Z`,
    shade: "M5 31L13 32L13 33.2L5 32.6Z",
    lines: [stroke("M2 51Q32 47 62 51", 3.5), stroke("M22 40L19 50M38 40L41 50", 3)],
    holes: circle(13.5, 26, 2.2),
  }),
  animal("iguana", {
    body: "M3 31Q3 21 15 18L32 15Q47 15 55 24L62 34L62 64L26 64Q24 50 18 44Q8 42 4 36ZM30 16L33 7L36 16L40 6L43 17L47 9L48 19L53 13L53 22L58 19L57 27Z",
    tone: `${circle(36, 33, 5.5)}M14 41Q12 58 30 61Q27 50 29 40Z`,
    shade: "M4 34Q12 36 22 34L22 35.4Q12 37.4 4.2 35.4Z",
    holes: circle(22, 24, 2.1) + circle(7, 27, 1),
  }),
  animal("crocodile", {
    body:
      "M3 30Q3 25 8 25L30 23Q33 15 39 16Q44 17 46 22L62 22L62 52L30 52Q14 46 8 41Q3 39 3 35ZM44 22L47 16L50 22L53 16L56 22L59 16L62 22Z" +
      circle(6, 26, 2.8),
    tone:
      "M8 40Q22 48 40 50L62 50L62 52L30 52Q14 46 8 41Z" +
      [8, 16, 24, 32].map((t) => `M${t} 33.5L${t + 2} 37.5L${t + 4} 33.5Z`).join("") +
      [12, 20, 28].map((t) => `M${t} 33L${t + 2} 29L${t + 4} 33Z`).join(""),
    shade: "M4 33L40 32L40 33.6L4.5 34.6Z",
    holes: circle(38, 21, 1.8) + circle(6, 25.5, 0.9),
  }),
  animal("turtle", {
    body:
      oval(32, 34, 17, 19) +
      oval(32, 11, 5, 6) +
      "M30 50L32 60L34 50Z" +
      mirror(
        (x) => `M${x(12)} 22Q${x(24)} 12 ${x(28)} 20Q${x(24)} 28 ${x(14)} 30ZM${x(13)} 44Q${x(24)} 46 ${x(23)} 56Q${x(17)} 56 ${x(11)} 50Z`,
      ),
    tone: oval(32, 34, 14, 16),
    lines: [
      stroke(
        "M27 29L32 26L37 29L37 38L32 41L27 38ZM32 26L32 18M32 41L32 50M27 29L19 25M37 29L45 25M27 38L19 43M37 38L45 43M27 33.5L18 33.5M37 33.5L46 33.5",
        1.8,
      ),
    ],
    holes: mirror((x) => circle(x(2.6), 9, 1.2)),
  }),
  animal("frog", {
    body: oval(32, 38, 26, 17) + mirror((x) => `${circle(x(13), 20, 9)}M${x(15)} 46L${x(20)} 60L${x(12)} 62L${x(8)} 50Z`),
    tone: oval(32, 52, 13, 7) + mirror((x) => circle(x(13), 20, 6.5)),
    shade: mirror((x) => `M${x(-0.5)} 41Q${x(12)} 41 ${x(21)} 34Q${x(14)} 43.5 ${x(-0.5)} 43.5Z`),
    holes: mirror((x) => oval(x(13), 20, 3.8, 2.4) + circle(x(3), 32, 0.9)),
  }),
  animal("axolotl", {
    body: oval(32, 50, 14, 14) + mirror((x) => GILLS.map((g) => tube(mx(x, g), 5, 2.6)).join("")),
    tone: oval(32, 34, 19, 14),
    shade: mirror((x) => `M${x(-0.5)} 41Q${x(5)} 41 ${x(8)} 38.5Q${x(6)} 42.8 ${x(-0.5)} 42.8Z`),
    lines: [
      stroke(
        mirror(
          (x) =>
            `M${x(22)} 19L${x(19)} 16M${x(25)} 15L${x(22)} 12M${x(24)} 28L${x(23)} 24M${x(28)} 26L${x(27)} 22M${x(23)} 41L${x(25)} 37M${x(27)} 44L${x(29)} 40`,
        ),
        1.6,
      ),
    ],
    holes: mirror((x) => circle(x(10), 31, 2)),
  }),
  animal("dragon", {
    body: "M4 26Q5 21 11 20L24 17Q31 12 41 14Q50 18 52 27L61 46L60 64L28 64Q30 50 24 43L12 40Q7 39 7 36L14 34L6 32Q4 30 4 26ZM33 15L50 6L41 21ZM40 19L58 17L45 25ZM50 26L57 26L53 31L60 33L56 38L62 41L58 45Z",
    tone: "M24 43Q31 50 29 64L38 64Q38 50 31 41Z",
    shade: "M6 32L26 32L8 36Z" + "M26 19Q31 16 36 19L35 20.3Q31 18 27 20.5Z",
    lines: [stroke("M9 32L10.5 34L12 32.2L13.5 34L15 32.2L16.5 33.5", 1.2)],
    holes: oval(31.5, 23, 2.6, 1.5) + circle(8.5, 24, 1.1),
  }),
  animal("octopus", {
    body: oval(32, 21, 16, 17) + mirror((x) => ARMS.map((g) => tube(mx(x, g), 6.5, 2.2)).join("")),
    tone: mirror((x) => circle(x(7), 28, 4.2)),
    shade: circle(26, 13, 2) + circle(37, 10, 1.5) + circle(39, 17, 1.8),
    holes: mirror((x) => oval(x(7), 28.5, 2.4, 1.6)),
  }),
  animal("jellyfish", {
    body:
      mirror(
        (x) =>
          `M${x(-0.5)} 7Q${x(24)} 7 ${x(24)} 30Q${x(21)} 33 ${x(18)} 30Q${x(15)} 33 ${x(12)} 30Q${x(9)} 33 ${x(6)} 30Q${x(3)} 33 ${x(-0.5)} 30Z`,
      ) +
      tube(P("29 30 26 38 30 46 26 54 28 60"), 6, 2) +
      tube(P("35 30 38 38 34 46 38 54 36 60"), 6, 2),
    tone: mirror(
      (x) =>
        `M${x(-0.5)} 23L${x(23)} 23Q${x(24)} 27 ${x(24)} 30Q${x(21)} 33 ${x(18)} 30Q${x(15)} 33 ${x(12)} 30Q${x(9)} 33 ${x(6)} 30Q${x(3)} 33 ${x(-0.5)} 30Z`,
    ),
    lines: [
      stroke(
        mirror(
          (x) => `M${x(21)} 31Q${x(23)} 40 ${x(20)} 46Q${x(17)} 52 ${x(20)} 58M${x(13)} 31Q${x(15)} 40 ${x(12)} 47Q${x(9)} 54 ${x(12)} 60`,
        ),
        2,
      ),
    ],
    holes: "",
  }),
  animal("crab", {
    body:
      oval(32, 38, 18, 12) +
      mirror(
        (x) =>
          `M${x(10)} 30L${x(17)} 19L${x(20)} 21L${x(14)} 32ZM${x(14)} 20Q${x(10)} 8 ${x(18)} 5L${x(18)} 12L${x(23)} 9Q${x(28)} 16 ${x(21)} 22Z${circle(x(5), 20, 2.8)}`,
      ),
    tone: oval(32, 36, 12, 7),
    lines: [
      stroke(
        mirror(
          (x) =>
            line(mx(x, P("5 27 5 22"))) +
            line(mx(x, P("16 36 26 33 29 41"))) +
            line(mx(x, P("16 40 25 43 26 51"))) +
            line(mx(x, P("13 44 20 50 20 57"))),
        ),
        3,
      ),
    ],
    holes: mirror((x) => circle(x(5), 20, 1.3)),
  }),
  animal("lobster", {
    body:
      oval(32, 25, 6.5, 10) +
      "M26 34L38 34L37 39L27 39ZM27 40L37 40L36 45L28 45ZM28 46L36 46L35 50L29 50Z" +
      mirror(
        (x) =>
          `M${x(3)} 50L${x(9)} 58L${x(4)} 61L${x(-0.5)} 60L${x(-0.5)} 50ZM${x(4)} 20L${x(10)} 15L${x(12)} 17L${x(6)} 23ZM${x(9)} 17Q${x(6)} 6 ${x(12)} 3L${x(13)} 9L${x(16)} 5Q${x(20)} 12 ${x(14)} 19Z`,
      ),
    tone: oval(32, 25, 3.5, 7),
    lines: [
      stroke(
        mirror((x) => line(mx(x, P("2 16 9 8 20 6 27 14")))),
        1.6,
      ),
      stroke(
        mirror((x) => line(mx(x, P("6 27 13 31"))) + line(mx(x, P("6 31 12 36")))),
        2.5,
      ),
    ],
    holes: mirror((x) => circle(x(2.5), 17, 1.2)),
  }),
  animal("spider", {
    body: oval(32, 42, 10, 12.5) + oval(32, 23, 7, 7.5),
    shade: "M32 32L35 38L32 44L29 38ZM32 46L34 50L32 54L30 50Z",
    lines: [
      stroke(
        mirror(
          (x) =>
            line(mx(x, P("5 20 13 11 17 6"))) +
            line(mx(x, P("6 23 17 18 26 16"))) +
            line(mx(x, P("6 26 18 30 25 39"))) +
            line(mx(x, P("5 28 14 38 17 51"))),
        ),
        3,
      ),
    ],
    holes: mirror((x) => circle(x(2.4), 18, 1.6) + circle(x(5), 21, 1)),
  }),
  animal("scorpion", {
    body:
      "M14 42Q16 36 28 35Q40 35 45 40Q40 45 28 45Q18 45 14 42ZM16 41L10 38L12 36L18 39ZM12 37Q3 33 4 26L9 30L8 23Q15 25 14 35Z" +
      tube(STING, 7, 4) +
      "M38 17Q36 25 31 24Q34 22 34 17Z",
    shade: [0.18, 0.38, 0.58, 0.78].map((t) => tube(STING, 7, 4, [t, t + 0.05])).join(""),
    lines: [stroke("M20 44L17 50L14 53M25 45L23 51L21 55M31 45L31 51L30 55M37 44L39 50L40 53", 2.5)],
    holes: circle(17, 38, 1.1),
  }),
  animal("bee", {
    body: `${circle(32, 13, 5.5) + circle(32, 24, 7)}M32 30Q42 30 42 41Q42 50 32 58Q22 50 22 41Q22 30 32 30Z`,
    tone: mirror(
      (x) => `M${x(5)} 23Q${x(20)} 6 ${x(27)} 15Q${x(28)} 26 ${x(7)} 27ZM${x(6)} 28Q${x(21)} 28 ${x(22)} 36Q${x(17)} 42 ${x(8)} 32Z`,
    ),
    shade: "M23 35L41 35L41.8 39L22.2 39ZM22.1 43L41.9 43L41.2 47L22.8 47ZM24.5 50L39.5 50L37 53L27 53Z",
    lines: [
      stroke(
        mirror((x) => line(mx(x, P("2 8 5 3 10 2")))),
        2,
      ),
    ],
    holes: mirror((x) => oval(x(3.8), 12, 1.6, 2.6)),
  }),
  animal("ant", {
    body: oval(32, 13, 5.5, 5.5) + oval(32, 26, 3.8, 6.5) + circle(32, 34.5, 2.2) + oval(32, 46, 8.5, 10.5),
    shade: "M25 44Q32 41 39 44L39 45.5Q32 42.5 25 45.5Z",
    lines: [
      stroke(
        mirror((x) => line(mx(x, P("2 23 11 18 14 9"))) + line(mx(x, P("2 27 13 29 22 24"))) + line(mx(x, P("2 30 12 39 19 52")))),
        2.6,
      ),
      stroke(
        mirror((x) => line(mx(x, P("2 9 6 3 13 4")))),
        2,
      ),
    ],
    holes: mirror((x) => circle(x(3.6), 12, 1.3)),
  }),
  animal("butterfly", {
    body: mirror(
      (x) =>
        `M${x(1)} 30Q${x(9)} 6 ${x(25)} 8Q${x(30)} 15 ${x(24)} 27Q${x(14)} 32 ${x(1)} 32ZM${x(1)} 34Q${x(20)} 29 ${x(23)} 42Q${x(23)} 54 ${x(12)} 55Q${x(4)} 51 ${x(1)} 37Z${circle(x(8), 9, 2)}`,
    ),
    tone: mirror((x) => circle(x(16), 16, 4.2) + circle(x(14), 45, 3.5) + circle(x(22), 23, 1.8)),
    shade: oval(32, 33, 2.3, 13) + circle(32, 19, 2.6),
    lines: [
      stroke(
        mirror((x) => `M${x(1)} 18Q${x(4)} 11 ${x(8)} 9`),
        1.8,
      ),
    ],
    holes: "",
  }),
  animal("manta", {
    body: mirror(
      (x) =>
        `M${x(-0.5)} 17Q${x(8)} 17 ${x(12)} 21Q${x(22)} 29 ${x(29)} 38Q${x(16)} 38 ${x(8)} 47Q${x(4)} 50 ${x(-0.5)} 50ZM${x(4)} 19Q${x(5)} 10 ${x(10)} 11Q${x(8)} 15 ${x(8.5)} 21Z`,
    ),
    tone: mirror((x) => `M${x(5)} 25Q${x(12)} 24 ${x(17)} 30Q${x(10)} 31 ${x(5)} 28Z`),
    shade: "M27 18Q32 20 37 18L37 19.5Q32 21.5 27 19.5Z",
    lines: [stroke("M32 48L32 62", 2.2)],
    holes: mirror((x) => circle(x(8), 21, 1.3)),
  }),
  animal("starfish", {
    body: starfish.body,
    tone: starfish.dots + circle(32, 33, 3.5),
    holes: "",
  }),
];
