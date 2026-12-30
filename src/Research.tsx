import { useEffect, useMemo, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { ChartCandlestick, Search, SlidersHorizontal } from "lucide-react";
import { price, type Asset } from "./data";
import {
  scan,
  bias,
  numeric,
  researchMarket,
  indicatorLabels,
  type IndicatorKey,
  type Report,
} from "./quant";
import "./research.css";

type ScanRow = { asset: Asset; report?: Report; error?: string };
const columns = [
  ["score", "Alpha score"],
  ["return20", "20-session return"],
  ["rsi", "RSI 14"],
  ["relativeVolume", "Relative volume"],
] as const;
type Sort = (typeof columns)[number][0];
function metric(row: ScanRow, sort: Sort) {
  return sort === "score" ? row.report?.score : row.report?.indicators[sort];
}
const fmtScore = (v: number | null | undefined) =>
  v == null ? "—" : v > 0 ? "+" + v : String(v);

export function Research({
  demo,
  library,
  current,
  open,
  connections,
}: {
  demo: Asset[];
  library: Asset[];
  current: Asset;
  open: (asset: Asset) => void;
  connections: () => void;
}) {
  const [universe, setUniverse] = useState<"cached" | "demo">(
    current.source === "Demo" && !library.length ? "demo" : "cached",
  );
  const [rows, setRows] = useState<ScanRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState("");
  const [market, setMarket] = useState("All");
  const [source, setSource] = useState("All");
  const [side, setSide] = useState("All");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("score");
  const [desc, setDesc] = useState(true);
  const [selected, select] = useState(current.id);
  const assets = universe === "demo" ? demo : library;
  const desktop = isTauri();

  useEffect(() => {
    if (!desktop) return;
    let current = true;
    setRows([]);
    setFailure("");
    setLoading(assets.length > 0);
    if (assets.length)
      scan(assets)
        .then((results) => {
          if (current)
            setRows(
              assets.map((asset, i) => ({
                asset,
                report: results[i]?.Ok,
                error: results[i]?.Err,
              })),
            );
        })
        .catch((e) => {
          if (current) setFailure(String(e));
        })
        .finally(() => {
          if (current) setLoading(false);
        });
    return () => {
      current = false;
    };
  }, [assets, desktop]);

  const filtered = useMemo(
    () =>
      rows
        .filter(
          ({ asset, report }) =>
            (market === "All" || researchMarket(asset) === market) &&
            (source === "All" || asset.source === source) &&
            (side === "All" || bias(report?.score) === side) &&
            (asset.symbol + " " + asset.name)
              .toLowerCase()
              .includes(query.trim().toLowerCase()),
        )
        .sort((a, b) => {
          const x = metric(a, sort),
            y = metric(b, sort);
          if (x == null)
            return y == null ? a.asset.symbol.localeCompare(b.asset.symbol) : 1;
          if (y == null) return -1;
          return (
            (desc ? y - x : x - y) ||
            a.asset.symbol.localeCompare(b.asset.symbol)
          );
        }),
    [rows, market, source, side, query, sort, desc],
  );
  const chosen = filtered.find((r) => r.asset.id === selected) ?? filtered[0];
  const sources = [...new Set(assets.map((a) => a.source))];

  return (
    <section className="research">
      <div className="research-head">
        <div>
          <h1>Market screener</h1>
          <small>Daily snapshots · Latest cached bar may be incomplete</small>
        </div>
        <div className="grow" />
        <div className="research-universe">
          <button
            aria-pressed={universe === "cached"}
            className={universe === "cached" ? "chosen" : ""}
            onClick={() => {
              setUniverse("cached");
              setMarket("All");
              setSource("All");
            }}
          >
            Saved markets
          </button>
          <button
            aria-pressed={universe === "demo"}
            className={universe === "demo" ? "chosen" : ""}
            onClick={() => {
              setUniverse("demo");
              setMarket("All");
              setSource("All");
            }}
          >
            Demo
          </button>
        </div>
      </div>
      {!desktop ? (
        <p>Open the desktop app to run Rust research calculations.</p>
      ) : (
        <>
          <div className="research-filters">
            <label>
              <Search />
              Search
              <input
                aria-label="Search"
                placeholder="Symbol or name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <label>
              Market
              <select
                aria-label="Market"
                value={market}
                onChange={(e) => setMarket(e.target.value)}
              >
                {["All", "IDX", "FX", "Commodity", "Crypto", "US"].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label>
              Source
              <select
                aria-label="Source"
                value={source}
                onChange={(e) => setSource(e.target.value)}
              >
                {["All", ...sources].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Bias
              <select
                aria-label="Bias"
                value={side}
                onChange={(e) => setSide(e.target.value)}
              >
                {[
                  "All",
                  "Bullish",
                  "Neutral",
                  "Bearish",
                  "Insufficient history",
                ].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Sort
              <select
                aria-label="Sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as Sort)}
              >
                {columns.map(([k, l]) => (
                  <option value={k} key={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <button
              title={desc ? "Sort ascending" : "Sort descending"}
              onClick={() => setDesc(!desc)}
            >
              {desc ? "↓" : "↑"}
            </button>
          </div>
          {!assets.length ? (
            <div className="research-empty">
              <p>
                Fetch an instrument or import a CSV to scan your saved markets.
              </p>
              <button className="chosen" onClick={connections}>
                Open data sources
              </button>
            </div>
          ) : (
            <div className="research-body">
              <div className="research-results">
                <div className="row research-count">
                  <SlidersHorizontal />
                  {loading
                    ? "Calculating…"
                    : filtered.length + " of " + rows.length + " instruments"}
                </div>
                {failure && (
                  <p className="down" role="alert">
                    {failure}
                  </p>
                )}
                {!loading && !failure && !filtered.length && (
                  <p>No instruments match these filters.</p>
                )}
                {!!filtered.length && (
                  <div className="research-table">
                    <table>
                      <thead>
                        <tr>
                          <th>Instrument</th>
                          <th>Latest bar</th>
                          <th>Alpha</th>
                          <th>20D %</th>
                          <th>RSI</th>
                          <th>Rel. vol.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.map(({ asset, report, error }) => {
                          const score = report?.score;
                          return (
                            <tr
                              key={asset.id}
                              className={
                                chosen?.asset.id === asset.id ? "current" : ""
                              }
                              onClick={() => select(asset.id)}
                            >
                              <th scope="row">
                                <button
                                  onClick={() => select(asset.id)}
                                  aria-pressed={chosen?.asset.id === asset.id}
                                >
                                  {asset.symbol}
                                </button>
                                <small>
                                  {researchMarket(asset)} · {asset.source}
                                </small>
                              </th>
                              <td>{report?.time ?? asset.bars.at(-1)?.time}</td>
                              <td>
                                <b
                                  className={
                                    score == null
                                      ? ""
                                      : score > 0
                                        ? "up"
                                        : score < 0
                                          ? "down"
                                          : ""
                                  }
                                >
                                  {fmtScore(score)}
                                </b>
                                <small>
                                  {error ? "Unavailable" : bias(score)}
                                </small>
                              </td>
                              <td>{numeric(report?.indicators.return20)}</td>
                              <td>{numeric(report?.indicators.rsi, 1)}</td>
                              <td>
                                {numeric(report?.indicators.relativeVolume)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              {chosen && (
                <div className="research-detail">
                  <div className="row">
                    <div>
                      <h2>{chosen.asset.symbol} · Alpha</h2>
                      <small>
                        {chosen.asset.source} · {chosen.asset.currency} ·{" "}
                        {chosen.report?.time}
                      </small>
                    </div>
                    <div className="grow" />
                    <button
                      className="chosen"
                      onClick={() => open(chosen.asset)}
                    >
                      <ChartCandlestick />
                      Open chart
                    </button>
                  </div>
                  {chosen.error ? (
                    <p className="down">{chosen.error}</p>
                  ) : (
                    chosen.report && (
                      <>
                        <div className="alpha-score">
                          <strong>{fmtScore(chosen.report.score)}</strong>
                          <div>
                            {bias(chosen.report.score)}
                            <small>−100 to +100 · Four equal votes</small>
                          </div>
                        </div>
                        <small>
                          Each vote is worth 25 points. Scores of +50 or higher
                          are bullish and −50 or lower are bearish. All rules
                          need data before a score is shown.
                        </small>
                        <div className="signal-list">
                          {chosen.report.signals.map((s) => (
                            <div className="signal" key={s.name}>
                              <div className="row">
                                <b>{s.name}</b>
                                <div className="grow" />
                                <b
                                  className={
                                    s.vote === 1
                                      ? "up"
                                      : s.vote === -1
                                        ? "down"
                                        : ""
                                  }
                                >
                                  {s.vote == null
                                    ? "Warming up"
                                    : s.vote === 1
                                      ? "+1"
                                      : s.vote}
                                </b>
                              </div>
                              <small>{s.rule} Other values vote 0.</small>
                              <div className="signal-inputs">
                                {s.inputs.map(([key, value]) => (
                                  <span key={key}>
                                    {key}{" "}
                                    <b>
                                      {numeric(
                                        value,
                                        Math.max(chosen.asset.precision, 4),
                                      )}
                                    </b>
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                        <details className="indicator-values">
                          <summary>Indicator values</summary>
                          <dl>
                            <dt>Close</dt>
                            <dd>{price(chosen.report.close, chosen.asset)}</dd>
                            {(
                              Object.keys(indicatorLabels) as IndicatorKey[]
                            ).map((k) => (
                              <div key={k}>
                                <dt>{indicatorLabels[k]}</dt>
                                <dd>
                                  {numeric(
                                    chosen.report!.indicators[k],
                                    Math.max(chosen.asset.precision, 4),
                                  )}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      </>
                    )
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
