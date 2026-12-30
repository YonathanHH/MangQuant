import { invoke, isTauri } from "@tauri-apps/api/core";

export type Bar = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  fill: number;
};
const names = [
  ["BBCA", "Bank Central Asia"],
  ["BBRI", "Bank Rakyat Indonesia"],
  ["BMRI", "Bank Mandiri"],
  ["TLKM", "Telkom Indonesia"],
  ["ASII", "Astra International"],
  ["ANTM", "Aneka Tambang"],
  ["AAPL", "Apple"],
  ["MSFT", "Microsoft"],
  ["NVDA", "NVIDIA"],
  ["GOOGL", "Alphabet"],
];
export async function load() {
  const csv = isTauri()
    ? await invoke<string>("demo")
    : await fetch("/demo.csv").then((r) => r.text());
  const assets = names.map(([symbol, name], id) => ({
    symbol,
    name,
    id: symbol,
    source: "Demo" as string,
    precision: id < 6 ? 0 : 2,
    updated: "",
    venue: id < 6 ? "IDX" : "NASDAQ",
    currency: id < 6 ? "IDR" : "USD",
    bars: [] as Bar[],
  }));
  const d = new Date("2026-12-28T00:00:00Z"),
    days: string[] = [];
  while (days.length < 280) {
    if (d.getUTCDay() % 6) days.unshift(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  for (const line of csv.trim().split("\n")) {
    const [id, o, h, l, c, volume, fill] = line.split(",").map(Number);
    const bars = assets[id].bars,
      k = id < 6 ? 1 : 100;
    bars.push({
      time: days[bars.length],
      open: o / k,
      high: h / k,
      low: l / k,
      close: c / k,
      volume,
      fill,
    });
  }
  return assets;
}
export type Asset = Awaited<ReturnType<typeof load>>[number];
export const price = (n: number, a: Asset) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: a.precision,
    maximumFractionDigits: a.precision,
  });
export const change = (bars: Bar[]) => bars.at(-1)!.close - bars.at(-2)!.close;
export const pct = (n: number) => (n >= 0 ? "+" : "") + n.toFixed(2) + "%";
export const color = (n: number) => (n >= 0 ? "up" : "down");
export function trades(bars: Bar[]) {
  const result: { entry: Bar; exit?: Bar }[] = [];
  for (const bar of bars) {
    if (bar.fill === 1) result.push({ entry: bar });
    if (bar.fill === -1) result.at(-1)!.exit = bar;
  }
  return result.reverse();
}
