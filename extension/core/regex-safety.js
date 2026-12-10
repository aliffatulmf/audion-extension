export const MAX_REGEX_URL_LENGTH = 4096;
export const MAX_REGEX_RULES = 32;
export const MAX_REGEX_PATTERN_LENGTH = 256;

// Limit independent backtracking choices and reject repeated groups with
// internal choices. Native RegExp still handles syntax, flags, and matching.
export function regexSafetyIssue(pattern, flags) {
  const groups = [
    { choices: 1, unbounded: 0, alternative: false, variable: false },
  ];
  const sticky = flags.includes("y");
  const unicodeSets = flags.includes("v");
  const unicode = unicodeSets || flags.includes("u");
  let anchored = sticky || (pattern.startsWith("^") && !flags.includes("m"));
  let atom = null;
  let sets = 0;

  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    const current = groups.at(-1);

    if (char === "\\") {
      const next = pattern[++index];
      if (!sets && (/[1-9]/.test(next) || next === "k")) {
        return "Backreferences are unavailable because their execution cost is unpredictable.";
      }
      if (
        unicodeSets &&
        (next === "p" || next === "P" || (sets && next === "q"))
      ) {
        return "Unicode sets containing string alternatives are outside the regex safety limits.";
      }
      if (
        unicode &&
        (next === "p" || next === "P" || next === "u") &&
        pattern[index + 1] === "{"
      ) {
        const close = pattern.indexOf("}", index + 2);
        if (close !== -1) index = close;
      }
      atom = null;
      continue;
    }

    if (char === "[" && (!sets || unicodeSets)) {
      sets += 1;
      atom = null;
      continue;
    }
    if (sets) {
      if (char === "]") sets -= 1;
      continue;
    }

    if (char === "(") {
      const prefix = pattern
        .slice(index + 1)
        .match(/^\?(?::|[=!]|<[=!]|<[A-Za-z_$][^>]*>|[ims]*-?[ims]+:)/);
      if (prefix) index += prefix[0].length;
      else if (pattern[index + 1] === "?") {
        return "This regex group syntax is outside the supported safety limits.";
      }
      groups.push({
        choices: 1,
        unbounded: 0,
        alternative: false,
        variable: false,
      });
      atom = null;
      continue;
    }
    if (char === ")") {
      atom = groups.pop();
      const parent = groups.at(-1);
      parent.choices *= atom.choices;
      parent.unbounded += atom.unbounded;
      parent.variable ||= atom.variable;
      parent.alternative ||= atom.alternative;
      parent.repeated ||= atom.repeated;
      continue;
    }
    if (char === "|") {
      if (groups.length === 1 && !sticky && pattern[index + 1] !== "^")
        anchored = false;
      current.choices += 1;
      current.alternative = true;
      atom = null;
      continue;
    }

    const range =
      char === "{" ? pattern.slice(index).match(/^\{(\d+)(?:,(\d*))?\}/) : null;
    if (!range && char !== "?" && char !== "*" && char !== "+") {
      atom = null;
      continue;
    }

    const minimum = range ? Number(range[1]) : Number(char === "+");
    const maximum = range
      ? range[2] === undefined
        ? minimum
        : range[2] === ""
          ? Infinity
          : Number(range[2])
      : char === "?"
        ? 1
        : Infinity;
    if (range) index += range[0].length - 1;
    if (pattern[index + 1] === "?") index += 1;

    if (
      minimum > 64 ||
      (Number.isFinite(maximum) && maximum > 64) ||
      (maximum > 1 && (atom?.variable || atom?.alternative || atom?.repeated))
    ) {
      return "This regex contains a repetition with excessive backtracking risk.";
    }
    current.variable ||= minimum !== maximum;
    current.repeated = true;
    if (maximum === Infinity) current.unbounded += 1;
    else current.choices *= maximum - minimum + 1;
    atom = null;
  }

  const { choices, unbounded } = groups[0];
  if (unbounded && !anchored) {
    return "Start regexes with unbounded repetition at ^, or use the sticky y flag.";
  }
  if (unbounded > 1 || choices > (unbounded ? 8 : 64)) {
    return "This regex combines too many backtracking choices. Simplify or split it.";
  }
  return null;
}
