export interface TextEdit {
  start: number;
  end: number;
  insert: string;
}

export const textEdit = (before: string, after: string): TextEdit => {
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
};

const applyTextEdit = (text: string, { start, end, insert }: TextEdit): string =>
  text.slice(0, start) + insert + text.slice(end);

export const mergeRuleText = (base: string, current: string, proposed: string): string | null => {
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
};

export const editTextareaText = (stored: string, shown: string): string => {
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
  if (start === undefined || end === undefined) {
    throw new Error("A text edit fell outside the stored text.");
  }
  const separator = stored.match(/\r\n|\n|\r/u)?.[0] ?? "\n";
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
};
