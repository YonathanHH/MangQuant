use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct Bar {
    time: String,
    high: f64,
    low: f64,
    close: f64,
    volume: Option<f64>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Indicators {
    ema20: Option<f64>,
    ema50: Option<f64>,
    rsi: Option<f64>,
    macd: Option<f64>,
    macd_signal: Option<f64>,
    macd_histogram: Option<f64>,
    atr: Option<f64>,
    upper_band: Option<f64>,
    lower_band: Option<f64>,
    return20: Option<f64>,
    relative_volume: Option<f64>,
}

#[derive(Clone, Serialize)]
pub struct Signal {
    name: &'static str,
    rule: &'static str,
    vote: Option<i8>,
    inputs: Vec<(&'static str, f64)>,
}

fn sign(value: f64) -> i8 {
    if value > 0.0 {
        1
    } else if value < 0.0 {
        -1
    } else {
        0
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub(crate) time: String,
    close: f64,
    indicators: Indicators,
    pub(crate) signals: Vec<Signal>,
    pub(crate) score: Option<i16>,
    overlays: Vec<Overlay>,
}

pub(crate) fn latest_alpha(asset: &crate::market::Asset) -> Result<Report, String> {
    let bars: Vec<_> = asset
        .bars
        .iter()
        .map(|b| Bar {
            time: b.time.clone(),
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume,
        })
        .collect();
    calculate(&bars, false)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Overlay {
    time: String,
    ema20: Option<f64>,
    ema50: Option<f64>,
    upper_band: Option<f64>,
    lower_band: Option<f64>,
}

pub(crate) struct Average {
    count: usize,
    period: usize,
    value: f64,
    factor: f64,
}
impl Average {
    pub(crate) fn ema(period: usize) -> Self {
        Self::new(period, 2.0 / (period + 1) as f64)
    }
    pub(crate) fn wilder(period: usize) -> Self {
        Self::new(period, 1.0 / period as f64)
    }
    fn new(period: usize, factor: f64) -> Self {
        Self {
            count: 0,
            period,
            value: 0.0,
            factor,
        }
    }
    pub(crate) fn push(&mut self, x: f64) -> Option<f64> {
        self.count += 1;
        if self.count <= self.period {
            self.value += (x - self.value) / self.count as f64;
        } else {
            self.value += self.factor * (x - self.value);
        }
        (self.count >= self.period).then_some(self.value)
    }
}
fn mean(values: impl Iterator<Item = f64>, count: usize) -> f64 {
    values.map(|x| x / count as f64).sum()
}
fn calculate(bars: &[Bar], include_overlays: bool) -> Result<Report, String> {
    let Some(last) = bars.last() else {
        return Err("No daily history for this instrument.".into());
    };
    if bars.len() > 25_000
        || bars.iter().any(|b| {
            ![b.low, b.high, b.close]
                .iter()
                .all(|x| x.is_finite() && *x > 0.0 && *x < 1e100)
                || b.low > b.close
                || b.close > b.high
                || b.volume
                    .is_some_and(|v| !v.is_finite() || v < 0.0 || v >= 1e100)
        })
        || bars.windows(2).any(|w| w[0].time >= w[1].time)
    {
        return Err("Indicators require valid daily bars in ascending date order.".into());
    }
    let (mut ema20, mut ema50, mut fast, mut slow, mut signal) = (
        Average::ema(20),
        Average::ema(50),
        Average::ema(12),
        Average::ema(26),
        Average::ema(9),
    );
    let (mut gains, mut losses, mut ranges) = (
        Average::wilder(14),
        Average::wilder(14),
        Average::wilder(14),
    );
    let mut end = Indicators::default();
    let mut overlays = Vec::new();
    let mut previous = None::<f64>;
    for (i, b) in bars.iter().enumerate() {
        let mut current = Indicators {
            ema20: ema20.push(b.close),
            ema50: ema50.push(b.close),
            ..Default::default()
        };
        let macd = fast
            .push(b.close)
            .zip(slow.push(b.close))
            .map(|(a, b)| a - b);
        current.macd = macd;
        current.macd_signal = macd.and_then(|m| signal.push(m));
        current.macd_histogram = current.macd.zip(current.macd_signal).map(|(m, s)| m - s);

        let true_range = if let Some(prev) = previous {
            let change = b.close - prev;
            current.rsi = gains
                .push(change.max(0.0))
                .zip(losses.push((-change).max(0.0)))
                .map(|(g, l)| {
                    if g == 0.0 && l == 0.0 {
                        50.0
                    } else {
                        100.0 * g / (g + l)
                    }
                });
            (b.high - b.low)
                .max((b.high - prev).abs())
                .max((b.low - prev).abs())
        } else {
            b.high - b.low
        };
        current.atr = ranges.push(true_range);
        previous = Some(b.close);

        if i >= 19 && (include_overlays || i == bars.len() - 1) {
            let window = &bars[i - 19..=i];
            let average = mean(window.iter().map(|b| b.close), 20);
            let sd = mean(window.iter().map(|b| (b.close - average).powi(2)), 20).sqrt();
            current.upper_band = Some(average + 2.0 * sd);
            current.lower_band = Some(average - 2.0 * sd);
        }
        if include_overlays {
            overlays.push(Overlay {
                time: b.time.clone(),
                ema20: current.ema20,
                ema50: current.ema50,
                upper_band: current.upper_band,
                lower_band: current.lower_band,
            });
        }
        end = current;
    }
    let prior = bars.len().checked_sub(21).map(|i| &bars[i..bars.len() - 1]);
    if let Some(prior) = prior {
        let roi = (last.close / prior[0].close - 1.0) * 100.0;
        end.return20 = roi.is_finite().then_some(roi);
        if prior.iter().all(|b| b.volume.is_some()) {
            let avg = mean(prior.iter().filter_map(|b| b.volume), 20);
            end.relative_volume = last
                .volume
                .filter(|_| avg > 0.0)
                .map(|v| v / avg)
                .filter(|v| v.is_finite());
        }
    }

    let trend = end.ema20.zip(end.ema50);
    let histogram = end.macd.zip(end.macd_signal);
    let levels = prior.map(|prior| {
        (
            prior
                .iter()
                .map(|b| b.high)
                .fold(f64::NEG_INFINITY, f64::max),
            prior.iter().map(|b| b.low).fold(f64::INFINITY, f64::min),
        )
    });
    let signals = vec![
        Signal {
            name: "Trend",
            rule: "EMA 20 above EMA 50 votes +1. Below votes −1.",
            vote: trend.map(|(a, b)| sign(a - b)),
            inputs: trend
                .map(|(a, b)| vec![("EMA 20", a), ("EMA 50", b)])
                .unwrap_or_default(),
        },
        Signal {
            name: "Momentum",
            rule: "RSI 14 above 55 votes +1. Below 45 votes −1.",
            vote: end.rsi.map(|r| {
                if r > 55.0 {
                    1
                } else if r < 45.0 {
                    -1
                } else {
                    0
                }
            }),
            inputs: end.rsi.map(|r| vec![("RSI 14", r)]).unwrap_or_default(),
        },
        Signal {
            name: "MACD crossover state",
            rule: "MACD above its signal line votes +1. Below votes −1.",
            vote: end.macd_histogram.map(sign),
            inputs: histogram
                .map(|(m, s)| vec![("MACD", m), ("Signal", s)])
                .unwrap_or_default(),
        },
        Signal {
            name: "Breakout",
            rule: "Close above the prior 20 highs votes +1. Below the prior 20 lows votes −1.",
            vote: levels.map(|(hi, lo)| {
                if last.close > hi {
                    1
                } else if last.close < lo {
                    -1
                } else {
                    0
                }
            }),
            inputs: levels
                .map(|(hi, lo)| vec![("Close", last.close), ("Prior high", hi), ("Prior low", lo)])
                .unwrap_or_default(),
        },
    ];
    let score = signals
        .iter()
        .map(|s| s.vote.map(i16::from))
        .sum::<Option<i16>>()
        .map(|n| 25 * n);
    Ok(Report {
        time: last.time.clone(),
        close: last.close,
        indicators: end,
        signals,
        score,
        overlays,
    })
}

#[tauri::command]
pub async fn quant_scan(
    series: Vec<Vec<Bar>>,
    include_overlays: bool,
) -> Result<Vec<Result<Report, String>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        series
            .iter()
            .map(|bars| calculate(bars, include_overlays))
            .collect()
    })
    .await
    .map_err(|_| "Research calculations were interrupted.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn prices(n: usize, step: f64) -> Vec<Bar> {
        (0..n)
            .map(|i| {
                let close = 100.0 + (i as f64) * step;
                Bar {
                    time: format!("{i:04}"),
                    low: close - 0.5,
                    high: close + 0.5,
                    close,
                    volume: None,
                }
            })
            .collect()
    }
    #[test]
    fn warmup_and_flat_series() {
        let short = calculate(&prices(14, 0.0), false).unwrap();
        assert!(short.score.is_none());
        assert!(short.indicators.rsi.is_none());
        assert_eq!(short.indicators.atr, Some(1.0));
        let flat = calculate(&prices(50, 0.0), true).unwrap();
        assert_eq!(flat.score, Some(0));
        assert_eq!(flat.indicators.rsi, Some(50.0));
        assert_eq!(flat.indicators.upper_band, Some(100.0));
        assert_eq!(flat.indicators.relative_volume, None);
        assert_eq!(flat.overlays[18].ema20, None);
        assert_eq!(flat.overlays[19].ema20, Some(100.0));
    }
    #[test]
    fn breakout_excludes_current_bar() {
        let r = calculate(&prices(55, 1.0), false).unwrap();
        assert_eq!(r.signals[3].vote, Some(1));
        assert_eq!(r.signals[3].inputs[1].1, 153.5);
        assert_eq!(r.indicators.rsi, Some(100.0));
        // The first true range is 1.0. All later ranges include a 1.5 gap.
        let expected_atr = 1.5 - (0.5 / 14.0) * (13.0_f64 / 14.0).powi(41);
        assert!((r.indicators.atr.unwrap() - expected_atr).abs() < 1e-12);
        assert!(r.score.unwrap() > 0);
    }
}
