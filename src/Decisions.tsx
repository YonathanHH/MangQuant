import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ChartCandlestick, ClipboardCheck, RefreshCw } from "lucide-react";
import type { Asset } from "./data";
import { type Strategy, indicatorNames, comparisonNames } from "./strategy";
import "./decision.css";

type Limits = {
  minClosedTrades: number;
  minReturnPct: number;
  maxDrawdownPct: number;
};
const defaults: Limits = {
  minClosedTrades: 10,
  minReturnPct: 0,
  maxDrawdownPct: 25,
};
type Candidate = {
  snapshotId: string;
  snapshotUpdated: string;
  snapshotLastBar: string;
  symbol: string;
  market: string;
  currency: string;
  source: string;
  savedAt: string;
  run: {
    strategy: Strategy;
    from: string;
    to: string;
    capital: number;
    feeBps: number;
    slippageBps: number;
    sessions: number;
    closedTrades: number;
    returnPct: number;
    maxDrawdownPct: number;
    winRatePct: number | null;
    profitFactor: number | null;
    openTrades: number;
    pendingOrder: string | null;
  };
};
type Point = { date: string; value: number };
type Driver = {
  name: string;
  direction: string;
  status: string;
  rule: string;
  current: Point | null;
  reference: Point | null;
  value: number | null;
  unit: string;
};
type Decision = {
  id: number;
  cohort: string;
  rank: number | null;
  candidate: Candidate;
  qualified: boolean;
  contextIncomplete: boolean;
  score: number;
  checks: {
    name: string;
    passed: boolean;
    observed: string;
    requirement: string;
  }[];
  components: {
    name: string;
    points: number;
    maximum: number;
    detail: string;
  }[];
  alpha: {
    status: string;
    date: string | null;
    score: number | null;
    signals: {
      name: string;
      rule: string;
      vote: number | null;
      inputs: [string, number][];
    }[];
  };
  macroContext: {
    region: string | null;
    status: string;
    regime: { label: string; drivers: Driver[] } | null;
  };
  risk: {
    status: string;
    portfolio: string;
    base: string;
    exposurePct: number | null;
    drawdownPct: number | null;
    drawdownEnd: string | null;
  };
};
const fmt = (n: number | null, digits = 2) =>
  n == null
    ? "—"
    : n.toLocaleString("en-US", { maximumFractionDigits: digits });
const percent = (n: number | null) => (n == null ? "—" : fmt(n) + "%");

const fields = [
  ["minClosedTrades", "Minimum closed trades", 1, 500, 1],
  ["minReturnPct", "Minimum net return (%)", -100, 1000, "any"],
  ["maxDrawdownPct", "Maximum drawdown (%)", 0, 100, "any"],
] as const;

export function Decisions({
  library,
  focusId,
  openLab,
  openChart,
}: {
  library: Asset[];
  focusId?: number;
  openLab: () => void;
  openChart: (asset: Asset) => void;
}) {
  const desktop = isTauri();
  const [limits, setLimits] = useState(defaults);
  const [entries, setEntries] = useState<Decision[]>([]);
  const [cohort, setCohort] = useState("");
  const [selected, select] = useState<number | undefined>(focusId);
  const [filters, filter] = useState("all");
  const [busy, setBusy] = useState(desktop);
  const [error, setError] = useState("");
  const [applied, apply] = useState(defaults);

  useEffect(() => {
    if (!desktop) return;
    let live = true;
    setBusy(true);
    setError("");
    invoke<Decision[]>("decision_board", { limits: applied })
      .then((data) => {
        if (!live) return;
        setEntries(data);
        const focus = data.find((row) => row.id === focusId);
        const newest = [...data].sort(
          (a, b) =>
            b.candidate.savedAt.localeCompare(a.candidate.savedAt) ||
            b.id - a.id,
        )[0];
        setCohort((current) =>
          data.some((row) => row.cohort === current)
            ? current
            : ((focus ?? newest)?.cohort ?? ""),
        );
      })
      .catch((e) => {
        if (live) setError(String(e));
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [applied, library, desktop, focusId]);

  const groups = [...new Set(entries.map((row) => row.cohort))].sort((a, b) =>
    b.localeCompare(a),
  );
  const rows = entries.filter(
    (row) =>
      row.cohort === cohort &&
      (filters === "all" ||
        (filters === "qualified" ? row.qualified : !row.qualified)),
  );
  const current = rows.find((row) => row.id === selected) ?? rows[0];
  const asset =
    current && library.find((a) => a.id === current.candidate.snapshotId);
  const changed = fields.some(([key]) => limits[key] !== applied[key]);
  return (
    <section className="decision-screen">
      <div className="decision-top">
        <div>
          <h1>Decision Engine</h1>
          <small>Strategy qualification and ranking · Local research</small>
        </div>
        <div className="grow" />
        <button className="chosen" onClick={openLab}>
          Open Strategy Lab
        </button>
      </div>
      {!desktop ? (
        <p>Use the desktop app to evaluate saved backtests.</p>
      ) : (
        <>
          <form
            className="decision-controls"
            onSubmit={(e) => {
              e.preventDefault();
              apply({ ...limits });
            }}
          >
            {fields.map(([key, label, min, max, step]) => (
              <label key={key}>
                {label}
                <input
                  aria-label={label}
                  type="number"
                  required
                  min={min}
                  max={max}
                  step={step}
                  value={Number.isFinite(limits[key]) ? limits[key] : ""}
                  onChange={(e) =>
                    setLimits({ ...limits, [key]: e.target.valueAsNumber })
                  }
                />
              </label>
            ))}
            <button className="primary" disabled={busy}>
              <RefreshCw />
              {busy ? "Evaluating…" : changed ? "Apply limits" : "Re-evaluate"}
            </button>
          </form>
          {error && (
            <p className="down" role="alert">
              {error}
            </p>
          )}
          {!busy && !entries.length && !error && (
            <div className="decision-panel decision-empty">
              <h2>No connected-data backtests yet</h2>
              <p>
                Open a saved instrument in Markets and run a strategy in
                Strategy Lab. Completed connected-data runs appear here
                automatically.
              </p>
            </div>
          )}
          {!!entries.length && (
            <>
              <div className="decision-filters">
                <label>
                  Comparison group
                  <select
                    aria-label="Comparison group"
                    value={cohort}
                    onChange={(e) => {
                      setCohort(e.target.value);
                      select(undefined);
                    }}
                  >
                    {groups.map((group) => (
                      <option key={group}>{group}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Status
                  <select
                    aria-label="Qualification filter"
                    value={filters}
                    onChange={(e) => filter(e.target.value)}
                  >
                    <option value="all">All runs</option>
                    <option value="qualified">Qualified</option>
                    <option value="blocked">Not qualified</option>
                  </select>
                </label>
              </div>
              <div className="decision-grid">
                <div className="decision-panel decision-runs">
                  <div className="row decision-panel-title">
                    <ClipboardCheck />
                    <h2>Strategy ranking</h2>
                    <div className="grow" />
                    <small>{rows.length} runs</small>
                  </div>
                  <small className="decision-caption">
                    Groups share test dates, quote currency and modeled costs.
                    Only qualified runs receive a rank. Tied scores favor higher
                    return, lower drawdown, then more closed trades.
                  </small>
                  {!rows.length && <p>No runs match this filter.</p>}
                  {!!rows.length && (
                    <div className="decision-table">
                      <table>
                        <thead>
                          <tr>
                            <th>Rank</th>
                            <th>Strategy</th>
                            <th>Trades</th>
                            <th>Return</th>
                            <th>Drawdown</th>
                            <th>Score</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row) => {
                            const run = row.candidate.run;
                            return (
                              <tr
                                className={
                                  current?.id === row.id ? "selected" : ""
                                }
                                key={row.id}
                                onClick={() => select(row.id)}
                              >
                                <td>{row.rank ?? "—"}</td>
                                <th scope="row">
                                  <button
                                    aria-pressed={current?.id === row.id}
                                    onClick={() => select(row.id)}
                                  >
                                    {run.strategy.name}
                                  </button>
                                  <small>
                                    {row.candidate.symbol} ·{" "}
                                    {row.candidate.source}
                                  </small>
                                  <small
                                    className={
                                      row.qualified ? "up" : "decision-warn"
                                    }
                                  >
                                    {row.qualified
                                      ? row.contextIncomplete
                                        ? "Qualified · partial context"
                                        : "Qualified"
                                      : "Not qualified"}
                                  </small>
                                </th>
                                <td>{run.closedTrades}</td>
                                <td
                                  className={run.returnPct < 0 ? "down" : "up"}
                                >
                                  {percent(run.returnPct)}
                                </td>
                                <td>{percent(run.maxDrawdownPct)}</td>
                                <td>{fmt(row.score, 1)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
                {current && (
                  <DecisionReport
                    key={current.id}
                    item={current}
                    onChart={asset ? () => openChart(asset) : undefined}
                  />
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function DecisionReport({
  item,
  onChart,
}: {
  item: Decision;
  onChart?: () => void;
}) {
  const c = item.candidate,
    r = c.run;
  return (
    <div className="decision-panel decision-detail">
      <div className="row">
        <div>
          <h2>{r.strategy.name}</h2>
          <small>
            {c.symbol} · {c.market} · {c.source} · {c.currency}
          </small>
        </div>
        <div className="grow" />
        {onChart && (
          <button className="chosen" onClick={onChart}>
            <ChartCandlestick />
            View chart
          </button>
        )}
      </div>
      <div className="decision-status">
        <strong>
          {fmt(item.score, 1)} <small>/ 100</small>
        </strong>
        <span className={item.qualified ? "up" : "decision-warn"}>
          {item.qualified ? "Qualified for review" : "Not qualified"}
        </span>
        {item.contextIncomplete && (
          <small>Some context uses neutral points.</small>
        )}
      </div>
      <div className="decision-checks">
        {item.checks.map((check) => (
          <div className="decision-check" key={check.name}>
            <div className="row">
              <b>{check.name}</b>
              <div className="grow" />
              <span className={check.passed ? "up" : "down"}>
                {check.passed ? "Pass" : "Fail"}
              </span>
            </div>
            <small>
              {check.observed} · {check.requirement}
            </small>
          </div>
        ))}
      </div>
      <details className="decision-disclosure" open>
        <summary>Score breakdown</summary>
        {item.components.map((c) => (
          <div className="decision-check" key={c.name}>
            <div className="row">
              <b>{c.name}</b>
              <div className="grow" />
              <code>
                {fmt(c.points, 1)} / {c.maximum}
              </code>
            </div>
            <small>{c.detail}</small>
          </div>
        ))}
      </details>
      <details className="decision-disclosure">
        <summary>Archived backtest</summary>
        <small>
          {r.from} → {r.to} · {r.sessions} sessions · Saved{" "}
          {new Date(c.savedAt).toLocaleString()}
        </small>
        <small>
          Snapshot saved {new Date(c.snapshotUpdated).toLocaleString()} · Latest
          bar {c.snapshotLastBar}
        </small>
        <small>
          Starting capital {fmt(r.capital)} {c.currency} · {r.feeBps} bps fee
          and {r.slippageBps} bps slippage per side
        </small>
        <small>
          Win rate {percent(r.winRatePct)} · Profit factor {fmt(r.profitFactor)}{" "}
          · Open trades {r.openTrades}
          {r.pendingOrder && " · " + r.pendingOrder + " pending"}
        </small>
        {(["entry", "exit"] as const).map((side) => (
          <div key={side} className="decision-check">
            <b>
              {side === "entry" ? "Entry" : "Exit"} · {r.strategy[side].mode}{" "}
              rules
            </b>
            {r.strategy[side].rules.map((rule, i) => (
              <small key={i}>
                {indicatorNames[rule.indicator]} ({rule.period}) ·{" "}
                {comparisonNames[rule.comparison]}
                {rule.indicator === "rsi" || rule.indicator === "return_pct"
                  ? " " + fmt(rule.threshold)
                  : ""}
              </small>
            ))}
          </div>
        ))}
      </details>
      <details className="decision-disclosure">
        <summary>Current technical alpha</summary>
        <small>
          {item.alpha.status}
          {item.alpha.date && " · " + item.alpha.date}
          {item.alpha.score != null && " · Score " + item.alpha.score}
        </small>
        {item.alpha.signals.map((s) => (
          <div className="decision-check" key={s.name}>
            <b>
              {s.name} ·{" "}
              {s.vote == null ? "Warming up" : s.vote > 0 ? "+1" : s.vote}
            </b>
            <small>{s.rule}</small>
            <small>
              {s.inputs
                .map(([name, value]) => name + " " + fmt(value, 5))
                .join(" · ")}
            </small>
          </div>
        ))}
      </details>
      <details className="decision-disclosure">
        <summary>Macro regime</summary>
        <small>
          {item.macroContext.region ?? "No region mapping"} ·{" "}
          {item.macroContext.regime?.label ?? item.macroContext.status}
        </small>
        {item.macroContext.regime?.drivers.map((d) => (
          <div className="decision-check" key={d.name}>
            <b>
              {d.name} · {d.status === "Available" ? d.direction : d.status}
            </b>
            <small>
              {d.value == null ? "" : fmt(d.value) + " " + d.unit + " · "}
              {d.current && "Latest " + d.current.date}
              {d.reference && " vs " + d.reference.date}
            </small>
            <small>{d.rule}</small>
          </div>
        ))}
      </details>
      <details className="decision-disclosure">
        <summary>Portfolio risk</summary>
        <small>
          {item.risk.portfolio} · {item.risk.base} · {item.risk.status}
        </small>
        <small>
          Current instrument weight {percent(item.risk.exposurePct)} · 1Y
          fixed-holdings drawdown {percent(item.risk.drawdownPct)}
        </small>
        {item.risk.drawdownEnd && (
          <small>Common history ends {item.risk.drawdownEnd}</small>
        )}
      </details>
      <small className="decision-footnote">
        Backtest qualification uses historical results. Alpha, macro and
        portfolio context describe current cached data.
      </small>
    </div>
  );
}
