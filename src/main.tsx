import { version } from "../package.json";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ChartCandlestick,
  FlaskConical,
  Search,
  Settings2,
  Star,
  Maximize2,
  Minimize2,
  ChartSpline,
  ChartNoAxesCombined,
  Database,
  X,
  ArrowUpRight,
  ArrowDownRight,
  PanelLeft,
  Plus,
  ChevronRight,
  Activity,
} from "lucide-react";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/jetbrains-mono";
import tokens from "../brand-identity-kit/developer/brand-tokens.json";
import {
  load,
  change,
  pct,
  price,
  color,
  trades,
  type Asset,
  type Bar,
} from "./data";
import { Chart } from "./Chart";
import { useChartTools } from "./ChartTools";
import "./style.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Connections } from "./Connections";
import { MangAI } from "./MangAI";
import { researchContext } from "./aiContext";
import {
  Sparkles,
  ScanLine,
  Globe2,
  BriefcaseBusiness,
  ClipboardCheck,
} from "lucide-react";
import { Macro } from "./Macro";
import { Portfolio } from "./Portfolio";
import { Decisions } from "./Decisions";
import { Research } from "./Research";
import { Builder, LabHeader, BacktestResults } from "./StrategyLab";
import {
  breakout,
  summarizeBacktest,
  type Strategy,
  type Costs,
  type Report,
} from "./strategy";
import { scan, type Overlay } from "./quant";

for (const [key, value] of Object.entries(tokens.colors))
  document.documentElement.style.setProperty("--" + key, value);
function Spark({ bars }: { bars: Bar[] }) {
  const values = bars.slice(-32).map((b) => b.close),
    low = Math.min(...values),
    span = Math.max(...values) - low;
  const points = values
    .map(
      (n, i) =>
        (i * 62) / (values.length - 1) +
        "," +
        (25 - ((n - low) * 22) / (span || 1)),
    )
    .join(" ");
  return (
    <svg viewBox="0 0 62 28" className={"spark " + color(change(bars))}>
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}
const ranges = { "1M": 22, "3M": 65, "6M": 130, "1Y": 261, All: 25000 };
function App({ assets: demo }: { assets: Asset[] }) {
  const [library, setLibrary] = useState<Asset[]>([]);
  const [connections, show] = useState(false);
  const [showAI, setShowAI] = useState(false);
  const [draftAI, setDraftAI] = useState(false);
  const [builder, setBuilder] = useState<{
    initial: Strategy;
    drafted: boolean;
  }>();
  const [lastStrategy, setLastStrategy] = useState<Strategy>(breakout);
  const [lastCosts, setLastCosts] = useState<Costs>({
    capital: 10000,
    feeBps: 10,
    slippageBps: 5,
  });
  const [testRun, setTestRun] = useState<{ asset: Asset; report: Report }>();
  const [visible, onVisible] = useState<{ from: string; to: string } | null>(
    null,
  );
  const [cacheError, setCacheError] = useState("");
  useEffect(() => {
    if (isTauri())
      invoke<Asset[]>("cached")
        .then((rows) => {
          setLibrary(rows);
          const selected = rows.find((a) => a.id === localStorage.symbol);
          if (selected) select(selected);
        })
        .catch((e) => setCacheError(String(e)));
  }, []);
  const [asset, select] = useState(
    demo.find((a) => a.id === localStorage.symbol) ?? demo[0],
  );
  const chartTools = useChartTools(asset);
  const [inResearch, setResearch] = useState(false);
  const [inMacro, setMacro] = useState(false);
  const [inPortfolio, setPortfolio] = useState(false);
  const [inDecision, setDecision] = useState(false);
  const [decisionFocus, focusDecision] = useState<number>();
  const [country, setCountry] = useState<"ID" | "US">("ID");
  const [overlayMode, setOverlayMode] = useState<"none" | "ema" | "bands">(
    "none",
  );
  const [overlayData, setOverlayData] = useState<{
    asset: Asset;
    values: Overlay[];
  }>();
  const [overlayError, setOverlayError] = useState("");
  useEffect(() => {
    if (overlayMode === "none" || inResearch || !isTauri()) return;
    let current = true;
    setOverlayError("");
    scan([asset], true)
      .then(([result]) => {
        if (!current) return;
        if (result.Ok) setOverlayData({ asset, values: result.Ok.overlays });
        else setOverlayError(result.Err ?? "Indicator data unavailable.");
      })
      .catch((e) => {
        if (current) setOverlayError(String(e));
      });
    return () => {
      current = false;
    };
  }, [asset, overlayMode, inResearch]);
  const [lab, setLab] = useState(false),
    [line, setLine] = useState(localStorage.view === "line"),
    [ma, setMa] = useState(localStorage.ma === "true");
  const [range, setRange] = useState("3M"),
    [hover, onHover] = useState<Bar>(),
    [focus, setFocus] = useState<Bar>();
  const [filter, setFilter] = useState("All"),
    [query, search] = useState(""),
    [expanded, expand] = useState(false),
    [hidden, hide] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.stars || "[]");
      if (Array.isArray(saved))
        return saved.filter((id): id is string => typeof id === "string");
    } catch {
      /* Recover from invalid preferences without discarding market data. */
    }
    return [];
  });
  const [confirmReset, setConfirmReset] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null);
  const { bars, currency, venue, symbol, name } = asset;
  const last = bars.at(-1)!,
    diff = change(bars),
    bar = hover ?? last,
    fmt = (n: number) => price(n, asset);
  const synthetic = asset.source === "Demo";
  const assets = synthetic ? demo : library;
  const list = assets.filter((a) =>
    query
      ? (a.name + " " + a.symbol).toLowerCase().includes(query.toLowerCase())
      : filter === "All" ||
        filter === a.venue ||
        (filter === "Stars" && favorites.includes(a.id)),
  );
  const fills = trades(bars);
  const report = lab && testRun?.asset === asset ? testRun.report : undefined;
  const fillMarkers = useMemo(() => {
    if (!report) return undefined;
    const markers: Record<string, number> = {};
    for (const t of report.trades) {
      markers[t.entryDate] = 1;
      if (t.exit) markers[t.exit.date] = -1;
    }
    return markers;
  }, [report]);
  function pick(a: Asset) {
    onHover(undefined);
    select(a);
    search("");
    setFilter("All");
    setFocus(undefined);
    localStorage.symbol = a.id;
  }
  function mode(next: boolean) {
    setLab(next);
    setResearch(false);
    setMacro(false);
    setPortfolio(false);
    setDecision(false);
    expand(false);
    setFocus(undefined);
    setRange(next ? "All" : "3M");
  }
  function openDecision(id?: number) {
    mode(false);
    focusDecision(id);
    setDecision(true);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        builder ||
        connections ||
        inResearch ||
        inMacro ||
        inPortfolio ||
        inDecision ||
        document.querySelector("dialog[open]")
      )
        return;
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        expand(false);
        hide(false);
        requestAnimationFrame(() => input.current?.focus());
      }
      if (e.key === "Escape" && !e.defaultPrevented) {
        expand(false);
        search("");
        input.current?.blur();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [builder, connections, inResearch, inMacro, inPortfolio, inDecision]);
  const year = bars.slice(-261);
  return (
    <>
      <header>
        <div className="brand">
          <img src="/brand/mangquant-symbol-dark.svg" alt="" />
          MangQuant
        </div>
        <nav aria-label="Workspaces">
          <button
            className={
              !inDecision && !inPortfolio && !inMacro && !inResearch && !lab
                ? "active"
                : ""
            }
            onClick={() => mode(false)}
          >
            <ChartCandlestick />
            Markets
          </button>
          <button
            className={
              !inDecision && !inPortfolio && !inMacro && !inResearch && lab
                ? "active"
                : ""
            }
            onClick={() => mode(true)}
          >
            <FlaskConical />
            Strategy Lab
          </button>
          <button
            className={inResearch && !inMacro ? "active" : ""}
            onClick={() => {
              setMacro(false);
              setPortfolio(false);
              setResearch(true);
              setDecision(false);
            }}
          >
            <ScanLine />
            Research
          </button>
          <button
            className={inMacro ? "active" : ""}
            onClick={() => {
              setResearch(false);
              setPortfolio(false);
              setMacro(true);
              setDecision(false);
            }}
          >
            <Globe2 />
            Macro
          </button>
          <button
            className={inPortfolio ? "active" : ""}
            onClick={() => {
              setResearch(false);
              setMacro(false);
              setPortfolio(true);
              setDecision(false);
            }}
          >
            <BriefcaseBusiness />
            Portfolio
          </button>
          <button
            className={inDecision ? "active" : ""}
            onClick={() => openDecision()}
          >
            <ClipboardCheck />
            Decisions
          </button>
        </nav>
        <div className="grow" />
        <button className="connect" onClick={() => show(true)}>
          <Database />
          Data sources
        </button>
        <button
          className={showAI ? "chosen" : ""}
          aria-pressed={showAI}
          onClick={() => {
            if (inResearch || inMacro || inPortfolio || inDecision) {
              mode(false);
              setShowAI(true);
            } else setShowAI(!showAI);
            expand(false);
          }}
        >
          <Sparkles />
          Mang AI
        </button>
        {!inResearch && !inMacro && !inPortfolio && !inDecision && (
          <span
            className="badge"
            title={synthetic ? "Synthetic prices" : asset.source + " · Cached"}
          >
            {synthetic ? "Demo data" : asset.source + " · Cached"}
          </span>
        )}
        <button title="Preferences" onClick={() => dialog.current?.showModal()}>
          <Settings2 />
        </button>
      </header>
      {inDecision ? (
        <main>
          <Decisions
            library={library}
            focusId={decisionFocus}
            openLab={() => mode(true)}
            openChart={(a) => {
              pick(a);
              mode(false);
              hide(false);
            }}
          />
        </main>
      ) : inPortfolio ? (
        <main>
          <Portfolio
            library={library}
            openData={() => show(true)}
            openChart={(a) => {
              pick(a);
              mode(false);
              hide(false);
            }}
          />
        </main>
      ) : inMacro ? (
        <main>
          <Macro {...{ country, setCountry }} />
        </main>
      ) : inResearch ? (
        <main>
          <Research
            demo={demo}
            library={library}
            current={asset}
            connections={() => show(true)}
            open={(a) => {
              pick(a);
              mode(false);
              setOverlayMode("ema");
              hide(false);
            }}
          />
        </main>
      ) : (
        <main className={showAI && !expanded ? "with-ai" : undefined}>
          {!expanded && !hidden && (
            <aside>
              <div className="row">
                <h2>Watchlist</h2>
                <div className="grow" />
                <button
                  className="watch-add"
                  aria-label="Add instrument"
                  title="Add instrument"
                  onClick={() => show(true)}
                >
                  <Plus />
                </button>
                <button title="Hide watchlist" onClick={() => hide(true)}>
                  <PanelLeft />
                </button>
              </div>
              <label className="search">
                <Search />
                <input
                  ref={input}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  aria-label="Search instruments"
                  placeholder="Search instruments"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && list.length) pick(list[0]);
                  }}
                />
                {query ? (
                  <button title="Clear search" onClick={() => search("")}>
                    <X />
                  </button>
                ) : (
                  <kbd>Ctrl K</kbd>
                )}
              </label>
              <div className="filters">
                {(synthetic
                  ? ["All", "IDX", "NASDAQ", "Stars"]
                  : ["All", ...new Set(assets.map((a) => a.venue)), "Stars"]
                ).map((f) => (
                  <button
                    key={f}
                    title={f === "Stars" ? "Favorites" : f}
                    className={filter === f && !query ? "chosen" : ""}
                    onClick={() => {
                      search("");
                      setFilter(f);
                    }}
                  >
                    {f === "Stars" ? <Star /> : f}
                  </button>
                ))}
              </div>
              <div className="labels">
                <span>Symbol</span>
                <span>Last / Day</span>
              </div>
              <div className="scroll">
                {list.map((a) => {
                  const d = change(a.bars);
                  return (
                    <button
                      key={a.id}
                      className={"stock " + (a === asset ? "selected" : "")}
                      onClick={() => pick(a)}
                    >
                      <div>
                        <strong>{a.symbol}</strong>
                        <small>
                          {a.venue}
                          {!synthetic && " · " + a.source}
                        </small>
                      </div>
                      <Spark bars={a.bars} />
                      <div>
                        <b>{price(a.bars.at(-1)!.close, a)}</b>
                        <small className={color(d)}>
                          {pct((100 * d) / a.bars.at(-2)!.close)}
                        </small>
                      </div>
                    </button>
                  );
                })}
                {!list.length && (
                  <p>
                    {query
                      ? "No matching instruments."
                      : "Star a symbol to add it here."}
                  </p>
                )}
              </div>
            </aside>
          )}
          <section>
            <div className="summary">
              {hidden && !expanded && (
                <button title="Show watchlist" onClick={() => hide(false)}>
                  <PanelLeft />
                </button>
              )}
              <div>
                <div className="row">
                  <h1>{symbol}</h1>
                  <span className="venue">{venue}</span>
                  <button
                    title={
                      favorites.includes(asset.id)
                        ? "Remove favorite"
                        : "Add favorite"
                    }
                    onClick={() => {
                      const next = favorites.includes(asset.id)
                        ? favorites.filter((s) => s !== asset.id)
                        : [...favorites, asset.id];
                      setFavorites(next);
                      localStorage.stars = JSON.stringify(next);
                    }}
                  >
                    <Star
                      className={favorites.includes(asset.id) ? "gold" : ""}
                    />
                  </button>
                </div>
                <small>{name}</small>
              </div>
              <div className="grow" />
              <div className="quote">
                <strong>{fmt(last.close)}</strong> {currency}
                <div className={color(diff)}>
                  {diff >= 0 ? <ArrowUpRight /> : <ArrowDownRight />}
                  {diff >= 0 ? "+" : ""}
                  {fmt(diff)} ({pct((100 * diff) / bars.at(-2)!.close)})
                </div>
              </div>
            </div>
            <div className="tools">
              {Object.entries(ranges).map(([label]) => (
                <button
                  key={label}
                  className={range === label && !focus ? "chosen" : ""}
                  onClick={() => {
                    setFocus(undefined);
                    setRange(label);
                  }}
                >
                  {label}
                </button>
              ))}
              <i />
              1D
              <div className="grow" />
              <button
                title="20-session simple moving average"
                className={ma ? "chosen" : ""}
                onClick={() => {
                  localStorage.ma = String(!ma);
                  setMa(!ma);
                }}
              >
                <ChartNoAxesCombined />
                SMA 20
              </button>
              {isTauri() && (
                <select
                  className="research-overlay"
                  aria-label="Technical overlays"
                  value={overlayMode}
                  onChange={(e) =>
                    setOverlayMode(e.target.value as typeof overlayMode)
                  }
                >
                  <option value="none">Overlays</option>
                  <option value="ema">EMA 20 / 50</option>
                  <option value="bands">Bollinger 20 / 2</option>
                </select>
              )}
              <i />
              <button
                title="Candlesticks"
                className={!line ? "chosen" : ""}
                onClick={() => {
                  localStorage.view = "candles";
                  setLine(false);
                }}
              >
                <ChartCandlestick />
              </button>
              <button
                title="Area chart"
                className={line ? "chosen" : ""}
                onClick={() => {
                  localStorage.view = "line";
                  setLine(true);
                }}
              >
                <ChartSpline />
              </button>
              <i />
              <button
                title={expanded ? "Restore" : "Expand chart"}
                onClick={() => expand(!expanded)}
              >
                {expanded ? <Minimize2 /> : <Maximize2 />}
              </button>
            </div>
            <div className="ohlc">
              {bar.time}{" "}
              {(["open", "high", "low", "close"] as const).map((k) => (
                <span key={k}>
                  {k[0].toUpperCase()}{" "}
                  <b className={color(bar.close - bar.open)}>{fmt(bar[k])}</b>
                </span>
              ))}
              <span>
                Vol{" "}
                {bar.volume == null
                  ? "—"
                  : bar.volume.toLocaleString("en-US", { notation: "compact" })}
              </span>
            </div>
            {overlayMode !== "none" && (
              <div className="overlay-legend">
                {overlayError ? (
                  <span className="down" role="alert">
                    {overlayError}
                  </span>
                ) : overlayData?.asset !== asset ? (
                  "Calculating overlays…"
                ) : overlayMode === "ema" ? (
                  <>
                    <span className="legend-a">EMA 20</span>
                    <span className="legend-b">EMA 50</span>
                  </>
                ) : (
                  <span className="legend-b">
                    Bollinger upper / lower · 20 sessions · 2σ
                  </span>
                )}
              </div>
            )}
            {chartTools.toolbar}
            {chartTools.legend}
            <Chart
              drawings={chartTools.drawings}
              plots={chartTools.plots}
              onPoint={chartTools.onPoint}
              editing={chartTools.editing}
              fillMarkers={fillMarkers}
              overlayMode={overlayMode}
              overlays={
                overlayData?.asset === asset ? overlayData.values : undefined
              }
              {...{ asset, line, ma, lab, focus, onHover, onVisible }}
              count={ranges[range as keyof typeof ranges]}
            />
            {!expanded &&
              (!lab ? (
                <article>
                  <div className="row">
                    <Activity />
                    <h2>Market snapshot</h2>
                    <div className="grow" />
                    <button className="link" onClick={() => mode(true)}>
                      Open Strategy Lab
                      <ChevronRight />
                    </button>
                  </div>
                  <div className="stats">
                    {[
                      ["Prev. close", fmt(bars.at(-2)!.close)],
                      ["Day range", fmt(last.low) + " – " + fmt(last.high)],
                      [
                        "Range · " + year.length + "D",
                        fmt(Math.min(...year.map((b) => b.low))) +
                          " – " +
                          fmt(Math.max(...year.map((b) => b.high))),
                      ],
                      [
                        "Avg. vol · " + Math.min(20, bars.length) + "D",
                        bars.slice(-20).some((b) => b.volume == null)
                          ? "—"
                          : (
                              bars
                                .slice(-20)
                                .reduce((s, b) => s + b.volume!, 0) /
                              Math.min(20, bars.length)
                            ).toLocaleString("en-US", { notation: "compact" }),
                      ],
                    ].map(([key, value]) => (
                      <div key={key}>
                        <small>{key}</small>
                        <b>{value}</b>
                      </div>
                    ))}
                  </div>
                </article>
              ) : (
                <article className={"lab" + (report ? " lab-backtest" : "")}>
                  <LabHeader
                    report={report}
                    decision={
                      report?.archiveId != null
                        ? () => openDecision(report.archiveId!)
                        : undefined
                    }
                    build={() =>
                      setBuilder({ initial: lastStrategy, drafted: false })
                    }
                    draft={() => {
                      setShowAI(true);
                      setDraftAI(true);
                      expand(false);
                    }}
                    legacy={() => {
                      setTestRun(undefined);
                      setFocus(undefined);
                    }}
                  />
                  {report ? (
                    <BacktestResults
                      report={report}
                      asset={asset}
                      focus={focus?.time}
                      select={(trade) =>
                        setFocus(bars.find((b) => b.time === trade.entryDate))
                      }
                    />
                  ) : (
                    <>
                      <small>
                        {fills.length} trades · Close above prior 20 highs to
                        enter, below prior 10 lows to exit. Next open fills · No
                        costs · All sessions.
                      </small>
                      <div className="scroll">
                        {fills.map(({ entry, exit }) => {
                          const result =
                            ((exit?.open ?? last.close) / entry.open - 1) * 100;
                          return (
                            <button
                              key={entry.time}
                              className={
                                "trade " + (focus === entry ? "chosen" : "")
                              }
                              onClick={() => setFocus(entry)}
                            >
                              <span>Buy {entry.time}</span>
                              <b>{fmt(entry.open)}</b>
                              <span>
                                {exit ? "Sell " + exit.time : "Open · marked"}
                              </span>
                              <b>{fmt(exit?.open ?? last.close)}</b>
                              <b className={color(result)}>{pct(result)}</b>
                            </button>
                          );
                        })}
                        {!fills.length && "No trades in this sample."}
                      </div>
                    </>
                  )}
                </article>
              ))}
          </section>
          {showAI && (
            <div className="ai-slot" hidden={expanded}>
              <MangAI
                key={asset.id}
                onPine={chartTools.openPine}
                label={symbol + (lab ? " · Backtest" : " · Chart")}
                lab={lab}
                draft={draftAI}
                setDraft={setDraftAI}
                onDraft={(initial) => setBuilder({ initial, drafted: true })}
                context={JSON.stringify(
                  report
                    ? {
                        ...researchContext(asset, visible, false),
                        backtest: summarizeBacktest(report, focus?.time),
                      }
                    : researchContext(asset, visible, lab, focus?.time),
                  null,
                  2,
                )}
                close={() => setShowAI(false)}
              />
            </div>
          )}
        </main>
      )}
      <footer>
        <Database />
        {inDecision
          ? "Decision Engine · Local research"
          : inPortfolio
            ? "Portfolio & Risk · Local snapshots"
            : inMacro
              ? "Macro Intelligence · Local snapshots"
              : inResearch
                ? "Daily research · Local snapshots"
                : synthetic
                  ? "Synthetic data · Offline"
                  : asset.source +
                    " · Saved " +
                    new Date(asset.updated).toLocaleString()}{" "}
        {!inResearch && !inMacro && !inPortfolio && !inDecision && (
          <>
            <i /> As of {last.time} · Daily
          </>
        )}
        <div className="grow" />
        Local roots. Global markets.
        <i />v{version}
      </footer>
      {chartTools.editor}
      {builder && (
        <Builder
          asset={asset}
          costs={lastCosts}
          {...builder}
          close={() => setBuilder(undefined)}
          done={(report) => {
            setTestRun({ asset, report });
            setLastStrategy(report.strategy);
            setLastCosts(report.settings);
            setBuilder(undefined);
            mode(true);
            setDraftAI(false);
          }}
        />
      )}
      {connections && (
        <Connections
          {...{ library, cacheError }}
          close={() => show(false)}
          open={(a) => {
            if (a) {
              setLibrary((prev) => [a, ...prev.filter((x) => x.id !== a.id)]);
            }
            pick(a ?? demo[0]);
            show(false);
          }}
          remove={(id) => {
            setLibrary((prev) => prev.filter((x) => x.id !== id));
            if (asset.id === id) pick(demo[0]);
          }}
        />
      )}
      <dialog
        className="preferences"
        ref={dialog}
        aria-labelledby="pref-title"
        onClose={() => setConfirmReset(false)}
      >
        <div className="row">
          <h2 id="pref-title">Preferences</h2>
          <div className="grow" />
          <button title="Close" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        <div className="brand">
          <img src="/brand/mangquant-symbol-dark.svg" alt="" />
          MangQuant <small>v{version}</small>
        </div>
        <p>
          Demo prices are synthetic. Connected charts use saved daily prices
          that may be delayed or incomplete. Refresh them in Data sources.
        </p>
        <div className="row">
          Find an instrument on the chart <div className="grow" />
          <kbd>Ctrl K</kbd>
        </div>
        <div className="row">
          Clear search or exit expanded chart <div className="grow" />
          <kbd>Esc</kbd>
        </div>
        <hr />
        {confirmReset ? (
          <>
            <p>
              This clears favorites, the selected instrument and chart display
              settings. Drawings, saved data and API keys stay on this device.
            </p>
            <div className="row">
              <button onClick={() => setConfirmReset(false)}>Cancel</button>
              <button
                className="chosen"
                onClick={() => {
                  for (const key of ["view", "ma", "stars", "symbol"])
                    localStorage.removeItem(key);
                  location.reload();
                }}
              >
                Confirm reset
              </button>
            </div>
          </>
        ) : (
          <button className="chosen" onClick={() => setConfirmReset(true)}>
            Reset layout and favorites
          </button>
        )}
        <small>
          Apache-2.0 · TradingView Lightweight Charts™ © TradingView, Inc.
        </small>
      </dialog>
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
load()
  .then((assets) => root.render(<App assets={assets} />))
  .catch(() =>
    root.render(
      <p>
        Could not load the local demo.{" "}
        <button onClick={() => location.reload()}>Retry</button>
      </p>,
    ),
  );
