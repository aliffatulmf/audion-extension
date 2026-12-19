export const MAX_REGEX_URL_LENGTH = 4096;
export const MAX_REGEX_RULES = 32;
export const MAX_REGEX_PATTERN_LENGTH = 256;
export const MAX_REGEX_REPETITION = 64;
export const MAX_REGEX_UNBOUNDED_REPETITIONS = 1;
export const MAX_REGEX_BACKTRACK_CHOICES = 64;
export const MAX_REGEX_BACKTRACK_CHOICES_WITH_UNBOUNDED = 8;
export const SUPPORTED_REGEX_FLAGS = "dgimsuvy";

// The scan is synchronous, so these shared sticky scans cannot interleave.
const GROUP_PREFIX = /\?(?::|[=!]|<[=!]|<[A-Za-z_$][^>]*>|[ims]*-?[ims]+:)/uy;
const REPETITION = /\{(?<min>\d+)(?:,(?<max>\d*))?\}/uy;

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

interface ScanState {
  pattern: string;
  groups: GroupFrame[];
  index: number;
  atom: GroupFrame | null;
  // Mirrors Annex B: a nested `[` is a literal under `u`, but nests under `v`.
  sets: number;
  anchored: boolean;
  sticky: boolean;
  unicode: boolean;
  unicodeSets: boolean;
}

type ScanResult = string | null | undefined;

const requireFrame = (frame: GroupFrame | undefined): GroupFrame => {
  if (!frame) {
    throw new Error("The group scan lost its root frame.");
  }
  return frame;
};

const scanEscape = (scan: ScanState): ScanResult => {
  const { pattern, unicode, unicodeSets } = scan;
  scan.index += 1;
  const next = pattern[scan.index];
  if (!scan.sets && (/[1-9]/u.test(next as string) || next === "k")) {
    return "Backreferences are unavailable because their execution cost is unpredictable.";
  }
  if (unicodeSets && (next === "p" || next === "P" || (scan.sets && next === "q"))) {
    return "Unicode sets containing string alternatives are outside the regex safety limits.";
  }
  if (unicode && (next === "p" || next === "P" || next === "u") && pattern[scan.index + 1] === "{") {
    const close = pattern.indexOf("}", scan.index + 2);
    if (close !== -1) {
      scan.index = close;
    }
  }
  scan.atom = null;
};

const scanGroupOpen = (scan: ScanState): ScanResult => {
  const { pattern } = scan;
  GROUP_PREFIX.lastIndex = scan.index + 1;
  const prefix = GROUP_PREFIX.exec(pattern);
  if (prefix) {
    scan.index += prefix[0].length;
  } else if (pattern[scan.index + 1] === "?") {
    return "This regex group syntax is outside the supported safety limits.";
  }
  scan.groups.push({ choices: 1, unbounded: 0, alternative: false, variable: false });
  scan.atom = null;
};

const scanGroupClose = (scan: ScanState): ScanResult => {
  if (scan.groups.length === 1) {
    return "This regex closes a group that was never opened.";
  }
  const closed = requireFrame(scan.groups.pop());
  scan.atom = closed;
  const parent = requireFrame(scan.groups.at(-1));
  parent.choices = Math.min(parent.choices * closed.choices, SATURATED_CHOICES);
  parent.unbounded += closed.unbounded;
  parent.variable ||= closed.variable;
  parent.alternative ||= closed.alternative;
  parent.repeated ||= closed.repeated;
};

const scanAlternative = (scan: ScanState): void => {
  const { pattern, groups, index, sticky } = scan;
  const current = requireFrame(groups.at(-1));
  if (groups.length === 1 && !sticky && pattern[index + 1] !== "^") {
    scan.anchored = false;
  }
  current.choices += 1;
  current.alternative = true;
  scan.atom = null;
};

const repetitionBounds = (scan: ScanState, range: RegExpExecArray): [number, number] => {
  const { 0: whole, groups: bounds } = range;
  const minimum = Number(bounds?.min);
  let maximum = minimum;
  if (bounds?.max !== undefined) {
    maximum = bounds.max === "" ? Infinity : Number(bounds.max);
  }
  scan.index += whole.length - 1;
  return [minimum, maximum];
};

const repetitionIsRisky = (minimum: number, maximum: number, atom: GroupFrame | null): boolean =>
  minimum > MAX_REGEX_REPETITION ||
  (Number.isFinite(maximum) && maximum > MAX_REGEX_REPETITION) ||
  (maximum > 1 && Boolean(atom?.variable || atom?.alternative || atom?.repeated));

const scanRepetition = (scan: ScanState, char: string): ScanResult => {
  const { pattern } = scan;
  const current = requireFrame(scan.groups.at(-1));
  let range: RegExpExecArray | null = null;
  if (char === "{") {
    REPETITION.lastIndex = scan.index;
    range = REPETITION.exec(pattern);
  }
  if (!range && char !== "?" && char !== "*" && char !== "+") {
    scan.atom = null;
    return;
  }

  let minimum: number;
  let maximum: number;
  if (range) {
    [minimum, maximum] = repetitionBounds(scan, range);
  } else {
    minimum = Number(char === "+");
    maximum = char === "?" ? 1 : Infinity;
  }
  if (pattern[scan.index + 1] === "?") {
    scan.index += 1;
  }

  if (repetitionIsRisky(minimum, maximum, scan.atom)) {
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
  scan.atom = null;
};

const scanCharacter = (scan: ScanState): ScanResult => {
  const char = scan.pattern[scan.index] as string;
  if (char === "\\") {
    return scanEscape(scan);
  }
  if (char === "[" && (!scan.sets || scan.unicodeSets)) {
    scan.sets += 1;
    scan.atom = null;
    return;
  }
  if (scan.sets) {
    if (char === "]") {
      scan.sets -= 1;
    }
    return;
  }
  switch (char) {
    case "(": {
      return scanGroupOpen(scan);
    }
    case ")": {
      return scanGroupClose(scan);
    }
    case "|": {
      scanAlternative(scan);
      return;
    }
    default: {
      return scanRepetition(scan, char);
    }
  }
};

const finalIssue = (scan: ScanState): string | null => {
  const { choices, unbounded } = requireFrame(scan.groups[0]);
  if (unbounded && !scan.anchored) {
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

  const sticky = flags.includes("y");
  const unicodeSets = flags.includes("v");
  // `y` pins every test to offset 0, and a leading `^` asserts the same position,
  // so only these two forms can bound an unbounded quantifier at the start. `m`
  // makes `^` match after a newline, which is a different assertion, so it is not
  // accepted. `|` clears this unless the branch it opens is itself anchored.
  const anchored = sticky || (pattern.startsWith("^") && !flags.includes("m"));

  // Each frame accumulates the backtracking cost of one group. `choices` is the
  // product of the sibling quantifier widths seen so far, `unbounded` counts the
  // quantifiers that can repeat without limit, and the three flags remember the
  // shapes that must not be wrapped in another quantifier.
  const scan: ScanState = {
    pattern,
    groups: [{ choices: 1, unbounded: 0, alternative: false, variable: false }],
    index: 0,
    atom: null,
    sets: 0,
    anchored,
    sticky,
    unicode: unicodeSets || flags.includes("u"),
    unicodeSets,
  };

  while (scan.index < pattern.length) {
    const issue = scanCharacter(scan);
    if (issue) {
      return issue;
    }
    scan.index += 1;
  }

  return finalIssue(scan);
};
