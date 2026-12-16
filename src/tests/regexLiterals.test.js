import { analyzeRegex } from "../base/regexLiterals";

// Deterministic PRNG so failures reproduce.
function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PATTERN_ATOMS = [
  "a", "b", "c", "A", "B", " ", "s", "k", "ab", "ba",
  "\\.", "\\-", "\\'", "\\/", "\\ ", "\\x61", "\\u0062", "\\u{63}", "\\u{2}",
  "\\n", "\\t", "\\d", "\\w", "\\s", "\\W", "\\b", "\\B", ".",
  "[ab]", "[^a]", "[a-c]", "[\\]a]", "[|]", "(a|b)", "(?:ab|ba)", "(?:a)",
  "(?=a)", "(?!b)", "(?<=a)", "(?<n>b)", "(a)\\1", "\\k<n>", "\\cJ",
  "^", "$", "\\0", "ſ", "K", "é", "😀", "\\uD83D\\uDE00", "{", "}", "]",
];
const QUANTIFIERS = [
  "", "", "", "", "", "?", "*", "+", "{0,1}", "{2}", "{1,2}", "{0}", "??",
  "+?", "{1,}",
];
const FLAG_SETS = ["", "", "", "i", "u", "m", "iu", "s", "v", "im"];
const TEXT_PIECES = [
  "a", "b", "c", "A", "B", " ", ".", "-", "'", "/", "s", "k", "S", "K",
  "ſ", "K", "é", "É", "\n", "\t", "😀", "1", "_", "uu", "ab", "ba", "\0",
];

const pick = (random, list) => list[Math.floor(random() * list.length)];

function randomPattern(random) {
  let source = random() < 0.4 ? "^" : "";
  const atomCount = 1 + Math.floor(random() * 6);
  for (let index = 0; index < atomCount; index += 1) {
    if (index > 0 && random() < 0.08) {
      source += "|";
    }
    source += pick(random, PATTERN_ATOMS) + pick(random, QUANTIFIERS);
  }
  if (random() < 0.3) {
    source += "$";
  }
  return source;
}

function randomText(random) {
  let text = "";
  const length = Math.floor(random() * 9);
  for (let index = 0; index < length; index += 1) {
    text += pick(random, TEXT_PIECES);
  }
  return text;
}

function violations(regex, analysis, text) {
  regex.lastIndex = 0;
  const matched = regex.test(text);
  const found = [];

  if (analysis.exactText !== false && matched !== (text === analysis.exactText)) {
    found.push("exactText");
  }
  if (matched && analysis.prefix !== false && !text.startsWith(analysis.prefix)) {
    found.push("prefix");
  }
  if (matched && analysis.factors) {
    const subject = analysis.caseFolded ? text.toLowerCase() : text;
    if (!analysis.factors.some((factor) => subject.includes(factor))) {
      found.push("factors");
    }
  }

  return { matched, found };
}

describe("regex literal analysis", () => {
  test.each([
    [/^The arrows? miss/, { prefix: "The arrow", factors: ["The arrow"] }],
    [/^ab{0,1}cdef/, { prefix: "a", factors: ["cdef"] }],
    [/^a*bcdef/, { prefix: false, factors: ["bcdef"] }],
    [/^abc+d/, { prefix: "abc", factors: ["abc"] }],
    [/^a{3}bc$/, { exactText: "aaabc", prefix: "aaabc" }],
    [/^This is a test\.$/, { exactText: "This is a test." }],
    [/^\u{41}BCDEF/, { prefix: false, factors: ["BCDEF"] }],
    [/^\u{41}BCDEF/u, { prefix: "ABCDEF" }],
    [/^😀?tail/u, { prefix: false, factors: ["tail"] }],
    [
      /^You are no longer blind\.$|^Your vision clears\.$/,
      {
        exactText: false,
        prefix: false,
        factors: ["You are no longer blind.", "Your vision clears."],
      },
    ],
    [
      /^CURING PREDICTIONS?\s*:\s*(?<entries>.*)$/,
      { prefix: "CURING PREDICTION" },
    ],
    [/^(\w+) slashes you\.$/, { prefix: false, factors: [" slashes you."] }],
    [/(a|b)cdefgh/, { factors: ["cdefgh"] }],
    [/[|]abc|def/, { factors: ["abc", "def"] }],
    [/(?<name>q)\k<name>longliteral/, { factors: ["longliteral"] }],
    [/\p{Lu}{2}Greek text/u, { factors: ["Greek text"] }],
    [/(?:ab){1000,10000}tail/, { factors: ["tail"] }],
    [/\cJabcdef/, { factors: ["abcdef"] }],
    [/^hello$/m, { exactText: false, prefix: false, factors: ["hello"] }],
    [/^Hello$/i, { exactText: false, prefix: false, factors: ["hello"] }],
    [/s/iu, { factors: null }],
    [/a|/, { factors: null }],
    [/\d+/, { factors: null }],
  ])("%s", (regex, expected) => {
    const analysis = analyzeRegex(regex);

    for (const [key, value] of Object.entries(expected)) {
      expect(analysis[key]).toEqual(value);
    }
  });

  test("never claims literal text that a match lacks", () => {
    const random = createRandom(0x5eed);
    let patterns = 0;
    let withFactors = 0;
    let matches = 0;
    const failures = [];

    while (patterns < 4000) {
      const source = randomPattern(random);
      const flags = pick(random, FLAG_SETS);
      let regex;
      try {
        regex = new RegExp(source, flags);
      } catch {
        continue;
      }

      patterns += 1;
      const analysis = analyzeRegex(regex);
      if (analysis.factors) {
        withFactors += 1;
      }

      for (let sample = 0; sample < 150; sample += 1) {
        const text = randomText(random);
        const result = violations(regex, analysis, text);
        matches += result.matched ? 1 : 0;
        if (result.found.length > 0 && failures.length < 10) {
          failures.push({ regex: String(regex), text, kinds: result.found });
        }
      }
    }

    expect(failures).toEqual([]);
    // Guard against a vacuous pass.
    expect(matches).toBeGreaterThan(20000);
    expect(withFactors).toBeGreaterThan(patterns * 0.4);
  });
});
