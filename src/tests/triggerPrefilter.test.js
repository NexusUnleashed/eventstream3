import { describe, expect, test, vi } from "vitest";
import {
  TriggerPrefilter,
  analyzeTrigger,
  parseSimplifiedPattern,
  trimTrailingBars,
} from "../base/TriggerPrefilter";
import { buildAutomaton, markLiterals } from "../base/literalAutomaton";
import {
  NativeReflex,
  NativeReflexes,
  NativeTrigger,
  buildReflexTree,
  createNexus,
} from "./support/nexusNativeTriggers";

// Deterministic PRNG so failures reproduce.
const createRandom = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

const trigger = (fields) =>
  new NativeTrigger(createNexus(), { type: "trigger", name: fields.text, ...fields });

const matchAll = (prefilter, text, triggers) => {
  const matched = [];
  prefilter.matchTriggers(text, triggers, (item, match) => {
    matched.push([item.name, match.index, match.match]);
  });
  return matched;
};

const nativeMatchAll = (text, triggers) => {
  const matched = [];
  for (const item of triggers) {
    const match = item.do_matching(text);
    if (match != null) {
      matched.push([item.name, match.index, match.match]);
    }
  }
  return matched;
};

describe("literal automaton", () => {
  test("stamps every literal that occurs, including overlapping and nested ones", () => {
    const automaton = buildAutomaton(["he", "she", "his", "hers", "😀x"], [10, 11, 12, 13, 14]);
    const stamps = new Float64Array(15);
    markLiterals(automaton, "ushers 😀x", stamps, 7);
    expect([...stamps.keys()].filter((id) => stamps[id] === 7)).toEqual([10, 11, 13, 14]);
  });

  test("an empty automaton marks nothing", () => {
    const stamps = new Float64Array(1);
    markLiterals(buildAutomaton([]), "anything", stamps, 1);
    expect(stamps[0]).toBe(0);
  });
});

describe("analyzeTrigger follows the client's do_matching", () => {
  test.each([
    ["case-sensitive substring", { text: "You see", matching: "substring", case_sensitive: true }, "literals", [["You see", false]]],
    ["insensitive exact is lowercased", { text: "You See", matching: "exact" }, "literals", [["you see", true]]],
    ["insensitive non-ASCII uses toLowerCase", { text: "ΑΣ", matching: "begins" }, "literals", [["ας", true]]],
    ["empty text never matches", { text: "", matching: "substring" }, "never", []],
    ["null text never matches", { text: null, matching: "regexp" }, "never", []],
    ["unknown matching never matches", { text: "abc", matching: "fuzzy" }, "never", []],
    ["missing matching never matches", { text: "abc", matching: undefined }, "never", []],
    ["a pattern that fails to compile is checked for its notice", { text: "(", matching: "regexp" }, "always", []],
    ["regexp literal run", { text: "^You see (\\w+)\\.$", matching: "regexp", case_sensitive: true }, "literals", [["You see ", false]]],
    ["insensitive regexp folds ASCII", { text: "^You SEE (\\w+)", matching: "regexp" }, "literals", [["you see ", true]]],
    ["trailing bars are trimmed", { text: "slashes||", matching: "regexp", case_sensitive: true }, "literals", [["slashes", false]]],
    ["an escaped trailing bar stays", { text: "slashes\\|", matching: "regexp", case_sensitive: true }, "literals", [["slashes|", false]]],
    ["a lone bar matches every line", { text: "|", matching: "regexp" }, "always", []],
    ["optional atoms are left out", { text: "arrows? strike", matching: "regexp", case_sensitive: true }, "literals", [[" strike", false]]],
    ["alternation in a group ends a run", { text: "(?:hit|slash) you", matching: "regexp", case_sensitive: true }, "literals", [[" you", false]]],
    ["top-level alternation gives one literal per branch", { text: "kick|punch", matching: "regexp", case_sensitive: true }, "literals", [["kick", false], ["punch", false]]],
    ["insensitive non-ASCII regexp has no literal", { text: "Σ+", matching: "regexp" }, "always", []],
    ["simplified placeholder", { text: "<who> hits you", matching: "substring", case_sensitive: true }, "literals", [[" hits you", false]]],
    ["simplified exact is anchored and escaped", { text: "<who> hits you.", matching: "exact" }, "literals", [[" hits you.", true]]],
    ["simplified copies the character after a broken name", { text: "<a.b> <x> c", matching: "substring", case_sensitive: true }, "literals", [["b> ", false]]],
    ["simplified leaves ? unescaped", { text: "<x>?", matching: "substring" }, "always", []],
  ])("%s", (_name, fields, kind, literals) => {
    const analysis = analyzeTrigger(fields);
    expect(analysis.kind).toBe(kind);
    expect(analysis.literals.map(({ text, folded }) => [text, folded])).toEqual(literals);
  });

  test("parseSimplifiedPattern is the client's _parse_simplified_pattern", () => {
    const random = createRandom(0x51a9);
    const alphabet = ["<", ">", "a", "Z", "_", "1", ".", "?", "*", "|", "\\", "$", "^", " ", "(", "{", "é"];
    const native = new NativeReflex(createNexus(), { type: "trigger" });
    for (let index = 0; index < 5000; index += 1) {
      let pattern = "";
      const length = Math.floor(random() * 14);
      for (let step = 0; step < length; step += 1) {
        pattern += alphabet[Math.floor(random() * alphabet.length)];
      }
      for (const matching of ["exact", "begins", "substring", "ends"]) {
        expect(parseSimplifiedPattern(pattern, matching)).toBe(
          native._parse_simplified_pattern(pattern, matching)
        );
      }
    }
  });

  test.each([
    ["a|", "a"],
    ["a||", "a"],
    ["a\\|", "a\\|"],
    ["a\\||", "a\\|"],
    ["|", "|"],
    ["||", "|"],
    ["", ""],
  ])("trimTrailingBars(%j) is %j", (pattern, expected) => {
    expect(trimTrailingBars(pattern)).toBe(expected);
  });
});

describe("TriggerPrefilter", () => {
  test("indexes new triggers after their first line, then checks only candidates", () => {
    const triggers = [
      trigger({ text: "You see", matching: "substring", case_sensitive: true }),
      trigger({ text: "^(\\w+) slashes you", matching: "regexp" }),
      trigger({ text: "rat", matching: "substring" }),
    ];
    const spies = triggers.map((item) => vi.spyOn(item, "do_matching"));
    const prefilter = new TriggerPrefilter();

    expect(matchAll(prefilter, "A quiet breeze.", triggers)).toEqual([]);
    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([1, 1, 1]);
    expect(prefilter.stats).toMatchObject({ literals: 3, indexedLiterals: 0, rebuilds: 0 });

    expect(matchAll(prefilter, "Bob SLASHES you.", triggers)).toEqual([
      ["^(\\w+) slashes you", 0, "Bob SLASHES you"],
    ]);
    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([1, 2, 1]);
    expect(prefilter.stats).toMatchObject({ indexedLiterals: 3, rebuilds: 1, pendingChecks: 0 });
    expect(prefilter.describe(triggers[1])).toEqual({
      kind: "literals",
      literals: [{ text: " slashes you", folded: true, indexed: true }],
    });

    expect(matchAll(prefilter, "Nothing here.", triggers)).toEqual([]);
    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([1, 2, 1]);
  });

  test("replans a trigger whose text, matching, or case changes", () => {
    const item = trigger({ text: "goblin", matching: "substring", case_sensitive: true });
    const prefilter = new TriggerPrefilter();
    matchAll(prefilter, "warmup", [item]);
    matchAll(prefilter, "warmup", [item]);

    item.text = "orc";
    expect(matchAll(prefilter, "An orc arrives.", [item])).toEqual([["goblin", 3, "orc"]]);
    item.case_sensitive = false;
    expect(matchAll(prefilter, "An ORC arrives.", [item])).toEqual([["goblin", 3, "ORC"]]);
    item.matching = "begins";
    expect(matchAll(prefilter, "An ORC arrives.", [item])).toEqual([]);
    expect(matchAll(prefilter, "Orc army", [item])).toEqual([["goblin", 0, "Orc"]]);
  });

  test("a change made by onMatch applies to later triggers on the same line", () => {
    const first = trigger({ text: "alpha", matching: "substring" });
    const second = trigger({ text: "zzz", matching: "substring" });
    const prefilter = new TriggerPrefilter();
    matchAll(prefilter, "warmup", [first, second]);
    matchAll(prefilter, "warmup", [first, second]);

    const matched = [];
    prefilter.matchTriggers("alpha beta", [first, second], (item, match) => {
      matched.push(match.match);
      if (item === first) {
        second.text = "beta";
      }
    });
    expect(matched).toEqual(["alpha", "beta"]);
  });

  test("a line processed inside onMatch does not disturb the outer line", () => {
    const triggers = ["one", "two", "three"].map((text) =>
      trigger({ text, matching: "substring" })
    );
    const prefilter = new TriggerPrefilter();
    matchAll(prefilter, "warmup", triggers);
    matchAll(prefilter, "warmup", triggers);

    const outer = [];
    const inner = [];
    prefilter.matchTriggers("one three", triggers, (item) => {
      outer.push(item.text);
      if (item.text === "one") {
        prefilter.matchTriggers("two", triggers, (nested) => inner.push(nested.text));
        expect(prefilter.rebuild()).toBe(false);
      }
    });
    expect(outer).toEqual(["one", "three"]);
    expect(inner).toEqual(["two"]);
    expect(prefilter.stats.rebuilds).toBe(1);
    matchAll(prefilter, "next", triggers);
    expect(prefilter.stats.rebuilds).toBe(2);
  });

  test("always checks a trigger whose do_matching is not the client's", () => {
    const native = trigger({ text: "needle", matching: "substring" });
    const patched = trigger({ text: "needle", matching: "substring" });
    patched.do_matching = vi.fn(() => ({ index: 0, match: "patched" }));
    const prefilter = new TriggerPrefilter({
      nativeDoMatching: NativeTrigger.prototype.do_matching,
    });
    matchAll(prefilter, "warmup", [native, patched]);
    expect(matchAll(prefilter, "haystack", [native, patched])).toEqual([
      ["needle", 0, "patched"],
    ]);
    expect(patched.do_matching).toHaveBeenCalledTimes(2);
  });

  test("keeps the client's error notice for a pattern that fails to compile", () => {
    const nexus = createNexus();
    const broken = new NativeTrigger(nexus, { type: "trigger", text: "([", matching: "regexp" });
    const prefilter = new TriggerPrefilter();
    matchAll(prefilter, "one", [broken]);
    matchAll(prefilter, "two", [broken]);
    expect(nexus.notices).toHaveLength(4);
    expect(nexus.notices[0]).toBe("RegEx Error in Pattern [([]: red");
  });

  test("drops literals no trigger uses at the next rebuild", () => {
    const item = trigger({ text: "first", matching: "substring" });
    const prefilter = new TriggerPrefilter();
    matchAll(prefilter, "warmup", [item]);
    item.text = "second";
    matchAll(prefilter, "warmup", [item]);
    expect(prefilter.stats).toMatchObject({ literals: 2, indexedLiterals: 1 });
    prefilter.rebuild();
    expect(prefilter.stats).toMatchObject({ literals: 1, indexedLiterals: 1 });
    expect(prefilter.describe(item).literals).toEqual([
      { text: "second", folded: true, indexed: true },
    ]);
  });

  test.each([
    ["Kelvin sign lowercases to k", { text: "k", matching: "substring" }, "K"],
    ["dotted capital I lowercases to two code units", { text: "İ", matching: "substring" }, "xİx"],
    ["final sigma depends on context", { text: "ΑΣ", matching: "substring" }, "ΑΣΑ"],
    ["final sigma at the end", { text: "ΑΣ", matching: "ends" }, "ΑΣ"],
    ["regexp i does not fold the Kelvin sign", { text: "k+", matching: "regexp" }, "K"],
    ["long s under i", { text: "s", matching: "regexp" }, "ſ"],
  ])("agrees with the client on case folding: %s", (_name, fields, line) => {
    const item = trigger(fields);
    const prefilter = new TriggerPrefilter();
    for (let pass = 0; pass < 2; pass += 1) {
      expect(matchAll(prefilter, line, [item])).toEqual(nativeMatchAll(line, [item]));
    }
  });
});

// --- Differential against the client's matching loop ------------------------

const PIECES = [
  "You", "you", "YOU", " see", " hit", "the ", "rat", "Rat", ".", ",", "!", "?",
  "|", "\\", "*", "+", "(", ")", "[", "]", "{", "}", "^", "$", "<", ">", "<x>",
  "<who>", "<a.", "İ", "i", "K", "k", "K", "Σ", "σ", "ς", "ſ", "s", "S",
  "😀", "é", "É", " ", "  ", "1", "42", "_",
];

// [source, sample text that often satisfies it]
const REGEX_TOKENS = [
  ["You", "You"], ["you", "you"], [" see", " see"], [" hit", " hit"],
  ["the ", "the "], ["rat", "rat"], ["\\.", "."], [".", "x"], ["\\w+", "abc"],
  ["\\d+", "42"], ["\\s", " "], ["\\b", ""], ["^", ""], ["$", ""],
  ["(\\w+)", "word"], ["(?:rat|cat)", "cat"], ["[a-z]+", "xyz"], ["[^ ]", "q"],
  ["?", ""], ["*", ""], ["+", ""], ["{0,1}", ""], ["{2}", ""], ["|", ""],
  ["\\|", "|"], ["\\\\", "\\"], ["(", ""], [")", ""], ["[", ""], ["İ", "İ"],
  ["K", "K"], ["k", "k"], ["Σ", "Σ"], ["ς", "ς"], ["ſ", "ſ"],
  ["😀", "😀"], ["\\u0041", "A"], ["\\x41", "A"], ["\\u{41}", "A"],
  ["(?<n>\\w+)", "nm"], ["\\k<n>", "nm"], [" ", " "], ["e", "e"], ["s", "s"],
];

const MATCHING = ["exact", "begins", "substring", "ends", "regexp", "regexp", "regexp"];

const pick = (random, list) => list[Math.floor(random() * list.length)];

const randomCase = (random, text) => {
  const roll = random();
  if (roll < 0.15) return text.toUpperCase();
  if (roll < 0.3) return text.toLowerCase();
  if (roll < 0.4) {
    return Array.from(text, (character) =>
      random() < 0.5 ? character.toUpperCase() : character.toLowerCase()
    ).join("");
  }
  return text;
};

const makeTriggerSpec = (random, index) => {
  const matching = random() < 0.03 ? pick(random, ["fuzzy", undefined]) : pick(random, MATCHING);
  let text = "";
  let sample = "";
  const length = 1 + Math.floor(random() * 6);
  if (matching === "regexp") {
    for (let step = 0; step < length; step += 1) {
      const [source, example] = pick(random, REGEX_TOKENS);
      text += source;
      sample += example;
    }
    if (random() < 0.1) text += pick(random, ["|", "||"]);
  } else {
    for (let step = 0; step < length; step += 1) {
      const piece = pick(random, PIECES);
      text += piece;
      sample += piece === "<x>" || piece === "<who>" ? "foo" : piece;
    }
  }
  if (random() < 0.02) text = pick(random, ["", null]);
  return {
    type: "trigger",
    name: `t${index}`,
    text,
    sample,
    matching,
    case_sensitive: random() < 0.4,
    whole_words: random() < 0.15,
  };
};

const makeTreeSpecs = (random, triggerCount) => {
  const triggers = Array.from({ length: triggerCount }, (_, index) => makeTriggerSpec(random, index));
  const groups = [];
  let cursor = 0;
  const takeGroup = (name, size) => {
    const items = triggers.slice(cursor, cursor + size);
    cursor += size;
    return { type: "group", name, enabled: random() < 0.85, items };
  };
  const master = { type: "group", name: "master", enabled: true, items: [] };
  for (let group = 0; cursor < triggerCount * 0.6; group += 1) {
    const node = takeGroup(`g${group}`, 5 + Math.floor(random() * 20));
    if (random() < 0.3) node.items.push(takeGroup(`g${group}n`, 3));
    groups.push(node);
    master.items.push(node, ...triggers.slice(cursor, cursor + 2));
    cursor += 2;
  }
  const packages = [0, 1].map((packageIndex) => ({
    type: "group",
    name: `p${packageIndex}`,
    enabled: true,
    items: triggers.slice(
      cursor + Math.floor(((triggerCount - cursor) * packageIndex) / 2),
      cursor + Math.floor(((triggerCount - cursor) * (packageIndex + 1)) / 2)
    ),
  }));
  return { triggers, master, packages };
};

const makeLines = (random, specs, count) =>
  Array.from({ length: count }, () => {
    const roll = random();
    const decorate = (core) =>
      (random() < 0.4 ? pick(random, PIECES) : "") +
      core +
      (random() < 0.4 ? pick(random, PIECES) : "");
    if (roll < 0.45) {
      const spec = pick(random, specs);
      return decorate(randomCase(random, spec.sample));
    }
    if (roll < 0.6) {
      const spec = pick(random, specs);
      return decorate(randomCase(random, typeof spec.text === "string" ? spec.text : ""));
    }
    let line = "";
    const length = Math.floor(random() * 9);
    for (let step = 0; step < length; step += 1) line += pick(random, PIECES);
    return line;
  });

class CountingTrigger extends NativeTrigger {
  do_matching(line) {
    this._nexus.calls += 1;
    return super.do_matching(line);
  }
}

const buildWorld = (specs) => {
  const nexus = createNexus();
  nexus.calls = 0;
  const master = buildReflexTree(nexus, specs.master, CountingTrigger);
  const packages = specs.packages.map((spec) => buildReflexTree(nexus, spec, CountingTrigger));
  const reflexes = new NativeReflexes(nexus, master, packages);
  const nodes = [];
  reflexes.traverse((node) => { nodes.push(node); }, null, true, true);
  for (const pkg of packages) {
    if (!nodes.includes(pkg)) nodes.push(pkg);
    pkg.items.forEach(function collect(node) {
      if (!nodes.includes(node)) nodes.push(node);
      node.items?.forEach(collect);
    });
  }
  const triggers = nodes.filter((node) => node.type === "trigger");
  return { nexus, reflexes, nodes, triggers };
};

const describeMatch = (depth, item, match) =>
  [
    depth,
    item.name,
    match.index,
    match.match,
    match.prefix,
    match.suffix,
    match.backrefs ? [...match.backrefs] : null,
    match.variables ?? null,
  ];

// PREFILTER_SEEDS=<n> runs n seeds instead of three, for a longer local check.
const SEEDS = process.env.PREFILTER_SEEDS
  ? Array.from({ length: Number(process.env.PREFILTER_SEEDS) }, (_, index) => 0x1000 + index)
  : [0x1001, 0x2002, 0x3003];

describe("differential against the client's matching loop", () => {
  test.each(SEEDS)(
    "seed %i: same matches, captures, and notices on every line",
    (seed) => {
      const random = createRandom(seed);
      const specs = makeTreeSpecs(random, 260);
      const lines = makeLines(random, specs.triggers, 1500);
      const native = buildWorld(specs);
      const filtered = buildWorld(specs);
      const prefilter = new TriggerPrefilter({
        nativeDoMatching: CountingTrigger.prototype.do_matching,
      });

      // The same deterministic edit inside onMatch for both worlds; it only
      // stays the same if the matches stay the same.
      const editFor = (world, lineIndex, ordinal) => {
        if ((lineIndex + ordinal) % 17 !== 0) return;
        const target = world.triggers[(lineIndex * 31 + ordinal) % world.triggers.length];
        const source = specs.triggers[(lineIndex + ordinal * 7) % specs.triggers.length];
        target.text = source.text;
        target.matching = source.matching;
        target.case_sensitive = !target.case_sensitive;
      };

      const runNative = (line, lineIndex, depth, records) => {
        let ordinal = 0;
        native.reflexes.match_triggers(line, (item, match) => {
          records.push(describeMatch(depth, item, match));
          ordinal += 1;
          editFor(native, lineIndex, ordinal);
          if (depth === 0 && ordinal === 2 && lineIndex % 5 === 0) {
            runNative(lines[(lineIndex + 1) % lines.length], lineIndex + 1, 1, records);
          }
        });
      };

      const runFiltered = (line, lineIndex, depth, records) => {
        let ordinal = 0;
        prefilter.matchTriggers(line, filtered.reflexes.get_active_list("trigger"), (item, match) => {
          records.push(describeMatch(depth, item, match));
          ordinal += 1;
          editFor(filtered, lineIndex, ordinal);
          if (depth === 0 && ordinal === 2 && lineIndex % 5 === 0) {
            runFiltered(lines[(lineIndex + 1) % lines.length], lineIndex + 1, 1, records);
          }
        });
      };

      let matches = 0;
      for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
        // Packages and nexGui4 write `enabled` directly between lines.
        if (random() < 0.15) {
          const index = Math.floor(random() * native.nodes.length);
          native.nodes[index].enabled = !native.nodes[index].enabled;
          filtered.nodes[index].enabled = !filtered.nodes[index].enabled;
        }
        if (random() < 0.01) prefilter.rebuild();

        const line = lines[lineIndex];
        const nativeRecords = [];
        const filteredRecords = [];
        native.nexus.notices.length = 0;
        filtered.nexus.notices.length = 0;
        runNative(line, lineIndex, 0, nativeRecords);
        runFiltered(line, lineIndex, 0, filteredRecords);

        expect({ line, matches: filteredRecords, notices: filtered.nexus.notices }).toEqual({
          line,
          matches: nativeRecords,
          notices: native.nexus.notices,
        });
        matches += nativeRecords.length;
      }

      if (process.env.PREFILTER_STATS) {
        console.log(JSON.stringify({ seed, matches, nativeCalls: native.nexus.calls, filteredCalls: filtered.nexus.calls, ...prefilter.stats }));
      }
      // The comparison only means something if lines match often and the
      // prefilter actually skipped work. Extra seeds can disable most triggers
      // at random, so the floor applies to the default seeds.
      if (!process.env.PREFILTER_SEEDS) {
        expect(matches).toBeGreaterThan(1500);
        expect(filtered.nexus.calls).toBeLessThan(native.nexus.calls * 0.6);
        expect(prefilter.stats.rebuilds).toBeGreaterThan(0);
      }
    }
  );
});
