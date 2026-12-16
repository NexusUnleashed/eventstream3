# eventStream — Proposed Improvements

Standalone improvement proposals. Each is justified on its own merit as a
general-purpose package feature — **not** to facilitate any particular consumer.
Litmus test for inclusion: *would a consumer who has never heard of the calling
project still want this?*

---

## 1. Expiry callback for `duration` (`onExpire`)

### Summary

A listener registered with `duration` is **silently** auto-removed when the
window elapses. There is no signal to the subscriber. Proposal: an optional
`onExpire` callback fired when (and only when) a listener is removed because its
`duration` elapsed.

### Why this is universal (not consumer-specific)

Enumerating every way a listener is removed today, only one is unobservable by
the subscriber:

| Removal cause                                    | Subscriber can already observe it? |
|--------------------------------------------------|------------------------------------|
| `once` consumed                                  | Yes — their callback just ran      |
| manual `removeListener` / `removeByTag` / `purge`| Yes — they initiated it            |
| **`duration` elapsed**                           | **No — silent auto-removal**       |

So eventStream has exactly one observability gap, and it maps to a bedrock async
pattern: **subscription-with-timeout** — "auto-unsubscribe after a window, and
let me react if nothing arrived." Real, consumer-agnostic uses: a stale-data UI
badge when no update lands in time, an RPC-style "no reply" handler, expiry
metrics/logging. This is general infrastructure, not facilitation of any one
caller.

### Current behavior

[`src/base/EventStream.js`](src/base/EventStream.js), in `registerEvent` (~line 89):

```js
if (options.duration > 0) {
  listener.timer = setTimeout(() => {
    this.removeListener(event, id);   // silent — no callback, nothing raised
  }, options.duration);
}
```

When the timer fires, the listener vanishes with no notification.

### Proposed behavior

A new option `onExpire`, accepted only in the **options-object** form of
`registerEvent`. Signature: `onExpire(event, id)` — passes the event name and
listener ID so a single handler can manage several subscriptions. Fired **after**
removal, exactly once, only on `duration` expiry.

```js
eventStream.registerEvent("Target.Info", onInfo, {
  duration: 5000,
  onExpire: (event, id) => {
    console.warn(`No ${event} within 5s (listener ${id})`);
  },
});
```

- `onExpire` without a positive `duration` never fires (optionally warn under
  `this.logging`).
- It does **not** fire on `once` consumption, manual `removeListener`,
  `removeByTag`, `purge`, or replacement — those are all caller-initiated and
  already observable.

### Implementation sketch

Contained to [`EventStream.js`](src/base/EventStream.js):

1. **`_normalizeRegistrationOptions`** — destructure `onExpire` from the options
   object and include it in the returned options. (Legacy positional signature is
   intentionally **not** extended; the README already steers callers to the
   options form.)

2. **Listener record** (the `const listener = { ... }` object) — store
   `onExpire: typeof options.onExpire === "function" ? options.onExpire : null`.

3. **Duration timer** — capture the callback in a local, remove the listener,
   then invoke it (after removal, guarded):
   ```js
   if (options.duration > 0) {
     listener.timer = setTimeout(() => {
       const onExpire = listener.onExpire;
       this.removeListener(event, id);
       if (onExpire) {
         try {
           onExpire(event, id);
         } catch (error) {
           console.error(
             "EventStream onExpire error:\nevent: %s\nlistener ID: %s\nerror: %o",
             event, id, error,
           );
         }
       }
     }, options.duration);
   }
   ```
   Firing after `removeListener` keeps the listener fully torn down before the
   handler runs (no re-entrancy on a half-removed listener). `_cleanupListener`
   nulls `callback` but the local capture of `onExpire` is unaffected.

### Tests to add

In [`src/tests/eventStream.test.js`](src/tests/eventStream.test.js) (use fake timers):

- `duration` elapses → `onExpire(event, id)` fires once with the correct args,
  and the listener is gone afterward.
- A listener that **fires before** its `duration` (`once: true`, then raised)
  does **not** also fire `onExpire`.
- Manual `removeListener`, `removeByTag`, `purge`, and replacement do **not** fire
  `onExpire`.
- `onExpire` provided without `duration` never fires.

### Out of scope (flagged, not recommended now)

- **Full lifecycle-hook parity** (`onEnable`/`onDisable`/`onRemove`). The only
  non-caller-initiated removal is `duration` expiry; the rest are already
  observable. General hooks would add weight to removal paths (and the
  once-consume path inside `raiseEvent`) for no real consumer. Keep the surface to
  the single genuine gap: `onExpire`.

### Relationship to the Timer API

This is complementary to, not redundant with, the existing `Timer`
([`src/base/Timer.js`](src/base/Timer.js)) and its `timerStarted/Stopped/Reset`
events. `Timer` is an explicit, named, queryable countdown; `onExpire` is the
lightweight inline "this subscription timed out" signal attached to a listener
you were registering anyway. They serve different ergonomics.

### Docs

Update [`README.md`](README.md) `registerEvent` options list to document
`onExpire`, noting it is options-form only and fires solely on `duration` expiry.

---

## 2. Native trigger prefilter

### Summary

For every line, the Nexus client's `handle_triggers` walks the whole reflex tree
to find the active triggers, then calls `do_matching` on each one. Almost every
call returns null, because the line lacks text the trigger needs.
`TriggerPrefilter` scans the line once for the literals each trigger's matches
must contain. It then calls `do_matching` only on triggers whose literal occurs,
in the client's order. The matches, captures, and error notices are the same.

**Status (2026-12-16): implemented and tested as standalone modules, not wired
into the client.** Nothing in [`src/eventstream.js`](src/eventstream.js) or the
`.nxs` files uses it, and the bundle is unchanged.

| File | Role |
| --- | --- |
| [`src/base/TriggerPrefilter.js`](src/base/TriggerPrefilter.js) | Plans per trigger, line scan, rebuilds |
| [`src/base/literalAutomaton.js`](src/base/literalAutomaton.js) | Aho–Corasick over UTF-16 code units in typed arrays |
| [`src/base/regexLiterals.js`](src/base/regexLiterals.js) | Required-literal analysis of a `RegExp`, shared with nexAction and nexSkills |
| [`src/tests/support/nexusNativeTriggers.js`](src/tests/support/nexusNativeTriggers.js) | Verbatim port of the client's matching code, used as the reference |
| [`scripts/bench-native-triggers.mjs`](scripts/bench-native-triggers.mjs) | Timing and differential on real `.nxs` packages |

### Why this is universal (not consumer-specific)

Every trigger a player or package adds costs one `do_matching` call on every
line, whether or not the line could match it. No package can fix that from its
own triggers. The prefilter cuts the cost for every reflex source at once:
personal triggers, packages, and anything added later.

### How it follows the client exactly

A trigger's plan comes from its `text`, `matching`, and `case_sensitive`,
following the client's `do_matching`:

- `exact`, `begins`, `substring`, `ends`: the client finds the text with
  `indexOf`, so the text is the literal. Without `case_sensitive`, both sides
  are lowercased, as the client does.
- Simplified patterns (`<name>`) and `regexp`: the prefilter builds the regex the
  client builds. It uses a verbatim copy of `_parse_simplified_pattern` and the
  client's trimming of trailing unescaped `|`. It then takes the literals
  `analyzeRegex` proves. `i` patterns use ASCII-only literals, matched against
  `line.toLowerCase()`.
- Empty text or an unknown `matching`: the client returns at once, so these
  triggers are never checked.
- A regex that fails to compile is always checked, because the client shows a
  "RegEx Error" notice on every line. So are triggers with no provable literal,
  and triggers whose `do_matching` is not the client's (with the
  `nativeDoMatching` option).

The prefilter keeps the client's per-line walk and order and never caches the
active list. Packages and nexGui4 write `enabled` directly, without telling the
client, so a cached list would go stale. Plans are cached per trigger in a
`WeakMap` and redone as soon as a trigger's fields change, including from inside
another trigger's action on the same line. A new literal is checked natively
until the next rebuild. Rebuilds wait until those checks add up to the
automaton's size. A newly loaded package is therefore indexed on the next line,
and a trigger whose text changes on every line cannot force a rebuild on every
line. Each nesting depth gets its own stamps, so an action that processes
another line cannot disturb the outer line's scan.

### Evidence

- `npm test` compares the prefilter with the verbatim client port on three
  seeded worlds. Each world has 260 random triggers: every `matching` mode,
  simplified patterns, broken regexes, non-ASCII case traps, and groups and
  packages. Each world runs 1,500 lines. Between lines, `enabled` is toggled
  directly. Actions edit triggers mid-line and process nested lines. Matches,
  captures, `prefix`/`suffix`, and notices must be identical on every line.
- `PREFILTER_SEEDS=200 npx vitest run src/tests/triggerPrefilter.test.js` ran
  200 worlds (300,000 lines, 1.55 million matches, 4,407 rebuilds) with no
  difference. It made 10.9 million `do_matching` calls where the client made
  40.4 million.
- `npm run bench:triggers` on the real packages (Node 26.13.1, Intel Core i7-13700):

  | Reflex set | Active triggers | Client µs/line | Prefiltered µs/line | Tree walk alone |
  | --- | ---: | ---: | ---: | ---: |
  | nexSys4, nexGui4, nexMap4, nexBash4, insight4, nexGear4, nexWorld4, eventStream4 | 63 | 7.2 | 3.4 | 2.0 |
  | The same, plus nexSys3 as a personal reflex set | 258 | 22.6 | 9.4 | 5.0 |

  The matching part alone fell from 4.9 to 1.15 µs and from 17.1 to 4.3 µs. On
  the probe lines, `do_matching` calls per line fell from 63 to 2.8 and from 258
  to 3.3, with no disagreement. All but two active triggers have a literal. The
  two exceptions are eventStream4's catch-all `^` triggers, which match every
  line by design.

### Integration sketch (not applied)

The change would replace only the matching loop of `handle_triggers`:

```js
// inside a handle_triggers override, after the client's no_triggers/parsed_line checks
const line = parsed.text();
const settings = nexus.settings();
prefilter.matchTriggers(line, reflexes.get_active_list("trigger"), (trigger, match) => {
  if (settings.echo_triggers) nexus.display_notice("Trigger: " + trigger.name, settings.color_trigecho);
  reflexes.run_reflex("trigger", trigger, match, lines, index, parsed);
});
reflexes.match_waiting_actions(parsed, lines, index);
```

Pass `nativeDoMatching` from the client's trigger prototype, so a trigger whose
`do_matching` has been patched is always checked.

### Limits

- The tree walk stays: 2–5 µs per line on the sets above, now about half the
  remaining cost. Removing it needs the client to report `enabled` changes, and
  today packages write the flag directly.
- Literals of deleted triggers stay indexed until the page reloads. They cost
  only automaton size, because no plan reads them.
- A symbol-keyed property on each trigger instead of the `WeakMap` saved about
  1.4 µs per line at 258 triggers. The `WeakMap` is used so that nothing is
  written onto the client's objects.
- `regexLiterals.js` has identical copies in nexAction and nexSkills, and its
  tests are copied too. A fix in one copy must reach all three.
