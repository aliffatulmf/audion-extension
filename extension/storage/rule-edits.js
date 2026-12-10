export function textEdit(before, after) {
  let start = 0;
  while (
    start < before.length &&
    start < after.length &&
    before[start] === after[start]
  )
    start += 1;

  let end = before.length;
  let afterEnd = after.length;
  while (
    end > start &&
    afterEnd > start &&
    before[end - 1] === after[afterEnd - 1]
  ) {
    end -= 1;
    afterEnd -= 1;
  }
  return { start, end, insert: after.slice(start, afterEnd) };
}

function applyTextEdit(text, { start, end, insert }) {
  return text.slice(0, start) + insert + text.slice(end);
}

/** Merge two single-span edits, or return null if their intent overlaps. */
export function mergeRuleText(base, current, proposed) {
  if (base === current || proposed === current) return proposed;
  if (base === proposed) return current;

  const local = textEdit(base, proposed);
  const remote = textEdit(base, current);
  if (local.start === remote.start) return null;
  if (local.end <= remote.start) return applyTextEdit(current, local);
  if (remote.end <= local.start) {
    const offset = remote.insert.length - (remote.end - remote.start);
    return applyTextEdit(current, {
      ...local,
      start: local.start + offset,
      end: local.end + offset,
    });
  }
  return null;
}

/** Map a textarea's LF-based edit back to the stored text's line endings. */
export function editTextareaText(stored, shown) {
  if (!stored.includes("\r")) return shown;
  const normalized = stored.replace(/\r\n|\r/gu, "\n");
  const edit = textEdit(normalized, shown);
  let start = edit.start;
  let end = edit.end;
  const separator = stored.match(/\r\n|\n|\r/u)[0];
  for (const match of normalized.matchAll(/\n/gu)) {
    const index = match.index;
    if (index >= edit.end) break;
    // The mapped end includes a CR for every preceding CRLF.
    const actual = index + end - edit.end;
    if (stored.slice(actual, actual + 2) !== "\r\n") continue;
    if (index < edit.start) start += 1;
    end += 1;
  }
  return applyTextEdit(stored, {
    start,
    end,
    insert: edit.insert.replaceAll("\n", separator),
  });
}
