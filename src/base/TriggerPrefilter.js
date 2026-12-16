/**
 * Required-literal prefilter for the Nexus client's native trigger pass.
 *
 * For every line, Nexus `handle_triggers` calls `do_matching` on every active
 * trigger, and most calls return null because the line lacks text the trigger
 * needs. This prefilter scans the line once with Aho–Corasick automata over
 * the literals each trigger's matches must contain, then calls `do_matching`
 * only on triggers whose literal occurs. A trigger it cannot analyse is always
 * checked. Skipping a trigger is the same as `do_matching` returning null, so
 * the prefilter may add work but never skips a match.
 *
 * The analysis follows the client's own reflex `do_matching(line, text,
 * matching, whole_words, case_sensitive)`:
 *
 * - `exact`, `begins`, `substring`, `ends`: native matching finds the text with
 *   `indexOf`, so the text itself is the literal. Without `case_sensitive`,
 *   native lowercases both sides, and so does the prefilter.
 * - Simplified patterns (`<name>` placeholders) and `regexp`: the prefilter
 *   builds the same regex the client builds, including its trimming of trailing
 *   unescaped `|`, and takes the literals `analyzeRegex` proves.
 * - Empty text or an unknown `matching`: native returns at once on every line,
 *   so the trigger is never checked.
 * - A regex that fails to compile: native shows an error notice on every line,
 *   so the trigger is always checked.
 * - `whole_words` only rejects matches, so it never adds a literal.
 *
 * The caller still passes the client's active list for each line, in the
 * client's order. The prefilter never caches which triggers are enabled,
 * because packages write `enabled` directly. It caches one plan per trigger,
 * keyed by `text`, `matching`, and `case_sensitive`, and replans a trigger
 * whose fields have changed when it next reaches it.
 *
 * Not wired into the client yet: nothing in eventstream.js uses it.
 */

import { analyzeRegex } from "./regexLiterals.js";
import { EMPTY_AUTOMATON, buildAutomaton, markLiterals } from "./literalAutomaton.js";

const NEVER = 0;
const ALWAYS = 1;
const LITERALS = 2;
const KIND_NAMES = Object.freeze(["never", "always", "literals"]);
const KIND_CODES = Object.freeze({ never: NEVER, always: ALWAYS, literals: LITERALS });

const LITERAL_MATCHING = new Set(["exact", "begins", "substring", "ends"]);
const SIMPLIFIED_PLACEHOLDER = /<\w+>/;
const SIMPLIFIED_ESCAPES = new Set([
  "\\", "*", "+", ".", "(", ")", "[", "]", "{", "}", "|", "^", "$",
]);

const NEVER_ANALYSIS = Object.freeze({ kind: "never", literals: Object.freeze([]) });
const ALWAYS_ANALYSIS = Object.freeze({ kind: "always", literals: Object.freeze([]) });

// Native `is_alphanumeric` for one character.
const isAlphanumeric = (character) =>
  (character >= "a" && character <= "z") ||
  (character >= "A" && character <= "Z") ||
  (character >= "0" && character <= "9") ||
  character === "_";

/**
 * The client's `_parse_simplified_pattern`: `<name>` becomes `(\S+)` and some
 * regex syntax is escaped. Kept verbatim, including its quirks: `?` is not
 * escaped, and the character after an unterminated `<name` is copied as is.
 */
export const parseSimplifiedPattern = (pattern, matching) => {
  let source = "";
  let inName = false;
  let name = "";

  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (inName) {
      if (isAlphanumeric(character)) {
        name += character;
      } else if (character === ">") {
        inName = false;
        source += "(\\S+)";
        name = "";
      } else {
        inName = false;
        source += "<" + name + character;
        name = "";
      }
    } else if (character === "<") {
      inName = true;
      name = "";
    } else {
      if (SIMPLIFIED_ESCAPES.has(character)) {
        source += "\\";
      }
      source += character;
    }
  }

  if (matching === "exact" || matching === "begins") {
    source = "^" + source;
  }
  if (matching === "exact" || matching === "ends") {
    source += "$";
  }
  return source;
};

// The client drops trailing `|` that are not escaped before compiling.
export const trimTrailingBars = (pattern) => {
  let source = pattern;
  while (
    source.length >= 2 &&
    source[source.length - 1] === "|" &&
    source[source.length - 2] !== "\\"
  ) {
    source = source.slice(0, -1);
  }
  return source;
};

const analyzeSource = (source, caseSensitive) => {
  let regex;
  try {
    regex = new RegExp(source, caseSensitive ? "" : "i");
  } catch {
    // Native get_regexp shows a "RegEx Error" notice on every line before
    // returning null. Checking the trigger keeps that notice.
    return ALWAYS_ANALYSIS;
  }

  const { factors, caseFolded } = analyzeRegex(regex);
  if (!factors) {
    return ALWAYS_ANALYSIS;
  }
  return Object.freeze({
    kind: "literals",
    literals: Object.freeze(
      factors.map((text) => Object.freeze({ text, folded: caseFolded }))
    ),
  });
};

/**
 * What every non-null `do_matching(line)` result of a trigger requires:
 * `kind` "never" (no line matches and nothing else happens), "always" (no
 * literal is known), or "literals" (at least one listed literal occurs; a
 * folded literal occurs in `line.toLowerCase()`).
 */
export const analyzeTrigger = ({ text, matching, case_sensitive: caseSensitiveField }) => {
  if (text == null || text.length === 0) {
    return NEVER_ANALYSIS;
  }
  if (matching !== "regexp" && !LITERAL_MATCHING.has(matching)) {
    return NEVER_ANALYSIS;
  }
  if (typeof text !== "string") {
    return ALWAYS_ANALYSIS;
  }

  const caseSensitive = Boolean(caseSensitiveField);
  if (matching === "regexp") {
    return analyzeSource(trimTrailingBars(text), caseSensitive);
  }
  if (SIMPLIFIED_PLACEHOLDER.test(text)) {
    return analyzeSource(
      trimTrailingBars(parseSimplifiedPattern(text, matching)),
      caseSensitive
    );
  }

  return Object.freeze({
    kind: "literals",
    literals: Object.freeze([
      Object.freeze(
        caseSensitive
          ? { text, folded: false }
          : { text: text.toLowerCase(), folded: true }
      ),
    ]),
  });
};

const safeAnalyzeTrigger = (trigger) => {
  try {
    return analyzeTrigger(trigger);
  } catch {
    return ALWAYS_ANALYSIS;
  }
};

export class TriggerPrefilter {
  #plans = new WeakMap();
  // Literal records keyed by fold mode and text. A record's `id` indexes the
  // stamps; -1 means the automata do not contain it yet.
  #registry = new Map();
  #raw = EMPTY_AUTOMATON;
  #folded = EMPTY_AUTOMATON;
  #indexedCount = 0;
  #stampsByDepth = [];
  #generation = 0;
  #depth = 0;
  #pendingChecks = 0;
  #rebuildRequested = false;
  #rebuilds = 0;
  #nativeDoMatching;

  /**
   * @param {Object} [options]
   * @param {Function} [options.nativeDoMatching] - The client's own
   *   `do_matching`. When given, a trigger whose `do_matching` is something
   *   else is always checked, because the analysis describes only the native
   *   matcher.
   */
  constructor({ nativeDoMatching = null } = {}) {
    this.#nativeDoMatching = nativeDoMatching;
  }

  /**
   * Runs `trigger.do_matching(text)` for each trigger, in order, that can
   * match, and calls `onMatch(trigger, match)` for each non-null result. The
   * results are those of calling `do_matching` on every trigger. Returns the
   * number of matches.
   *
   * `onMatch` may change triggers or process another line through this
   * prefilter before returning.
   */
  matchTriggers(text, triggers, onMatch) {
    if (this.#depth === 0 && this.#shouldRebuild()) {
      this.#rebuildNow();
    }

    const depth = this.#depth;
    this.#depth = depth + 1;
    try {
      const stamps = this.#stampsAt(depth);
      const generation = (this.#generation += 1);
      markLiterals(this.#raw, text, stamps, generation);
      if (this.#folded.literalCount > 0) {
        markLiterals(this.#folded, text.toLowerCase(), stamps, generation);
      }

      let matches = 0;
      for (let index = 0; index < triggers.length; index += 1) {
        const trigger = triggers[index];
        if (!this.#mayMatch(trigger, stamps, generation)) {
          continue;
        }
        const match = trigger.do_matching(text);
        if (match != null) {
          matches += 1;
          onMatch(trigger, match);
        }
      }
      return matches;
    } finally {
      this.#depth = depth;
    }
  }

  /**
   * Indexes every literal registered so far and drops literals no trigger
   * uses any more. Deferred to the next line when called from `onMatch`.
   * Returns whether it rebuilt now.
   */
  rebuild() {
    if (this.#depth > 0) {
      this.#rebuildRequested = true;
      return false;
    }
    this.#rebuildNow();
    return true;
  }

  /** The current plan for a trigger, for diagnostics and tests. */
  describe(trigger) {
    const plan = this.#planFor(trigger);
    return {
      kind: KIND_NAMES[plan.kind],
      literals: plan.records.map((record) => ({
        text: record.text,
        folded: record.folded,
        indexed: record.id >= 0,
      })),
    };
  }

  get stats() {
    return {
      literals: this.#registry.size,
      indexedLiterals: this.#indexedCount,
      states: this.#raw.stateCount + this.#folded.stateCount,
      rebuilds: this.#rebuilds,
      pendingChecks: this.#pendingChecks,
    };
  }

  #mayMatch(trigger, stamps, generation) {
    if (
      this.#nativeDoMatching !== null &&
      trigger.do_matching !== this.#nativeDoMatching
    ) {
      return true;
    }

    const plan = this.#planFor(trigger);
    if (plan.kind !== LITERALS) {
      return plan.kind === ALWAYS;
    }

    const records = plan.records;
    for (let index = 0; index < records.length; index += 1) {
      const id = records[index].id;
      if (id < 0) {
        this.#pendingChecks += 1;
        return true;
      }
      if (stamps[id] === generation) {
        return true;
      }
    }
    return false;
  }

  #planFor(trigger) {
    const plan = this.#plans.get(trigger);
    if (
      plan !== undefined &&
      plan.text === trigger.text &&
      plan.matching === trigger.matching &&
      plan.caseSensitive === Boolean(trigger.case_sensitive)
    ) {
      return plan;
    }

    if (plan !== undefined) {
      for (const record of plan.records) {
        record.refs -= 1;
      }
    }

    const analysis = safeAnalyzeTrigger(trigger);
    const records = analysis.literals.map((literal) => this.#recordFor(literal));
    for (const record of records) {
      record.refs += 1;
    }

    const next = {
      text: trigger.text,
      matching: trigger.matching,
      caseSensitive: Boolean(trigger.case_sensitive),
      kind: KIND_CODES[analysis.kind],
      records,
    };
    this.#plans.set(trigger, next);
    return next;
  }

  #recordFor({ text, folded }) {
    const key = (folded ? "f" : "r") + text;
    let record = this.#registry.get(key);
    if (record === undefined) {
      record = { text, folded, id: -1, refs: 0 };
      this.#registry.set(key, record);
    }
    return record;
  }

  // Rebuilding costs about as much as checking as many triggers natively as
  // the automata have states. Waiting until the checks spent on literals not
  // yet indexed reach that size indexes a newly loaded package on the next
  // line, and keeps a trigger whose text changes on every line from forcing a
  // rebuild on every line.
  #shouldRebuild() {
    if (this.#rebuildRequested) {
      return true;
    }
    const indexedStates = this.#raw.stateCount + this.#folded.stateCount - 2;
    return this.#pendingChecks > 0 && this.#pendingChecks >= indexedStates;
  }

  #rebuildNow() {
    const raw = [];
    const rawIds = [];
    const folded = [];
    const foldedIds = [];
    let next = 0;

    for (const [key, record] of this.#registry) {
      if (record.refs <= 0) {
        record.id = -1;
        this.#registry.delete(key);
        continue;
      }
      record.id = next;
      if (record.folded) {
        folded.push(record.text);
        foldedIds.push(next);
      } else {
        raw.push(record.text);
        rawIds.push(next);
      }
      next += 1;
    }

    this.#raw = buildAutomaton(raw, rawIds);
    this.#folded = buildAutomaton(folded, foldedIds);
    this.#indexedCount = next;
    this.#stampsByDepth = [];
    this.#pendingChecks = 0;
    this.#rebuildRequested = false;
    this.#rebuilds += 1;
  }

  // One stamps array per nesting depth, so a line processed from inside
  // `onMatch` cannot overwrite the outer line's scan. Generations only grow,
  // and a Float64Array holds them exactly far past any session's line count.
  #stampsAt(depth) {
    let stamps = this.#stampsByDepth[depth];
    if (stamps === undefined) {
      stamps = new Float64Array(this.#indexedCount);
      this.#stampsByDepth[depth] = stamps;
    }
    return stamps;
  }
}

export default TriggerPrefilter;
