import { type Animal, animal, circle, type MirrorX, mirror, oval, stroke } from "./avatar-shapes";

type Point = readonly [number, number];

const round = (v: number) => Math.round(v * 10) / 10;
const lerp = (a: Point, b: Point, t: number) => `${round(a[0] + (b[0] - a[0]) * t)} ${round(a[1] + (b[1] - a[1]) * t)}`;
const band = (a: readonly [Point, Point], b: readonly [Point, Point], t: readonly [number, number, number, number]) =>
  `M${lerp(a[0], a[1], t[0])}L${lerp(a[0], a[1], t[1])}L${lerp(b[0], b[1], t[3])}L${lerp(b[0], b[1], t[2])}Z`;
const spiral = (x: MirrorX, cx: number, cy: number) =>
  Array.from({ length: 16 }, (_, i) => {
    const a = Math.PI + i * 0.55;
    const r = 0.8 + i * 0.5;
    return `${i === 0 ? "M" : "L"}${round(x(cx + r * Math.cos(a)))} ${round(cy - r * Math.sin(a))}`;
  }).join("");

const HORSE_HEAD = "M58 62Q55 34 45 15L44 4L38 12Q30 16 22 26L11 40Q8 46 13 49Q18 51 23 48L30 46Q38 46 40 41Q38 54 36 64Z";
const HORSE_HOLES = oval(31, 24, 1.8, 2) + oval(14, 43, 1.4, 2);
const ZEBRA_BACK: readonly [Point, Point] = [
  [45, 15],
  [58, 64],
];
const ZEBRA_FRONT: readonly [Point, Point] = [
  [40, 41],
  [36, 64],
];

export const GRAZERS: readonly Animal[] = [
  animal("deer", {
    body: mirror((x) => `M${x(-0.5)} 22Q${x(9)} 22 ${x(10)} 31Q${x(9)} 42 ${x(6)} 50Q${x(4)} 56 ${x(-0.5)} 56ZM${x(8)} 28Q${x(18)} 20 ${x(25)} 23Q${x(21)} 32 ${x(9)} 33Z`),
    tone: mirror((x) => `M${x(10)} 28.5Q${x(17)} 23 ${x(22)} 24Q${x(19)} 30 ${x(10)} 31ZM${x(-0.5)} 46Q${x(5)} 46 ${x(5.5)} 50Q${x(4)} 56 ${x(-0.5)} 56Z`),
    shade: oval(32, 51, 3.5, 2.6),
    lines: [stroke(mirror((x) => `M${x(5)} 23Q${x(8)} 14 ${x(15)} 7M${x(7)} 16L${x(2)} 10M${x(10.5)} 11L${x(7.5)} 4.5`), 2.6)],
    holes: mirror((x) => oval(x(7), 35, 1.8, 2.2)),
  }),
  animal("moose", {
    body: mirror(
      (x) =>
        `M${x(-0.5)} 24Q${x(8)} 24 ${x(9)} 32L${x(7)} 40Q${x(14)} 44 ${x(13.5)} 51Q${x(10)} 58 ${x(-0.5)} 58ZM${x(8)} 30L${x(16)} 29L${x(10)} 35ZM${x(5)} 26Q${x(12)} 27 ${x(26)} 27L${x(28.5)} 22L${x(25)} 21L${x(26)} 16.5L${x(22.5)} 18L${x(22)} 12.5L${x(19)} 16L${x(17.5)} 10L${x(15)} 15L${x(13)} 10.5L${x(11)} 18Q${x(8)} 21 ${x(5)} 26ZM${x(-0.5)} 55L${x(2.5)} 55Q${x(2.5)} 62 ${x(-0.5)} 64Z`,
    ),
    holes: mirror((x) => oval(x(6.5), 35, 1.6, 2) + oval(x(5), 50, 1.5, 2.2)),
  }),
  animal("horse", {
    body: HORSE_HEAD,
    shade: "M45 15Q55 34 58 62L63 60Q60 32 47 11ZM40 12Q35 14 32 19L38 17Z",
    holes: HORSE_HOLES,
  }),
  animal("zebra", {
    body: "M58 64L45 15L44 4L38 12Q30 16 22 26L11 40Q8 46 13 49Q18 51 23 48L30 46Q38 46 40 41L36 64Z",
    shade:
      "M44 12L60 64L64 62L48 9ZM27 21L30 18L43.6 22L43 26ZM22 27L25 24L42.6 29L42 33ZM17 33L19.5 30L41 37L40.5 40ZM12 39L19 44L22 48Q18 51 13 49Q8 46 12 39Z" +
      band(ZEBRA_BACK, ZEBRA_FRONT, [0.5, 0.58, 0, 0.12]) +
      band(ZEBRA_BACK, ZEBRA_FRONT, [0.66, 0.74, 0.3, 0.42]) +
      band(ZEBRA_BACK, ZEBRA_FRONT, [0.82, 0.9, 0.6, 0.72]),
    holes: HORSE_HOLES,
  }),
  animal("donkey", {
    body: mirror((x) => `M${x(-0.5)} 22Q${x(8)} 22 ${x(10)} 30L${x(10)} 44Q${x(11)} 56 ${x(-0.5)} 57ZM${x(4)} 25Q${x(5)} 10 ${x(12)} 4Q${x(14)} 14 ${x(9)} 27Z`),
    tone: mirror((x) => `M${x(6)} 22Q${x(6.5)} 12 ${x(11.5)} 7Q${x(12)} 15 ${x(8.5)} 23ZM${x(-0.5)} 42Q${x(10)} 41 ${x(10.5)} 48Q${x(11)} 57 ${x(-0.5)} 57Z${circle(x(6), 34, 3)}`),
    shade: mirror((x) => `M${x(10)} 6.5L${x(12)} 4L${x(12.7)} 9Z`),
    holes: mirror((x) => circle(x(6), 34, 1.6) + oval(x(4.5), 51, 1.2, 1.8)),
  }),
  animal("unicorn", {
    body: HORSE_HEAD,
    tone: "M32 17L27 3L37 14ZM45 13Q56 20 54 30Q62 36 58 46Q64 52 60 62L56 62Q58 52 52 46Q56 36 50 32Q52 22 43 15ZM41 11Q34 12 30 20Q35 16 40 16Z",
    lines: [stroke("M30 12L33.5 11M29 9L31.5 8.2", 1)],
    holes: HORSE_HOLES,
  }),
  animal("giraffe", {
    body: "M9 25Q8 19 14 18L29 13Q35 11 39 15L45 26L53 64L39 64L36 36Q34 31 28 31L16 32Q10 32 9 25ZM38 15L49 11L44 19Z",
    shade:
      "M44 21L48 21L57 64L53 64ZM40 38L44 37L45 42L41 43ZM42 47L47 46L48 51L43 52ZM40 55L45 55L45 60L40 60ZM47 56L50 55L51 60L48 61ZM39 27L43 28L42 33L38 32Z" +
      circle(28, 5, 2) +
      circle(35, 4, 2),
    lines: [stroke("M30 13L28 5M35 12L35 4", 2.8)],
    holes: oval(29, 19, 1.7, 2) + oval(12, 22, 1, 1.4),
  }),
  animal("camel", {
    body: "M19 31Q21 22 27 20Q33 9 40 17Q47 19 48 28Q48 36 44 38L23 38Q19 36 19 31ZM5 21Q5 16 11 16L17 18L17 23L8 24Q5 24 5 21ZM13.5 16.5L15 13L16.5 17Z",
    lines: [stroke("M22 30Q13 36 13 22", 5.5), stroke("M24 36L23 55M29 36L29 55M40 36L40 55M44 36L45 55", 3), stroke("M47.5 27Q51 31 50 37", 1.5)],
    holes: circle(10.5, 19, 1.2),
  }),
  animal("cow", {
    body: mirror((x) => `M${x(-0.5)} 20Q${x(11)} 20 ${x(12)} 30Q${x(12)} 40 ${x(10)} 44L${x(-0.5)} 46ZM${x(11)} 26Q${x(22)} 22 ${x(27)} 27Q${x(21)} 33 ${x(11)} 32Z`),
    tone: mirror(
      (x) =>
        `M${x(-0.5)} 40Q${x(13)} 40 ${x(13)} 49Q${x(12)} 57 ${x(-0.5)} 57ZM${x(13)} 27.5Q${x(21)} 25 ${x(24)} 27.5Q${x(20)} 30.5 ${x(13)} 30.5ZM${x(8)} 21Q${x(14)} 20 ${x(16)} 12Q${x(17)} 20 ${x(11)} 25Z`,
    ),
    shade: "M33 21Q40 19 42 23Q42 29 36 28Q33 27 33 21ZM21 26Q10 22 5 27Q11 33 21 32Z",
    holes: mirror((x) => circle(x(7), 33, 1.9) + oval(x(5), 50, 1.6, 2.4)),
  }),
  animal("bull", {
    body: mirror((x) => `M${x(-0.5)} 20Q${x(12)} 19 ${x(14)} 26L${x(12)} 40Q${x(11)} 46 ${x(9)} 48L${x(-0.5)} 49ZM${x(12)} 29L${x(22)} 29Q${x(19)} 34 ${x(12)} 34Z`),
    tone: mirror(
      (x) => `M${x(10)} 21Q${x(22)} 24 ${x(25)} 17Q${x(25)} 12 ${x(20)} 8Q${x(28)} 12 ${x(27)} 20Q${x(24)} 28 ${x(13)} 28ZM${x(-0.5)} 43Q${x(11)} 42 ${x(11)} 49Q${x(10)} 56 ${x(-0.5)} 56Z`,
    ),
    shade: mirror((x) => `M${x(-0.5)} 30L${x(10)} 28L${x(9)} 31L${x(-0.5)} 33Z`),
    lines: [stroke("M28.5 53Q32 61 35.5 53", 1.8)],
    holes: mirror((x) => `M${x(5)} 34L${x(10)} 32.5Q${x(9)} 36 ${x(6)} 35.5Z${oval(x(4.5), 49.5, 1.8, 2.4)}`),
  }),
  animal("yak", {
    body: mirror(
      (x) =>
        `M${x(-0.5)} 18Q${x(10)} 17 ${x(14)} 22L${x(17)} 34L${x(19)} 48L${x(16)} 46L${x(17)} 56L${x(13)} 53L${x(12)} 60L${x(8)} 55L${x(6)} 61L${x(3)} 56L${x(-0.5)} 58Z`,
    ),
    tone: mirror(
      (x) => `M${x(10)} 19Q${x(20)} 22 ${x(25)} 16Q${x(27)} 12 ${x(25)} 8Q${x(30)} 13 ${x(28)} 20Q${x(25)} 26 ${x(13)} 25Z`,
    ),
    shade: mirror((x) => `M${x(-0.5)} 18Q${x(10)} 17 ${x(13)} 22L${x(10)} 30L${x(8)} 26L${x(6)} 31L${x(3)} 27L${x(-0.5)} 30ZM${x(9)} 38L${x(12)} 50L${x(10)} 50ZM${x(-0.5)} 44Q${x(7)} 44 ${x(7)} 49Q${x(6)} 53 ${x(-0.5)} 53Z`),
    holes: mirror((x) => circle(x(6), 35, 1.5)),
  }),
  animal("goat", {
    body: mirror((x) => `M${x(-0.5)} 22Q${x(8)} 22 ${x(9)} 30L${x(7)} 46Q${x(5)} 52 ${x(-0.5)} 52ZM${x(8)} 28L${x(22)} 32Q${x(16)} 35 ${x(8)} 33Z`),
    tone: mirror((x) => `M${x(-0.5)} 49L${x(4.5)} 49Q${x(3)} 56 ${x(-0.5)} 62ZM${x(10)} 29.5L${x(19)} 32Q${x(15)} 33.5 ${x(10)} 32Z${circle(x(5.5), 35, 2.4)}`),
    shade: mirror((x) => `M${x(3)} 23Q${x(5)} 12 ${x(14)} 6Q${x(9)} 13 ${x(7)} 24Z${oval(x(2.5), 47, 1.5, 1)}`),
    holes: mirror((x) => oval(x(5.5), 35, 1.8, 0.8)),
  }),
  animal("ram", {
    body: mirror((x) => `M${x(-0.5)} 20Q${x(9)} 20 ${x(10)} 30L${x(8)} 46Q${x(6)} 54 ${x(-0.5)} 54Z`),
    tone: mirror((x) => `${circle(x(19.5), 33, 9.5)}M${x(5)} 21Q${x(14)} 17 ${x(21)} 24L${x(12)} 31Z`),
    shade: oval(32, 50, 3.5, 2.5),
    lines: [stroke(mirror((x) => spiral(x, 19.5, 33)), 2)],
    holes: mirror((x) => oval(x(5.5), 34, 1.8, 1.4)),
  }),
  animal("sheep", {
    body:
      circle(32, 17, 10.5) +
      mirror((x) => circle(x(10), 21, 9.5) + circle(x(15), 31, 8.5) + circle(x(12), 41, 8.5)) +
      circle(32, 32, 15),
    tone: circle(32, 17, 9) + mirror((x) => circle(x(10), 21, 8) + circle(x(15), 31, 7) + circle(x(12), 41, 7)) + circle(32, 32, 14),
    shade: mirror((x) => `M${x(-0.5)} 24Q${x(8)} 24 ${x(8)} 34Q${x(7)} 50 ${x(-0.5)} 52ZM${x(7)} 30L${x(19)} 33Q${x(14)} 37 ${x(7)} 35Z`),
    lines: [stroke(mirror((x) => `M${x(4.5)} 34L${x(4.6)} 34`), 3.2), stroke(mirror((x) => `M${x(2.5)} 46L${x(-0.5)} 48`), 1.4)],
    holes: mirror((x) => circle(x(4.5), 34, 0.8)),
  }),
  animal("antelope", {
    body: mirror((x) => `M${x(-0.5)} 22Q${x(8)} 22 ${x(9)} 30L${x(6)} 46Q${x(4.5)} 53 ${x(-0.5)} 53ZM${x(8)} 27Q${x(16)} 18 ${x(23)} 19Q${x(18)} 28 ${x(9)} 32Z`),
    tone: mirror((x) => `M${x(10)} 27.5Q${x(16)} 21 ${x(20.5)} 21Q${x(17)} 27 ${x(10)} 30ZM${x(-0.5)} 46Q${x(5)} 46 ${x(5)} 50Q${x(4)} 53.5 ${x(-0.5)} 53.5Z`),
    shade: oval(32, 51, 2.6, 1.6) + mirror((x) => `M${x(2)} 24C${x(10)} 20 ${x(13)} 12 ${x(8)} 3C${x(9.5)} 12 ${x(7)} 18 ${x(6.5)} 24ZM${x(5)} 34L${x(7.5)} 33L${x(4)} 48L${x(2.5)} 48Z`),
    lines: [stroke(mirror((x) => `M${x(7)} 19.5L${x(9.5)} 18.5M${x(8.3)} 15L${x(10.6)} 14.2M${x(8.8)} 10.5L${x(10.4)} 10`), 0.8)],
    holes: mirror((x) => oval(x(6), 32, 1.6, 1.8)),
  }),
  animal("rhino", {
    body: "M10 45Q9 40 13 37L22 31Q30 24 38 21Q46 17 54 21Q62 27 62 40Q60 52 50 56Q40 58 30 54Q20 52 14 50Q10 49 10 45ZM37 22L38 9L45 19Z",
    tone: "M11 38Q7 24 12 11Q17 26 21 32ZM24 29L27 18L31 27Z",
    shade: "M10 46Q16 48 22 47L22 49Q15 50 10 47ZM40 42Q44 48 42 54L44 54Q47 48 42 41Z",
    holes: circle(31, 35, 1.6) + oval(13.5, 42, 1, 1.5),
  }),
  animal("hippo", {
    body: mirror(
      (x) => `M${x(-0.5)} 16Q${x(10)} 16 ${x(12)} 26L${x(12)} 32Q${x(22)} 34 ${x(23)} 44Q${x(22)} 56 ${x(-0.5)} 58Z${circle(x(8), 20, 5)}M${x(11)} 15L${x(15)} 11L${x(15)} 18Z`,
    ),
    shade: mirror((x) => `M${x(-0.5)} 52Q${x(12)} 52 ${x(19)} 47Q${x(13)} 55 ${x(-0.5)} 55Z`),
    holes: mirror((x) => circle(x(8), 20, 2) + oval(x(8), 39, 1.8, 1.2)),
  }),
  animal("elephant", {
    body:
      mirror((x) => `M${x(-0.5)} 12Q${x(12)} 12 ${x(13)} 26Q${x(12)} 36 ${x(6)} 42L${x(-0.5)} 42ZM${x(10)} 16Q${x(26)} 10 ${x(29)} 24Q${x(30)} 38 ${x(21)} 44Q${x(14)} 40 ${x(11)} 34Z`) +
      "M27 38L37 38Q36 50 36 56Q37 60 41 59L41 62Q34 64 31 58Q28 52 27 38Z",
    tone: mirror(
      (x) => `M${x(13.5)} 19Q${x(24)} 14 ${x(26.5)} 25Q${x(27)} 35 ${x(20.5)} 40Q${x(15)} 37 ${x(13.5)} 32ZM${x(5)} 40Q${x(8)} 48 ${x(11)} 50Q${x(6)} 50 ${x(3.5)} 43Z`,
    ),
    holes: mirror((x) => circle(x(7.5), 28, 1.8)),
  }),
  animal("mammoth", {
    body:
      mirror(
        (x) =>
          `M${x(-0.5)} 5Q${x(8)} 5 ${x(13)} 13Q${x(19)} 21 ${x(19)} 30L${x(21)} 40L${x(17)} 38L${x(18)} 46L${x(14)} 43L${x(12)} 50L${x(9)} 45L${x(-0.5)} 45Z`,
      ) + "M28 40L36 40L35.5 58Q34 62 30 60L29 58Z",
    tone: mirror((x) => `M${x(5)} 42Q${x(11)} 60 ${x(22)} 54Q${x(26)} 50 ${x(22)} 44Q${x(24)} 56 ${x(13)} 54Q${x(8)} 52 ${x(3)} 44Z`),
    shade: mirror((x) => `M${x(-0.5)} 6Q${x(6)} 6 ${x(9)} 13L${x(6)} 12L${x(4)} 16L${x(1.5)} 12L${x(-0.5)} 15Z`),
    holes: mirror((x) => circle(x(8), 28, 1.7)),
  }),
  animal("boar", {
    body: mirror(
      (x) => `M${x(-0.5)} 14L${x(3)} 17L${x(5)} 13L${x(7)} 18L${x(10)} 15L${x(11)} 21Q${x(16)} 26 ${x(16)} 34L${x(10)} 46Q${x(9)} 54 ${x(-0.5)} 54ZM${x(9)} 22L${x(21)} 14L${x(17)} 28Z`,
    ),
    tone: mirror((x) => `M${x(7)} 48Q${x(12)} 46 ${x(13)} 38Q${x(15)} 46 ${x(9)} 51Z`),
    shade: oval(32, 49, 7.5, 5.5) + mirror((x) => `M${x(11)} 21L${x(19)} 16L${x(16.5)} 25Z`),
    holes: mirror((x) => `M${x(5)} 34L${x(10)} 32Q${x(9)} 36 ${x(6)} 35.5Z${oval(x(3), 49, 1.4, 2)}`),
  }),
  animal("pig", {
    body: circle(32, 36, 20) + mirror((x) => `M${x(5)} 20Q${x(12)} 9 ${x(22)} 11Q${x(27)} 18 ${x(24)} 27Q${x(19)} 21 ${x(14)} 22Z`),
    tone: oval(32, 44, 9, 6.5),
    shade: mirror((x) => `M${x(13)} 21Q${x(17)} 15 ${x(22)} 11Q${x(27)} 18 ${x(24)} 27Q${x(19)} 21 ${x(13)} 21Z`),
    holes: mirror((x) => circle(x(8), 33, 1.8) + oval(x(3.5), 44, 1.6, 2.6)),
  }),
  animal("monkey", {
    body: circle(32, 32, 19) + mirror((x) => circle(x(19), 33, 7)),
    tone: mirror((x) => circle(x(19.5), 33, 4) + circle(x(5.5), 29, 7)) + oval(32, 41, 10, 8.5),
    shade: mirror((x) => `M${x(-0.5)} 44Q${x(5)} 44 ${x(6)} 43Q${x(4)} 47 ${x(-0.5)} 47Z`),
    holes: mirror((x) => circle(x(5.5), 30, 2) + circle(x(1.5), 39, 0.9)),
  }),
  animal("gorilla", {
    body: mirror((x) => `M${x(-0.5)} 6Q${x(6)} 7 ${x(10)} 13Q${x(17)} 18 ${x(18)} 30Q${x(19)} 44 ${x(14)} 52Q${x(8)} 58 ${x(-0.5)} 58Z${circle(x(18), 33, 3)}`),
    shade: mirror((x) => `M${x(-0.5)} 22Q${x(10)} 20 ${x(12)} 26Q${x(14)} 34 ${x(12)} 44Q${x(9)} 53 ${x(-0.5)} 54Z`),
    lines: [stroke(mirror((x) => `M${x(11)} 30Q${x(6)} 25 ${x(-0.5)} 28.5`), 3), stroke(mirror((x) => `M${x(7)} 48Q${x(3)} 49.5 ${x(-0.5)} 49.5`), 1.4)],
    holes: mirror((x) => circle(x(6), 33, 1.6) + oval(x(3.5), 41, 2, 1.5)),
  }),
  animal("orangutan", {
    body: mirror(
      (x) => `M${x(-0.5)} 8Q${x(12)} 8 ${x(16)} 15L${x(27)} 22L${x(29)} 40L${x(26)} 38L${x(26)} 50L${x(22)} 46L${x(20)} 56L${x(16)} 50L${x(12)} 60L${x(8)} 52L${x(-0.5)} 58Z`,
    ),
    shade: oval(32, 34, 24, 14),
    lines: [stroke(mirror((x) => `M${x(3.5)} 29L${x(3.6)} 29`), 4), stroke(oval(32, 42, 4.5, 3), 4)],
    holes: mirror((x) => circle(x(3.5), 29, 1.2) + circle(x(1.8), 40, 0.8)),
  }),
  animal("lemur", {
    body: mirror((x) => `M${x(-0.5)} 16Q${x(12)} 16 ${x(18)} 24Q${x(20)} 32 ${x(14)} 40L${x(4)} 54Q${x(2)} 56 ${x(-0.5)} 56ZM${x(12)} 20L${x(22)} 8L${x(21)} 26Z`),
    tone: mirror((x) => `M${x(-0.5)} 22Q${x(11)} 22 ${x(15)} 28Q${x(15)} 36 ${x(10)} 41L${x(4)} 50L${x(-0.5)} 51ZM${x(14)} 19L${x(20.5)} 11.5L${x(19.5)} 23Z`),
    shade: mirror((x) => `M${x(3)} 28Q${x(13)} 26 ${x(13)} 33Q${x(11)} 38 ${x(5)} 36ZM${x(-0.5)} 46L${x(4)} 49L${x(1)} 55L${x(-0.5)} 56Z`),
    lines: [stroke(mirror((x) => `M${x(8)} 32L${x(8.1)} 32`), 5.5)],
    holes: mirror((x) => circle(x(8), 32, 1.4)),
  }),
];
