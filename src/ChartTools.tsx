import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  PencilRuler,
  Trash2,
  Code2,
  Minus,
  MoveUpRight,
  Undo2,
  X,
} from "lucide-react";
import type { Asset } from "./data";
import { compilePine, starter } from "./pine";
import "./chart-tools.css";

export type Anchor = { time: string; price: number };
export type Drawing =
  | { kind: "level"; price: number }
  | { kind: "trend"; from: Anchor; to: Anchor };
type Mode = "level" | "trend" | null;
const scriptKey = "mangquant.pine.overlay";
const storageKey = (asset: Asset) => "mangquant.chart.drawings:" + asset.id;
const priceOK = (x: unknown) =>
  typeof x === "number" && Number.isFinite(x) && x > 0;
function validAnchor(a: Anchor | undefined) {
  return a && typeof a.time === "string" && priceOK(a.price);
}
function readDrawings(asset: Asset): Drawing[] {
  try {
    const items = JSON.parse(localStorage.getItem(storageKey(asset)) ?? "[]");
    if (!Array.isArray(items)) return [];
    return items
      .filter(
        (d) =>
          d &&
          (d.kind === "level"
            ? priceOK(d.price)
            : d.kind === "trend" && validAnchor(d.from) && validAnchor(d.to)),
      )
      .slice(-100);
  } catch {
    return [];
  }
}

export function useChartTools(asset: Asset) {
  const [drawingSet, setDrawingSet] = useState<{
    id: string;
    items: Drawing[];
  }>();
  const [collapsed, collapse] = useState(
    localStorage.getItem("mangquant.tools.collapsed") === "true",
  );
  const [selected, highlight] = useState<number>();
  const history = useRef<Drawing[][]>([]);
  const [mode, select] = useState<Mode>(null);
  const [first, setFirst] = useState<Anchor>();
  const [showEditor, edit] = useState(false);
  const [source, apply] = useState(() => localStorage.getItem(scriptKey) ?? "");
  const [visible, show] = useState(true);
  const fallback = useMemo(() => readDrawings(asset), [asset.id]);
  const drawings = drawingSet?.id === asset.id ? drawingSet.items : fallback;
  const calculated = useMemo(() => {
    if (!source || !visible) return { plots: [] };
    try {
      return { plots: compilePine(source)(asset.bars) };
    } catch (error) {
      return { plots: [], error: (error as Error).message };
    }
  }, [source, asset, visible]);
  useEffect(() => {
    select(null);
    setFirst(undefined);
    highlight(undefined);
    history.current = [];
  }, [asset.id]);
  function choose(next: Mode) {
    highlight(undefined);
    select(next === mode ? null : next);
    setFirst(undefined);
  }
  function commit(items: Drawing[], remember = true) {
    if (remember) {
      history.current.push(drawings);
      if (history.current.length > 50) history.current.shift();
    }
    highlight(undefined);
    choose(null);
    const limited = items.slice(-100);
    try {
      localStorage.setItem(storageKey(asset), JSON.stringify(limited));
    } catch {
      /* keep drawings for this session */
    }
    setDrawingSet({ id: asset.id, items: limited });
  }
  function point(anchor: Anchor) {
    if (!priceOK(anchor.price)) return;
    if (mode === "level")
      commit([...drawings, { kind: "level", price: anchor.price }]);
    else if (mode === "trend") {
      if (!first) {
        setFirst(anchor);
        return;
      }
      if (first.time === anchor.time) return;
      const [from, to] =
        first.time < anchor.time ? [first, anchor] : [anchor, first];
      commit([...drawings, { kind: "trend", from, to }]);
    }
    select(null);
    setFirst(undefined);
  }
  const editing = {
    mode,
    first,
    selected,
    highlight,
    replace(index: number, item: Drawing) {
      commit(drawings.map((original, i) => (i === index ? item : original)));
      highlight(index);
    },
    cancel() {
      choose(null);
    },
    remove() {
      if (selected !== undefined)
        commit(drawings.filter((_, i) => i !== selected));
    },
  };
  const toolbar = (
    <div className="chart-workbench">
      <button
        title={collapsed ? "Show drawing tools" : "Collapse drawing tools"}
        aria-expanded={!collapsed}
        onClick={() => {
          choose(null);
          collapse(!collapsed);
          localStorage.setItem("mangquant.tools.collapsed", String(!collapsed));
        }}
      >
        {collapsed ? (
          <>
            <PencilRuler />
            Draw
          </>
        ) : (
          <ChevronLeft />
        )}
      </button>
      {!collapsed && (
        <>
          <button
            className={mode === "trend" ? "chosen" : ""}
            aria-pressed={mode === "trend"}
            onClick={() => choose("trend")}
          >
            <MoveUpRight />
            Trendline
          </button>
          <button
            className={mode === "level" ? "chosen" : ""}
            aria-pressed={mode === "level"}
            onClick={() => choose("level")}
          >
            <Minus />
            Horizontal level
          </button>
          <button
            title="Undo last drawing"
            disabled={!drawings.length && !history.current.length}
            onClick={() =>
              commit(history.current.pop() ?? drawings.slice(0, -1), false)
            }
          >
            <Undo2 />
          </button>
        </>
      )}
      {selected !== undefined && drawings[selected] && (
        <button title="Delete selected drawing" onClick={editing.remove}>
          <Trash2 />
          Delete
        </button>
      )}
      {mode && (
        <>
          <small role="status">
            {mode === "level"
              ? "Click to place a price level."
              : first
                ? "Click a different candle to finish."
                : "Click the first anchor."}
          </small>
          <button onClick={() => choose(null)}>Cancel drawing</button>
        </>
      )}
      <div className="grow" />
      {!!source && (
        <button aria-pressed={visible} onClick={() => show(!visible)}>
          {visible ? "Hide plots" : "Show plots"}
        </button>
      )}
      <button className="chosen" onClick={() => edit(true)}>
        <Code2 />
        Pine editor
      </button>
    </div>
  );
  const legend =
    visible &&
    (calculated.error ? (
      <small role="alert" className="down">
        {calculated.error}
      </small>
    ) : (
      calculated.plots.length > 0 && (
        <div className="pine-legend">
          {calculated.plots.map((p, i) => (
            <span key={i} style={{ color: p.color }}>
              {p.title}
              {!p.points.length && " · Warming up"}
            </span>
          ))}
        </div>
      )
    ));
  const editor = showEditor && (
    <PineEditor
      initial={source || starter}
      close={() => edit(false)}
      apply={(next) => {
        try {
          localStorage.setItem(scriptKey, next);
        } catch {
          /* keep script for this session */
        }
        apply(next);
        show(true);
        edit(false);
      }}
    />
  );
  return {
    editing,
    toolbar,
    legend,
    editor,
    drawings,
    plots: calculated.plots,
    onPoint: mode ? point : undefined,
  };
}

function PineEditor({
  initial,
  close,
  apply,
}: {
  initial: string;
  close: () => void;
  apply: (code: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [code, setCode] = useState(initial);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      className="pine-editor"
      ref={dialog}
      aria-labelledby="pine-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="row">
        <Code2 />
        <h2 id="pine-title">Pine editor</h2>
        <div className="grow" />
        <button title="Close Pine editor" onClick={close}>
          <X />
        </button>
      </div>
      <p>
        Price overlays with a subset of Pine Script syntax. Use OHLC, variables,
        moving averages, rolling highs and lows, and plot().
      </p>
      <textarea
        aria-label="Pine script"
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          setError("");
        }}
        maxLength={8000}
        spellCheck={false}
      />
      {error && (
        <p className="down" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button
          onClick={() => {
            setCode(starter);
            setError("");
          }}
        >
          Load example
        </button>
        <div className="grow" />
        <button onClick={() => apply("")}>Remove script</button>
        <button
          className="primary"
          onClick={() => {
            try {
              compilePine(code);
              apply(code);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          Apply to chart
        </button>
      </div>
    </dialog>
  );
}
