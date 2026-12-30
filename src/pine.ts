import type { Bar } from "./data";

export const starter =
  '//@version=6\nindicator("Trend averages", overlay=true)\nfast = ta.ema(close, 20)\nplot(fast, title="EMA 20", color=color.aqua)\nplot(ta.sma(close, 50), title="SMA 50", color=color.orange)';
const colors = new Map(
  Object.entries({
    aqua: "#64e3ac",
    orange: "#e8b970",
    blue: "#95c9f5",
    red: "#f08d78",
    green: "#64e3ac",
    yellow: "#f6dc80",
    purple: "#c4a7ef",
    white: "#f3e9d5",
  }),
);
export type Plot = {
  title: string;
  color: string;
  points: { time: string; value: number }[];
};
type Expression = (bars: Bar[]) => (number | null)[];

function split(input: string) {
  const result: string[] = [];
  let quote = false,
    depth = 0,
    start = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote && c === "\\") {
      i++;
      continue;
    }
    if (c === '"') quote = !quote;
    else if (!quote) {
      if (c === "(") depth++;
      if (c === ")") depth--;
      if (c === "," && depth === 0) {
        result.push(input.slice(start, i).trim());
        start = i + 1;
      }
      if (depth < 0) throw Error("Unexpected closing parenthesis.");
    }
  }
  if (quote || depth) throw Error("Unclosed quote or parenthesis.");
  return [...result, input.slice(start).trim()];
}

function title(value: string) {
  if (!/^"(?:[^"\\]|\\.)*"$/.test(value)) throw Error("Use a quoted title.");
  const text: string = JSON.parse(value);
  if (!text.trim() || text.length > 80 || /[\u0000-\u001f]/.test(text))
    throw Error("Use a title of 1–80 characters.");
  return text;
}

export function compilePine(script: string): (bars: Bar[]) => Plot[] {
  if (script.length > 8000)
    throw Error("Scripts can contain up to 8,000 characters.");
  const vars = new Map<string, Expression>();
  for (const field of ["open", "high", "low", "close"] as const)
    vars.set(field, (bars) => bars.map((b) => b[field]));
  const plots: { title: string; color: string; value: Expression }[] = [];
  let declared = false;
  function expression(input: string, depth = 0): Expression {
    if (depth > 8) throw Error("Too many nested calls.");
    if (vars.has(input)) return vars.get(input)!;
    const match = /^ta\.(sma|ema|highest|lowest)\((.*)\)$/.exec(input);
    if (!match)
      throw Error(
        "Use OHLC, a declared variable, or ta.sma, ta.ema, ta.highest or ta.lowest.",
      );
    const [source, length, ...extra] = split(match[2]),
      period = Number(length);
    if (
      extra.length ||
      !/^\d+$/.test(length ?? "") ||
      period < 1 ||
      period > 250
    )
      throw Error("Use a source and a period from 1 to 250.");
    const resolve = expression(source, depth + 1);
    return (bars) => {
      const values = resolve(bars);
      let ema: number | null = null;
      return values.map((v, i) => {
        if (v === null) return null;
        if (match[1] === "ema") {
          ema = ema === null ? v : ema + (2 / (period + 1)) * (v - ema);
          return ema;
        }
        if (i + 1 < period) return null;
        const window = values.slice(i + 1 - period, i + 1);
        if (window.some((v) => v === null)) return null;
        const ready = window as number[];
        if (match[1] === "highest") return Math.max(...ready);
        if (match[1] === "lowest") return Math.min(...ready);
        return ready.reduce((total, x) => total + x / period, 0);
      });
    };
  }
  script.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("//")) return;
    try {
      if (!declared) {
        const header = /^indicator\((.*)\)$/.exec(line);
        if (!header)
          throw Error('Start with indicator("Title", overlay=true).');
        const [name, overlay, ...extra] = split(header[1]);
        title(name);
        if (!/^overlay\s*=\s*true$/.test(overlay ?? "") || extra.length)
          throw Error("This editor supports price overlays. Set overlay=true.");
        declared = true;
        return;
      }
      const plot = /^plot\((.*)\)$/.exec(line);
      if (plot) {
        if (plots.length >= 8) throw Error("Use at most eight plots.");
        const [source, ...options] = split(plot[1]);
        const entry = {
          title: source,
          color: [...colors.values()][plots.length],
          value: expression(source),
        };
        const seen = new Set<string>();
        for (const option of options) {
          const m = /^(title|color)\s*=\s*(.+)$/.exec(option);
          if (!m || seen.has(m[1]))
            throw Error("plot supports title= and color= options.");
          seen.add(m[1]);
          if (m[1] === "title") entry.title = title(m[2]);
          else {
            const color = /^#[0-9a-f]{6}$/i.test(m[2])
              ? m[2]
              : colors.get(m[2].replace(/^color\./, ""));
            if (!color)
              throw Error("Use a supported color or a six-digit hex color.");
            entry.color = color;
          }
        }
        plots.push(entry);
        return;
      }
      const assignment = /^([a-zA-Z_]\w*)\s*=\s*(.+)$/.exec(line);
      if (!assignment || vars.has(assignment[1]) || vars.size >= 36)
        throw Error("Use a new variable assignment or plot(...).");
      vars.set(assignment[1], expression(assignment[2]));
    } catch (error) {
      throw Error("Line " + (i + 1) + " · " + (error as Error).message);
    }
  });
  if (!plots.length) throw Error("Add at least one plot.");
  return (bars) =>
    plots.map(({ title, color, value }) => ({
      title,
      color,
      points: value(bars).flatMap((v, i) =>
        v !== null && Number.isFinite(v)
          ? [{ time: bars[i].time, value: v }]
          : [],
      ),
    }));
}
