export function textEdit(before, after) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start += 1;
  }

  let end = before.length;
  let afterEnd = after.length;
  while (end > start && afterEnd > start && before[end - 1] === after[afterEnd - 1]) {
    end -= 1;
    afterEnd -= 1;
  }
  return { start, end, insert: after.slice(start, afterEnd) };
}

function applyTextEdit(text, { start, end, insert }) {
  return text.slice(0, start) + insert + text.slice(end);
}

export function mergeRuleText(base, current, proposed) {
  if (base === current || proposed === current) {
    return proposed;
  }
  if (base === proposed) {
    return current;
  }

  const local = textEdit(base, proposed);
  const remote = textEdit(base, current);
  if (local.start === remote.start) {
    return null;
  }
  if (local.end <= remote.start) {
    return applyTextEdit(current, local);
  }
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

export function editTextareaText(stored, shown) {
  if (!stored.includes("\r")) {
    return shown;
  }
  const normalized = stored.replaceAll(/\r\n|\r/gu, "\n");
  const edit = textEdit(normalized, shown);
  const boundaries = [0];
  for (let index = 0; index < stored.length;) {
    index += stored[index] === "\r" && stored[index + 1] === "\n" ? 2 : 1;
    boundaries.push(index);
  }
  const start = boundaries[edit.start];
  const end = boundaries[edit.end];
  const separator = stored.match(/\r\n|\n|\r/u)[0];
  let insert = edit.insert.replaceAll("\n", separator);
  const left = stored[start - 1];
  const right = stored[end];
  if (insert === "") {
    if (left === "\r" && right === "\n") {
      insert = "\n";
    }
  } else {
    if (left === "\r" && insert.startsWith("\n")) {
      insert = `\r${insert}`;
    }
    if (right === "\n" && insert.endsWith("\r")) {
      insert += "\n";
    }
  }
  return applyTextEdit(stored, { start, end, insert });
}
