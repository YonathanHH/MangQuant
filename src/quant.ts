import { invoke } from "@tauri-apps/api/core";
import type { Asset } from "./data";

export type OverlayKey = "ema20" | "ema50" | "upperBand" | "lowerBand";
export type Overlay = Record<OverlayKey, number | null> & { time: string };
export type IndicatorKey =
  | OverlayKey
  | "rsi"
  | "macd"
  | "macdSignal"
  | "macdHistogram"
  | "atr"
  | "return20"
  | "relativeVolume";
export type Report = {
  time: string;
  close: number;
  score: number | null;
  indicators: Record<IndicatorKey, number | null>;
  signals: {
    name: string;
    rule: string;
    vote: number | null;
    inputs: [string, number][];
  }[];
  overlays: Overlay[];
};
const group = (a: Asset) => (a.venue === "NASDAQ" ? "US" : a.venue);
export { group as researchMarket };
export async function scan(assets: Asset[], includeOverlays = false) {
  const results: { Ok?: Report; Err?: string }[] = [];
  // Bound each IPC message when scanning large imported histories.
  for (let i = 0; i < assets.length; i += 4) {
    const series = assets
      .slice(i, i + 4)
      .map((a) =>
        a.bars.map(({ time, high, low, close, volume }) => ({
          time,
          high,
          low,
          close,
          volume,
        })),
      );
    results.push(
      ...(await invoke<typeof results>("quant_scan", {
        series,
        includeOverlays,
      })),
    );
  }
  return results;
}
export function bias(score: number | null | undefined) {
  return score == null
    ? "Insufficient history"
    : score >= 50
      ? "Bullish"
      : score <= -50
        ? "Bearish"
        : "Neutral";
}
export function numeric(n: number | null | undefined, digits = 2) {
  return n == null
    ? "—"
    : n.toLocaleString("en-US", { maximumFractionDigits: digits });
}
export const indicatorLabels: Record<IndicatorKey, string> = {
  ema20: "EMA 20",
  ema50: "EMA 50",
  rsi: "RSI 14",
  macd: "MACD 12/26",
  macdSignal: "MACD signal 9",
  macdHistogram: "MACD histogram",
  atr: "ATR 14",
  upperBand: "Bollinger upper",
  lowerBand: "Bollinger lower",
  return20: "20-session return (%)",
  relativeVolume: "Relative volume (×)",
};
