import type { Asset } from "./data";
import { trades } from "./data";

export function researchContext(
  asset: Asset,
  visible: { from: string; to: string } | null,
  lab: boolean,
  selectedEntry?: string,
) {
  const { bars, source, symbol, venue, currency } = asset;
  const last = bars.at(-1)!;
  const window = visible
    ? bars.filter((b) => b.time >= visible.from && b.time <= visible.to)
    : [];
  const selected = window.length ? window : bars.slice(-65);
  const first = selected[0];
  const end = selected.at(-1)!;
  const middle = {
    from: first.time,
    to: end.time,
    sessions: selected.length,
    firstClose: first.close,
    lastClose: end.close,
    low: Math.min(...selected.map((b) => b.low)),
    high: Math.max(...selected.map((b) => b.high)),
    closeChangePct: (end.close / first.close - 1) * 100,
    lastVisibleBar: {
      date: end.time,
      open: end.open,
      high: end.high,
      low: end.low,
      close: end.close,
      volume: end.volume,
    },
  };
  const chart = {
    symbol,
    venue,
    currency,
    source,
    synthetic: source === "Demo",
    period: "daily",
    lastDataDate: last.time,
    snapshotSavedAt: asset.updated || null,
    visibleRange: middle,
  };
  if (!lab) return chart;
  const fills = trades(bars);
  const describe = ({ entry, exit }: (typeof fills)[number]) => ({
    ref: "Trade " + entry.time,
    entryDate: entry.time,
    entryOpen: entry.open,
    exitDate: exit?.time ?? null,
    exitOpen: exit?.open ?? null,
    markClose: exit ? null : last.close,
    returnPct: ((exit?.open ?? last.close) / entry.open - 1) * 100,
  });
  const closed = fills.filter((t) => t.exit).map(describe);
  const focus = fills.find((t) => t.entry.time === selectedEntry);
  return {
    ...chart,
    backtest: {
      from: bars[0].time,
      to: last.time,
      entryRule:
        "Long when close exceeds all highs of the previous 20 sessions",
      exitRule:
        "Exit when close falls below all lows of the previous 10 sessions",
      assumptions:
        "Signals fill at the next open. One long position at a time. No fees or slippage. Open position marked at final close. Trade returns are unweighted.",
      totalTrades: fills.length,
      closedTrades: closed.length,
      winningClosedTrades: closed.filter((t) => t.returnPct > 0).length,
      averageClosedReturnPct: closed.length
        ? closed.reduce((sum, t) => sum + t.returnPct, 0) / closed.length
        : null,
      selectedTrade: focus ? describe(focus) : null,
      recentTrades: fills.slice(0, 8).map(describe),
    },
  };
}
