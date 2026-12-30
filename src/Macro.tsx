import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  CalendarDays,
  ChartNoAxesCombined,
  KeyRound,
  RefreshCw,
  X,
} from "lucide-react";
import { createChart, ColorType, LineSeries } from "lightweight-charts";
import "./macro.css";

type Country = "ID" | "US";
type Point = { date: string; value: number };
type Indicator = {
  id: string;
  label: string;
  source: string;
  url: string;
  unit: string;
  frequency: string;
  stale: boolean;
  maxAgeDays: number;
  fetchedAt: string | null;
  points: Point[];
};
type Release = {
  title: string;
  category: string;
  start: string;
  end: string;
  source: string;
  url: string;
};
type Feed = { name: string; fetchedAt: string | null; events: Release[] };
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
type Snapshot = {
  today: string;
  indicators: Indicator[];
  calendar: Feed[];
  regime: { label: string; drivers: Driver[] };
  refreshed: number;
  issues: string[];
};
const FRED_TERMS = "https://fred.stlouisfed.org/docs/api/terms_of_use.html";
const FRED_KEYS = "https://fred.stlouisfed.org/docs/api/api_key.html";
const fmt = (value: number) =>
  value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const saved = (date: string) => new Date(date).toLocaleString();

function IndicatorChart({ indicator }: { indicator: Indicator }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const chart = createChart(el.current!, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#a6baac",
        fontFamily: "JetBrains Mono Variable",
        fontSize: 11,
      },
      grid: {
        horzLines: { color: "#34483d66" },
        vertLines: { color: "#34483d33" },
      },
      timeScale: {
        borderVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
      },
      rightPriceScale: { borderVisible: false },
    });
    const series = chart.addSeries(LineSeries, {
      color: "#64e3ac",
      lineWidth: 2,
      priceFormat: { type: "price", precision: 2, minMove: 0.01 },
    });
    series.setData(
      indicator.points.map((p) => ({ time: p.date, value: p.value })),
    );
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [indicator]);
  return (
    <div
      ref={el}
      className="macro-plot"
      aria-label={indicator.label + " time series"}
    />
  );
}

function FredSettings({
  hasKey,
  close,
  change,
}: {
  hasKey: boolean;
  close: () => void;
  change: (saved: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [key, setKey] = useState("");
  const [accept, setAccept] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  async function submit(action: "save" | "remove") {
    setBusy(true);
    setError("");
    try {
      if (action === "save" && !/^[a-z0-9]{32}$/.test(key.trim()))
        throw new Error("Enter your 32-character FRED API key.");
      const stored = await invoke<boolean>("manage_key", {
        source: "FRED",
        action,
        key: action === "save" ? key : null,
      });
      change(stored);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="fred-dialog"
      aria-labelledby="fred-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="row">
        <KeyRound />
        <h2 id="fred-title">FRED connection</h2>
        <div className="grow" />
        <button disabled={busy} title="Close FRED settings" onClick={close}>
          <X />
        </button>
      </div>
      <p>
        Use your own API key. MangQuant stores it in your operating system’s
        credential store.
      </p>
      <div className="row fred-links">
        <a href={FRED_KEYS} target="_blank" rel="noreferrer">
          Get a FRED API key
        </a>
        <a href={FRED_TERMS} target="_blank" rel="noreferrer">
          FRED API Terms of Use
        </a>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit("save");
        }}
      >
        <label>
          FRED API key
          <input
            type="password"
            autoComplete="off"
            maxLength={64}
            required
            value={key}
            placeholder={hasKey ? "Replace saved key" : "Enter API key"}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        <label className="fred-check">
          <input
            type="checkbox"
            checked={accept}
            onChange={(e) => setAccept(e.target.checked)}
          />
          I agree to the FRED API Terms of Use when using this connection.
        </label>
        <div className="row">
          {hasKey && (
            <button
              className="down"
              type="button"
              disabled={busy}
              onClick={() =>
                confirm ? void submit("remove") : setConfirm(true)
              }
            >
              {confirm ? "Confirm removal" : "Remove key"}
            </button>
          )}
          <div className="grow" />
          <button
            className="primary"
            type="submit"
            disabled={busy || !accept || !key.trim()}
          >
            Save FRED key
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className="down">
          {error}
        </p>
      )}
    </dialog>
  );
}

function EconomicCalendar({
  snapshot,
  country,
}: {
  snapshot: Snapshot;
  country: Country;
}) {
  const [range, setRange] = useState("Upcoming");
  const [category, setCategory] = useState("All");
  const events = snapshot.calendar.flatMap((feed) =>
    feed.events.map((event) => ({ ...event, fetchedAt: feed.fetchedAt })),
  );
  const filtered = events
    .filter(
      (event) =>
        (range === "All dates" ||
          (range === "Upcoming"
            ? event.end >= snapshot.today
            : event.end < snapshot.today)) &&
        (category === "All" || event.category === category),
    )
    .sort(
      (a, b) =>
        (range === "Recent"
          ? b.start.localeCompare(a.start)
          : a.start.localeCompare(b.start)) || a.title.localeCompare(b.title),
    );
  return (
    <div className="macro-panel economic-calendar">
      <div className="row macro-panel-heading">
        <h2>Economic calendar</h2>
        <div className="grow" />
        <label>
          Window
          <select
            aria-label="Calendar window"
            value={range}
            onChange={(e) => setRange(e.target.value)}
          >
            <option>Upcoming</option>
            <option>Recent</option>
            <option>All dates</option>
          </select>
        </label>
        <label>
          Category
          <select
            aria-label="Event category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option>All</option>
            <option>Data release</option>
            {country === "ID" && <option>Policy meeting</option>}
          </select>
        </label>
      </div>
      <small className="calendar-note">
        Scheduled dates in {country === "ID" ? "Jakarta" : "US Eastern"} time.
        Dates can change.
      </small>
      {filtered.length === 0 ? (
        <p>
          {snapshot.calendar.some((feed) => feed.fetchedAt)
            ? "No cached events in this window."
            : "Refresh to load the release schedule."}
        </p>
      ) : (
        <div className="calendar-table">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Event</th>
                <th>Category</th>
                <th>Source</th>
                <th>Saved</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.start + "/" + e.title}>
                  <td>
                    {e.start}
                    {e.end !== e.start && " → " + e.end}
                  </td>
                  <td>{e.title}</td>
                  <td>{e.category}</td>
                  <td>
                    <a href={e.url} target="_blank" rel="noreferrer">
                      {e.source}
                    </a>
                  </td>
                  <td>{e.fetchedAt ? saved(e.fetchedAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function Macro({
  country,
  setCountry,
}: {
  country: Country;
  setCountry: (country: Country) => void;
}) {
  const [tab, setTab] = useState<"overview" | "calendar">("overview");
  const [state, setState] = useState<{ country: Country; data: Snapshot }>();
  const [refreshing, setRefreshing] = useState(false);
  const [selected, select] = useState("");
  const [hasKey, setKey] = useState(false);
  const [showKey, settings] = useState(false);
  const [error, setError] = useState("");
  const [keyError, setKeyError] = useState("");
  const desktop = isTauri();
  const snapshot = state?.country === country ? state.data : undefined;
  useEffect(() => {
    if (!desktop) return;
    let current = true;
    setError("");
    invoke<Snapshot>("macro_snapshot", { country, refresh: false })
      .then((data) => {
        if (current) setState({ country, data });
      })
      .catch((e) => {
        if (current) setError(String(e));
      });
    return () => {
      current = false;
    };
  }, [country, desktop]);
  useEffect(() => {
    if (desktop)
      invoke<boolean>("manage_key", { source: "FRED", action: "status" })
        .then(setKey)
        .catch((e) => setKeyError(String(e)));
  }, [desktop]);
  async function refresh() {
    setRefreshing(true);
    setError("");
    try {
      setState({
        country,
        data: await invoke<Snapshot>("macro_snapshot", {
          country,
          refresh: true,
        }),
      });
    } catch (e) {
      setError(String(e));
    } finally {
      setRefreshing(false);
    }
  }
  const shown =
    snapshot?.indicators.find((i) => i.id === selected) ??
    snapshot?.indicators.find((i) => i.points.length) ??
    snapshot?.indicators[0];
  return (
    <section className="macro-screen">
      <div className="macro-top">
        <div>
          <h1>Macro Intelligence</h1>
          <small>
            Economic indicators, release schedules and regime signals
          </small>
        </div>
        <div className="grow" />
        <div className="macro-countries" aria-label="Economy">
          <button
            disabled={refreshing}
            className={country === "ID" ? "chosen" : ""}
            aria-pressed={country === "ID"}
            onClick={() => setCountry("ID")}
          >
            Indonesia
          </button>
          <button
            disabled={refreshing}
            className={country === "US" ? "chosen" : ""}
            aria-pressed={country === "US"}
            onClick={() => setCountry("US")}
          >
            United States
          </button>
        </div>
        <button
          disabled={!desktop || refreshing}
          className="chosen"
          onClick={() => settings(true)}
        >
          <KeyRound />
          {hasKey ? "FRED key saved" : "Set FRED key"}
        </button>
        <button
          disabled={!desktop || refreshing || (!snapshot && !error)}
          className="primary"
          onClick={() => void refresh()}
        >
          <RefreshCw />
          {refreshing ? "Refreshing…" : "Refresh macro"}
        </button>
      </div>
      <div className="macro-tabs">
        <button
          className={tab === "overview" ? "active" : ""}
          onClick={() => setTab("overview")}
        >
          <ChartNoAxesCombined />
          Overview
        </button>
        <button
          className={tab === "calendar" ? "active" : ""}
          onClick={() => setTab("calendar")}
        >
          <CalendarDays />
          Economic calendar
        </button>
        <div className="grow" />
        {snapshot && <small>As of {snapshot.today}</small>}
      </div>
      {!desktop && <p>Open the desktop app to refresh and cache macro data.</p>}
      {desktop && !snapshot && !error && (
        <p role="status">Loading cached macro data…</p>
      )}
      {(error || keyError) && (
        <p className="down" role="alert">
          {error || keyError}
        </p>
      )}
      {snapshot && (
        <>
          {!!snapshot.issues.length && (
            <details className="macro-issues" open={snapshot.refreshed === 0}>
              <summary>
                {snapshot.refreshed} feeds refreshed · {snapshot.issues.length}{" "}
                {snapshot.issues.length === 1 ? "notice" : "notices"}
              </summary>
              <ul>
                {snapshot.issues.map((issue, i) => (
                  <li key={i}>{issue}</li>
                ))}
              </ul>
            </details>
          )}
          {tab === "calendar" ? (
            <EconomicCalendar
              key={country}
              snapshot={snapshot}
              country={country}
            />
          ) : (
            <>
              <div className="macro-cards">
                {snapshot.indicators.map((i) => {
                  const latest = i.points.at(-1);
                  return (
                    <button
                      className={shown?.id === i.id ? "chosen" : ""}
                      key={i.id}
                      onClick={() => select(i.id)}
                      aria-pressed={shown?.id === i.id}
                    >
                      <span>{i.label}</span>
                      <b>
                        {latest ? fmt(latest.value) : "—"}{" "}
                        <small>{i.unit}</small>
                      </b>
                      <small>
                        {latest
                          ? latest.date
                          : !hasKey && !i.id.startsWith("bi-")
                            ? "FRED key required"
                            : "Waiting for refresh"}
                        {i.stale && " · Stale"}
                      </small>
                    </button>
                  );
                })}
              </div>
              <div className="macro-grid">
                <div className="macro-panel macro-history">
                  {shown && (
                    <>
                      <div className="row macro-panel-heading">
                        <div>
                          <h2>{shown.label}</h2>
                          <small>
                            {shown.unit} · {shown.frequency}
                          </small>
                        </div>
                        <div className="grow" />
                        <a href={shown.url} target="_blank" rel="noreferrer">
                          {shown.source}
                        </a>
                      </div>
                      {shown.points.length ? (
                        <IndicatorChart indicator={shown} />
                      ) : (
                        <p>
                          {shown.id.startsWith("bi-")
                            ? "Refresh to load this Bank Indonesia series."
                            : "Add your FRED key and refresh to load this series."}
                        </p>
                      )}
                      {shown.fetchedAt && (
                        <small className="macro-timestamp">
                          Saved {saved(shown.fetchedAt)}
                          {shown.stale
                            ? " · Latest observation exceeds " +
                              shown.maxAgeDays +
                              " days"
                            : ""}
                        </small>
                      )}
                    </>
                  )}
                </div>
                <div className="macro-panel macro-regime">
                  <h2>Macro regime</h2>
                  <strong className="macro-regime-label">
                    {snapshot.regime.label}
                  </strong>
                  <small>
                    Growth and inflation determine the label. The policy-rate
                    comparison adds context. Each input shows its observation
                    period.
                  </small>
                  {snapshot.regime.drivers.map((d) => (
                    <div className="macro-driver" key={d.name}>
                      <div className="row">
                        <b>{d.name}</b>
                        <div className="grow" />
                        <span
                          className={
                            d.status === "Available"
                              ? "macro-direction"
                              : "macro-unavailable"
                          }
                        >
                          {d.status === "Available" ? d.direction : d.status}
                        </span>
                      </div>
                      {d.value !== null && (
                        <strong>
                          {d.value > 0 ? "+" : ""}
                          {fmt(d.value)} {d.unit}
                        </strong>
                      )}
                      {d.current && (
                        <small>
                          Latest {fmt(d.current.value)} · {d.current.date}
                          {d.reference
                            ? " / Prior " +
                              fmt(d.reference.value) +
                              " · " +
                              d.reference.date
                            : ""}
                        </small>
                      )}
                      <small>{d.rule}</small>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </>
      )}
      <div className="macro-credit">
        This product uses the FRED® API but is not endorsed or certified by the
        Federal Reserve Bank of St. Louis.
        <a href={FRED_TERMS} target="_blank" rel="noreferrer">
          FRED API Terms of Use
        </a>
      </div>
      {showKey && (
        <FredSettings
          hasKey={hasKey}
          close={() => settings(false)}
          change={(key) => {
            setKey(key);
            setKeyError("");
          }}
        />
      )}
    </section>
  );
}
