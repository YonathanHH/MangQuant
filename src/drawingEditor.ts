import type { IChartApi, ISeriesApi } from "lightweight-charts";
import type { Anchor, Drawing, useChartTools } from "./ChartTools";
import type { Bar } from "./data";

export type Editing = ReturnType<typeof useChartTools>["editing"];
import { shapeLayer, type Point, type Part } from "./drawingShapes";
type Hit = { index: number; part: Part };
type Drag = Hit & {
  pointer: number;
  start: Anchor;
  original: Drawing;
  draft?: Drawing;
};

export function enableEditing(
  root: HTMLElement,
  chart: IChartApi,
  series: Pick<ISeriesApi<"Line">, "coordinateToPrice" | "priceToCoordinate">,
  bars: Bar[],
  precision: number,
  state: () => { editing: Editing; drawings: Drawing[] },
) {
  const scale = chart.timeScale();
  const indices = new Map(bars.map((b, i) => [b.time, i]));
  const ns = "http://www.w3.org/2000/svg";
  const layer = document.createElementNS(ns, "svg");
  layer.classList.add("drawing-preview");
  layer.setAttribute("aria-hidden", "true");
  root.append(layer);
  let drag: Drag | undefined, pointer: Point | undefined;
  function point(e: PointerEvent) {
    const rect = root.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function anchor(p: Point): Anchor | undefined {
    const { width, height } = chart.paneSize(0);
    if (p.x < 0 || p.x >= width || p.y < 0 || p.y >= height) return;
    const time = scale.coordinateToTime(p.x),
      price = series.coordinateToPrice(p.y);
    if (typeof time === "string" && price !== null && price > 0)
      return { time, price };
  }
  function coords(a: Anchor) {
    const x = scale.timeToCoordinate(a.time),
      y = series.priceToCoordinate(a.price);
    return x === null || y === null ? undefined : { x, y };
  }
  const shapes = shapeLayer(layer, coords, precision);
  const preview = document.createElementNS(ns, "g");
  layer.append(preview);
  function hit(p: Point): Hit | undefined {
    const { drawings } = state();
    for (let index = drawings.length - 1; index >= 0; index--) {
      const d = drawings[index];
      if (d.kind !== "trend" && d.kind !== "level") {
        const part = shapes.hit(d, p);
        if (part) return { index, part };
        continue;
      }
      if (d.kind === "level") {
        const y = series.priceToCoordinate(d.price);
        if (y !== null && Math.abs(p.y - y) <= 6)
          return { index, part: "body" };
        continue;
      }
      const a = coords(d.from),
        b = coords(d.to);
      if (!a || !b) continue;
      if (Math.hypot(p.x - a.x, p.y - a.y) <= 9) return { index, part: "from" };
      if (Math.hypot(p.x - b.x, p.y - b.y) <= 9) return { index, part: "to" };
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
      if (
        t >= 0 &&
        t <= 1 &&
        Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= 6
      )
        return { index, part: "body" };
    }
  }
  function refresh() {
    const { editing, drawings } = state();
    const { width, height } = chart.paneSize(0);
    layer.setAttribute("width", String(width));
    layer.setAttribute("height", String(height));
    preview.replaceChildren();
    const cursor = pointer && anchor(pointer);
    const hover = pointer && cursor && !editing.mode ? hit(pointer) : undefined;
    root.classList.toggle("drawing-hit", !!hover || !!drag);
    const index = drag?.index ?? hover?.index ?? editing.selected;
    let item =
      drag?.draft ?? (index !== undefined ? drawings[index] : undefined);
    let items = drawings,
      active = index;
    if (drag?.draft)
      items = drawings.map((d, i) => (i === drag?.index ? drag.draft! : d));
    if (
      cursor &&
      editing.first &&
      (editing.mode === "fib" || editing.mode === "rectangle")
    ) {
      active = drawings.length;
      items = [
        ...drawings,
        { kind: editing.mode, from: editing.first, to: cursor },
      ];
    }
    shapes.draw(items, active, width);
    if (editing.mode) {
      if (editing.mode !== "level" && editing.mode !== "trend") return;
      if (!cursor) return;
      if (editing.mode === "level")
        item = { kind: "level", price: cursor.price };
      else if (editing.first)
        item = { kind: "trend", from: editing.first, to: cursor };
      else return;
    }
    if (!item || (item.kind !== "level" && item.kind !== "trend")) return;
    const level = item.kind === "level";
    const y =
      item.kind === "level" ? series.priceToCoordinate(item.price) : null;
    const a =
      item.kind === "level"
        ? y === null
          ? undefined
          : { x: 0, y }
        : coords(item.from);
    const b =
      item.kind === "level"
        ? y === null
          ? undefined
          : { x: width, y }
        : coords(item.to);
    if (!a || !b) return;
    const color = level ? "#ff9477" : "#64e3ac";
    const line = document.createElementNS(ns, "line");
    for (const [key, value] of Object.entries({
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      stroke: color,
      "stroke-width": 2,
      "stroke-dasharray": level ? "6 4" : "none",
    }))
      line.setAttribute(key, String(value));
    preview.append(line);
    for (const p of level ? [{ x: width / 2, y: a.y }] : [a, b]) {
      const c = document.createElementNS(ns, "circle");
      c.setAttribute("cx", String(p.x));
      c.setAttribute("cy", String(p.y));
      c.setAttribute("r", "5");
      c.setAttribute("stroke", color);
      c.setAttribute("stroke-width", "2");
      c.setAttribute("fill", "#101c19");
      preview.append(c);
    }
  }
  function down(e: PointerEvent) {
    const { editing, drawings } = state();
    if (editing.mode || e.button !== 0 || !e.isPrimary) return;
    pointer = point(e);
    const start = anchor(pointer),
      target = start && hit(pointer);
    editing.highlight(target?.index);
    if (!target || !start) return;
    e.preventDefault();
    e.stopPropagation();
    root.setPointerCapture(e.pointerId);
    drag = {
      ...target,
      pointer: e.pointerId,
      start,
      original: drawings[target.index],
    };
    refresh();
  }
  function adjust(d: Drag, end: Anchor): Drawing | undefined {
    const original = d.original,
      dy = end.price - d.start.price;
    if (original.kind === "level") {
      const price = original.price + dy;
      return price > 0 ? { kind: "level", price } : undefined;
    }
    const delta = indices.get(end.time)! - indices.get(d.start.time)!;
    if (original.kind === "text") {
      const bar = bars[indices.get(original.at.time)! + delta],
        price = original.at.price + dy;
      return bar && price > 0
        ? { ...original, at: { time: bar.time, price } }
        : undefined;
    }
    let { from, to } = original;
    if (d.part === "body") {
      const left = bars[indices.get(from.time)! + delta],
        right = bars[indices.get(to.time)! + delta];
      if (!left || !right || Math.min(from.price, to.price) + dy <= 0) return;
      from = { time: left.time, price: from.price + dy };
      to = { time: right.time, price: to.price + dy };
    } else if (d.part === "from") from = end;
    else if (d.part === "crossA") {
      from = { ...from, time: end.time };
      to = { ...to, price: end.price };
    } else if (d.part === "crossB") {
      to = { ...to, time: end.time };
      from = { ...from, price: end.price };
    } else to = end;
    if (from.time === to.time) return;
    if (original.kind !== "trend")
      return from.price !== to.price
        ? { kind: original.kind, from, to }
        : undefined;
    return from.time < to.time
      ? { kind: "trend", from, to }
      : { kind: "trend", from: to, to: from };
  }
  function move(e: PointerEvent) {
    pointer = point(e);
    if (drag && drag.pointer === e.pointerId) {
      e.stopPropagation();
      const end = anchor(pointer);
      drag.draft = end && adjust(drag, end);
    }
    refresh();
  }
  function cancel() {
    const previous = drag;
    drag = undefined;
    if (previous && root.hasPointerCapture(previous.pointer))
      root.releasePointerCapture(previous.pointer);
    pointer = undefined;
    refresh();
  }
  function up(e: PointerEvent) {
    if (!drag || drag.pointer !== e.pointerId) return;
    const { index, draft } = drag;
    cancel();
    if (draft) state().editing.replace(index, draft);
  }
  function leave() {
    if (!drag) cancel();
  }
  function key(e: KeyboardEvent) {
    const { editing } = state();
    if (
      document.querySelector("dialog[open]") ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    )
      return;
    if (
      e.key === "Escape" &&
      (drag || editing.mode || editing.selected !== undefined)
    ) {
      e.preventDefault();
      cancel();
      editing.cancel();
    } else if (e.key === "Delete" && editing.selected !== undefined && !drag) {
      e.preventDefault();
      editing.remove();
    }
  }
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  root.addEventListener("pointerdown", down, options);
  root.addEventListener("pointermove", move, options);
  root.addEventListener("pointerup", up, options);
  root.addEventListener("pointerleave", leave, options);
  root.addEventListener("pointercancel", cancel, options);
  root.addEventListener(
    "lostpointercapture",
    () => {
      if (drag) cancel();
    },
    options,
  );
  window.addEventListener("keydown", key, options);
  window.addEventListener("blur", cancel, options);
  scale.subscribeVisibleLogicalRangeChange(refresh);
  scale.subscribeSizeChange(refresh);
  return {
    refresh,
    dispose() {
      events.abort();
      scale.unsubscribeVisibleLogicalRangeChange(refresh);
      scale.unsubscribeSizeChange(refresh);
      layer.remove();
      root.classList.remove("drawing-hit");
    },
  };
}
