import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { FlaskConical, Plus, Trash2, X, Sparkles, Play } from "lucide-react";
import { pct, price, color, type Asset } from "./data";
import {
  indicatorNames,
  comparisonNames,
  breakout,
  simulate,
  type Strategy,
  type Rule,
  type Group,
  type Costs,
  type Report,
  type Trade,
} from "./strategy";
import "./strategy.css";

export function Builder({
  asset,
  initial,
  costs,
  drafted,
  close,
  done,
}: {
  asset: Asset;
  initial: Strategy;
  costs: Costs;
  drafted: boolean;
  close: () => void;
  done: (report: Report) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [strategy, setStrategy] = useState(initial);
  const [from, setFrom] = useState(asset.bars[0].time);
  const [to, setTo] = useState(asset.bars.at(-1)!.time);
  const [params, setParams] = useState(costs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shareStatus, setShareStatus] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const fields = [
    ["capital", "Starting capital", 0.01, 1e12],
    ["feeBps", "Fee per side (bps)", 0, 1000],
    ["slippageBps", "Slippage per side (bps)", 0, 1000],
  ] as const;

  async function share(file?: File) {
    setError("");
    setShareStatus("");
    setBusy(true);
    try {
      if (file) {
        if (file.size > 65536)
          throw new Error("Strategy files must be at most 64 KB.");
        const next = await invoke<Strategy>("strategy_import", {
          data: await file.text(),
        });
        setStrategy(next);
        setShareStatus(
          "Strategy imported. Review the rules and simulation settings before running.",
        );
      } else {
        const saved = await invoke<string | null>("strategy_export", {
          strategy,
        });
        if (saved) setShareStatus("Exported " + saved + ".");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      done(await simulate(asset, strategy, { ...params, from, to }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="strategy-builder"
      aria-labelledby="builder-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="row">
        <FlaskConical />
        <h2 id="builder-title">Strategy builder</h2>
        <div className="grow" />
        <button disabled={busy} title="Close strategy builder" onClick={close}>
          <X />
        </button>
      </div>
      {drafted && (
        <p className="draft-review">
          AI draft loaded. Review the rules and simulation settings before
          running.
        </p>
      )}
      <form onSubmit={run}>
        <fieldset disabled={busy}>
          <div className="builder-name">
            <label>
              Strategy name
              <input
                required
                value={strategy.name}
                maxLength={80}
                onChange={(e) =>
                  setStrategy({ ...strategy, name: e.target.value })
                }
              />
            </label>
            <button type="button" onClick={() => setStrategy(breakout)}>
              Load breakout preset
            </button>
          </div>
          {isTauri() && (
            <div className="row strategy-share">
              <input
                type="file"
                hidden
                ref={fileInput}
                aria-label="Strategy JSON file"
                accept=".json,application/json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void share(file);
                }}
              />
              <button
                type="button"
                className="chosen"
                onClick={() => fileInput.current?.click()}
              >
                Import strategy
              </button>
              <button type="button" onClick={() => void share()}>
                Export strategy
              </button>
              <small>
                {shareStatus || "Share entry and exit rules as JSON."}
              </small>
            </div>
          )}
          <div className="rule-groups">
            {(["entry", "exit"] as const).map((key) => (
              <RuleGroup
                key={key}
                side={key}
                group={strategy[key]}
                change={(group) => setStrategy({ ...strategy, [key]: group })}
              />
            ))}
          </div>
          <div className="simulation-settings">
            <div className="row">
              <h2>Simulation settings</h2>
              <div className="grow" />
              <small>
                {asset.symbol} · {asset.source} · {asset.currency} · Daily
              </small>
            </div>
            <div className="date-inputs">
              <label>
                Start date
                <input
                  required
                  type="date"
                  value={from}
                  min={asset.bars[0].time}
                  max={to || asset.bars.at(-1)!.time}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label>
                End date
                <input
                  required
                  type="date"
                  value={to}
                  min={from || asset.bars[0].time}
                  max={asset.bars.at(-1)!.time}
                  onChange={(e) => setTo(e.target.value)}
                />
              </label>
            </div>
            <div className="cost-inputs">
              {fields.map(([key, label, min, max]) => (
                <label key={key}>
                  {label}
                  <input
                    required
                    type="number"
                    step="any"
                    min={min}
                    max={max}
                    value={Number.isFinite(params[key]) ? params[key] : ""}
                    onChange={(e) =>
                      setParams({ ...params, [key]: e.target.valueAsNumber })
                    }
                  />
                </label>
              ))}
            </div>
            <small>
              100 bps = 1%. One long position uses available cash with
              fractional units. Orders fill at the next open. Open positions are
              marked at the final close.
            </small>
          </div>
          {error && (
            <p className="down" role="alert">
              {error}
            </p>
          )}
          <div className="builder-actions">
            <small>
              {asset.source === "Demo"
                ? "Synthetic data"
                : "Saved daily snapshot · Latest bar may be incomplete"}
            </small>
            <button className="primary" type="submit" disabled={!isTauri()}>
              <Play />
              {busy ? "Working…" : "Run backtest"}
            </button>
          </div>
          {!isTauri() && <small>Use the desktop app to run backtests.</small>}
        </fieldset>
      </form>
    </dialog>
  );
}

function RuleGroup({
  side,
  group,
  change,
}: {
  side: "entry" | "exit";
  group: Group;
  change: (group: Group) => void;
}) {
  const label = side === "entry" ? "Entry" : "Exit";
  function setRule(index: number, next: Rule) {
    change({
      ...group,
      rules: group.rules.map((r, i) => (i === index ? next : r)),
    });
  }
  return (
    <div className="rule-group">
      <div className="row">
        <h2>{label} rules</h2>
        <div className="grow" />
        <select
          aria-label={label + " match mode"}
          value={group.mode}
          onChange={(e) =>
            change({ ...group, mode: e.target.value as Group["mode"] })
          }
        >
          <option value="all">All conditions</option>
          <option value="any">Any condition</option>
        </select>
      </div>
      {group.rules.map((r, i) => {
        const field = label + " condition " + (i + 1);
        const adjustable =
          r.indicator === "rsi" || r.indicator === "return_pct";
        return (
          <div className="rule-block" key={i}>
            <div className="rule-row">
              <label>
                Indicator
                <select
                  aria-label={field + " indicator"}
                  value={r.indicator}
                  onChange={(e) => {
                    const indicator = e.target.value as Rule["indicator"];
                    setRule(i, {
                      ...r,
                      indicator,
                      threshold: indicator === "rsi" ? 50 : 0,
                    });
                  }}
                >
                  {Object.entries(indicatorNames).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={group.rules.length <= 1}
                title={"Remove " + field.toLowerCase()}
                onClick={() =>
                  change({
                    ...group,
                    rules: group.rules.filter((_, j) => j !== i),
                  })
                }
              >
                <Trash2 />
              </button>
            </div>
            <div className="rule-row">
              <label>
                Condition
                <select
                  aria-label={field + " comparison"}
                  value={r.comparison}
                  onChange={(e) =>
                    setRule(i, {
                      ...r,
                      comparison: e.target.value as Rule["comparison"],
                    })
                  }
                >
                  {Object.entries(comparisonNames).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Period
                <input
                  aria-label={field + " period"}
                  required
                  type="number"
                  min={2}
                  max={250}
                  value={Number.isFinite(r.period) ? r.period : ""}
                  onChange={(e) =>
                    setRule(i, { ...r, period: e.target.valueAsNumber })
                  }
                />
              </label>
              {adjustable && (
                <label>
                  Threshold
                  <input
                    aria-label={field + " threshold"}
                    required
                    type="number"
                    step="any"
                    min={r.indicator === "rsi" ? 0 : -100}
                    max={r.indicator === "rsi" ? 100 : 1000}
                    value={Number.isFinite(r.threshold) ? r.threshold : ""}
                    onChange={(e) =>
                      setRule(i, { ...r, threshold: e.target.valueAsNumber })
                    }
                  />
                </label>
              )}
            </div>
          </div>
        );
      })}
      <button
        className="chosen"
        type="button"
        disabled={group.rules.length >= 6}
        onClick={() =>
          change({
            ...group,
            rules: [
              ...group.rules,
              {
                indicator: "rsi",
                comparison: side === "entry" ? "above" : "below",
                period: 14,
                threshold: 50,
              },
            ],
          })
        }
      >
        <Plus />
        Add {side} rule
      </button>
    </div>
  );
}

export function LabHeader({
  report,
  build,
  draft,
  legacy,
  decision,
}: {
  report?: Report;
  build: () => void;
  draft: () => void;
  legacy: () => void;
  decision?: () => void;
}) {
  return (
    <div className="row lab-heading">
      <h2>{report ? report.strategy.name : "Breakout replay"}</h2>
      <div className="grow" />
      {report && <button onClick={legacy}>Legacy replay</button>}
      {decision && <button onClick={decision}>Decision report</button>}
      <button onClick={draft}>
        <Sparkles />
        Draft with AI
      </button>
      <button className="chosen" onClick={build}>
        Build strategy
      </button>
    </div>
  );
}

export function BacktestResults({
  report,
  asset,
  focus,
  select,
}: {
  report: Report;
  asset: Asset;
  focus?: string;
  select: (trade: Trade) => void;
}) {
  const [tab, setTab] = useState<"trades" | "equity">("trades");
  const money = (n: number) => price(n, asset);
  const mark = asset.bars.find((b) => b.time === report.to)!.close;
  return (
    <>
      <small>
        {report.from} → {report.to} · {asset.source} · {report.settings.feeBps}{" "}
        bps fee + {report.settings.slippageBps} bps slippage per side
      </small>
      <div className="lab-metrics">
        <div>
          <small>Net return</small>
          <b className={color(report.returnPct)}>{pct(report.returnPct)}</b>
        </div>
        <div>
          <small>Max drawdown</small>
          <b>{report.maxDrawdownPct.toFixed(2)}%</b>
        </div>
        <div>
          <small>Ending equity</small>
          <b>
            {money(report.endingEquity)} {asset.currency}
          </b>
        </div>
        <div>
          <small>Fees / Slippage</small>
          <b>
            {money(report.feesPaid)} / {money(report.slippageCost)}
          </b>
        </div>
      </div>
      <div className="row lab-tabs">
        <button
          className={tab === "trades" ? "chosen" : ""}
          onClick={() => setTab("trades")}
        >
          Trades · {report.trades.length}
        </button>
        <button
          className={tab === "equity" ? "chosen" : ""}
          onClick={() => setTab("equity")}
        >
          Equity curve
        </button>
        <div className="grow" />
        <small>
          {report.warmupBars ? report.warmupBars + " warm-up · " : ""}
          {report.pendingOrder ? report.pendingOrder + " pending · " : ""}
          {report.closedTrades} closed
          {report.winRatePct !== null
            ? " · " + report.winRatePct.toFixed(0) + "% win rate"
            : ""}
        </small>
      </div>
      {tab === "equity" ? (
        <Equity report={report} currency={asset.currency} />
      ) : (
        <div className="scroll lab-ledger">
          {report.trades.length === 0 && <small>No fills in this range.</small>}
          {[...report.trades].reverse().map((t) => (
            <button
              className={"trade " + (focus === t.entryDate ? "chosen" : "")}
              key={t.entryDate}
              onClick={() => select(t)}
            >
              <span title={"Entry signal at close " + t.entrySignalDate}>
                Buy {t.entryDate}
              </span>
              <b>{money(t.entryPrice)}</b>
              <span
                title={
                  t.exit
                    ? "Exit signal at close " + t.exit.signalDate
                    : "Position marked at final close"
                }
              >
                {t.exit ? "Sell " + t.exit.date : "Open · marked"}
              </span>
              <b>{money(t.exit?.price ?? mark)}</b>
              <b
                className={color(t.returnPct)}
                title={"Net P&L " + money(t.pnl)}
              >
                {pct(t.returnPct)}
              </b>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function Equity({ report, currency }: { report: Report; currency: string }) {
  const points = [
    report.settings.capital,
    ...report.equity.map((p) => p.equity),
  ];
  const min = Math.min(...points),
    max = Math.max(...points),
    span = max - min || 1;
  const body = points
    .map(
      (p, i) =>
        ((i / (points.length - 1)) * 600).toFixed(2) +
        "," +
        (92 - ((p - min) / span) * 84).toFixed(2),
    )
    .join(" ");
  return (
    <div className="equity-curve">
      <svg
        viewBox="0 0 600 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={"Equity curve in " + currency}
      >
        <polyline
          points={body}
          vectorEffect="non-scaling-stroke"
          fill="none"
          stroke="var(--accent)"
          strokeWidth={2}
        />
      </svg>
      <small>
        {report.from}
        <span>{currency} · Net of modeled costs</span>
        {report.to}
      </small>
    </div>
  );
}
