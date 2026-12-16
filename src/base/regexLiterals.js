/**
 * Literal analysis for JavaScript regular expressions.
 *
 * A trigger engine can skip `RegExp.exec` for a line that lacks text every
 * match must contain. This module finds that text. Its one rule: a filter
 * built from the analysis may add work, but it must never skip a match. When
 * the analysis cannot prove a literal, it reports none.
 *
 * The parser reads the top level of a pattern as a list of atoms: literal code
 * points, opaque atoms (groups, classes, dots, and escapes such as `\d`), and
 * zero-width assertions (`^`, `$`, `\b`, `\B`), each with its quantifier
 * bounds. Groups stay opaque, so alternation inside a group only ends a
 * literal run. Alternation at the top level splits the pattern into branches.
 *
 * - `exactText`: the only string the pattern matches, for `^literal$`.
 * - `prefix`: text every match starts with at offset 0.
 * - `factors`: one literal per branch; every match contains at least one.
 *   For `i` patterns they are lowercase and apply to `text.toLowerCase()`.
 */

const LITERAL = 1;
const OPAQUE = 2;
const ASSERTION = 3;
const BRANCH = 4;

// Caps fixed repetition counts such as `a{1000}` when building literals.
const MAX_REPEAT = 64;

const SIMPLE_ESCAPES = Object.freeze({
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
});
const QUANTIFIER_BRACES = /\{(\d+)(?:(,)(\d*))?\}/y;
const HEX_DIGITS = /^[0-9A-Fa-f]+$/;
const WORD_CHARACTER = /[A-Za-z0-9_]/;
const CONTROL_LETTER = /[A-Za-z]/;
const OPAQUE_SYNTAX = ".)]{}*+?";

const NO_ANALYSIS = Object.freeze({
  exactText: false,
  prefix: false,
  factors: null,
  caseFolded: false,
});

const isDigit = (character) =>
  character !== undefined && character >= "0" && character <= "9";
const isHex = (text) => text.length > 0 && HEX_DIGITS.test(text);
const isAscii = (text) => {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) > 0x7f) {
      return false;
    }
  }
  return true;
};
const isHighSurrogate = (unit) => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit) => unit >= 0xdc00 && unit <= 0xdfff;
const token = (kind, value, next) => ({ kind, value, next });

// Unicode mode reads the pattern as code points. Otherwise it reads UTF-16
// code units, so a quantifier after an astral character applies only to the
// low surrogate.
const readSourceCharacter = (source, index, unicodeMode) =>
  unicodeMode ? String.fromCodePoint(source.codePointAt(index)) : source[index];

const readFourDigitEscape = (source, index) => {
  if (source[index] !== "\\" || source[index + 1] !== "u") {
    return -1;
  }

  const digits = source.slice(index + 2, index + 6);
  return digits.length === 4 && isHex(digits)
    ? Number.parseInt(digits, 16)
    : -1;
};

const readEscape = (source, index, unicodeMode) => {
  const character = source[index + 1];

  if (character === undefined) {
    return token(OPAQUE, "", index + 1);
  }

  if (Object.prototype.hasOwnProperty.call(SIMPLE_ESCAPES, character)) {
    return token(LITERAL, SIMPLE_ESCAPES[character], index + 2);
  }

  if (isDigit(character)) {
    if (character === "0" && !isDigit(source[index + 2])) {
      return token(LITERAL, "\0", index + 2);
    }

    // A backreference or a legacy octal escape.
    let next = index + 2;
    while (isDigit(source[next])) {
      next += 1;
    }
    return token(OPAQUE, "", next);
  }

  if (character === "b" || character === "B") {
    return token(ASSERTION, `\\${character}`, index + 2);
  }

  if (character === "x") {
    const digits = source.slice(index + 2, index + 4);
    return digits.length === 2 && isHex(digits)
      ? token(
          LITERAL,
          String.fromCharCode(Number.parseInt(digits, 16)),
          index + 4,
        )
      : token(OPAQUE, "", index + 2);
  }

  if (character === "u") {
    if (source[index + 2] === "{") {
      const end = source.indexOf("}", index + 3);
      const digits = end === -1 ? "" : source.slice(index + 3, end);

      if (unicodeMode && isHex(digits)) {
        const codePoint = Number.parseInt(digits, 16);
        if (codePoint <= 0x10ffff) {
          return token(LITERAL, String.fromCodePoint(codePoint), end + 1);
        }
      }

      // Outside Unicode mode `\u` is a literal "u", and `{n}` may quantify it.
      return token(OPAQUE, "", index + 2);
    }

    const unit = readFourDigitEscape(source, index);
    if (unit === -1) {
      return token(OPAQUE, "", index + 2);
    }

    // In Unicode mode an escaped surrogate pair is one atom, so a quantifier
    // after it applies to the whole code point.
    if (unicodeMode && isHighSurrogate(unit)) {
      const low = readFourDigitEscape(source, index + 6);
      if (isLowSurrogate(low)) {
        return token(LITERAL, String.fromCharCode(unit, low), index + 12);
      }
    }

    return token(LITERAL, String.fromCharCode(unit), index + 6);
  }

  if (character === "c") {
    return token(
      OPAQUE,
      "",
      CONTROL_LETTER.test(source[index + 2] ?? "") ? index + 3 : index + 2,
    );
  }

  if (
    (character === "k" && source[index + 2] === "<") ||
    ((character === "p" || character === "P") && source[index + 2] === "{")
  ) {
    const end = source.indexOf(character === "k" ? ">" : "}", index + 3);
    return token(OPAQUE, "", end === -1 ? index + 2 : end + 1);
  }

  if (WORD_CHARACTER.test(character)) {
    // Character class escapes such as \d, and identity escapes whose meaning
    // depends on the Unicode mode.
    return token(OPAQUE, "", index + 2);
  }

  // Escaped punctuation, spaces, and other non-word characters stand for
  // themselves.
  const value = readSourceCharacter(source, index + 1, unicodeMode);
  return token(LITERAL, value, index + 1 + value.length);
};

const skipClass = (source, index, setsMode) => {
  let depth = 0;

  for (let cursor = index; cursor < source.length; cursor += 1) {
    const character = source[cursor];

    if (character === "\\") {
      cursor += 1;
    } else if (character === "[") {
      // Only the `v` flag nests classes. Otherwise "[" inside is literal.
      if (depth === 0 || setsMode) {
        depth += 1;
      }
    } else if (character === "]") {
      depth -= 1;
      if (depth === 0) {
        return cursor + 1;
      }
    }
  }

  return source.length;
};

const skipGroup = (source, index, setsMode) => {
  let depth = 0;

  for (let cursor = index; cursor < source.length; ) {
    const character = source[cursor];

    if (character === "\\") {
      cursor += 2;
      continue;
    }

    if (character === "[") {
      cursor = skipClass(source, cursor, setsMode);
      continue;
    }

    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
      if (depth === 0) {
        return cursor + 1;
      }
    }

    cursor += 1;
  }

  return source.length;
};

const readQuantifier = (source, index) => {
  const character = source[index];
  let min;
  let max;
  let next;

  if (character === "?") {
    min = 0;
    max = 1;
    next = index + 1;
  } else if (character === "*") {
    min = 0;
    max = Infinity;
    next = index + 1;
  } else if (character === "+") {
    min = 1;
    max = Infinity;
    next = index + 1;
  } else if (character === "{") {
    QUANTIFIER_BRACES.lastIndex = index;
    const match = QUANTIFIER_BRACES.exec(source);
    if (!match) {
      return null;
    }

    min = Number(match[1]);
    if (match[2] === undefined) {
      max = min;
    } else {
      max = match[3] === "" ? Infinity : Number(match[3]);
    }
    next = QUANTIFIER_BRACES.lastIndex;
  } else {
    return null;
  }

  // Lazy quantifiers keep the same bounds.
  if (source[next] === "?") {
    next += 1;
  }

  return { min, max, next };
};

const parseAtoms = (source, flags) => {
  const unicodeMode = flags.includes("u") || flags.includes("v");
  const setsMode = flags.includes("v");
  const atoms = [];

  for (let index = 0; index < source.length; ) {
    const character = source[index];

    if (character === "|") {
      atoms.push({ kind: BRANCH, value: "", min: 1, max: 1 });
      index += 1;
      continue;
    }

    let parsed;
    if (character === "\\") {
      parsed = readEscape(source, index, unicodeMode);
    } else if (character === "[") {
      parsed = token(OPAQUE, "", skipClass(source, index, setsMode));
    } else if (character === "(") {
      parsed = token(OPAQUE, "", skipGroup(source, index, setsMode));
    } else if (character === "^" || character === "$") {
      parsed = token(ASSERTION, character, index + 1);
    } else if (OPAQUE_SYNTAX.includes(character)) {
      // A dot, or a brace or bracket that is literal only outside Unicode
      // mode. Treating them as opaque only gives up an optimization.
      parsed = token(OPAQUE, "", index + 1);
    } else {
      const value = readSourceCharacter(source, index, unicodeMode);
      parsed = token(LITERAL, value, index + value.length);
    }

    const quantifier =
      parsed.kind === ASSERTION ? null : readQuantifier(source, parsed.next);

    atoms.push({
      kind: parsed.kind,
      value: parsed.value,
      min: quantifier ? quantifier.min : 1,
      max: quantifier ? quantifier.max : 1,
    });
    index = quantifier ? quantifier.next : parsed.next;
  }

  return atoms;
};

const splitBranches = (atoms) => {
  const branches = [[]];

  for (let index = 0; index < atoms.length; index += 1) {
    if (atoms[index].kind === BRANCH) {
      branches.push([]);
    } else {
      branches[branches.length - 1].push(atoms[index]);
    }
  }

  return branches;
};

const isUsableLiteral = (atom, asciiOnly) =>
  atom.kind === LITERAL &&
  atom.min > 0 &&
  (!asciiOnly || isAscii(atom.value));

// Appends an atom's required copies to `text`. Returns true when the atom's
// count can vary, which ends the run: the text after it is not adjacent.
const appendRequiredCopies = (atom, text) => {
  const copies = Math.min(atom.min, MAX_REPEAT);
  return {
    text: text + atom.value.repeat(copies),
    ends: atom.min !== atom.max || atom.min > MAX_REPEAT,
  };
};

const longestLiteralRun = (branch, asciiOnly) => {
  let best = "";
  let current = "";

  const endRun = (restartWith) => {
    if (current.length > best.length) {
      best = current;
    }
    current = restartWith;
  };

  for (let index = 0; index < branch.length; index += 1) {
    const atom = branch[index];

    if (!isUsableLiteral(atom, asciiOnly)) {
      endRun("");
      continue;
    }

    const appended = appendRequiredCopies(atom, current);
    current = appended.text;

    // After a variable count, at least one copy still precedes the next atom.
    if (appended.ends) {
      endRun(atom.value);
    }
  }

  endRun("");
  return best;
};

const leadingLiteral = (branch) => {
  if (branch.length === 0 || branch[0].kind !== ASSERTION || branch[0].value !== "^") {
    return "";
  }

  let prefix = "";
  for (let index = 1; index < branch.length; index += 1) {
    const atom = branch[index];
    if (!isUsableLiteral(atom, false)) {
      break;
    }

    const appended = appendRequiredCopies(atom, prefix);
    prefix = appended.text;
    if (appended.ends) {
      break;
    }
  }

  return prefix;
};

const exactLiteral = (branch) => {
  const last = branch.length - 1;
  if (
    last < 1 ||
    branch[0].kind !== ASSERTION ||
    branch[0].value !== "^" ||
    branch[last].kind !== ASSERTION ||
    branch[last].value !== "$"
  ) {
    return false;
  }

  let text = "";
  for (let index = 1; index < last; index += 1) {
    const atom = branch[index];
    if (atom.kind !== LITERAL || atom.min !== atom.max || atom.min > MAX_REPEAT) {
      return false;
    }
    text += atom.value.repeat(atom.min);
  }

  return text;
};

/**
 * Analyze a RegExp for literal text that every match must contain.
 * @param {RegExp} regex
 * @returns {{exactText: string|false, prefix: string|false, factors: string[]|null, caseFolded: boolean}}
 */
export const analyzeRegex = (regex) => {
  if (!(regex instanceof RegExp)) {
    return NO_ANALYSIS;
  }

  const { source, flags } = regex;
  const unicodeMode = regex.unicode || flags.includes("v");
  const caseFolded = regex.ignoreCase;
  const branches = splitBranches(parseAtoms(source, flags));
  const single =
    branches.length === 1 && !caseFolded && !regex.multiline
      ? branches[0]
      : null;

  // Under `i` without Unicode mode, an ASCII pattern character matches only
  // ASCII text, so ASCII factors survive lowercasing the line. Unicode case
  // folding maps some non-ASCII characters onto ASCII (U+017F to "s"), so
  // those patterns get no factors.
  let factors = [];
  if (caseFolded && unicodeMode) {
    factors = null;
  } else {
    for (let index = 0; index < branches.length; index += 1) {
      const run = longestLiteralRun(branches[index], caseFolded);
      if (run.length === 0) {
        factors = null;
        break;
      }

      const factor = caseFolded ? run.toLowerCase() : run;
      if (!factors.includes(factor)) {
        factors.push(factor);
      }
    }
  }

  return Object.freeze({
    exactText: single ? exactLiteral(single) : false,
    prefix: single ? leadingLiteral(single) || false : false,
    factors: factors ? Object.freeze(factors) : null,
    caseFolded,
  });
};
