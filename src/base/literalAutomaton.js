/**
 * Aho–Corasick automaton over UTF-16 code units.
 *
 * `buildAutomaton(texts, ids)` builds the trie and failure links, then
 * flattens them into typed arrays: sorted edges per state, a direct table for
 * ASCII at the root, and each state's outputs including those inherited
 * through failure links. A `Map` per state costs about twenty times the
 * memory. `markLiterals` scans a line once and stamps every literal that
 * occurs in it.
 */

const ASCII_LIMIT = 128;

export const buildAutomaton = (texts, ids = null) => {
  const transitions = [new Map()];
  const outputs = [[]];

  for (let literal = 0; literal < texts.length; literal += 1) {
    const text = texts[literal];
    let state = 0;
    for (let position = 0; position < text.length; position += 1) {
      const code = text.charCodeAt(position);
      let target = transitions[state].get(code);
      if (target === undefined) {
        target = transitions.length;
        transitions.push(new Map());
        outputs.push([]);
        transitions[state].set(code, target);
      }
      state = target;
    }
    outputs[state].push(ids ? ids[literal] : literal);
  }

  const stateCount = transitions.length;
  const fail = new Int32Array(stateCount);
  const queue = [...transitions[0].values()];
  for (let head = 0; head < queue.length; head += 1) {
    const state = queue[head];
    for (const [code, target] of transitions[state]) {
      queue.push(target);
      let fallback = fail[state];
      while (fallback !== 0 && !transitions[fallback].has(code)) {
        fallback = fail[fallback];
      }
      const next = transitions[fallback].get(code);
      fail[target] = next !== undefined && next !== target ? next : 0;
      if (outputs[fail[target]].length > 0) {
        outputs[target] = outputs[target].concat(outputs[fail[target]]);
      }
    }
  }

  const edgeStart = new Int32Array(stateCount + 1);
  let edgeCount = 0;
  for (let state = 1; state < stateCount; state += 1) {
    edgeStart[state] = edgeCount;
    edgeCount += transitions[state].size;
  }
  edgeStart[stateCount] = edgeCount;

  const edgeCode = new Uint16Array(edgeCount);
  const edgeTarget = new Int32Array(edgeCount);
  for (let state = 1; state < stateCount; state += 1) {
    const edges = [...transitions[state]].sort((left, right) => left[0] - right[0]);
    for (let edge = 0; edge < edges.length; edge += 1) {
      edgeCode[edgeStart[state] + edge] = edges[edge][0];
      edgeTarget[edgeStart[state] + edge] = edges[edge][1];
    }
  }

  const rootAscii = new Int32Array(ASCII_LIMIT);
  const rootOther = new Map();
  for (const [code, target] of transitions[0]) {
    if (code < ASCII_LIMIT) {
      rootAscii[code] = target;
    } else {
      rootOther.set(code, target);
    }
  }

  const outStart = new Int32Array(stateCount + 1);
  let outputCount = 0;
  for (let state = 0; state < stateCount; state += 1) {
    outStart[state] = outputCount;
    outputCount += outputs[state].length;
  }
  outStart[stateCount] = outputCount;

  const outLiteral = new Int32Array(outputCount);
  for (let state = 0; state < stateCount; state += 1) {
    outLiteral.set(outputs[state], outStart[state]);
  }

  return Object.freeze({
    stateCount,
    literalCount: texts.length,
    fail,
    edgeStart,
    edgeCode,
    edgeTarget,
    rootAscii,
    rootOther,
    outStart,
    outLiteral,
  });
};

const step = (automaton, initialState, code) => {
  let state = initialState;
  for (;;) {
    if (state === 0) {
      return code < ASCII_LIMIT
        ? automaton.rootAscii[code]
        : (automaton.rootOther.get(code) ?? 0);
    }

    const { edgeCode, edgeStart } = automaton;
    for (let edge = edgeStart[state], end = edgeStart[state + 1]; edge < end; edge += 1) {
      if (edgeCode[edge] === code) {
        return automaton.edgeTarget[edge];
      }
    }
    state = automaton.fail[state];
  }
};

// Sets `stamps[id] = generation` for the id of every literal in `text`.
export const markLiterals = (automaton, text, stamps, generation) => {
  if (automaton.literalCount === 0) {
    return;
  }

  const { outStart, outLiteral } = automaton;
  let state = 0;
  for (let position = 0; position < text.length; position += 1) {
    state = step(automaton, state, text.charCodeAt(position));
    for (let output = outStart[state], end = outStart[state + 1]; output < end; output += 1) {
      stamps[outLiteral[output]] = generation;
    }
  }
};

export const EMPTY_AUTOMATON = buildAutomaton([]);
