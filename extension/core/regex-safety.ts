export const MAX_REGEX_URL_LENGTH = 4096;
export const MAX_REGEX_RULES = 32;
export const MAX_REGEX_PATTERN_LENGTH = 256;
export const MAX_REGEX_REPETITION = 64;
export const MAX_REGEX_UNBOUNDED_REPETITIONS = 1;
export const MAX_REGEX_BACKTRACK_CHOICES = 64;
export const MAX_REGEX_BACKTRACK_CHOICES_WITH_UNBOUNDED = 8;
export const SUPPORTED_REGEX_FLAGS = "dgimsuvy";

// The scan is synchronous, so these shared sticky scans cannot interleave.
const GROUP_PREFIX = /\?(?::|[=!]|<[=!]|<[A-Za-z_$][^>]*>|[ims]*-?[ims]+:)/y;
const REPETITION = /\{(\d+)(?:,(\d*))?\}/y;

// Every count above the ceiling is rejected, so the accumulator stops one past
// it: that keeps the arithmetic finite without changing any verdict.
const SATURATED_CHOICES = MAX_REGEX_BACKTRACK_CHOICES + 1;

interface GroupFrame {
  choices: number;
  unbounded: number;
  alternative: boolean;
  variable: boolean;
  repeated?: boolean;
}

/**
 * Reports why a compiled regex is outside the supported safety limits, or null
 * when it is acceptable. The result is always a string or null: the caller
 * renders it as rule text, so this fails closed instead of throwing.
 */
export const regexSafetyIssue = (pattern: unknown, flags: unknown): string | null => {
  if (typeof pattern !== "string" || typeof flags !== "string") {
    return "Regex safety checks require the pattern and its flags as strings.";
  }
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    return `Regex patterns are limited to ${MAX_REGEX_PATTERN_LENGTH} characters.`;
  }
  if ([...flags].some((flag) => !SUPPORTED_REGEX_FLAGS.includes(flag))) {
    return "This regex uses flags outside the supported safety limits.";
  }

  // Each frame accumulates the backtracking cost of one group. `choices` is the
  // product of the sibling quantifier widths seen so far, `unbounded` counts the
  // quantifiers that can repeat without limit, and the three flags remember the
  // shapes that must not be wrapped in another quantifier.
  const groups: GroupFrame[] = [{ choices: 1, unbounded: 0, alternative: false, variable: false }];
  const sticky = flags.includes("y");
  const unicodeSets = flags.includes("v");
  const unicode = unicodeSets || flags.includes("u");
  // `y` pins every test to offset 0, and a leading `^` asserts the same position,
  // so only these two forms can bound an unbounded quantifier at the start. `m`
  // makes `^` match after a newline, which is a different assertion, so it is not
  // accepted. `|` clears this unless the branch it opens is itself anchored.
  let anchored = sticky || (pattern.startsWith("^") && !flags.includes("m"));
  // The atom a quantifier applies to: the group just closed, or null when the
  // previous token was a literal, an escape, or nothing at all.
  let atom: GroupFrame | null = null;
  // Mirrors Annex B: a nested `[` is a literal under `u`, but nests under `v`.
  let sets = 0;

  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] as string;
    const current = groups.at(-1) as GroupFrame;

    if (char === "\\") {
      const next = pattern[++index];
      if (!sets && (/[1-9]/.test(next as string) || next === "k")) {
        return "Backreferences are unavailable because their execution cost is unpredictable.";
      }
      if (unicodeSets && (next === "p" || next === "P" || (sets && next === "q"))) {
        return "Unicode sets containing string alternatives are outside the regex safety limits.";
      }
      if (unicode && (next === "p" || next === "P" || next === "u") && pattern[index + 1] === "{") {
        const close = pattern.indexOf("}", index + 2);
        if (close !== -1) {
          index = close;
        }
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
      if (char === "]") {
        sets -= 1;
      }
      continue;
    }

    if (char === "(") {
      GROUP_PREFIX.lastIndex = index + 1;
      const prefix = GROUP_PREFIX.exec(pattern);
      if (prefix) {
        index += prefix[0].length;
      } else if (pattern[index + 1] === "?") {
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
      if (groups.length === 1) {
        return "This regex closes a group that was never opened.";
      }
      atom = groups.pop() as GroupFrame;
      const parent = groups.at(-1) as GroupFrame;
      parent.choices = Math.min(parent.choices * atom.choices, SATURATED_CHOICES);
      parent.unbounded += atom.unbounded;
      parent.variable ||= atom.variable;
      parent.alternative ||= atom.alternative;
      parent.repeated ||= atom.repeated;
      continue;
    }
    if (char === "|") {
      if (groups.length === 1 && !sticky && pattern[index + 1] !== "^") {
        anchored = false;
      }
      current.choices += 1;
      current.alternative = true;
      atom = null;
      continue;
    }

    let range: RegExpExecArray | null = null;
    if (char === "{") {
      REPETITION.lastIndex = index;
      range = REPETITION.exec(pattern);
    }
    if (!range && char !== "?" && char !== "*" && char !== "+") {
      atom = null;
      continue;
    }

    let minimum: number;
    let maximum: number;
    if (range) {
      minimum = Number(range[1]);
      maximum = range[2] === undefined ? minimum : range[2] === "" ? Infinity : Number(range[2]);
      index += range[0].length - 1;
    } else {
      minimum = Number(char === "+");
      maximum = char === "?" ? 1 : Infinity;
    }
    if (pattern[index + 1] === "?") {
      index += 1;
    }

    if (
      minimum > MAX_REGEX_REPETITION ||
      (Number.isFinite(maximum) && maximum > MAX_REGEX_REPETITION) ||
      (maximum > 1 && (atom?.variable || atom?.alternative || atom?.repeated))
    ) {
      return "This regex contains a repetition with excessive backtracking risk.";
    }
    current.variable ||= minimum !== maximum;
    current.repeated = true;
    if (maximum === Infinity) {
      current.unbounded += 1;
    } else if (maximum < minimum) {
      // `new RegExp` rejects this shape; refusing it here keeps `choices` from
      // going negative, which would otherwise let the ceiling checks pass.
      return "This regex contains a repetition range that is outside the supported safety limits.";
    } else {
      // Saturation is safe because SATURATED_CHOICES is above every ceiling
      // compared below, so a clamped value still exceeds all of them.
      current.choices = Math.min(current.choices * (maximum - minimum + 1), SATURATED_CHOICES);
    }
    atom = null;
  }

  const { choices, unbounded } = groups[0] as GroupFrame;
  if (unbounded && !anchored) {
    return "Start regexes with unbounded repetition at ^, or use the sticky y flag.";
  }
  if (
    unbounded > MAX_REGEX_UNBOUNDED_REPETITIONS ||
    choices > (unbounded ? MAX_REGEX_BACKTRACK_CHOICES_WITH_UNBOUNDED : MAX_REGEX_BACKTRACK_CHOICES)
  ) {
    return "This regex combines too many backtracking choices. Simplify or split it.";
  }
  return null;
};
