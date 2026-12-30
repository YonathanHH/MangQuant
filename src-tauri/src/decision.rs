use crate::{macro_data, market, portfolio, quant};
use chrono::{NaiveDate, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Limits {
    min_closed_trades: usize,
    min_return_pct: f64,
    max_drawdown_pct: f64,
}

impl Limits {
    fn validate(&self) -> Result<()> {
        if !(1..=500).contains(&self.min_closed_trades)
            || !(-100.0..=1000.0).contains(&self.min_return_pct)
            || !(0.0..=100.0).contains(&self.max_drawdown_pct)
        {
            return Err(
                "Use 1–500 trades, −100% to +1,000% minimum return and 0–100% maximum drawdown."
                    .into(),
            );
        }
        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Backtest {
    pub(crate) strategy: Value,
    pub(crate) from: String,
    pub(crate) to: String,
    pub(crate) capital: f64,
    pub(crate) fee_bps: f64,
    pub(crate) slippage_bps: f64,
    pub(crate) sessions: usize,
    pub(crate) closed_trades: usize,
    pub(crate) return_pct: f64,
    pub(crate) max_drawdown_pct: f64,
    pub(crate) win_rate_pct: Option<f64>,
    pub(crate) profit_factor: Option<f64>,
    pub(crate) open_trades: usize,
    pub(crate) pending_order: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Candidate {
    snapshot_id: String,
    snapshot_updated: String,
    snapshot_last_bar: String,
    symbol: String,
    market: String,
    currency: String,
    source: String,
    saved_at: String,
    run: Backtest,
}

fn init(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS decision_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_key TEXT UNIQUE NOT NULL,
      saved_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );",
    )
    .map_err(|_| "Cannot initialize decision archive.".into())
}

pub(crate) fn record(conn: &Connection, asset: &market::Asset, run: Backtest) -> Result<i64> {
    init(conn)?;
    let key = serde_json::to_string(&(
        &asset.id,
        &run.strategy["entry"],
        &run.strategy["exit"],
        &run.from,
        &run.to,
        run.capital,
        run.fee_bps,
        run.slippage_bps,
    ))
    .map_err(|_| "Cannot index backtest.")?;
    let saved_at = Utc::now().to_rfc3339();
    let candidate = Candidate {
        snapshot_id: asset.id.clone(),
        snapshot_updated: asset.updated.clone(),
        snapshot_last_bar: asset
            .bars
            .last()
            .map(|b| b.time.clone())
            .unwrap_or_default(),
        symbol: asset.spec.symbol.clone(),
        market: asset.spec.venue.clone(),
        currency: asset.spec.currency.clone(),
        source: asset.spec.source.clone(),
        saved_at,
        run,
    };
    let payload = serde_json::to_string(&candidate).map_err(|_| "Cannot encode backtest.")?;
    conn.query_row("INSERT INTO decision_runs (run_key,saved_at,payload) VALUES (?1,?2,?3)
      ON CONFLICT(run_key) DO UPDATE SET saved_at=excluded.saved_at,payload=excluded.payload RETURNING id",
      params![key,candidate.saved_at,payload],|row|row.get(0)).map_err(|_|"Cannot save backtest to Decision Engine.".into())
}

fn list(conn: &Connection) -> Result<Vec<(i64, Candidate)>> {
    let mut stmt = conn
        .prepare("SELECT id,payload FROM decision_runs ORDER BY saved_at DESC,id DESC LIMIT 200")
        .map_err(|_| "Cannot list archived backtests.")?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|_| "Cannot read archived backtests.")?;
    rows.map(|r| {
        let (id, payload) = r.map_err(|_| "Cannot read archived backtest.")?;
        Ok((
            id,
            serde_json::from_str(&payload).map_err(|_| "Invalid archived backtest.")?,
        ))
    })
    .collect()
}

#[derive(Serialize)]
struct Check {
    name: &'static str,
    passed: bool,
    observed: String,
    requirement: String,
}

#[derive(Serialize)]
struct Component {
    name: &'static str,
    points: f64,
    maximum: u8,
    detail: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Technical {
    status: &'static str,
    date: Option<String>,
    score: Option<i16>,
    signals: Vec<quant::Signal>,
}

#[derive(Serialize)]
struct Macro {
    region: Option<&'static str>,
    status: &'static str,
    regime: Option<macro_data::Regime>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Risk {
    status: &'static str,
    portfolio: String,
    base: String,
    exposure_pct: Option<f64>,
    drawdown_pct: Option<f64>,
    drawdown_end: Option<NaiveDate>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    id: i64,
    cohort: String,
    rank: Option<usize>,
    candidate: Candidate,
    qualified: bool,
    context_incomplete: bool,
    score: f64,
    checks: Vec<Check>,
    components: Vec<Component>,
    alpha: Technical,
    macro_context: Macro,
    risk: Risk,
}

fn cohort(candidate: &Candidate) -> String {
    format!(
        "{} to {} · {} · {} bps fee / {} bps slippage",
        candidate.run.from,
        candidate.run.to,
        candidate.currency,
        candidate.run.fee_bps,
        candidate.run.slippage_bps
    )
}

fn snapshot_status(
    candidate: &Candidate,
    updated: Option<&str>,
    today: NaiveDate,
) -> (bool, String) {
    let Some(updated) = updated else {
        return (false, "Saved market snapshot missing".into());
    };
    if updated != candidate.snapshot_updated {
        return (false, "Market snapshot refreshed since this run".into());
    }
    let fresh = NaiveDate::parse_from_str(&candidate.snapshot_last_bar, "%Y-%m-%d")
        .ok()
        .is_some_and(|date| (0..=7).contains(&(today - date).num_days()));
    if fresh {
        (
            true,
            format!("Matching snapshot · {}", candidate.snapshot_last_bar),
        )
    } else {
        (
            false,
            format!(
                "Latest cached bar outside the freshness window · {}",
                candidate.snapshot_last_bar
            ),
        )
    }
}

fn tech(asset: Option<&market::Asset>, today: NaiveDate) -> Technical {
    let Some(asset) = asset else {
        return Technical {
            status: "Missing snapshot",
            date: None,
            score: None,
            signals: Vec::new(),
        };
    };
    let latest = asset.bars.last().map(|bar| bar.time.clone());
    let fresh = latest
        .as_deref()
        .and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok())
        .is_some_and(|d| (0..=7).contains(&(today - d).num_days()));
    match quant::latest_alpha(asset) {
        Ok(alpha) => Technical {
            status: if !fresh {
                "Stale or future price date"
            } else if alpha.score.is_none() {
                "Insufficient history"
            } else {
                "Available"
            },
            date: Some(alpha.time),
            score: alpha.score,
            signals: alpha.signals,
        },
        Err(_) => Technical {
            status: "Alpha unavailable",
            date: latest,
            score: None,
            signals: Vec::new(),
        },
    }
}

fn macro_points(context: &Macro) -> (f64, String) {
    if let Some(regime) = context
        .regime
        .as_ref()
        .filter(|_| context.status == "Available")
    {
        let growth = match regime.drivers[0].direction {
            "Expanding" => 2.5,
            "Contracting" => -2.5,
            _ => 0.0,
        };
        let inflation = match regime.drivers[1].direction {
            "Easing" => 2.5,
            "Rising" => -2.5,
            _ => 0.0,
        };
        (5.0+growth+inflation,format!("5 baseline {growth:+.1} growth {inflation:+.1} inflation. Policy rate is shown for context."))
    } else {
        (
            5.0,
            "Neutral midpoint. No usable regional regime mapped to this run.".into(),
        )
    }
}

fn evaluate(
    id: i64,
    candidate: Candidate,
    updated: Option<&str>,
    alpha: Technical,
    limits: &Limits,
    today: NaiveDate,
    regime: Option<macro_data::Regime>,
    portfolio: &portfolio::DecisionRisk,
) -> Decision {
    let run = &candidate.run;
    let (fresh, observed) = snapshot_status(&candidate, updated, today);
    let checks = vec![
        Check {
            name: "Source snapshot",
            passed: fresh,
            observed,
            requirement:
                "Matches the archived version and latest cached bar is no more than seven days old."
                    .into(),
        },
        Check {
            name: "Closed trades",
            passed: run.closed_trades >= limits.min_closed_trades,
            observed: run.closed_trades.to_string(),
            requirement: format!("At least {} closed trades.", limits.min_closed_trades),
        },
        Check {
            name: "Net return",
            passed: run.return_pct >= limits.min_return_pct,
            observed: format!("{:+.2}%", run.return_pct),
            requirement: format!(
                "At least {:.2}% after modeled fees and slippage.",
                limits.min_return_pct
            ),
        },
        Check {
            name: "Backtest drawdown",
            passed: run.max_drawdown_pct <= limits.max_drawdown_pct,
            observed: format!("{:.2}%", run.max_drawdown_pct),
            requirement: format!(
                "At most {:.2}% maximum peak-to-trough decline.",
                limits.max_drawdown_pct
            ),
        },
    ];
    let qualified = checks.iter().all(|c| c.passed);
    let region = match candidate.market.as_str() {
        "IDX" => Some("Indonesia"),
        "US" => Some("United States"),
        _ => None,
    };
    let macro_context = Macro {
        region,
        status: if region.is_none() {
            "No region mapping"
        } else if regime
            .as_ref()
            .is_some_and(|r| r.drivers.iter().take(2).all(|d| d.status == "Available"))
        {
            "Available"
        } else {
            "Incomplete growth or inflation"
        },
        regime,
    };
    let found_weight = portfolio
        .weights
        .get(&(candidate.market.clone(), candidate.symbol.clone()))
        .copied();
    let risk = Risk {
        status: portfolio.status,
        portfolio: portfolio.name.clone(),
        base: portfolio.base.clone(),
        exposure_pct: if portfolio.status == "Available" {
            Some(found_weight.unwrap_or(0.0))
        } else {
            found_weight
        },
        drawdown_pct: portfolio.drawdown,
        drawdown_end: portfolio.drawdown_end,
    };
    let alpha_points = if alpha.status == "Available" {
        7.5 * (1.0 + f64::from(alpha.score.unwrap()) / 100.0)
    } else {
        7.5
    };
    let (macro_score, macro_detail) = macro_points(&macro_context);
    let (risk_points, risk_detail) = if risk.status == "Available" {
        let weight = risk.exposure_pct.unwrap();
        let drawdown = risk.drawdown_pct.unwrap();
        let points = 10.0 * (1.0 - (weight / 35.0).max(drawdown / 30.0).clamp(0.0, 1.0));
        (points,"Uses the heavier penalty from this instrument’s weight versus 35% and portfolio drawdown versus 30%.".into())
    } else {
        (5.0,"Neutral midpoint. A complete, fresh portfolio valuation and drawdown history are required.".into())
    };
    let components = vec![
        Component {
            name: "Net return",
            points: 30.0 * (run.return_pct / 20.0).clamp(0.0, 1.0),
            maximum: 30,
            detail: "Scales from 0 points at 0% return to 30 points at +20%.".into(),
        },
        Component {
            name: "Backtest drawdown",
            points: 25.0 * (1.0 - (run.max_drawdown_pct / 25.0).clamp(0.0, 1.0)),
            maximum: 25,
            detail: "Scales from 25 points at 0% drawdown to 0 points at 25%.".into(),
        },
        Component {
            name: "Closed trades",
            points: 10.0 * (run.closed_trades as f64 / 30.0).min(1.0),
            maximum: 10,
            detail: "Scales to 10 points at 30 closed trades.".into(),
        },
        Component {
            name: "Technical alpha",
            points: alpha_points,
            maximum: 15,
            detail: if alpha.status == "Available" {
                "Maps the current technical score of −100 to +100 onto 0 to 15 points for long-only strategies.".into()
            } else {
                "Neutral midpoint. Fresh technical evidence is unavailable.".into()
            },
        },
        Component {
            name: "Macro regime",
            points: macro_score,
            maximum: 10,
            detail: macro_detail,
        },
        Component {
            name: "Portfolio risk",
            points: risk_points,
            maximum: 10,
            detail: risk_detail,
        },
    ];
    let score = components.iter().map(|c| c.points).sum();
    let context_incomplete = alpha.status != "Available"
        || (region.is_some() && macro_context.status != "Available")
        || risk.status != "Available";
    Decision {
        id,
        cohort: cohort(&candidate),
        rank: None,
        candidate,
        qualified,
        context_incomplete,
        score,
        checks,
        components,
        alpha,
        macro_context,
        risk,
    }
}

fn rank(decisions: &mut [Decision]) {
    decisions.sort_by(|a, b| {
        a.cohort
            .cmp(&b.cohort)
            .then_with(|| b.qualified.cmp(&a.qualified))
            .then_with(|| b.score.total_cmp(&a.score))
            .then_with(|| {
                b.candidate
                    .run
                    .return_pct
                    .total_cmp(&a.candidate.run.return_pct)
            })
            .then_with(|| {
                a.candidate
                    .run
                    .max_drawdown_pct
                    .total_cmp(&b.candidate.run.max_drawdown_pct)
            })
            .then_with(|| {
                b.candidate
                    .run
                    .closed_trades
                    .cmp(&a.candidate.run.closed_trades)
            })
            .then_with(|| a.id.cmp(&b.id))
    });
    let mut counts = BTreeMap::<String, usize>::new();
    for decision in decisions {
        if decision.qualified {
            let count = counts.entry(decision.cohort.clone()).or_default();
            *count += 1;
            decision.rank = Some(*count);
        }
    }
}

#[tauri::command]
pub async fn decision_board(app: tauri::AppHandle, limits: Limits) -> Result<Vec<Decision>> {
    limits.validate()?;
    tauri::async_runtime::spawn_blocking(move || {
        let conn = market::db(&app)?;
        init(&conn)?;
        let runs = list(&conn)?;
        if runs.is_empty() {
            return Ok(Vec::new());
        }
        let today = Utc::now().date_naive();
        let risk = portfolio::decision_risk(&conn, today)?;
        let ids: BTreeSet<_> = runs.iter().map(|(_, c)| c.snapshot_id.clone()).collect();
        let evidence = ids
            .into_iter()
            .map(|id| {
                market::lookup(&conn, &id).map(|asset| {
                    let technical = tech(asset.as_ref(), today);
                    let updated = asset.map(|a| a.updated);
                    (id, (updated, technical))
                })
            })
            .collect::<Result<BTreeMap<_, _>>>()?;
        let mut regimes = BTreeMap::new();
        for (market, country) in [("IDX", "ID"), ("US", "US")] {
            if runs.iter().any(|(_, candidate)| candidate.market == market) {
                regimes.insert(market, macro_data::decision_regime(&conn, country)?);
            }
        }
        let mut decisions = runs
            .into_iter()
            .map(|(id, candidate)| {
                let (updated, alpha) = &evidence[&candidate.snapshot_id];
                let macro_context = regimes.get(candidate.market.as_str()).cloned();
                evaluate(
                    id,
                    candidate,
                    updated.as_deref(),
                    alpha.clone(),
                    &limits,
                    today,
                    macro_context,
                    &risk,
                )
            })
            .collect::<Vec<_>>();
        rank(&mut decisions);
        Ok(decisions)
    })
    .await
    .map_err(|_| "Decision evaluation was interrupted.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn candidate(return_pct: f64, trades: usize) -> Candidate {
        Candidate {
            snapshot_id: "CSV:US:TEST:USD".into(),
            snapshot_updated: "version".into(),
            snapshot_last_bar: "2025-03-20".into(),
            symbol: "TEST".into(),
            market: "US".into(),
            currency: "USD".into(),
            source: "CSV".into(),
            saved_at: "now".into(),
            run: Backtest {
                strategy: json!({"name":"Example","entry":{},"exit":{}}),
                from: "2025-01-01".into(),
                to: "2025-03-20".into(),
                capital: 10_000.0,
                fee_bps: 5.0,
                slippage_bps: 2.0,
                sessions: 60,
                closed_trades: trades,
                return_pct,
                max_drawdown_pct: 10.0,
                win_rate_pct: None,
                profit_factor: None,
                open_trades: 0,
                pending_order: None,
            },
        }
    }
    fn risk() -> portfolio::DecisionRisk {
        portfolio::DecisionRisk {
            status: "Available",
            name: "Test".into(),
            base: "USD".into(),
            drawdown: Some(12.0),
            drawdown_end: None,
            weights: BTreeMap::from([(("US".into(), "TEST".into()), 17.5)]),
        }
    }
    fn make(id: i64, candidate: Candidate, updated: Option<&str>) -> Decision {
        evaluate(
            id,
            candidate,
            updated,
            Technical {
                status: "Available",
                date: Some("2025-03-20".into()),
                score: Some(40),
                signals: Vec::new(),
            },
            &Limits {
                min_closed_trades: 10,
                min_return_pct: 0.0,
                max_drawdown_pct: 25.0,
            },
            NaiveDate::from_ymd_opt(2025, 3, 21).unwrap(),
            None,
            &risk(),
        )
    }
    #[test]
    fn context_and_gates_remain_separate() {
        let c = make(1, candidate(10.0, 15), Some("version"));
        assert!(c.qualified);
        assert!(c.context_incomplete);
        assert_eq!(
            c.components.iter().map(|v| v.maximum as u16).sum::<u16>(),
            100
        );
        assert!((c.score - 55.5).abs() < 1e-10);
        let failed = make(2, candidate(20.0, 20), Some("newer refresh"));
        assert!(!failed.qualified);
        assert!(failed.checks[0].observed.contains("refreshed"));
        assert!(!make(3, candidate(100.0, 3), Some("version")).qualified);
    }
    #[test]
    fn ranks_only_qualified_within_matching_cohorts() {
        let mut other = candidate(20.0, 25);
        other.run.slippage_bps = 50.0;
        let mut rows = vec![
            make(1, candidate(5.0, 12), Some("version")),
            make(2, candidate(10.0, 20), Some("version")),
            make(3, candidate(100.0, 3), Some("version")),
            make(4, other, Some("version")),
        ];
        rank(&mut rows);
        let ranks: BTreeMap<_, _> = rows.into_iter().map(|r| (r.id, r.rank)).collect();
        assert_eq!(ranks[&1], Some(2));
        assert_eq!(ranks[&2], Some(1));
        assert_eq!(ranks[&3], None);
        assert_eq!(ranks[&4], Some(1));
    }
    #[test]
    fn identical_backtest_replaces_archived_record() {
        let db = Connection::open_in_memory().unwrap();
        let asset: market::Asset = serde_json::from_value(json!({
            "id":"CSV:US:TEST:USD","symbol":"TEST","venue":"US","currency":"USD","source":"CSV",
            "name":"Test","updated":"version","precision":2,"bars":[]
        }))
        .unwrap();
        let id = record(&db, &asset, candidate(10.0, 12).run).unwrap();
        let updated = record(&db, &asset, candidate(12.0, 12).run).unwrap();
        assert_eq!(id, updated);
        let runs = list(&db).unwrap();
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].1.run.return_pct, 12.0);
    }
}
