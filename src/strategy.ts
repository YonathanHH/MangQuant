import { invoke } from "@tauri-apps/api/core";
import type { Asset } from "./data";

export const indicatorNames = {
  prior_high: "Close vs prior high",
  prior_low: "Close vs prior low",
  sma: "Close vs SMA",
  ema: "Close vs EMA",
  rsi: "RSI",
  return_pct: "Return (%)",
} as const;
export const comparisonNames = {
  above: "Above",
  below: "Below",
  crosses_above: "Crosses above",
  crosses_below: "Crosses below",
} as const;
export type Rule = {
  indicator: keyof typeof indicatorNames;
  comparison: keyof typeof comparisonNames;
  period: number;
  threshold: number;
};
export type Group = { mode: "all" | "any"; rules: Rule[] };
export type Strategy = { name: string; entry: Group; exit: Group };
export const breakout: Strategy = {
  name: "Daily breakout",
  entry: {
    mode: "all",
    rules: [
      {
        indicator: "prior_high",
        comparison: "above",
        period: 20,
        threshold: 0,
      },
    ],
  },
  exit: {
    mode: "all",
    rules: [
      { indicator: "prior_low", comparison: "below", period: 10, threshold: 0 },
    ],
  },
};
export type Costs = { capital: number; feeBps: number; slippageBps: number };
export type Settings = Costs & { from: string; to: string };
export type Trade = {
  entrySignalDate: string;
  entryDate: string;
  entryPrice: number;
  quantity: number;
  entryFee: number;
  entrySlippage: number;
  pnl: number;
  returnPct: number;
  exit: {
    signalDate: string;
    date: string;
    price: number;
    fee: number;
    slippage: number;
  } | null;
};
export type Report = {
  strategy: Strategy;
  settings: Settings;
  from: string;
  to: string;
  equity: { date: string; equity: number }[];
  trades: Trade[];
  endingEquity: number;
  returnPct: number;
  maxDrawdownPct: number;
  feesPaid: number;
  slippageCost: number;
  closedTrades: number;
  winRatePct: number | null;
  warmupBars: number;
  pendingOrder: "Entry" | "Exit" | null;
  archiveId: number | null;
};
export async function simulate(
  asset: Asset,
  strategy: Strategy,
  settings: Settings,
) {
  return invoke<Report>("backtest", {
    snapshot:
      asset.source === "Demo" ? null : { id: asset.id, updated: asset.updated },
    bars:
      asset.source === "Demo"
        ? asset.bars.map(({ time, open, high, low, close }) => ({
            date: time,
            open,
            high,
            low,
            close,
          }))
        : [],
    strategy,
    settings,
  });
}
export function summarizeBacktest(report: Report, entryDate?: string) {
  const { equity, trades, ...summary } = report;
  return {
    ...summary,
    assumptions:
      "Long-only, one position, fully invested with fractional units. Evaluate at close and fill at next open. Fee and slippage are per side. Open positions are marked at final close.",
    sessions: equity.length,
    selectedTrade: trades.find((t) => t.entryDate === entryDate) ?? null,
    recentTrades: trades.slice(-6),
  };
}
