import { useEffect, useRef } from "react";
import {
  createChart,
  ColorType,
  CandlestickSeries,
  AreaSeries,
  HistogramSeries,
  LineSeries,
  CrosshairMode,
  createSeriesMarkers,
  LineStyle,
  type ISeriesApi,
  type IPriceLine,
} from "lightweight-charts";
import type { Asset, Bar } from "./data";
import type { Overlay, OverlayKey } from "./quant";
import { enableEditing, type Editing } from "./drawingEditor";
import type { Anchor, Drawing } from "./ChartTools";
import type { Plot } from "./pine";

export function Chart({
  asset,
  line,
  ma,
  count,
  lab,
  focus,
  onHover,
  onVisible,
  overlayMode,
  overlays,
  fillMarkers,
  drawings,
  plots,
  onPoint,
  editing,
}: {
  asset: Asset;
  line: boolean;
  ma: boolean;
  count: number;
  lab: boolean;
  focus?: Bar;
  onHover: (b?: Bar) => void;
  overlayMode: "none" | "ema" | "bands";
  overlays?: Overlay[];
  fillMarkers?: Record<string, number>;
  drawings: Drawing[];
  plots: Plot[];
  editing: Editing;
  onPoint?: (anchor: Anchor) => void;
  onVisible: (bounds: { from: string; to: string } | null) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const click = useRef(onPoint);
  const editor = useRef({ editing, drawings });
  const refresh = useRef<() => void>(() => {});
  const renderTools =
    useRef<(drawings: Drawing[], plots: Plot[]) => void>(null);
  useEffect(() => {
    click.current = onPoint;
    editor.current = { editing, drawings };
  }, [onPoint, editing, drawings]);
  useEffect(() => {
    const bars = asset.bars;
    const css = getComputedStyle(document.documentElement);
    const up = css.getPropertyValue("--positive"),
      down = css.getPropertyValue("--negative");
    const precision = asset.precision;
    const chart = createChart(el.current!, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#a6baac",
        fontSize: 11,
        fontFamily: "JetBrains Mono Variable",
      },
      grid: {
        vertLines: { color: "#34483d55" },
        horzLines: { color: "#34483d77" },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: {
          top: 0.09,
          bottom: bars.some((b) => b.volume != null) ? 0.26 : 0.1,
        },
      },
      timeScale: {
        borderVisible: false,
        minBarSpacing: 0.01,
        lockVisibleTimeRangeOnResize: true,
        fixLeftEdge: true,
        fixRightEdge: true,
      },
      crosshair: { mode: CrosshairMode.Normal },
    });
    const priceFormat = {
      type: "price" as const,
      precision,
      minMove: 10 ** -precision,
    };
    const series = line
      ? chart.addSeries(AreaSeries, {
          lineColor: up,
          topColor: "#64e3ac30",
          bottomColor: "#64e3ac00",
          lineWidth: 2,
          priceFormat,
        })
      : chart.addSeries(CandlestickSeries, {
          upColor: up,
          downColor: down,
          wickUpColor: up,
          wickDownColor: down,
          borderVisible: false,
          priceFormat,
        });
    series.setData(bars.map((b) => ({ ...b, value: b.close })));
    const marks: ISeriesApi<"Line">[] = [];
    const levels: IPriceLine[] = [];
    const dates = new Set(bars.map((b) => b.time));
    let previousDrawings: Drawing[] | undefined,
      previousPlots: Plot[] | undefined;
    renderTools.current = (nextDrawings, nextPlots) => {
      if (previousDrawings === nextDrawings && previousPlots === nextPlots)
        return;
      previousDrawings = nextDrawings;
      previousPlots = nextPlots;
      while (marks.length) chart.removeSeries(marks.pop()!);
      while (levels.length) series.removePriceLine(levels.pop()!);
      for (const entry of nextPlots) {
        const plot = chart.addSeries(LineSeries, {
          color: entry.color,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        plot.setData(entry.points);
        marks.push(plot);
      }
      for (const item of nextDrawings) {
        if (item.kind === "level") {
          levels.push(
            series.createPriceLine({
              price: item.price,
              color: "#d9664b",
              lineWidth: 2,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
            }),
          );
        } else if (
          item.kind === "trend" &&
          dates.has(item.from.time) &&
          dates.has(item.to.time)
        ) {
          const trend = chart.addSeries(LineSeries, {
            color: "#64e3ac",
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          });
          trend.setData([
            { time: item.from.time, value: item.from.price },
            { time: item.to.time, value: item.to.price },
          ]);
          marks.push(trend);
        }
      }
    };
    // The chart groups rapid clicks into double-clicks. Drawings need each anchor.
    const pane = chart.panes()[0].getHTMLElement();
    const interaction = enableEditing(
      el.current!,
      chart,
      series,
      bars,
      precision,
      () => editor.current,
    );
    refresh.current = interaction.refresh;
    // Keep the SVG tools aligned during vertical price scaling and auto-fit.
    const sync = { updateAllViews: interaction.refresh };
    series.attachPrimitive(sync);
    let pointerStart: { x: number; y: number } | undefined;
    const record = (event: PointerEvent) => {
      pointerStart = { x: event.clientX, y: event.clientY };
    };
    const place = (event: MouseEvent) => {
      if (
        !click.current ||
        !pane ||
        !pointerStart ||
        Math.hypot(
          event.clientX - pointerStart.x,
          event.clientY - pointerStart.y,
        ) > 5
      )
        return;
      const rect = pane.getBoundingClientRect();
      const x = event.clientX - rect.left,
        y = event.clientY - rect.top;
      const size = chart.paneSize(0);
      if (x < 0 || y < 0 || x >= size.width || y >= size.height) return;
      const time = chart.timeScale().coordinateToTime(x);
      if (typeof time !== "string" || !dates.has(time)) return;
      const price = series.coordinateToPrice(y);
      if (price !== null) click.current({ time, price });
    };
    pane?.addEventListener("pointerdown", record);
    pane?.addEventListener("click", place);
    const volume = chart.addSeries(HistogramSeries, {
      priceScaleId: "volume",
      priceFormat: { type: "volume" },
      priceLineVisible: false,
      lastValueVisible: false,
    });
    volume
      .priceScale()
      .applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    volume.setData(
      bars.map((b) => ({
        time: b.time,
        value: b.volume ?? 0,
        color: (b.close >= b.open ? up : down) + "66",
      })),
    );
    if (ma) {
      const avg = chart.addSeries(LineSeries, {
        color: "#e8b970",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      avg.setData(
        bars.slice(19).map((b, i) => ({
          time: b.time,
          value:
            bars.slice(i, i + 20).reduce((sum, x) => sum + x.close, 0) / 20,
        })),
      );
    }
    if (overlays && overlayMode !== "none") {
      const keys: OverlayKey[] =
        overlayMode === "ema" ? ["ema20", "ema50"] : ["upperBand", "lowerBand"];
      keys.forEach((key, i) => {
        const indicator = chart.addSeries(LineSeries, {
          color: overlayMode === "bands" || i === 1 ? "#e8b970" : "#95c9f5",
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        indicator.setData(
          overlays.flatMap((b) =>
            b[key] === null ? [] : [{ time: b.time, value: b[key] }],
          ),
        );
      });
    }
    const fill = (bar: Bar) =>
      fillMarkers ? (fillMarkers[bar.time] ?? 0) : bar.fill;
    if (lab)
      createSeriesMarkers(
        series,
        bars
          .filter((b) => Math.abs(fill(b)) === 1)
          .map((b) => ({
            time: b.time,
            position: fill(b) === 1 ? "belowBar" : "aboveBar",
            shape: fill(b) === 1 ? "arrowUp" : "arrowDown",
            color: fill(b) === 1 ? up : down,
            text: fill(b) === 1 ? "Entry" : "Exit",
          })),
      );
    const idx = focus ? bars.indexOf(focus) : 0;
    const exit = bars.findIndex((b, i) => i > idx && fill(b) === -1);
    chart.timeScale().subscribeVisibleTimeRangeChange((bounds) => {
      if (
        bounds &&
        typeof bounds.from === "string" &&
        typeof bounds.to === "string"
      )
        onVisible({ from: bounds.from, to: bounds.to });
    });
    const zoom = requestAnimationFrame(() =>
      chart.timeScale().setVisibleLogicalRange(
        focus
          ? {
              from: Math.max(0, idx - 12),
              to: Math.min(
                exit === -1 ? bars.length - 1 : exit + 12,
                bars.length - 1,
              ),
            }
          : { from: Math.max(0, bars.length - count), to: bars.length - 1 },
      ),
    );
    chart.subscribeCrosshairMove((p) =>
      onHover(bars.find((b) => b.time === p.time)),
    );
    return () => {
      series.detachPrimitive(sync);
      interaction.dispose();
      cancelAnimationFrame(zoom);
      pane?.removeEventListener("pointerdown", record);
      pane?.removeEventListener("click", place);
      renderTools.current = null;
      chart.remove();
      onHover(undefined);
      onVisible(null);
    };
  }, [
    asset,
    line,
    ma,
    count,
    lab,
    focus,
    onHover,
    onVisible,
    overlayMode,
    overlays,
    fillMarkers,
  ]);
  useEffect(() => {
    renderTools.current?.(drawings, plots);
    refresh.current();
  });
  return (
    <div ref={el} className={"chart" + (onPoint ? " chart-drawing" : "")} />
  );
}
