// Times the Nexus client's per-line trigger pass on real reflex packages, with
// and without TriggerPrefilter, and checks that both give the same matches.
//
// Usage:
//   node scripts/bench-native-triggers.mjs <master.nxs|-> [package.nxs...]
//
// The first file stands in for the player's own reflexes ("-" for none); the
// rest load as packages. The client pass is the verbatim port in
// src/tests/support/nexusNativeTriggers.js: it walks the reflex tree on every
// line, then calls do_matching on every active trigger.
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { TriggerPrefilter, analyzeTrigger } from "../src/base/TriggerPrefilter.js";
import {
  NativeReflexes,
  NativeTrigger,
  buildReflexTree,
  createNexus,
} from "../src/tests/support/nexusNativeTriggers.js";

const [masterPath, ...packagePaths] = process.argv.slice(2);
if (!masterPath) {
  console.error("Usage: node scripts/bench-native-triggers.mjs <master.nxs|-> [package.nxs...]");
  process.exit(1);
}

const readPackage = (path) => JSON.parse(readFileSync(path, "utf8"));

class CountingTrigger extends NativeTrigger {
  do_matching(line) {
    this._nexus.calls += 1;
    return super.do_matching(line);
  }
}

const buildWorld = (TriggerClass) => {
  const nexus = createNexus();
  nexus.calls = 0;
  const master =
    masterPath === "-"
      ? buildReflexTree(nexus, { type: "group", name: "master", items: [] }, TriggerClass)
      : buildReflexTree(
          nexus,
          { ...readPackage(masterPath), type: "group", name: "master", enabled: true },
          TriggerClass
        );
  const packages = packagePaths.map((path) =>
    buildReflexTree(nexus, readPackage(path), TriggerClass)
  );
  return { nexus, reflexes: new NativeReflexes(nexus, master, packages) };
};

// Lines that match nothing: the common case.
const missLines = [
  "A quiet breeze passes through the room.",
  "You see exits leading north, southeast, and up.",
  "The time is dawn on the 14th day of Scarlatan.",
  "Health: 100%, mana: 100%, endurance: 100%.",
  "A traveller says, 'The road ahead is clear.'",
  "Nothing noteworthy happens here.",
  "A map marker appears in the distance.",
  "The room is lit by a pale lantern.",
  "You carefully inspect your surroundings.",
  "A bell rings somewhere far away.",
];

const timed = (run, lines) => {
  for (let index = 0; index < 20_000; index += 1) run(lines[index % lines.length]);
  const samples = [];
  for (let sample = 0; sample < 7; sample += 1) {
    const start = performance.now();
    for (let index = 0; index < 50_000; index += 1) run(lines[index % lines.length]);
    samples.push(((performance.now() - start) * 1000) / 50_000);
  }
  samples.sort((left, right) => left - right);
  return Number(samples[3].toFixed(2));
};

const noop = () => {};

// Timing first, in a fresh process, so the differential's extra worlds cannot
// leave the shared code's inline caches polymorphic. Every trigger runs
// do_matching once beforehand, as in a client that has been running a while.
const plain = buildWorld(NativeTrigger);
const active = plain.reflexes.get_active_list("trigger");
for (const trigger of active) trigger.do_matching("");

const timingPrefilter = new TriggerPrefilter({
  nativeDoMatching: NativeTrigger.prototype.do_matching,
});
timingPrefilter.matchTriggers("", active, noop);
timingPrefilter.rebuild();

const timing = {
  native: timed((line) => plain.reflexes.match_triggers(line, noop), missLines),
  prefiltered: timed(
    (line) => timingPrefilter.matchTriggers(line, plain.reflexes.get_active_list("trigger"), noop),
    missLines
  ),
  walkOnly: timed(() => plain.reflexes.get_active_list("trigger"), missLines),
  matchingOnly: {
    native: timed((line) => {
      for (let index = 0; index < active.length; index += 1) active[index].do_matching(line);
    }, missLines),
    prefiltered: timed((line) => timingPrefilter.matchTriggers(line, active, noop), missLines),
  },
};

const kinds = { never: 0, always: 0, literals: 0 };
for (const trigger of active) kinds[analyzeTrigger(trigger).kind] += 1;

// Lines that match: every plain-text trigger's own text.
const hitLines = active
  .filter((trigger) => trigger.matching !== "regexp" && typeof trigger.text === "string")
  .map((trigger) => trigger.text)
  .filter((text) => text.length > 0 && !/<\w+>/.test(text));

// Differential: matches and do_matching calls, native and prefiltered.
const native = buildWorld(CountingTrigger);
const filtered = buildWorld(CountingTrigger);
const prefilter = new TriggerPrefilter({
  nativeDoMatching: CountingTrigger.prototype.do_matching,
});
const probe = [...missLines, ...hitLines];
let disagreements = 0;
let matches = 0;
prefilter.matchTriggers("", filtered.reflexes.get_active_list("trigger"), noop);
prefilter.rebuild();
native.nexus.calls = 0;
filtered.nexus.calls = 0;
for (const line of probe) {
  const expected = [];
  const actual = [];
  native.reflexes.match_triggers(line, (trigger, match) => expected.push(`${trigger.name}@${match.index}`));
  prefilter.matchTriggers(line, filtered.reflexes.get_active_list("trigger"), (trigger, match) =>
    actual.push(`${trigger.name}@${match.index}`)
  );
  matches += expected.length;
  if (expected.join("\n") !== actual.join("\n")) {
    disagreements += 1;
    console.error("DISAGREEMENT", JSON.stringify({ line, expected, actual }));
  }
}

let nodes = 0;
plain.reflexes.traverse(() => { nodes += 1; }, null, true, true);

console.log(
  JSON.stringify(
    {
      reflexNodesWalkedPerLine: nodes,
      activeTriggers: active.length,
      regexp: active.filter((trigger) => trigger.matching === "regexp").length,
      plans: kinds,
      prefilter: timingPrefilter.stats,
      differential: {
        lines: probe.length,
        matches,
        disagreements,
        doMatchingPerLine: {
          native: Number((native.nexus.calls / probe.length).toFixed(1)),
          prefiltered: Number((filtered.nexus.calls / probe.length).toFixed(1)),
        },
      },
      usPerUnmatchedLine: timing,
    },
    null,
    2
  )
);
process.exitCode = disagreements === 0 ? 0 : 1;
