use crate::quant::Average;
use serde::{Deserialize, Serialize};
pub(crate) mod share;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Strategy {
    name: String,
    entry: Group,
    exit: Group,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Group {
    mode: Mode,
    rules: Vec<Rule>,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Mode {
    All,
    Any,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Rule {
    indicator: Indicator,
    comparison: Comparison,
    period: usize,
    threshold: f64,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Indicator {
    Sma,
    Ema,
    PriorHigh,
    PriorLow,
    Rsi,
    ReturnPct,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Comparison {
    Above,
    Below,
    CrossesAbove,
    CrossesBelow,
}

impl Strategy {
    pub fn validate(&self) -> Result<(), String> {
        if self.name.trim().is_empty()
            || self.name.chars().count() > 80
            || self.name.chars().any(char::is_control)
        {
            return Err("Enter a strategy name of 1–80 characters.".into());
        }
        for (label, group) in [("Entry", &self.entry), ("Exit", &self.exit)] {
            if !(1..=6).contains(&group.rules.len()) {
                return Err(format!("{label} needs 1–6 conditions."));
            }
            for (i, rule) in group.rules.iter().enumerate() {
                if !(2..=250).contains(&rule.period) {
                    return Err(format!(
                        "{label} condition {} needs a period of 2–250 bars.",
                        i + 1
                    ));
                }
                let valid = match rule.indicator {
                    Indicator::Rsi => (0.0..=100.0).contains(&rule.threshold),
                    Indicator::ReturnPct => (-100.0..=1000.0).contains(&rule.threshold),
                    _ => rule.threshold == 0.0,
                };
                if !valid {
                    return Err(format!(
                        "{label} condition {} has an invalid threshold.",
                        i + 1
                    ));
                }
            }
        }
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    capital: f64,
    fee_bps: f64,
    slippage_bps: f64,
    from: String,
    to: String,
}

#[derive(Deserialize)]
pub struct Bar {
    date: String,
    open: f64,
    high: f64,
    low: f64,
    close: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Trade {
    entry_signal_date: String,
    entry_date: String,
    entry_price: f64,
    quantity: f64,
    entry_fee: f64,
    entry_slippage: f64,
    exit: Option<Exit>,
    pnl: f64,
    return_pct: f64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Exit {
    signal_date: String,
    date: String,
    price: f64,
    fee: f64,
    slippage: f64,
}

#[derive(Serialize)]
struct Point {
    date: String,
    equity: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    strategy: Strategy,
    settings: Settings,
    from: String,
    to: String,
    equity: Vec<Point>,
    trades: Vec<Trade>,
    ending_equity: f64,
    return_pct: f64,
    max_drawdown_pct: f64,
    fees_paid: f64,
    slippage_cost: f64,
    closed_trades: usize,
    win_rate_pct: Option<f64>,
    warmup_bars: usize,
    pending_order: Option<&'static str>,
    archive_id: Option<i64>,
}

fn rule_values(rule: &Rule, bars: &[Bar]) -> Vec<Option<f64>> {
    let mut average = Average::ema(rule.period);
    let mut gain = Average::wilder(rule.period);
    let mut loss = Average::wilder(rule.period);
    bars.iter()
        .enumerate()
        .map(|(i, b)| {
            let n = rule.period;
            let (left, right) = match rule.indicator {
                Indicator::Ema => (b.close, average.push(b.close)?),
                Indicator::Sma => {
                    let start = (i + 1).checked_sub(n)?;
                    (
                        b.close,
                        bars[start..=i].iter().map(|b| b.close / n as f64).sum(),
                    )
                }
                Indicator::PriorHigh | Indicator::PriorLow => {
                    let prior = &bars[i.checked_sub(n)?..i];
                    let reference = match rule.indicator {
                        Indicator::PriorHigh => prior
                            .iter()
                            .map(|b| b.high)
                            .fold(f64::NEG_INFINITY, f64::max),
                        _ => prior.iter().map(|b| b.low).fold(f64::INFINITY, f64::min),
                    };
                    (b.close, reference)
                }
                Indicator::Rsi => {
                    let change = b.close - bars.get(i.checked_sub(1)?)?.close;
                    let g = gain.push(change.max(0.0));
                    let l = loss.push((-change).max(0.0));
                    let (g, l) = g.zip(l)?;
                    (
                        if g == 0.0 && l == 0.0 {
                            50.0
                        } else {
                            100.0 * (g / (g + l))
                        },
                        rule.threshold,
                    )
                }
                Indicator::ReturnPct => (
                    100.0 * (b.close / bars[i.checked_sub(n)?].close - 1.0),
                    rule.threshold,
                ),
            };
            let value = left - right;
            value.is_finite().then_some(value)
        })
        .collect()
}

struct Conditions {
    mode: Mode,
    rules: Vec<(Comparison, Vec<Option<f64>>)>,
}
impl Conditions {
    fn build(group: &Group, bars: &[Bar]) -> Self {
        Self {
            mode: group.mode,
            rules: group
                .rules
                .iter()
                .map(|r| (r.comparison, rule_values(r, bars)))
                .collect(),
        }
    }
    fn met(&self, index: usize) -> Option<bool> {
        let mut passed = 0;
        let mut available = 0;
        for (comparison, values) in &self.rules {
            let Some(current) = values[index] else {
                continue;
            };
            let result = match comparison {
                Comparison::Above => current > 0.0,
                Comparison::Below => current < 0.0,
                Comparison::CrossesAbove | Comparison::CrossesBelow => {
                    let Some(previous) = index.checked_sub(1).and_then(|i| values[i]) else {
                        continue;
                    };
                    if matches!(comparison, Comparison::CrossesAbove) {
                        previous <= 0.0 && current > 0.0
                    } else {
                        previous >= 0.0 && current < 0.0
                    }
                }
            };
            available += 1;
            passed += usize::from(result);
        }
        match self.mode {
            Mode::All if available == self.rules.len() => Some(passed == available),
            Mode::Any if passed > 0 => Some(true),
            Mode::Any if available == self.rules.len() => Some(false),
            _ => None,
        }
    }
}

#[derive(Clone, Copy)]
enum Order {
    Entry,
    Exit,
}

fn date(value: &str) -> bool {
    value.len() == 10 && chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d").is_ok()
}

fn run(bars: Vec<Bar>, strategy: Strategy, settings: Settings) -> Result<Report, String> {
    strategy.validate()?;
    if !date(&settings.from) || !date(&settings.to) || settings.from > settings.to {
        return Err("Enter a valid start and end date.".into());
    }
    if !(0.01..=1e12).contains(&settings.capital)
        || !(0.0..=1000.0).contains(&settings.fee_bps)
        || !(0.0..=1000.0).contains(&settings.slippage_bps)
    {
        return Err("Use capital of 0.01–1 trillion and costs of 0–1,000 bps per side.".into());
    }
    if !(2..=25000).contains(&bars.len())
        || bars.windows(2).any(|w| w[0].date >= w[1].date)
        || bars.iter().any(|b| {
            !date(&b.date)
                || [b.open, b.high, b.low, b.close]
                    .iter()
                    .any(|p| !(1e-100..=1e100).contains(p))
                || b.low > b.open.min(b.close)
                || b.high < b.open.max(b.close)
        })
    {
        return Err("Backtests require 2–25,000 valid daily bars in chronological order.".into());
    }
    let start = bars.partition_point(|b| b.date < settings.from);
    let end = bars.partition_point(|b| b.date <= settings.to);
    if end.saturating_sub(start) < 2 {
        return Err("Select a date range with at least two market sessions.".into());
    }
    let history = &bars[..end];
    let entries = Conditions::build(&strategy.entry, history);
    let exits = Conditions::build(&strategy.exit, history);
    let (fee, slip) = (settings.fee_bps / 10000.0, settings.slippage_bps / 10000.0);
    let mut cash = settings.capital;
    let mut equity = Vec::with_capacity(end - start);
    let mut trades: Vec<Trade> = Vec::new();
    let mut pending: Option<Order> = None;
    let mut peak = cash;
    let mut max_drawdown_pct = 0.0_f64;
    let mut fees_paid = 0.0;
    let mut slippage_cost = 0.0;
    let mut closed_trades = 0;
    let mut wins = 0;
    let mut warmup_bars = 0;
    let mut quantity = 0.0;
    let mut cost_basis = 0.0;
    for i in start..end {
        let b = &bars[i];
        match pending.take() {
            Some(Order::Entry) => {
                let price = b.open * (1.0 + slip);
                let notional = cash / (1.0 + fee);
                cost_basis = cash;
                quantity = notional / price;
                cash = 0.0;
                let entry_fee = notional * fee;
                let entry_slippage = quantity * (price - b.open);
                fees_paid += entry_fee;
                slippage_cost += entry_slippage;
                trades.push(Trade {
                    entry_signal_date: bars[i - 1].date.clone(),
                    entry_date: b.date.clone(),
                    entry_price: price,
                    quantity,
                    entry_fee,
                    entry_slippage,
                    exit: None,
                    pnl: 0.0,
                    return_pct: 0.0,
                });
            }
            Some(Order::Exit) => {
                let price = b.open * (1.0 - slip);
                let exit_fee = quantity * price * fee;
                let exit_slippage = quantity * (b.open - price);
                cash = quantity * price - exit_fee;
                fees_paid += exit_fee;
                slippage_cost += exit_slippage;
                let trade = trades
                    .last_mut()
                    .expect("Exit orders require an open trade");
                trade.exit = Some(Exit {
                    signal_date: bars[i - 1].date.clone(),
                    date: b.date.clone(),
                    price,
                    fee: exit_fee,
                    slippage: exit_slippage,
                });
                trade.pnl = cash - cost_basis;
                trade.return_pct = 100.0 * (cash / cost_basis - 1.0);
                closed_trades += 1;
                wins += usize::from(trade.pnl > 0.0);
                quantity = 0.0;
            }
            None => {}
        }
        let value = cash + quantity * b.close;
        if !value.is_finite()
            || value <= 0.0
            || !fees_paid.is_finite()
            || !slippage_cost.is_finite()
        {
            return Err("Equity exceeded numeric limits. Check price history and settings.".into());
        }
        peak = peak.max(value);
        max_drawdown_pct = max_drawdown_pct.max(100.0 * (1.0 - value / peak));
        equity.push(Point {
            date: b.date.clone(),
            equity: value,
        });
        if quantity > 0.0 {
            let trade = trades.last_mut().expect("Position requires an open trade");
            trade.pnl = value - cost_basis;
            trade.return_pct = 100.0 * (value / cost_basis - 1.0);
        }
        let (rules, order) = if quantity > 0.0 {
            (&exits, Order::Exit)
        } else {
            (&entries, Order::Entry)
        };
        match rules.met(i) {
            Some(true) => pending = Some(order),
            None => warmup_bars += 1,
            _ => {}
        }
    }
    let ending_equity = equity.last().unwrap().equity;
    let return_pct = 100.0 * (ending_equity / settings.capital - 1.0);
    if !return_pct.is_finite() || trades.iter().any(|t| !t.return_pct.is_finite()) {
        return Err("Returns exceeded numeric limits. Check price history and settings.".into());
    }
    Ok(Report {
        from: bars[start].date.clone(),
        to: bars[end - 1].date.clone(),
        strategy,
        settings,
        equity,
        trades,
        ending_equity,
        return_pct,
        max_drawdown_pct,
        fees_paid,
        slippage_cost,
        closed_trades,
        win_rate_pct: (closed_trades > 0).then(|| 100.0 * wins as f64 / closed_trades as f64),
        warmup_bars,
        pending_order: pending.map(|order| match order {
            Order::Entry => "Entry",
            Order::Exit => "Exit",
        }),
        archive_id: None,
    })
}

#[tauri::command]
pub async fn backtest(
    app: tauri::AppHandle,
    bars: Vec<Bar>,
    strategy: Strategy,
    settings: Settings,
    snapshot: Option<SnapshotRef>,
) -> Result<Report, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(snapshot) = snapshot else {
            return run(bars, strategy, settings);
        };
        let conn = crate::market::db(&app)?;
        let asset = crate::market::lookup(&conn, &snapshot.id)?
            .ok_or("The saved market snapshot is missing.")?;
        if asset.updated != snapshot.updated {
            return Err(
                "The market snapshot changed. Reopen the instrument before running.".into(),
            );
        }
        let data = asset
            .bars
            .iter()
            .map(|b| Bar {
                date: b.time.clone(),
                open: b.open,
                high: b.high,
                low: b.low,
                close: b.close,
            })
            .collect();
        let mut report = run(data, strategy, settings)?;
        let (profit, loss) = report
            .trades
            .iter()
            .filter(|t| t.exit.is_some())
            .fold((0.0, 0.0), |(profit, loss), t| {
                (profit + t.pnl.max(0.0), loss + (-t.pnl).max(0.0))
            });
        let profit_factor = (loss > 0.0)
            .then(|| profit / loss)
            .filter(|v| v.is_finite());
        let id = crate::decision::record(
            &conn,
            &asset,
            crate::decision::Backtest {
                strategy: serde_json::to_value(&report.strategy)
                    .map_err(|_| "Cannot encode strategy.")?,
                from: report.from.clone(),
                to: report.to.clone(),
                capital: report.settings.capital,
                fee_bps: report.settings.fee_bps,
                slippage_bps: report.settings.slippage_bps,
                sessions: report.equity.len(),
                closed_trades: report.closed_trades,
                return_pct: report.return_pct,
                max_drawdown_pct: report.max_drawdown_pct,
                win_rate_pct: report.win_rate_pct,
                profit_factor,
                open_trades: report.trades.len() - report.closed_trades,
                pending_order: report.pending_order.map(str::to_owned),
            },
        )?;
        report.archive_id = Some(id);
        Ok(report)
    })
    .await
    .map_err(|_| "Backtest interrupted.".to_owned())?
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotRef {
    id: String,
    updated: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    fn input() -> (Vec<Bar>, Strategy, Settings) {
        let bars = [
            (100., 100.),
            (100., 100.),
            (100., 110.),
            (120., 90.),
            (80., 92.),
            (100., 105.),
        ]
        .into_iter()
        .enumerate()
        .map(|(i, (open, close))| Bar {
            date: format!("2025-01-{:02}", i + 1),
            open,
            close,
            low: f64::min(open, close),
            high: f64::max(open, close),
        })
        .collect();
        let g = |comparison| Group {
            mode: Mode::All,
            rules: vec![Rule {
                indicator: Indicator::ReturnPct,
                comparison,
                period: 2,
                threshold: 0.0,
            }],
        };
        (
            bars,
            Strategy {
                name: "Test".into(),
                entry: g(Comparison::Above),
                exit: g(Comparison::Below),
            },
            Settings {
                capital: 10000.0,
                fee_bps: 100.0,
                slippage_bps: 100.0,
                from: "2025-01-01".into(),
                to: "2025-01-05".into(),
            },
        )
    }
    #[test]
    fn fills_next_open_and_applies_both_costs() {
        let (bars, strategy, settings) = input();
        let r = run(bars, strategy, settings).unwrap();
        assert_eq!(r.trades.len(), 1);
        let t = &r.trades[0];
        assert_eq!(t.entry_signal_date, "2025-01-03");
        assert_eq!(t.entry_date, "2025-01-04");
        assert_eq!(t.exit.as_ref().unwrap().date, "2025-01-05");
        let qty = 10000.0 / 1.01 / 121.2;
        let ending = qty * 79.2 * 0.99;
        assert!((r.ending_equity - ending).abs() < 1e-9);
        assert!((r.fees_paid - (10000.0 / 1.01 * 0.01 + qty * 79.2 * 0.01)).abs() < 1e-9);
        assert!((r.slippage_cost - qty * 2.0).abs() < 1e-9);
        assert_eq!(r.closed_trades, 1);
        assert_eq!(r.win_rate_pct, Some(0.0));
    }
    #[test]
    fn range_uses_prior_bars_for_warmup_and_keeps_final_signal_pending() {
        let (bars, strategy, mut settings) = input();
        settings.from = "2025-01-03".into();
        settings.to = "2025-01-04".into();
        let r = run(bars, strategy, settings).unwrap();
        assert_eq!(r.warmup_bars, 0);
        assert_eq!(r.pending_order, Some("Exit"));
        assert!(r.trades[0].exit.is_none());
        assert_eq!(r.closed_trades, 0);
        assert_eq!(r.equity.len(), 2);
    }
}
