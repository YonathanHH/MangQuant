import type { Anchor, Drawing } from "./ChartTools";
export type Point = { x: number; y: number };
export type Part = "from" | "to" | "crossA" | "crossB" | "body";
const ns = "http://www.w3.org/2000/svg";
const ratios = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const colors = [
  "#b0c5bc",
  "#f7957e",
  "#e8b970",
  "#dfd68a",
  "#64e3ac",
  "#95c9f5",
  "#b0c5bc",
];
type Shape = {
  group: SVGGElement;
  hit: (p: Point) => Part | undefined;
  key: string;
};

export function shapeLayer(
  layer: SVGSVGElement,
  coords: (a: Anchor) => Point | undefined,
  precision: number,
) {
  const format = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
  const measure = document.createElement("canvas").getContext("2d")!;
  let cache = new Map<Drawing, Shape>();
  const container = document.createElementNS(ns, "g");
  layer.append(container);
  function make(
    d: Drawing,
    a: Point,
    b: Point,
    width: number,
    active: boolean,
    key: string,
  ): Shape {
    const group = document.createElementNS(ns, "g");
    group.dataset.kind = d.kind;
    function add(
      tag: string,
      attrs: Record<string, string | number>,
      text?: string,
    ) {
      const el = document.createElementNS(ns, tag);
      for (const [name, value] of Object.entries(attrs))
        el.setAttribute(name, String(value));
      if (text !== undefined) el.textContent = text;
      group.append(el);
    }
    const left = Math.min(a.x, b.x),
      top = Math.min(a.y, b.y),
      w = Math.abs(a.x - b.x),
      h = Math.abs(a.y - b.y);
    const handles: [Point, Part][] = [
      [a, "from"],
      [b, "to"],
    ];
    let inside: (p: Point) => boolean = () => false;
    let color = "#64e3ac";
    if (d.kind === "text") {
      measure.font = '600 14px "Space Grotesk Variable", sans-serif';
      const size = Math.min(
        width - 4,
        Math.ceil(measure.measureText(d.text).width) + 20,
      );
      const x = a.x + size > width ? Math.max(0, a.x - size) : a.x;
      const y = a.y < 18 ? a.y : a.y - 15;
      add("rect", {
        x,
        y,
        width: size,
        height: 28,
        rx: 5,
        fill: "#162e27",
        stroke: active ? color : "#457861",
      });
      add(
        "text",
        {
          x: x + 9,
          y: y + 19,
          class: "note",
          fill: "#e3f7ed",
          ...(size >= width - 4
            ? {
                textLength: Math.max(1, size - 18),
                lengthAdjust: "spacingAndGlyphs",
              }
            : {}),
        },
        d.text,
      );
      inside = (p) => p.x >= x && p.x <= x + size && p.y >= y && p.y <= y + 28;
      handles.length = 0;
    } else if (d.kind === "rectangle") {
      color = "#95c9f5";
      add("rect", {
        x: left,
        y: top,
        width: w,
        height: h,
        stroke: color,
        "stroke-width": active ? 2 : 1.5,
        fill: color,
        "fill-opacity": active ? 0.19 : 0.11,
      });
      handles.push(
        [{ x: a.x, y: b.y }, "crossA"],
        [{ x: b.x, y: a.y }, "crossB"],
      );
      inside = (p) =>
        p.x >= left - 4 &&
        p.x <= left + w + 4 &&
        p.y >= top - 4 &&
        p.y <= top + h + 4;
    } else if (d.kind === "fib") {
      const levels = ratios.map((r) => b.y + (a.y - b.y) * r);
      add("line", {
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        stroke: "#a6baac",
        "stroke-dasharray": "4 4",
      });
      let previous = -Infinity;
      for (const [i, r] of ratios.entries()) {
        const y = levels[i],
          fill = colors[i];
        if (i)
          add("rect", {
            x: left,
            y: Math.min(y, levels[i - 1]),
            width: w,
            height: Math.abs(y - levels[i - 1]),
            fill,
            "fill-opacity": 0.08,
          });
        add("line", {
          x1: left,
          y1: y,
          x2: left + w,
          y2: y,
          stroke: fill,
          "stroke-width": active ? 2 : 1.3,
        });
        if (Math.abs(previous - y) < 14) continue;
        previous = y;
        const price = d.to.price + (d.from.price - d.to.price) * r;
        const label =
          Number((r * 100).toFixed(1)) + "%  " + format.format(price);
        const right = left + w;
        const outside = right + label.length * 7 + 10 < width;
        add(
          "text",
          {
            x: outside
              ? right + 6
              : Math.max(4, Math.min(width - label.length * 7 - 4, left + 5)),
            y: outside ? y + 4 : y - 4,
            fill,
          },
          label,
        );
      }
      inside = (p) =>
        p.x >= left - 5 &&
        p.x <= left + w + 5 &&
        (levels.some((y) => Math.abs(y - p.y) < 6) ||
          Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) <
            6 * Math.hypot(w, h));
    }
    if (active)
      for (const [p] of handles)
        add("circle", {
          cx: p.x,
          cy: p.y,
          r: 5,
          fill: "#101c19",
          stroke: color,
          "stroke-width": 2,
        });
    return {
      key,
      group,
      hit(p) {
        for (const [q, part] of handles)
          if (Math.hypot(p.x - q.x, p.y - q.y) <= 9) return part;
        if (inside(p)) return "body";
      },
    };
  }
  function draw(items: Drawing[], active: number | undefined, width: number) {
    const next = new Map<Drawing, Shape>();
    let changed = false;
    for (const [index, d] of items.entries()) {
      if (d.kind === "level" || d.kind === "trend") continue;
      const a = coords(d.kind === "text" ? d.at : d.from),
        b = d.kind === "text" ? a : coords(d.to);
      if (
        !a ||
        !b ||
        width < 5 ||
        Math.max(a.x, b.x) < 0 ||
        Math.min(a.x, b.x) > width
      )
        continue;
      const key = [a.x, a.y, b.x, b.y, width, index === active].join(",");
      let shape = cache.get(d);
      if (shape?.key !== key) {
        shape = make(d, a, b, width, index === active, key);
        changed = true;
      }
      next.set(d, shape);
    }
    if (changed || next.size !== cache.size)
      container.replaceChildren(...Array.from(next.values(), (s) => s.group));
    cache = next;
  }
  return { draw, hit: (d: Drawing, p: Point) => cache.get(d)?.hit(p) };
}
