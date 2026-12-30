import { useState, useEffect, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  X,
  Database,
  RefreshCw,
  Trash2,
  ArrowRight,
  KeyRound,
} from "lucide-react";
import type { Asset } from "./data";
import "./connections.css";
import { Extensions, extensionKey, type Extension } from "./Extensions";

const presets: Record<string, string[]> = {
  IDX: ["BBCA", "BBRI", "BMRI", "TLKM", "ASII"],
  FX: ["EUR/USD", "USD/IDR", "GBP/USD", "USD/JPY"],
  Commodity: ["GC=F", "SI=F", "CL=F", "BZ=F", "NG=F"],
  Crypto: ["BTC/USD", "ETH/USD", "SOL/USD"],
  US: ["AAPL", "MSFT", "NVDA", "GOOGL", "IBM"],
};
const markets: Record<string, string> = {
  IDX: "IDX stocks",
  FX: "FX",
  Commodity: "Commodities",
  Crypto: "Crypto",
  US: "US stocks",
};
type Spec = Pick<Asset, "source" | "symbol" | "currency" | "venue">;
const date = (a: Asset) => a.bars[0].time + " → " + a.bars.at(-1)!.time;
export function Connections({
  library,
  cacheError,
  open,
  close,
  remove,
}: {
  library: Asset[];
  cacheError: string;
  open: (a?: Asset) => void;
  close: () => void;
  remove: (id: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState("Providers"),
    [provider, setProvider] = useState("Yahoo");
  const csv = tab === "Import CSV",
    source = csv ? "CSV" : provider;
  const [venue, setVenue] = useState("IDX"),
    [symbol, setSymbol] = useState("BBCA"),
    [currency, setCurrency] = useState("IDR");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [key, setKey] = useState(""),
    [saved, setSaved] = useState(false);
  const [file, setFile] = useState(""),
    [preview, setPreview] = useState<Asset>(),
    [confirm, setConfirm] = useState("");
  const desktop = isTauri();
  const [extensions, setExtensions] = useState<Extension[]>([]);
  const selectedExtension = extensions.find(
    (e) => e.source === source && e.enabled,
  );
  const authenticated = selectedExtension
    ? selectedExtension.requires_key
    : source !== "Yahoo" && !csv;
  function updateExtension(item: Extension) {
    setExtensions((rows) =>
      [...rows.filter((x) => x.source !== item.source), item].sort((a, b) =>
        a.manifest.name.localeCompare(b.manifest.name),
      ),
    );
    if (!item.enabled && provider === item.source) {
      setProvider("Yahoo");
      market("IDX", "Yahoo");
    }
  }
  function useProvider(item: Extension) {
    setProvider(item.source);
    market(item.manifest.markets[0], item.source);
    setTab("Providers");
    setError("");
    setConfirm("");
  }
  const spec = { venue, source, symbol: symbol.trim().toUpperCase(), currency };
  function options(v: string, p = source) {
    return v === "Commodity" && p === "Twelve Data"
      ? ["XAU/USD", "XAG/USD"]
      : presets[v];
  }
  function ticker(s: string, v = venue) {
    setSymbol(s.toUpperCase());
    setCurrency(
      v === "IDX"
        ? "IDR"
        : s.includes("/")
          ? s.split("/")[1].toUpperCase().slice(0, 3)
          : "USD",
    );
    setPreview(undefined);
  }
  function market(v: string, p = source) {
    setVenue(v);
    ticker(options(v, p)[0], v);
  }
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useEffect(() => {
    if (!desktop) return;
    let current = true;
    invoke<Extension[]>("extension_list")
      .then((rows) => {
        if (current) setExtensions(rows);
      })
      .catch((e) => {
        if (current) setError(String(e));
      });
    return () => {
      current = false;
    };
  }, [desktop]);
  useEffect(() => {
    let current = true;
    setSaved(false);
    setKey("");
    if (desktop && authenticated)
      invoke<boolean>(extensionKey(source), { source, action: "status" })
        .then((v) => {
          if (current) setSaved(v);
        })
        .catch((e) => {
          if (current) setError(String(e));
        });
    return () => {
      current = false;
    };
  }, [source, authenticated, desktop]);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function refresh({ source, symbol, currency, venue }: Spec) {
    return run(async () =>
      open(
        await invoke<Asset>("refresh", {
          spec: { source, symbol, currency, venue },
        }),
      ),
    );
  }
  function credentials(action: string) {
    return run(async () => {
      setSaved(
        await invoke<boolean>(extensionKey(source), { source, action, key }),
      );
      setKey("");
      setConfirm("");
    });
  }
  function importFile(save: boolean) {
    return run(async () => {
      const data = await invoke<Asset>("import_csv", {
        data: file,
        spec,
        save,
      });
      if (save) open(data);
      else setPreview(data);
    });
  }
  return (
    <dialog
      ref={ref}
      className="connections"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="row">
        <Database />
        <h2>Data sources</h2>
        <div className="grow" />
        <button disabled={busy} onClick={close} title="Close">
          <X />
        </button>
      </div>
      <div className="tabs">
        {["Providers", "Import CSV", "Extensions", "Library"].map((t) => (
          <button
            key={t}
            disabled={busy}
            className={tab === t ? "active" : ""}
            onClick={() => {
              setTab(t);
              setError("");
              setPreview(undefined);
              setConfirm("");
              setFile("");
              setKey("");
            }}
          >
            {t}
            {t === "Library" ? " · " + library.length : ""}
          </button>
        ))}
      </div>
      {!desktop && (
        <p>
          Open the MangQuant desktop app to connect providers, import files and
          access SQLite.
        </p>
      )}
      <fieldset disabled={!desktop || busy}>
        {tab === "Extensions" ? (
          <Extensions
            rows={extensions}
            update={updateExtension}
            useProvider={useProvider}
            run={run}
          />
        ) : tab === "Library" ? (
          <>
            <div className="row">
              <small>Local SQLite snapshots · Daily</small>
              <div className="grow" />
              <button onClick={() => open()}>Use demo data</button>
            </div>
            {!library.length && (
              <p>
                No saved instruments yet. Fetch daily prices or import a CSV
                file to get started.
              </p>
            )}
            <div className="library">
              {library.map((a) => (
                <div className="row saved" key={a.id}>
                  <button onClick={() => open(a)}>
                    <div>
                      {a.symbol} · {a.venue} · {a.source} · {a.currency}
                      <small>
                        {a.bars.length} rows · {date(a)}
                      </small>
                      <small>
                        Saved {new Date(a.updated).toLocaleString()}
                      </small>
                    </div>
                  </button>
                  <div className="grow" />
                  {a.source !== "CSV" && (
                    <button
                      title={"Refresh " + a.symbol}
                      onClick={() => refresh(a)}
                    >
                      <RefreshCw />
                    </button>
                  )}
                  <button
                    title={"Remove " + a.symbol}
                    onClick={() =>
                      confirm === a.id
                        ? run(async () => {
                            await invoke("forget", { id: a.id });
                            remove(a.id);
                            setConfirm("");
                          })
                        : setConfirm(a.id)
                    }
                  >
                    {confirm === a.id ? "Confirm removal" : <Trash2 />}
                  </button>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            {!csv && (
              <>
                <div className="sources">
                  {["Yahoo", "Twelve Data", "Alpha Vantage"].map((p) => (
                    <button
                      className={p === source ? "current" : ""}
                      key={p}
                      onClick={() => {
                        setError("");
                        setProvider(p);
                        setConfirm("");
                        market(p === "Alpha Vantage" ? "US" : venue, p);
                      }}
                    >
                      {p === "Yahoo" ? "Yahoo Finance" : p}
                      <small>
                        {p === "Yahoo"
                          ? "Unofficial · No key"
                          : "Personal API key"}
                      </small>
                    </button>
                  ))}
                </div>
                {extensions.some((e) => e.enabled) && (
                  <label className="extension-choose">
                    Community provider
                    <select
                      aria-label="Community provider"
                      value={selectedExtension?.source ?? ""}
                      onChange={(e) => {
                        const item = extensions.find(
                          (x) => x.source === e.target.value,
                        );
                        if (item) useProvider(item);
                        else {
                          setProvider("Yahoo");
                          market("IDX", "Yahoo");
                        }
                      }}
                    >
                      <option value="">Select an installed extension</option>
                      {extensions
                        .filter((e) => e.enabled)
                        .map((item) => (
                          <option key={item.source} value={item.source}>
                            {item.manifest.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {selectedExtension && (
                  <small>
                    Endpoint · {selectedExtension.manifest.endpoint}
                  </small>
                )}
                {authenticated ? (
                  <div className="credentials">
                    <div className="row">
                      <KeyRound />
                      {saved
                        ? "Key saved in OS credential store"
                        : "Save a personal API key"}
                      <div className="grow" />
                      {saved && (
                        <button
                          onClick={() =>
                            confirm === "key"
                              ? credentials("remove")
                              : setConfirm("key")
                          }
                        >
                          {confirm === "key" ? "Confirm removal" : "Remove key"}
                        </button>
                      )}
                    </div>
                    <div className="row">
                      <input
                        autoComplete="off"
                        type="password"
                        aria-label="API key"
                        placeholder={
                          saved ? "Replace API key" : "Enter API key"
                        }
                        value={key}
                        onChange={(e) => setKey(e.target.value)}
                      />
                      <button
                        className="chosen"
                        disabled={!key.trim()}
                        onClick={() => credentials("save")}
                      >
                        Save key
                      </button>
                    </div>
                  </div>
                ) : source === "Yahoo" ? (
                  <small>
                    Unofficial daily chart data. Availability may change. IDX
                    tickers automatically use .JK.
                  </small>
                ) : null}
              </>
            )}
            <div className="fields">
              <label>
                Market
                <select value={venue} onChange={(e) => market(e.target.value)}>
                  {Object.entries(markets)
                    .filter(([v]) =>
                      selectedExtension
                        ? selectedExtension.manifest.markets.includes(v)
                        : source !== "Alpha Vantage" ||
                          ["US", "FX"].includes(v),
                    )
                    .map(([v, title]) => (
                      <option key={v} value={v}>
                        {title}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Symbol
                <input
                  aria-label="Symbol"
                  value={symbol}
                  maxLength={28}
                  onChange={(e) => ticker(e.target.value)}
                />
              </label>
              <label>
                Currency
                <input
                  aria-label="Currency"
                  maxLength={3}
                  value={currency}
                  onChange={(e) => {
                    setCurrency(e.target.value.toUpperCase());
                    setPreview(undefined);
                  }}
                />
              </label>
            </div>
            {!csv ? (
              <>
                <div className="presets">
                  {options(venue).map((s) => (
                    <button
                      className={symbol === s ? "chosen" : ""}
                      key={s}
                      onClick={() => ticker(s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <small>
                  Fetches daily OHLC prices. Provider currency takes precedence.
                  Latest bar may be incomplete. Use only feeds you can store
                  locally.
                </small>
                <div className="actions">
                  <small>Replaces this provider’s matching snapshot.</small>
                  <button
                    className="primary"
                    disabled={
                      !symbol.trim() || (authenticated && (!saved || !!key))
                    }
                    onClick={() => refresh(spec)}
                  >
                    Fetch & open <ArrowRight />
                  </button>
                </div>
              </>
            ) : (
              <>
                <label>
                  Daily CSV · UTF-8 · up to 5 MB
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      setFile("");
                      setPreview(undefined);
                      if (f)
                        run(async () => {
                          if (f.size > 5000000)
                            throw Error("File exceeds 5 MB.");
                          setFile(await f.text());
                        });
                    }}
                  />
                </label>
                <small>
                  Use comma-separated columns. Volume is optional. Dates must be
                  unique.
                </small>
                <pre>
                  date,open,high,low,close,volume{"\n"}
                  2025-01-02,9400,9500,9350,9475,3050000
                </pre>
                {preview && (
                  <div className="chosen preview">
                    {preview.symbol} · {preview.bars.length} rows ·{" "}
                    {date(preview)}
                    <small>
                      Last close {preview.bars.at(-1)!.close} {currency}
                    </small>
                  </div>
                )}
                <div className="actions">
                  <small>
                    {preview && library.some((a) => a.id === preview.id)
                      ? "Replaces this symbol’s previous CSV."
                      : "Stored locally in SQLite."}
                  </small>
                  <button
                    className="primary"
                    disabled={!file}
                    onClick={() => importFile(!!preview)}
                  >
                    {preview ? "Import & open" : "Preview CSV"}
                    <ArrowRight />
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </fieldset>
      {busy && <small role="status">Working…</small>}
      {(error || cacheError) && (
        <p className="down" role="alert">
          {error || cacheError}
        </p>
      )}
    </dialog>
  );
}
