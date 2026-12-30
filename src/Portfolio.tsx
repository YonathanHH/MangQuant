import { useEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  Activity,
  ChartPie,
  LineChart,
  Plus,
  Settings2,
  ShieldAlert,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { type Asset } from "./data";
import "./portfolio.css";

type Holding = { assetId: string; units: number; averageCost: number | null };
type Config = {
  name: string;
  base: string;
  cash: number;
  holdings: Holding[];
  fx: Record<string, string>;
};
type Mark = { date: string; value: number };
type Position = {
  assetId: string;
  symbol: string;
  market: string;
  source: string;
  currency: string;
  units: number;
  averageCost: number | null;
  mark: Mark | null;
  fx: Mark | null;
  fxSource: string | null;
  value: number | null;
  weight: number | null;
  localReturnPct: number | null;
  issue: string | null;
  stale: boolean;
};
type Exposure = { label: string; value: number; weight: number };
type Concentration = { topPosition: number; topThree: number; hhi: number };
type Point = { date: string; value: number; drawdownPct: number };
type History = {
  points: Point[];
  maxDrawdownPct: number;
  currentDrawdownPct: number;
  gapLimited: boolean;
};
type Stress = {
  value: number;
  change: number;
  changePct: number;
  impacts: { assetId: string; symbol: string; value: number; change: number }[];
};
type Report = {
  positions: Position[];
  total: number | null;
  pricedSubtotal: number;
  markets: Exposure[];
  currencies: Exposure[];
  concentration: Concentration | null;
  history: History | null;
  stress: Stress | null;
};
type Scenario = {
  markets: Record<string, number>;
  currencies: Record<string, number>;
};
const emptyScenario = { markets: {}, currencies: {} } as Scenario;
const marketNames: Record<string, string> = {
  IDX: "IDX stocks",
  US: "US stocks",
  FX: "FX",
  Commodity: "Commodities",
  Crypto: "Crypto",
  Cash: "Cash",
};
const money = (value: number | null, ccy: string) =>
  value == null
    ? "—"
    : value.toLocaleString("en-US", {
        maximumFractionDigits: ccy === "IDR" || ccy === "JPY" ? 0 : 2,
      }) +
      " " +
      ccy;
const number = (value: number | null, digits = 2) =>
  value == null
    ? "—"
    : value.toLocaleString("en-US", { maximumFractionDigits: digits });
const percent = (value: number | null) =>
  value == null ? "—" : number(value) + "%";
const signed = (value: number | null) =>
  value != null && value > 0 ? "+" + percent(value) : percent(value);
const amount = (value: number) => (Number.isFinite(value) ? value : "");

function fxMatch(asset: Asset, from: string, to: string) {
  if (asset.venue !== "FX") return false;
  const symbol = asset.symbol.replace(/=X$/, "");
  const pair =
    symbol.includes("/") || symbol.includes("-")
      ? symbol.split(/[/\-]/)
      : [symbol.slice(0, 3), symbol.slice(3)];
  const [left, right] = pair;
  return (
    pair.length === 2 &&
    right === asset.currency &&
    ((left === from && right === to) || (left === to && right === from))
  );
}

export function Portfolio({
  library,
  openData,
  openChart,
}: {
  library: Asset[];
  openData: () => void;
  openChart: (a: Asset) => void;
}) {
  const desktop = isTauri();
  const [config, setConfig] = useState<Config>();
  const [report, setReport] = useState<Report>();
  const [editing, edit] = useState(false);
  const [tab, setTab] = useState<
    "holdings" | "exposure" | "drawdown" | "stress"
  >("holdings");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [days, setDays] = useState(365);
  const [scenario, setScenario] = useState<Scenario>(emptyScenario);
  const [applied, setApplied] = useState<Scenario>();
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    invoke<Config>("portfolio_load")
      .then((p) => {
        if (alive) setConfig(p);
      })
      .catch((e) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [desktop]);
  useEffect(() => {
    if (!config) return;
    let alive = true;
    setPending(true);
    setError("");
    invoke<Report>("portfolio_report", { days, scenario: applied ?? null })
      .then((r) => {
        if (alive) setReport(r);
      })
      .catch((e) => {
        if (alive) {
          setError(String(e));
          setReport(undefined);
        }
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
    };
  }, [config, library, days, applied]);
  const needs = report?.positions.filter((p) => p.issue) ?? [];
  const stale = report?.positions.filter((p) => p.stale) ?? [];
  const base = config?.base ?? "IDR";
  const marketKeys = [
    ...new Set(report?.positions.map((p) => p.market).filter(Boolean) ?? []),
  ].sort();
  const foreignKeys = [
    ...new Set(
      report?.positions.map((p) => p.currency).filter((c) => c && c !== base) ??
        [],
    ),
  ].sort();
  const canStress = report?.total != null && report.total > 0;
  return (
    <section className="portfolio-screen">
      <div className="portfolio-top">
        <div>
          <h1>Portfolio &amp; Risk</h1>
          <small>
            {config?.name ?? "Local portfolio"} · Base currency {base}
          </small>
        </div>
        <div className="grow" />
        <button
          disabled={!config}
          className="chosen"
          onClick={() => edit(true)}
        >
          <Settings2 />
          Edit holdings
        </button>
      </div>
      {!desktop ? (
        <p>Open the desktop app to value a portfolio from saved market data.</p>
      ) : (
        <>
          {error && (
            <p className="down" role="alert">
              {error}
            </p>
          )}
          {!config && !error && <p role="status">Loading portfolio…</p>}
          {config && (
            <>
              <div className="portfolio-kpis">
                <div>
                  <small>
                    {needs.length ? "Priced subtotal" : "Portfolio value"}
                  </small>
                  <b>
                    {money(
                      report ? (report.total ?? report.pricedSubtotal) : null,
                      base,
                    )}
                  </b>
                </div>
                <div>
                  <small>Cash balance</small>
                  <b>{money(config.cash, base)}</b>
                </div>
                <div>
                  <small>Positions priced</small>
                  <b>
                    {report ? report.positions.length - needs.length : "—"} /{" "}
                    {config.holdings.length}
                  </b>
                </div>
                <div>
                  <small>
                    Max drawdown ·{" "}
                    {days === 90 ? "3M" : days === 365 ? "1Y" : "3Y"} replay
                  </small>
                  <b>{percent(report?.history?.maxDrawdownPct ?? null)}</b>
                </div>
              </div>
              {needs.length > 0 && (
                <div className="portfolio-notice" role="status">
                  Valuation incomplete for {needs.length}{" "}
                  {needs.length === 1 ? "holding" : "holdings"}. Check the
                  prices and FX mappings below.
                </div>
              )}
              {stale.length > 0 && (
                <div className="portfolio-notice">
                  Latest prices or FX marks are more than seven days old for{" "}
                  {stale.length} {stale.length === 1 ? "holding" : "holdings"}.
                </div>
              )}
              <nav className="portfolio-tabs" aria-label="Portfolio views">
                {(
                  [
                    ["holdings", "Holdings", Wallet],
                    ["exposure", "Exposure", ChartPie],
                    ["drawdown", "Drawdown", LineChart],
                    ["stress", "Stress test", ShieldAlert],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    className={tab === key ? "active" : ""}
                    aria-pressed={tab === key}
                    onClick={() => setTab(key)}
                  >
                    <Icon />
                    {label}
                  </button>
                ))}
                <div className="grow" />
                {pending && <small role="status">Calculating…</small>}
              </nav>
              {tab === "holdings" && (
                <div className="portfolio-panel">
                  <div className="portfolio-panel-title">
                    <h2>Holdings</h2>
                    <small>Latest available price and FX marks</small>
                  </div>
                  {!config.holdings.length ? (
                    <div className="portfolio-empty">
                      <p>Add a holding from your saved market snapshots.</p>
                      <button
                        className="chosen"
                        onClick={library.length ? () => edit(true) : openData}
                      >
                        {library.length ? "Add a holding" : "Open data sources"}
                      </button>
                    </div>
                  ) : (
                    <div className="portfolio-table">
                      <table>
                        <thead>
                          <tr>
                            <th>Instrument</th>
                            <th>Units</th>
                            <th>Quote mark</th>
                            <th>FX to {base}</th>
                            <th>Local return</th>
                            <th>Value</th>
                            <th>Weight</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report?.positions.map((p) => {
                            const asset = library.find(
                              (a) => a.id === p.assetId,
                            );
                            return (
                              <tr key={p.assetId}>
                                <th scope="row">
                                  <button
                                    disabled={!asset}
                                    onClick={() => {
                                      if (asset) openChart(asset);
                                    }}
                                  >
                                    {p.symbol}
                                  </button>
                                  <small>
                                    {marketNames[p.market] ?? p.market}{" "}
                                    {p.source && "· " + p.source}
                                  </small>
                                  {p.issue && (
                                    <small className="down">{p.issue}</small>
                                  )}
                                </th>
                                <td>{number(p.units, 10)}</td>
                                <td>
                                  {p.mark
                                    ? number(
                                        p.mark.value,
                                        Math.max(asset?.precision ?? 2, 2),
                                      ) +
                                      " " +
                                      p.currency
                                    : "—"}
                                  <small>
                                    {p.mark?.date}
                                    {p.stale && " · Stale inputs"}
                                  </small>
                                </td>
                                <td>
                                  {p.currency === base
                                    ? "Base currency"
                                    : number(p.fx?.value ?? null, 8)}
                                  <small title={p.fxSource ?? undefined}>
                                    {p.fx?.date}
                                    {p.fxSource && " · " + p.fxSource}
                                  </small>
                                </td>
                                <td
                                  className={
                                    p.localReturnPct != null &&
                                    p.localReturnPct < 0
                                      ? "down"
                                      : p.localReturnPct != null &&
                                          p.localReturnPct > 0
                                        ? "up"
                                        : ""
                                  }
                                >
                                  {signed(p.localReturnPct)}
                                </td>
                                <td>{money(p.value, base)}</td>
                                <td>{percent(p.weight)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
              {tab === "exposure" && (
                <div className="risk-grid">
                  <ExposurePanel
                    title="Market exposure"
                    rows={report?.markets ?? []}
                    base={base}
                    markets
                  />
                  <ExposurePanel
                    title="Quote currency exposure"
                    rows={report?.currencies ?? []}
                    base={base}
                  />
                  <div className="portfolio-panel concentration-panel">
                    <div className="portfolio-panel-title">
                      <h2>Position concentration</h2>
                      <small>Share of invested value, excluding cash</small>
                    </div>
                    <div className="concentration-values">
                      <div>
                        <small>Largest holding</small>
                        <b>
                          {percent(report?.concentration?.topPosition ?? null)}
                        </b>
                      </div>
                      <div>
                        <small>Top three holdings</small>
                        <b>
                          {percent(report?.concentration?.topThree ?? null)}
                        </b>
                      </div>
                      <div>
                        <small>HHI · 0–10,000</small>
                        <b>{number(report?.concentration?.hhi ?? null, 0)}</b>
                      </div>
                    </div>
                    <small className="portfolio-note">
                      HHI sums squared position weights. A single holding scores
                      10,000. Market and currency weights include cash.
                    </small>
                  </div>
                </div>
              )}
              {tab === "drawdown" && (
                <div className="portfolio-panel">
                  <div className="row portfolio-panel-title">
                    <div>
                      <h2>Current holdings replay</h2>
                      <small>Fixed units and cash · Daily cached marks</small>
                    </div>
                    <div className="grow" />
                    <label>
                      Lookback
                      <select
                        aria-label="Drawdown lookback"
                        value={days}
                        onChange={(e) => setDays(Number(e.target.value))}
                      >
                        <option value="90">3 months</option>
                        <option value="365">1 year</option>
                        <option value="1095">3 years</option>
                      </select>
                    </label>
                  </div>
                  {report?.history ? (
                    <Drawdown history={report.history} base={base} />
                  ) : (
                    <p>
                      Drawdown needs at least two overlapping dates with prices
                      and any required FX rates.
                    </p>
                  )}
                  <small className="portfolio-note">
                    Uses today’s positions across the shared history. A prior
                    close carries forward for up to seven days. Drawdown
                    measures the decline from the running peak of the replay.
                  </small>
                </div>
              )}
              {tab === "stress" && (
                <div className="portfolio-panel">
                  <div className="portfolio-panel-title">
                    <h2>Stress test</h2>
                    <small>
                      Apply simultaneous price and FX shocks to the latest
                      valuation.
                    </small>
                  </div>
                  {!canStress ? (
                    <p>Value your holdings and cash to run a scenario.</p>
                  ) : (
                    <form
                      className="stress-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        setApplied({ ...scenario });
                      }}
                    >
                      <div className="row stress-actions">
                        <button
                          type="button"
                          className="chosen"
                          onClick={() => {
                            setScenario({
                              markets: {
                                IDX: -15,
                                US: -12,
                                FX: -5,
                                Commodity: -10,
                                Crypto: -25,
                              },
                              currencies: {},
                            });
                            setApplied(undefined);
                          }}
                        >
                          Risk-off preset
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setScenario(emptyScenario);
                            setApplied(undefined);
                          }}
                        >
                          Reset
                        </button>
                        <div className="grow" />
                        <button
                          className="primary"
                          type="submit"
                          disabled={pending}
                        >
                          <Activity />
                          Apply shocks
                        </button>
                      </div>
                      <div className="stress-fields">
                        {marketKeys.map((key) => (
                          <label key={key}>
                            {marketNames[key] ?? key} price (%)
                            <input
                              type="number"
                              min={-100}
                              max={300}
                              step="any"
                              required
                              value={amount(scenario.markets[key] ?? 0)}
                              onChange={(e) => {
                                setApplied(undefined);
                                setScenario({
                                  ...scenario,
                                  markets: {
                                    ...scenario.markets,
                                    [key]: e.target.valueAsNumber,
                                  },
                                });
                              }}
                            />
                          </label>
                        ))}
                        {foreignKeys.map((key) => (
                          <label key={key}>
                            {key} vs {base} (%)
                            <input
                              type="number"
                              min={-100}
                              max={300}
                              step="any"
                              required
                              value={amount(scenario.currencies[key] ?? 0)}
                              onChange={(e) => {
                                setApplied(undefined);
                                setScenario({
                                  ...scenario,
                                  currencies: {
                                    ...scenario.currencies,
                                    [key]: e.target.valueAsNumber,
                                  },
                                });
                              }}
                            />
                          </label>
                        ))}
                      </div>
                      <small className="portfolio-note">
                        Market and FX shocks multiply. A −10% FX shock reduces
                        that currency’s value against {base} by 10%. Cash stays
                        fixed. Preset values are illustrative.
                      </small>
                    </form>
                  )}
                  {applied && report?.stress && !pending && (
                    <div className="stress-results">
                      <div className="concentration-values">
                        <div>
                          <small>Stressed value</small>
                          <b>{money(report.stress.value, base)}</b>
                        </div>
                        <div>
                          <small>Value change</small>
                          <b
                            className={report.stress.change < 0 ? "down" : "up"}
                          >
                            {money(report.stress.change, base)}
                          </b>
                        </div>
                        <div>
                          <small>Portfolio shock</small>
                          <b
                            className={
                              report.stress.changePct < 0 ? "down" : "up"
                            }
                          >
                            {signed(report.stress.changePct)}
                          </b>
                        </div>
                      </div>
                      <div className="portfolio-table">
                        <table>
                          <thead>
                            <tr>
                              <th>Instrument</th>
                              <th>Stressed value</th>
                              <th>Change</th>
                            </tr>
                          </thead>
                          <tbody>
                            {report.stress.impacts.map((i) => (
                              <tr key={i.assetId}>
                                <th scope="row">{i.symbol}</th>
                                <td>{money(i.value, base)}</td>
                                <td>{money(i.change, base)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {editing && (
                <PortfolioEditor
                  initial={config}
                  library={library}
                  close={() => edit(false)}
                  saved={(value) => {
                    setReport(undefined);
                    setConfig(value);
                    setScenario(emptyScenario);
                    setApplied(undefined);
                    edit(false);
                  }}
                />
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

function ExposurePanel({
  title,
  rows,
  base,
  markets,
}: {
  title: string;
  rows: Exposure[];
  base: string;
  markets?: boolean;
}) {
  return (
    <div className="portfolio-panel">
      <div className="portfolio-panel-title">
        <h2>{title}</h2>
        <small>Share of portfolio value</small>
      </div>
      {!rows.length ? (
        <p>Exposure needs a complete valuation.</p>
      ) : (
        <div className="exposure-list">
          {rows.map((r) => (
            <div key={r.label} className="exposure-row">
              <div className="row">
                <b>{markets ? (marketNames[r.label] ?? r.label) : r.label}</b>
                <div className="grow" />
                <span>{money(r.value, base)}</span>
                <strong>{percent(r.weight)}</strong>
              </div>
              <div className="exposure-meter">
                <div style={{ width: Math.min(100, r.weight) + "%" }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Drawdown({ history, base }: { history: History; base: string }) {
  const { points } = history;
  const [inspection, inspect] = useState<number>();
  const index = Math.min(inspection ?? points.length - 1, points.length - 1);
  const values = points.map((p) => p.value);
  const min = Math.min(...values),
    max = Math.max(...values);
  const x = (i: number) => (i * 720) / (points.length - 1);
  const scale = Math.max(0.00001, history.maxDrawdownPct);
  const y = (p: Point) => 5 + (p.drawdownPct / scale) * 116;
  const path = points.map((p, i) => x(i) + "," + y(p)).join(" ");
  const active = points[index];
  return (
    <div className="drawdown-view">
      <div className="concentration-values">
        <div>
          <small>Maximum drawdown</small>
          <b>{percent(history.maxDrawdownPct)}</b>
        </div>
        <div>
          <small>Drawdown at last common date</small>
          <b>{percent(history.currentDrawdownPct)}</b>
        </div>
        <div>
          <small>Value range</small>
          <b>
            {money(min, base)} – {money(max, base)}
          </b>
        </div>
      </div>
      <div className="row">
        <small>0% · Previous peak</small>
        <div className="grow" />
        <small>
          {active.date} · {money(active.value, base)} ·{" "}
          {percent(active.drawdownPct)} drawdown
        </small>
      </div>
      <svg
        viewBox="0 0 720 128"
        preserveAspectRatio="none"
        aria-label="Historical drawdown"
        role="img"
      >
        <path
          d="M0 5H720"
          stroke="var(--border)"
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points={path}
          stroke="var(--negative)"
          fill="none"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={`M${x(index)} 0V128`}
          stroke="var(--muted)"
          opacity=".65"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <input
        type="range"
        min={0}
        max={points.length - 1}
        value={index}
        onChange={(e) => inspect(Number(e.target.value))}
        aria-label="Inspect drawdown date"
      />
      <div className="row">
        <small>{points[0].date}</small>
        <div className="grow" />
        <small>
          {points.at(-1)!.date} · {points.length} observations
        </small>
      </div>
      {history.gapLimited && (
        <small>
          Only the most recent continuous segment is shown because older
          observations have gaps.
        </small>
      )}
    </div>
  );
}

function PortfolioEditor({
  initial,
  library,
  close,
  saved,
}: {
  initial: Config;
  library: Asset[];
  close: () => void;
  saved: (p: Config) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(initial);
  const [candidate, setCandidate] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const byId = useMemo(() => new Map(library.map((a) => [a.id, a])), [library]);
  const available = library.filter(
    (a) =>
      !draft.holdings.some(
        (h) =>
          byId.get(h.assetId)?.venue === a.venue &&
          byId.get(h.assetId)?.symbol === a.symbol,
      ),
  );
  const required = [
    ...new Set(
      draft.holdings
        .map((h) => byId.get(h.assetId)?.currency)
        .filter((ccy): ccy is string => !!ccy && ccy !== draft.base),
    ),
  ].sort();
  const currencies = [
    ...new Set(["IDR", "USD", draft.base, ...library.map((a) => a.currency)]),
  ].sort();
  function applyHolding(id: string, patch: Partial<Holding>) {
    setDraft((prev) => ({
      ...prev,
      holdings: prev.holdings.map((h) =>
        h.assetId === id ? { ...h, ...patch } : h,
      ),
    }));
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError("");
    try {
      const fx = Object.fromEntries(
        Object.entries(draft.fx).filter(([k]) => required.includes(k)),
      );
      saved(
        await invoke<Config>("portfolio_save", { portfolio: { ...draft, fx } }),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <dialog
      className="portfolio-editor"
      ref={dialog}
      aria-labelledby="portfolio-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) close();
      }}
    >
      <div className="row">
        <Wallet />
        <h2 id="portfolio-title">Edit holdings</h2>
        <div className="grow" />
        <button
          title="Close portfolio editor"
          disabled={pending}
          onClick={close}
        >
          <X />
        </button>
      </div>
      <form onSubmit={submit}>
        <fieldset disabled={pending}>
          <div className="portfolio-fields">
            <label>
              Portfolio name
              <input
                value={draft.name}
                maxLength={80}
                required
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Base currency
              <select
                aria-label="Base currency"
                value={draft.base}
                onChange={(e) =>
                  setDraft({ ...draft, base: e.target.value, fx: {} })
                }
              >
                {currencies.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Cash balance ({draft.base})
              <input
                aria-label="Cash balance"
                type="number"
                min={0}
                max={1e15}
                step="any"
                required
                value={amount(draft.cash)}
                onChange={(e) =>
                  setDraft({ ...draft, cash: e.target.valueAsNumber })
                }
              />
            </label>
          </div>
          <small>
            Enter cash in the base currency. Changing the base keeps the entered
            cash amount.
          </small>
          <div className="portfolio-add row">
            <label>
              Saved instrument
              <select
                aria-label="Saved instrument"
                value={candidate}
                onChange={(e) => setCandidate(e.target.value)}
              >
                <option value="">
                  {available.length
                    ? "Choose an instrument"
                    : "No unused saved instruments"}
                </option>
                {available.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.symbol} · {a.venue} · {a.currency} · {a.source}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="chosen"
              disabled={
                !available.some((a) => a.id === candidate) ||
                draft.holdings.length >= 100
              }
              onClick={() => {
                setDraft({
                  ...draft,
                  holdings: [
                    ...draft.holdings,
                    { assetId: candidate, units: 1, averageCost: null },
                  ],
                });
                setCandidate("");
              }}
            >
              <Plus />
              Add holding
            </button>
          </div>
          {draft.holdings.map((h) => {
            const a = byId.get(h.assetId);
            const label = a?.symbol ?? h.assetId.split(":")[2] ?? h.assetId;
            return (
              <div className="portfolio-edit-row" key={h.assetId}>
                <div>
                  <b>{label}</b>
                  <small>
                    {a ? a.currency + " · " + a.source : "Snapshot missing"}
                  </small>
                </div>
                <label>
                  Units
                  <input
                    aria-label={label + " units"}
                    type="number"
                    min={1e-12}
                    max={1e15}
                    step="any"
                    required
                    value={amount(h.units)}
                    onChange={(e) =>
                      applyHolding(h.assetId, { units: e.target.valueAsNumber })
                    }
                  />
                </label>
                <label>
                  Average cost{a ? " (" + a.currency + ")" : ""}
                  <input
                    aria-label={label + " average cost"}
                    type="number"
                    min={1e-12}
                    max={1e15}
                    step="any"
                    placeholder="Optional"
                    value={h.averageCost ?? ""}
                    onChange={(e) =>
                      applyHolding(h.assetId, {
                        averageCost:
                          e.target.value === "" ? null : e.target.valueAsNumber,
                      })
                    }
                  />
                </label>
                <button
                  type="button"
                  title={"Remove " + label}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      holdings: draft.holdings.filter((p) => p !== h),
                    })
                  }
                >
                  <Trash2 />
                </button>
              </div>
            );
          })}
          {!!required.length && (
            <div className="portfolio-fx">
              <h2>Currency conversions</h2>
              <small>
                Match each foreign quote currency to a saved direct or inverse
                FX pair.
              </small>
              {required.map((ccy) => {
                const matched = library.filter((a) =>
                  fxMatch(a, ccy, draft.base),
                );
                return (
                  <label key={ccy}>
                    {ccy} → {draft.base}
                    <select
                      aria-label={ccy + " to " + draft.base + " FX pair"}
                      value={draft.fx[ccy] ?? ""}
                      onChange={(e) => {
                        const fx = { ...draft.fx };
                        if (e.target.value) fx[ccy] = e.target.value;
                        else delete fx[ccy];
                        setDraft({ ...draft, fx });
                      }}
                    >
                      <option value="">
                        {matched.length
                          ? "Choose FX snapshot"
                          : "Fetch a matching pair in Data sources"}
                      </option>
                      {draft.fx[ccy] &&
                        !matched.some((a) => a.id === draft.fx[ccy]) && (
                          <option value={draft.fx[ccy]}>
                            Missing FX snapshot
                          </option>
                        )}
                      {matched.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.symbol} · {a.source}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
          )}
          {error && (
            <p role="alert" className="down">
              {error}
            </p>
          )}
          <div className="row editor-bottom">
            <small>Average cost shows price return in quote currency.</small>
            <div className="grow" />
            <button type="submit" className="primary">
              Save portfolio
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
