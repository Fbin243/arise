import { animal, circle, mirror, oval, stroke } from "./avatar-shapes";

const star = (cx: number, cy: number, outer: number, inner: number, count: number) => {
  const points = Array.from({ length: count * 2 }, (_, i) => {
    const r = i % 2 === 0 ? outer : inner;
    const a = (Math.PI * i) / count - Math.PI / 2;
    return `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
  });
  return `M${points.join("L")}Z`;
};

const dot = (x: number, y: number) => `M${x - 0.1} ${y}L${x + 0.1} ${y}`;

export const PREDATORS = [
  animal("wolf", {
    body: mirror((x) => `M${x(-0.5)} 21L${x(7)} 20L${x(15)} 4L${x(19)} 22Q${x(26)} 28 ${x(27)} 38L${x(23)} 40L${x(25)} 44L${x(18)} 47Q${x(10)} 56 ${x(-0.5)} 59Z`),
    tone: mirror((x) => `M${x(-0.5)} 36Q${x(8)} 36 ${x(12)} 44Q${x(10)} 54 ${x(-0.5)} 57ZM${x(9)} 19L${x(14.5)} 8L${x(16.5)} 21Z`),
    shade: oval(32, 46, 4, 3) + mirror((x) => `M${x(-0.5)} 22L${x(3)} 22L${x(1.5)} 30Z`),
    holes: mirror((x) => `M${x(4)} 34Q${x(8)} 30 ${x(13)} 32Q${x(9)} 36 ${x(4)} 34Z`),
  }),
  animal("fox", {
    body: mirror((x) => `M${x(-0.5)} 24L${x(9)} 22L${x(19)} 2L${x(22)} 26Q${x(29)} 34 ${x(28)} 40Q${x(16)} 44 ${x(-0.5)} 58Z`),
    tone: mirror((x) => `M${x(-0.5)} 46Q${x(8)} 40 ${x(28)} 40Q${x(16)} 44 ${x(-0.5)} 58ZM${x(11)} 20L${x(18)} 8L${x(20)} 24Z`),
    shade: oval(32, 54, 3.5, 2.5) + mirror((x) => `M${x(17.4)} 7L${x(19)} 2L${x(19.8)} 11Z`),
    holes: mirror((x) => `M${x(5)} 36Q${x(9)} 31 ${x(14)} 33Q${x(10)} 37 ${x(5)} 36Z`),
  }),
  animal("cat", {
    body: mirror((x) => `M${x(-0.5)} 20Q${x(8)} 19 ${x(11)} 21L${x(19)} 8L${x(21)} 26Q${x(25)} 34 ${x(23)} 44Q${x(18)} 56 ${x(-0.5)} 56Z`),
    tone: mirror((x) => `M${x(-0.5)} 42Q${x(9)} 40 ${x(10)} 47Q${x(8)} 53 ${x(-0.5)} 52ZM${x(13)} 21L${x(18.5)} 12L${x(19.5)} 25Z`),
    shade: mirror((x) => `M${x(-0.5)} 41L${x(3)} 41L${x(-0.5)} 44Z`),
    lines: [stroke(mirror((x) => `M${x(9)} 45L${x(30)} 42M${x(9)} 47L${x(30)} 49`), 1)],
    holes: mirror((x) => `M${x(5)} 34Q${x(9)} 29 ${x(13)} 34Q${x(9)} 38 ${x(5)} 34Z`),
  }),
  animal("lynx", {
    body: mirror((x) => `M${x(-0.5)} 21Q${x(8)} 20 ${x(10)} 21L${x(16)} 9L${x(20)} 25Q${x(23)} 31 ${x(23)} 37L${x(29)} 42L${x(23)} 44L${x(27)} 49L${x(20)} 49L${x(22)} 54Q${x(12)} 58 ${x(-0.5)} 57Z`),
    tone: mirror((x) => `M${x(-0.5)} 41Q${x(9)} 39 ${x(10)} 46Q${x(8)} 52 ${x(-0.5)} 51ZM${x(12)} 22L${x(16)} 14L${x(18)} 25ZM${x(17)} 40L${x(27)} 43L${x(22)} 44L${x(25)} 48L${x(17)} 48Z`),
    shade: mirror((x) => `M${x(-0.5)} 40L${x(3)} 40L${x(-0.5)} 43ZM${x(15)} 11L${x(16.5)} 0L${x(17.5)} 12ZM${x(14)} 36L${x(22)} 38L${x(15)} 39Z`),
    holes: mirror((x) => `M${x(5)} 33Q${x(9)} 28 ${x(13)} 33Q${x(9)} 37 ${x(5)} 33Z`),
  }),
  animal("lion", {
    body: star(32, 33, 31, 25, 16),
    tone: mirror((x) => `M${x(-0.5)} 14Q${x(12)} 14 ${x(15)} 26Q${x(16)} 38 ${x(10)} 46Q${x(5)} 53 ${x(-0.5)} 53Z`) + mirror((x) => circle(x(12), 16, 4.5)),
    shade: mirror((x) => `M${x(-0.5)} 37L${x(5)} 36L${x(-0.5)} 42Z`) + mirror((x) => circle(x(12), 16, 2)),
    lines: [stroke(mirror((x) => `M${x(-0.5)} 41L${x(-0.5)} 45Q${x(3)} 48 ${x(6)} 45`), 1.6)],
    holes: mirror((x) => `M${x(4)} 30Q${x(8)} 26 ${x(12)} 29Q${x(8)} 33 ${x(4)} 30Z`),
  }),
  animal("tiger", {
    body: mirror((x) => `M${x(-0.5)} 13Q${x(16)} 13 ${x(21)} 24Q${x(24)} 32 ${x(29)} 40L${x(23)} 41L${x(25)} 46Q${x(14)} 57 ${x(-0.5)} 57Z${circle(x(17), 14, 6)}`),
    tone: mirror((x) => `M${x(-0.5)} 37Q${x(10)} 35 ${x(12)} 44Q${x(10)} 53 ${x(-0.5)} 54Z${circle(x(17), 14, 3)}M${x(5)} 26Q${x(10)} 22 ${x(15)} 26Q${x(10)} 27 ${x(5)} 26ZM${x(14)} 40L${x(27)} 40L${x(20)} 45Z`),
    shade: mirror((x) => `M${x(-0.5)} 14L${x(3)} 14L${x(-0.5)} 25ZM${x(6)} 15L${x(9)} 14L${x(4)} 23ZM${x(21)} 25L${x(13)} 28L${x(22)} 30ZM${x(24)} 33L${x(15)} 35L${x(25.5)} 37ZM${x(-0.5)} 38L${x(4.5)} 37L${x(-0.5)} 42Z`),
    holes: mirror((x) => `M${x(5)} 32Q${x(9)} 28 ${x(13)} 31Q${x(9)} 35 ${x(5)} 32Z`),
  }),
  animal("panther", {
    body: mirror((x) => `M${x(-0.5)} 17Q${x(8)} 17 ${x(11)} 18Q${x(16)} 9 ${x(20)} 13Q${x(22)} 18 ${x(20)} 24Q${x(25)} 34 ${x(21)} 44Q${x(15)} 57 ${x(-0.5)} 58Z`),
    shade: mirror((x) => `M${x(-0.5)} 19Q${x(8)} 19 ${x(12)} 20Q${x(16)} 12 ${x(18.5)} 15Q${x(19.5)} 19 ${x(18)} 24Q${x(23)} 34 ${x(19)} 43Q${x(14)} 55 ${x(-0.5)} 56Z`),
    lines: [stroke(mirror((x) => `M${x(5)} 34L${x(13)} 31`), 3.2), stroke(mirror((x) => `M${x(-0.5)} 44L${x(3)} 43M${x(-0.5)} 46L${x(-0.5)} 49Q${x(3)} 51 ${x(5)} 49`), 1.4)],
    holes: "",
  }),
  animal("bear", {
    body: circle(32, 35, 22) + mirror((x) => circle(x(16), 15, 7.5)),
    tone: oval(32, 45, 10, 8) + mirror((x) => circle(x(16), 15, 4)),
    shade: oval(32, 40.5, 4.5, 3),
    lines: [stroke(mirror((x) => `M${x(-0.5)} 42L${x(-0.5)} 47Q${x(3)} 50 ${x(6)} 47`), 1.6)],
    holes: mirror((x) => circle(x(9), 31, 2.3)),
  }),
  animal("panda", {
    body: oval(32, 36, 23, 20),
    tone: oval(32, 46, 9, 7),
    shade: mirror((x) => `${circle(x(17), 15, 7)}M${x(4)} 36Q${x(4)} 28 ${x(10)} 27Q${x(16)} 27 ${x(15)} 34Q${x(13)} 41 ${x(7)} 41Q${x(4)} 40 ${x(4)} 36Z`) + oval(32, 42, 3.5, 2.5),
    lines: [stroke(mirror((x) => dot(x(10), 32)), 2.6), stroke(mirror((x) => `M${x(-0.5)} 44L${x(-0.5)} 48Q${x(3)} 50 ${x(5)} 48`), 1.3)],
    holes: "",
  }),
  animal("koala", {
    body: mirror((x) => circle(x(19), 22, 11)) + oval(32, 37, 18, 18),
    tone: mirror((x) => circle(x(20), 22, 6.5)) + oval(32, 50, 7, 4),
    shade: oval(32, 41, 5.5, 8),
    holes: mirror((x) => circle(x(10), 33, 2.2)),
  }),
  animal("mouse", {
    body: mirror((x) => `M${x(-0.5)} 22Q${x(14)} 22 ${x(16)} 34Q${x(13)} 46 ${x(-0.5)} 54Z${circle(x(15), 18, 11)}`),
    tone: mirror((x) => circle(x(15), 18, 7.5)),
    shade: circle(32, 52, 2.6),
    lines: [stroke(mirror((x) => `M${x(3)} 49L${x(18)} 45M${x(3)} 51L${x(18)} 53`), 1)],
    holes: mirror((x) => circle(x(7), 36, 2.3)),
  }),
  animal("rat", {
    body: `M7 38Q12 30 22 27Q38 22 48 30Q54 38 49 45L18 45Q11 43 7 38Z${circle(25, 26, 4.5)}`,
    tone: `${circle(25, 26, 2.5)}M14 41Q24 43 34 42Q40 45 44 45L18 45Q14 44 14 41Z`,
    shade: circle(7.5, 38, 1.6),
    lines: [stroke("M47 42Q58 46 56 54Q52 60 38 57", 2), stroke("M22 44L21 49M38 44L38 49M9 37L4 34M9 39L4 41", 1.2)],
    holes: circle(17, 33, 1.7),
  }),
  animal("rabbit", {
    body: mirror((x) => `M${x(3)} 28Q${x(1)} 5 ${x(7)} 3Q${x(13)} 4 ${x(12)} 28Z`) + oval(32, 41, 17, 15),
    tone: mirror((x) => `M${x(5)} 24Q${x(4)} 9 ${x(7)} 7Q${x(10)} 8 ${x(9.5)} 24Z${circle(x(4), 47, 5)}`),
    shade: mirror((x) => `M${x(-0.5)} 42L${x(3)} 42L${x(-0.5)} 45Z`),
    lines: [stroke(mirror((x) => `M${x(-0.5)} 45L${x(-0.5)} 48Q${x(2)} 50 ${x(4)} 49`), 1.2)],
    holes: mirror((x) => circle(x(8), 38, 2.5)),
  }),
  animal("hare", {
    body: mirror((x) => `M${x(2)} 30Q${x(4)} 10 ${x(14)} 3Q${x(17)} 10 ${x(9)} 30Z`) + oval(32, 43, 12, 14),
    tone: mirror((x) => `M${x(4.5)} 26Q${x(7)} 14 ${x(12)} 9Q${x(13)} 15 ${x(8)} 26ZM${x(-0.5)} 46Q${x(6)} 46 ${x(7)} 51Q${x(5)} 55 ${x(-0.5)} 55Z`),
    shade: mirror((x) => `M${x(11.6)} 6.4Q${x(13)} 4 ${x(14)} 3Q${x(16.4)} 6 ${x(15.6)} 10Z`) + mirror((x) => `M${x(-0.5)} 47L${x(2.5)} 47L${x(-0.5)} 50Z`),
    holes: mirror((x) => circle(x(8), 38, 2.6)),
  }),
  animal("bat", {
    body: mirror((x) => `M${x(-0.5)} 26L${x(6)} 26Q${x(16)} 16 ${x(29)} 20L${x(28)} 36Q${x(24)} 31 ${x(20)} 37Q${x(16)} 32 ${x(12)} 39Q${x(8)} 35 ${x(5)} 42L${x(-0.5)} 44ZM${x(-0.5)} 20L${x(3)} 20L${x(7)} 10L${x(7)} 25Q${x(6)} 30 ${x(-0.5)} 31Z`) + oval(32, 35, 5, 9),
    shade: mirror((x) => `M${x(7)} 27L${x(20)} 21L${x(19.5)} 36ZM${x(8)} 28L${x(12)} 38L${x(14)} 30Z`),
    holes: mirror((x) => circle(x(3), 24, 1.4)),
  }),
  animal("dog", {
    body: mirror((x) => `M${x(-0.5)} 14Q${x(14)} 14 ${x(15)} 30Q${x(15)} 44 ${x(10)} 50Q${x(5)} 56 ${x(-0.5)} 56Z`),
    tone: mirror((x) => `M${x(-0.5)} 38Q${x(9)} 37 ${x(10)} 46Q${x(9)} 54 ${x(-0.5)} 55ZM${x(-0.5)} 15L${x(2.5)} 15L${x(3)} 38L${x(-0.5)} 38Z`),
    shade: mirror((x) => `M${x(10)} 16Q${x(21)} 12 ${x(25)} 26Q${x(27)} 40 ${x(21)} 43Q${x(15)} 42 ${x(14)} 30Z`) + oval(32, 43, 4.5, 3),
    lines: [stroke(mirror((x) => `M${x(-0.5)} 45L${x(-0.5)} 49Q${x(3)} 51 ${x(5)} 49`), 1.3)],
    holes: mirror((x) => circle(x(8), 31, 2.6)),
  }),
  animal("hyena", {
    body: mirror((x) => `M${x(-0.5)} 15Q${x(14)} 14 ${x(19)} 24Q${x(21)} 34 ${x(13)} 42Q${x(9)} 48 ${x(8)} 54Q${x(5)} 59 ${x(-0.5)} 59Z${oval(x(15), 13, 6.5, 8)}`),
    tone: mirror((x) => oval(x(15), 14, 3.5, 5)),
    shade: mirror((x) => `M${x(-0.5)} 45Q${x(6)} 45 ${x(8)} 52Q${x(6)} 59 ${x(-0.5)} 59Z${circle(x(15), 29, 2)}${circle(x(16), 36, 1.8)}${circle(x(10), 23, 1.7)}M${x(-0.5)} 15L${x(2)} 15L${x(1)} 24L${x(-0.5)} 25Z`),
    holes: mirror((x) => circle(x(7.5), 33, 2.3)),
  }),
  animal("jackal", {
    body: mirror((x) => `M${x(-0.5)} 22L${x(5)} 21L${x(17)} 3L${x(17)} 25Q${x(15)} 34 ${x(8)} 43L${x(4)} 58L${x(-0.5)} 58Z`),
    tone: mirror((x) => `M${x(7)} 21L${x(15.5)} 8L${x(15.5)} 25ZM${x(-0.5)} 44L${x(7)} 43L${x(3.5)} 57L${x(-0.5)} 57Z`),
    shade: oval(32, 56, 3, 2.2),
    holes: mirror((x) => `M${x(3)} 33Q${x(6)} 29 ${x(11)} 30Q${x(7)} 34 ${x(3)} 33Z`),
  }),
  animal("raccoon", {
    body: mirror((x) => `M${x(-0.5)} 16Q${x(10)} 16 ${x(13)} 18L${x(17)} 9Q${x(21)} 9 ${x(21)} 22Q${x(28)} 30 ${x(28)} 39Q${x(18)} 46 ${x(-0.5)} 56Z`),
    tone: mirror((x) => `M${x(-0.5)} 28Q${x(10)} 21 ${x(22)} 29L${x(-0.5)} 32ZM${x(-0.5)} 38Q${x(8)} 37 ${x(26)} 38Q${x(14)} 48 ${x(-0.5)} 54ZM${x(15)} 18L${x(17.5)} 12Q${x(19)} 13 ${x(19)} 21Z`),
    shade: mirror((x) => `M${x(-0.5)} 31L${x(3)} 30Q${x(13)} 26 ${x(25)} 36Q${x(16)} 43 ${x(6)} 39Q${x(2)} 37 ${x(-0.5)} 38ZM${x(-0.5)} 16L${x(2)} 16L${x(1.5)} 30L${x(-0.5)} 31Z`) + oval(32, 44, 3.5, 2.5),
    lines: [stroke(mirror((x) => dot(x(10), 33)), 2.6)],
    holes: "",
  }),
  animal("badger", {
    body: mirror((x) => `M${x(-0.5)} 10Q${x(14)} 10 ${x(20)} 22Q${x(22)} 32 ${x(16)} 42Q${x(8)} 54 ${x(-0.5)} 58Z${circle(x(18), 18, 4.5)}`),
    tone: mirror((x) => `M${x(-0.5)} 10Q${x(14)} 10 ${x(20)} 22Q${x(22)} 32 ${x(16)} 42Q${x(8)} 54 ${x(-0.5)} 58Z${circle(x(18), 18, 2.5)}`),
    shade: mirror((x) => `M${x(3.5)} 11Q${x(9)} 10 ${x(13)} 13Q${x(13)} 34 ${x(5)} 52L${x(3)} 52Q${x(5)} 30 ${x(3.5)} 11Z`) + oval(32, 55, 3.5, 2.5),
    lines: [stroke(mirror((x) => dot(x(8.5), 33)), 2.6)],
    holes: "",
  }),
  animal("otter", {
    body: `M14 64Q16 46 32 46Q48 46 50 64Z${oval(32, 34, 20, 17)}${mirror((x) => circle(x(18), 24, 4))}`,
    tone: mirror((x) => `M${x(-0.5)} 36Q${x(14)} 35 ${x(19)} 41Q${x(13)} 52 ${x(-0.5)} 52Z${circle(x(5), 43, 5.5)}`),
    shade: mirror((x) => `M${x(-0.5)} 36L${x(5)} 35.5Q${x(4)} 39 ${x(-0.5)} 41Z`),
    lines: [stroke(mirror((x) => `M${x(8)} 42L${x(22)} 39M${x(8)} 44L${x(22)} 46`), 1), stroke(mirror((x) => `M${x(-0.5)} 41L${x(-0.5)} 44`), 1.4)],
    holes: mirror((x) => circle(x(9), 29, 2.4)),
  }),
  animal("skunk", {
    body: "M38 46Q28 30 34 16Q42 4 54 8Q62 14 60 28Q58 42 48 48ZM6 46Q8 36 16 34Q28 30 40 34L46 46L42 52L38 47L24 48L22 53L17 53L16 48Q9 49 6 46Z" + circle(17, 33, 3.5),
    tone: "M14 37Q28 30 39 35Q34 22 40 14Q46 8 53 10Q44 14 43 24Q43 32 46 41Q30 35 16 40Z",
    shade: circle(6.5, 46, 1.8),
    holes: circle(13, 40, 1.7),
  }),
  animal("weasel", {
    body: `M29 9Q40 7 47 15L45 19Q38 21 37 26Q36 36 39 45Q41 53 39 60L23 60Q20 48 24 35Q26 22 26 16Q26 10 29 9Z${circle(29, 10, 3.5)}`,
    tone: "M45 19Q38 21 37 26Q36 36 39 45Q41 53 39 60L34 60Q33 42 32 30Q33 21 45 19Z",
    shade: circle(47, 16, 1.5),
    lines: [stroke("M23 57Q11 59 9 48", 3.2), stroke("M37 33L42 36", 2)],
    holes: circle(37, 13, 1.7),
  }),
  animal("wolverine", {
    body: `M3 45Q5 38 11 36Q16 29 26 28Q42 20 52 27Q60 32 61 42Q63 52 58 56Q55 50 54 46L55 56L46 56L43 49L27 49L26 56L16 56L15 48Q8 50 3 45Z${circle(15, 32, 3.8)}`,
    tone: "M18 38Q34 29 53 35L53 41Q35 35 20 44Z",
    shade: `${circle(3.8, 45, 2)}M10 36Q16 37 17 44Q10 49 5 46Q6 39 10 36ZM14 54L27 54L26 57L14 57ZM44 54L56 54L56 57L44 57Z`,
    lines: [stroke(dot(12, 40), 2.6)],
    holes: "",
  }),
  animal("squirrel", {
    body: `M40 58Q61 50 58 30Q57 10 44 8Q34 8 36 16Q46 15 48 26Q50 40 36 50Z${oval(26, 44, 11, 14)}${circle(22, 26, 9)}M17 20L21 9L26 19ZM13 28L10 32L16 33Z`,
    tone: "M19 34Q24 44 22 56Q30 58 32 50Q30 40 22 34Z",
    shade: circle(11, 31, 1.4) + "M38 18Q46 18 47 28Q48 38 42 46Q52 34 50 24Q48 14 40 13Z",
    lines: [stroke("M20 42L14 40", 2.2)],
    holes: circle(19, 24, 1.8),
  }),
];
