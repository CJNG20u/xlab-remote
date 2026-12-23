// Shell prompt at the start of a line, optionally followed by the typed command:
//   [uli@fedoratv ~]$ ls   uli@fedoratv:~$ ls   root@host:/# ls   bash-5.2$ ls   ❯ ls
const PROMPT_RE =
  /^(?:\([^()]*\)\s*|⬢\s*)*(?:\[?[\w.-]+@[\w.-]+[:\s][^$#%❯➜>]*[$#%❯➜>]|(?:bash|sh)-\d[\d.]*[$#]|[❯➜])(?:\s+(.*))?$/u;

/**
 * The last `count` commands that printed something, oldest first, each with its
 * prompt line so the outputs can be told apart. Empty string if none are found.
 */
export function lastCommandOutputs(lines: string[], count: number): string {
  const blocks: string[] = [];
  let end = lines.length;
  for (let i = lines.length - 1; i >= 0 && blocks.length < count; i -= 1) {
    const match = PROMPT_RE.exec(lines[i].trimEnd());
    if (!match) continue;
    const output = lines
      .slice(i + 1, end)
      .map((line) => line.trimEnd())
      .join('\n')
      .replace(/^\n+|\n+$/g, '');
    if (match[1]?.trim() && output) blocks.unshift(`${lines[i].trimEnd()}\n${output}`);
    end = i;
  }
  return blocks.join('\n\n');
}
