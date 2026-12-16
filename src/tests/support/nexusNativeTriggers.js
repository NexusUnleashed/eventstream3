/**
 * Verbatim port of the Nexus client's trigger matching, the reference the
 * prefilter must agree with. Source: the client bundle `index-CDF25c-3.js`
 * (kept in the MudStream repo under docs/reference/Nexus Client): the match
 * class `C`, the reflex base class's `get_regexp`, `do_matching`, and
 * `_parse_simplified_pattern`, the trigger class's `do_matching`,
 * `is_alphanumeric`, and the reflex manager's `traverse`, `get_flat_list`, and
 * the matching loop of `handle_triggers`. Only names and layout differ.
 */

export class NativeMatch {
  constructor(e, t) {
    this.text = e;
    this.type = t;
    this.onchange = null;
  }

  set_match(e, t, n, r) {
    this.index = e;
    this.match = t;
    this.prefix = this.text.substr(0, e);
    var i = e + t.length;
    this.suffix = this.text.substr(i);
    this.backrefs = n;
    this.variables = r;
  }
}

const isAlphanumeric = (e) =>
  !e | (e.length === 0)
    ? false
    : (e >= "a" && e <= "z") ||
      (e >= "A" && e <= "Z") ||
      (e >= "0" && e <= "9") ||
      e === "_";

export class NativeReflex {
  constructor(nexus, fields) {
    this._nexus = nexus;
    this.type = fields.type;
    this.name = fields.name;
    this.enabled = fields.enabled !== false;
    this.text = "text" in fields ? fields.text : "";
    this.matching = "matching" in fields ? fields.matching : "substring";
    this.whole_words = Boolean(fields.whole_words);
    this.case_sensitive = Boolean(fields.case_sensitive);
    this.regexp = null;
    this.regexp_idx = null;
    this.items = fields.items ? [] : undefined;
  }

  get_regexp(e, t) {
    var n = "RE" + e + (t ? "S" : "I");
    if (this.regexp_idx === n) return this.regexp;
    var r = null,
      i = "";
    t || (i = "i");
    try {
      r = new RegExp(e, i);
    } catch (t) {
      return (
        this._nexus.display_notice("RegEx Error in Pattern [" + e + "]:", "red"),
        this._nexus.display_notice(t),
        null
      );
    }
    return (r && ((this.regexp = r), (this.regexp_idx = n)), r);
  }

  do_matching(e, t, n, r, i) {
    if (t == null || t.length === 0) return null;
    let a = e,
      o = new NativeMatch(a, n),
      s;
    if (n === "regexp") s = true;
    else if (n === "exact" || n === "begins" || n === "substring" || n === "ends")
      s = false;
    else return;
    if (((this.simplified_vars = void 0), !s)) {
      let e = true;
      (t.indexOf("<") < 0 && (e = false),
        t.indexOf(">") < 0 && (e = false),
        e && !t.match(/<\w+>/) && (e = false),
        e && ((s = true), (t = this._parse_simplified_pattern(t, n))));
    }
    if (!s) {
      i || ((t = t.toLowerCase()), (a = a.toLowerCase()));
      let s = a.indexOf(t);
      if (s === -1) return null;
      let c = s + t.length;
      if (
        ((n === "begins" || n === "exact") && s > 0) ||
        ((n === "ends" || n === "exact") && c !== a.length)
      )
        return null;
      if (r) {
        let e = " ",
          t = " ";
        if (
          (s > 0 && (e = a.substr(s - 1, 1)),
          c < a.length && (t = a.substr(c, 1)),
          e !== " " || t !== " ")
        )
          return null;
      }
      return (o.set_match(s, e.substr(s, t.length), null, null), o);
    }
    let c = t;
    for (
      ;
      c.length >= 2 &&
      c.substr(c.length - 1) === "|" &&
      c.substr(c.length - 2, 1) !== "\\";

    )
      c = c.substr(0, c.length - 1);
    let l = this.get_regexp(c, i);
    if (!l) return null;
    let u = l.exec(e);
    if (u == null) return null;
    let d = u.index,
      f = d + u[0].length;
    if (r) {
      let e = " ",
        t = " ";
      if (
        (d > 0 && (e = a.substr(d - 1, 1)),
        f < a.length && (t = a.substr(f, 1)),
        e !== " " || t !== " ")
      )
        return null;
    }
    let p;
    if (this.simplified_vars !== void 0) {
      p = {};
      for (let e = 0; e < this.simplified_vars.length; ++e)
        p[this.simplified_vars[e]] = u[e + 1];
    }
    return (o.set_match(d, u[0], u, p), o);
  }

  _parse_simplified_pattern(e, t) {
    this.simplified_vars = [];
    var n = e;
    e = "";
    for (var r = false, i = "", a = 0; a < n.length; ++a) {
      var o = n[a];
      r
        ? isAlphanumeric(o)
          ? (i += o)
          : o === ">"
            ? ((r = false), (e += "(\\S+)"), this.simplified_vars.push(i), (i = ""))
            : ((r = false), (e += "<" + i + o), (i = ""))
        : o === "<"
          ? ((r = true), (i = ""))
          : ((o === "\\" ||
              o === "*" ||
              o === "+" ||
              o === "." ||
              o === "(" ||
              o === ")" ||
              o === "[" ||
              o === "]" ||
              o === "{" ||
              o === "}" ||
              o === "|" ||
              o === "^" ||
              o === "$") &&
              (e += "\\"),
            (e += o));
    }
    return (
      (t === "exact" || t === "begins") && (e = "^" + e),
      (t === "exact" || t === "ends") && (e += "$"),
      e
    );
  }
}

export class NativeTrigger extends NativeReflex {
  do_matching(e) {
    return super.do_matching(
      e,
      this.text,
      this.matching,
      this.whole_words,
      this.case_sensitive
    );
  }
}

export class NativeReflexes {
  constructor(nexus, master, packages = []) {
    this._nexus = nexus;
    this.master = master;
    this.packages = packages;
  }

  traverse(e, t, n, r) {
    let i = this;
    if (((t ??= i.master), t.type !== "group")) e(t);
    else {
      if (n) {
        let n = e(t);
        if (n && n === "skip") return;
      }
      for (var a = 0; a < t.items.length; ++a)
        t.items[a].type === "group" ? i.traverse(e, t.items[a], n, false) : e(t.items[a]);
      if (r && this.packages) {
        let t = this.packages;
        for (var o = 0; o < t.length; ++o) {
          let r = t[o];
          r.enabled && this.traverse(e, r, n, false);
        }
      }
    }
  }

  get_flat_list(e, t) {
    let n = [];
    return (
      this.traverse(
        function (r) {
          let i = r.enabled || !t;
          if ((i && r.type === e && n.push(r), r.type === "group" && !i)) return "skip";
        },
        null,
        true,
        true
      ),
      n
    );
  }

  get_active_list(e) {
    return this.get_flat_list(e, true);
  }

  // The matching loop of `handle_triggers`, with `run_reflex` as `onMatch`.
  match_triggers(i, onMatch) {
    let a = this.get_active_list("trigger");
    for (let s = 0; s < a.length; ++s) {
      let c = a[s].do_matching(i);
      c != null && onMatch(a[s], c);
    }
  }
}

export const createNexus = () => {
  const notices = [];
  return {
    notices,
    display_notice(...parts) {
      notices.push(parts.map(String).join(" "));
    },
  };
};

// Builds a reflex tree from plain specs: { type, name, items?, ...fields }.
export const buildReflexTree = (nexus, spec, TriggerClass = NativeTrigger) => {
  const reflex =
    spec.type === "trigger" ? new TriggerClass(nexus, spec) : new NativeReflex(nexus, spec);
  if (spec.items) {
    for (const child of spec.items) {
      const node = buildReflexTree(nexus, child, TriggerClass);
      node.p = reflex;
      reflex.items.push(node);
    }
  }
  return reflex;
};
