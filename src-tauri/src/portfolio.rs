use crate::market::{self, Asset};
use chrono::{Days, NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

type Result<T> = std::result::Result<T, String>;
const MAX_CARRY_DAYS: i64 = 7;
const MARKETS: &[&str] = &["IDX", "US", "FX", "Commodity", "Crypto"];

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Holding {
    asset_id: String,
    units: f64,
    average_cost: Option<f64>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Portfolio {
    name: String,
    base: String,
    cash: f64,
    holdings: Vec<Holding>,
    fx: BTreeMap<String, String>,
}

impl Default for Portfolio {
    fn default() -> Self {
        Self {
            name: "My portfolio".into(),
            base: "IDR".into(),
            cash: 0.0,
            holdings: Vec::new(),
            fx: BTreeMap::new(),
        }
    }
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Scenario {
    markets: BTreeMap<String, f64>,
    currencies: BTreeMap<String, f64>,
}

#[derive(Clone, Serialize)]
struct Mark {
    date: NaiveDate,
    value: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Position {
    asset_id: String,
    symbol: String,
    market: String,
    source: String,
    currency: String,
    units: f64,
    average_cost: Option<f64>,
    mark: Option<Mark>,
    fx: Option<Mark>,
    fx_source: Option<String>,
    value: Option<f64>,
    weight: Option<f64>,
    local_return_pct: Option<f64>,
    issue: Option<&'static str>,
    stale: bool,
}

#[derive(Serialize)]
struct Exposure {
    label: String,
    value: f64,
    weight: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Concentration {
    top_position: f64,
    top_three: f64,
    hhi: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistoryPoint {
    date: NaiveDate,
    value: f64,
    drawdown_pct: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct History {
    points: Vec<HistoryPoint>,
    max_drawdown_pct: f64,
    current_drawdown_pct: f64,
    gap_limited: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Impact {
    asset_id: String,
    symbol: String,
    value: f64,
    change: f64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Stress {
    value: f64,
    change: f64,
    change_pct: f64,
    impacts: Vec<Impact>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    positions: Vec<Position>,
    total: Option<f64>,
    priced_subtotal: f64,
    markets: Vec<Exposure>,
    currencies: Vec<Exposure>,
    concentration: Option<Concentration>,
    history: Option<History>,
    stress: Option<Stress>,
}

fn valid_currency(s: &str) -> bool {
    s.len() == 3 && s.bytes().all(|b| b.is_ascii_uppercase())
}

fn pair(asset: &Asset) -> Option<(&str, &str)> {
    if asset.spec.venue != "FX" {
        return None;
    }
    let name = asset.spec.symbol.trim_end_matches("=X");
    let (left, right) = name
        .split_once('/')
        .or_else(|| name.split_once('-'))
        .or_else(|| (name.len() == 6 && name.is_ascii()).then(|| name.split_at(3)))?;
    (valid_currency(left) && valid_currency(right) && right == asset.spec.currency && left != right)
        .then_some((left, right))
}

fn fx_direction(asset: &Asset, from: &str, to: &str) -> Option<bool> {
    let (left, right) = pair(asset)?;
    if (left, right) == (from, to) {
        Some(false)
    } else if (left, right) == (to, from) {
        Some(true)
    } else {
        None
    }
}

fn store(app: &tauri::AppHandle) -> Result<Connection> {
    let conn = market::db(app)?;
    init(&conn)?;
    Ok(conn)
}

fn init(conn: &Connection) -> Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS portfolio_config (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL);")
        .map_err(|_|"Cannot initialize portfolio storage.")?;
    Ok(())
}

pub(crate) struct DecisionRisk {
    pub(crate) status: &'static str,
    pub(crate) name: String,
    pub(crate) base: String,
    pub(crate) drawdown: Option<f64>,
    pub(crate) drawdown_end: Option<NaiveDate>,
    pub(crate) weights: BTreeMap<(String, String), f64>,
}

pub(crate) fn decision_risk(conn: &Connection, today: NaiveDate) -> Result<DecisionRisk> {
    init(conn)?;
    let p = load(conn)?;
    let report = analyze(conn, &p, 365, None, today)?;
    let status = if report.positions.is_empty() {
        "No invested holdings"
    } else if report.total.is_none() {
        "Incomplete prices or FX"
    } else if report.positions.iter().any(|x| x.stale) {
        "Stale prices or FX"
    } else if report.history.is_none() {
        "Missing common drawdown history"
    } else if report
        .history
        .as_ref()
        .and_then(|h| h.points.last())
        .is_some_and(|p| (today - p.date).num_days() > 7)
    {
        "Stale drawdown history"
    } else {
        "Available"
    };
    let mut weights = BTreeMap::new();
    for x in report.positions {
        if let Some(weight) = x.weight {
            *weights.entry((x.market, x.symbol)).or_insert(0.0) += weight;
        }
    }
    Ok(DecisionRisk {
        status,
        name: p.name,
        base: p.base,
        drawdown: report.history.as_ref().map(|h| h.max_drawdown_pct),
        drawdown_end: report
            .history
            .as_ref()
            .and_then(|h| h.points.last())
            .map(|p| p.date),
        weights,
    })
}

fn load(conn: &Connection) -> Result<Portfolio> {
    let saved: Option<String> = conn
        .query_row(
            "SELECT payload FROM portfolio_config WHERE id=1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|_| "Cannot read portfolio.")?;
    saved
        .map(|s| serde_json::from_str(&s).map_err(|_| "Invalid saved portfolio.".into()))
        .transpose()
        .map(|p| p.unwrap_or_default())
}

fn valid_input(portfolio: &Portfolio) -> Result<()> {
    if portfolio.name.trim().is_empty()
        || portfolio.name.chars().count() > 80
        || !valid_currency(&portfolio.base)
    {
        return Err("Enter a name and three-letter base currency.".into());
    }
    if !(0.0..=1e15).contains(&portfolio.cash)
        || portfolio.holdings.len() > 100
        || portfolio.fx.len() > 30
    {
        return Err(
            "Use a nonnegative cash balance up to 1 quadrillion and at most 100 positions.".into(),
        );
    }
    let mut ids = BTreeSet::new();
    for holding in &portfolio.holdings {
        if holding.asset_id.is_empty()
            || holding.asset_id.len() > 128
            || !ids.insert(&holding.asset_id)
            || !(1e-12..=1e15).contains(&holding.units)
            || holding
                .average_cost
                .is_some_and(|p| !(1e-12..=1e15).contains(&p))
        {
            return Err("Each instrument needs one position with valid positive units and optional positive average cost.".into());
        }
    }
    if portfolio.fx.iter().any(|(currency, id)| {
        !valid_currency(currency) || currency == &portfolio.base || id.len() > 128 || id.is_empty()
    }) {
        return Err("Invalid FX conversion mapping.".into());
    }
    Ok(())
}

fn store_config(conn: &Connection, portfolio: &Portfolio) -> Result<()> {
    let json = serde_json::to_string(portfolio).map_err(|_| "Cannot encode portfolio.")?;
    conn.execute(
        "INSERT OR REPLACE INTO portfolio_config (id,payload) VALUES (1,?1)",
        params![json],
    )
    .map_err(|_| "Cannot save portfolio.")?;
    Ok(())
}

#[tauri::command]
pub fn portfolio_load(app: tauri::AppHandle) -> Result<Portfolio> {
    load(&store(&app)?)
}

#[tauri::command]
pub fn portfolio_save(app: tauri::AppHandle, mut portfolio: Portfolio) -> Result<Portfolio> {
    portfolio.name = portfolio.name.trim().into();
    valid_input(&portfolio)?;
    let conn = store(&app)?;
    let previous = load(&conn)?;
    let mut instruments = BTreeSet::new();
    for holding in &portfolio.holdings {
        let Some(asset) = market::lookup(&conn, &holding.asset_id)? else {
            if previous
                .holdings
                .iter()
                .any(|p| p.asset_id == holding.asset_id)
            {
                continue;
            }
            return Err("Choose a saved market snapshot for each holding.".into());
        };
        if !instruments.insert((asset.spec.venue, asset.spec.symbol)) {
            return Err("Use one provider snapshot per instrument. Combine duplicate units in a single position.".into());
        }
    }
    for (from, id) in &portfolio.fx {
        if let Some(asset) = market::lookup(&conn, id)? {
            if fx_direction(&asset, from, &portfolio.base).is_none() {
                return Err(format!(
                    "Choose an FX pair that converts {from} to {}.",
                    portfolio.base
                ));
            }
        } else if previous.base != portfolio.base || previous.fx.get(from) != Some(id) {
            return Err("Choose a saved FX snapshot for conversion.".into());
        }
    }
    store_config(&conn, &portfolio)?;
    Ok(portfolio)
}

fn series(asset: &Asset) -> Vec<Mark> {
    asset
        .bars
        .iter()
        .filter_map(|b| {
            let date = NaiveDate::parse_from_str(&b.time, "%Y-%m-%d").ok()?;
            (b.close.is_finite() && b.close > 0.0).then_some(Mark {
                date,
                value: b.close,
            })
        })
        .collect()
}

struct Conversion {
    inverted: bool,
    series: Vec<Mark>,
}

fn fx_rate(mark: &Mark, inverted: bool) -> Option<Mark> {
    let value = if inverted {
        1.0 / mark.value
    } else {
        mark.value
    };
    (value.is_finite() && value > 0.0).then_some(Mark {
        date: mark.date,
        value,
    })
}

struct Valued {
    position: Position,
    series: Vec<Mark>,
    conversion: Option<Conversion>,
}

fn value_position(
    conn: &Connection,
    p: &Portfolio,
    h: &Holding,
    today: NaiveDate,
) -> Result<Valued> {
    let data = market::lookup(conn, &h.asset_id)?;
    let mut pos = Position {
        asset_id: h.asset_id.clone(),
        symbol: h.asset_id.split(':').nth(2).unwrap_or(&h.asset_id).into(),
        market: String::new(),
        source: String::new(),
        currency: String::new(),
        units: h.units,
        average_cost: h.average_cost,
        mark: None,
        fx: None,
        fx_source: None,
        value: None,
        weight: None,
        local_return_pct: None,
        issue: None,
        stale: false,
    };
    let Some(asset) = data else {
        pos.issue = Some("Market snapshot missing");
        return Ok(Valued {
            position: pos,
            series: Vec::new(),
            conversion: None,
        });
    };
    pos.symbol = asset.spec.symbol.clone();
    pos.market = asset.spec.venue.clone();
    pos.source = asset.spec.source.clone();
    pos.currency = asset.spec.currency.clone();
    let prices = series(&asset);
    pos.mark = prices.iter().rev().find(|m| m.date <= today).cloned();
    if let (Some(mark), Some(cost)) = (&pos.mark, h.average_cost) {
        let value = 100.0 * (mark.value / cost - 1.0);
        pos.local_return_pct = value.is_finite().then_some(value);
    }
    let mut conversion = None;
    if pos.currency != p.base {
        if let Some(id) = p.fx.get(&pos.currency) {
            if let Some(fx) = market::lookup(conn, id)? {
                if let Some(inverted) = fx_direction(&fx, &pos.currency, &p.base) {
                    let label = format!(
                        "{} · {}{}",
                        fx.spec.symbol,
                        fx.spec.source,
                        if inverted { " · inverted" } else { "" }
                    );
                    let series = series(&fx);
                    pos.fx = series
                        .iter()
                        .rev()
                        .find(|m| m.date <= today)
                        .and_then(|m| fx_rate(m, inverted));
                    pos.fx_source = Some(label.clone());
                    conversion = Some(Conversion { inverted, series });
                }
            }
        }
        if pos.fx.is_none() {
            pos.issue = Some("Matching FX snapshot required");
        }
    }
    if pos.mark.is_none() {
        pos.issue = Some("Price unavailable");
    }
    if pos.issue.is_none() {
        let value =
            h.units * pos.mark.as_ref().unwrap().value * pos.fx.as_ref().map_or(1.0, |fx| fx.value);
        if !value.is_finite() || value <= 0.0 {
            pos.issue = Some("Valuation outside numeric limits");
        } else {
            pos.value = Some(value);
        }
    }
    pos.stale = [pos.mark.as_ref(), pos.fx.as_ref()]
        .into_iter()
        .flatten()
        .any(|m| (today - m.date).num_days() > MAX_CARRY_DAYS);
    Ok(Valued {
        position: pos,
        series: prices,
        conversion,
    })
}

fn as_of(points: &[Mark], date: NaiveDate) -> Option<&Mark> {
    let i = points.partition_point(|m| m.date <= date);
    points
        .get(i.checked_sub(1)?)
        .filter(|m| (date - m.date).num_days() <= MAX_CARRY_DAYS)
}

fn current_mix(holdings: &[Valued], cash: f64, today: NaiveDate, days: u64) -> Option<History> {
    if holdings.is_empty() {
        return None;
    }
    let inputs = holdings.iter().flat_map(|h| {
        std::iter::once(h.series.as_slice())
            .chain(h.conversion.as_ref().map(|fx| fx.series.as_slice()))
    });
    let (mut from, mut to) = (NaiveDate::MIN, today);
    let mut dates = BTreeSet::new();
    for points in inputs {
        from = from.max(points.first()?.date);
        to = to.min(points.iter().rev().find(|m| m.date <= today)?.date);
        dates.extend(points.iter().map(|m| m.date));
    }
    from = from.max(to.checked_sub_days(Days::new(days))?);
    if from > to {
        return None;
    }
    let mut points = Vec::new();
    let mut peak = 0.0_f64;
    let mut max_drawdown_pct = 0.0_f64;
    let mut gap_limited = false;
    let mut prior = None::<NaiveDate>;
    for day in dates.range(from..=to).copied() {
        let market_value = holdings
            .iter()
            .map(|h| {
                let price = as_of(&h.series, day)?.value;
                let rate = match &h.conversion {
                    Some(fx) => fx_rate(as_of(&fx.series, day)?, fx.inverted)?.value,
                    None => 1.0,
                };
                Some(price * rate * h.position.units)
            })
            .sum::<Option<f64>>();
        let value = market_value
            .map(|x| cash + x)
            .filter(|x| x.is_finite() && *x > 0.0);
        if value.is_none() || prior.is_some_and(|prev| (day - prev).num_days() > MAX_CARRY_DAYS) {
            points.clear();
            peak = 0.0;
            max_drawdown_pct = 0.0;
            gap_limited = true;
        }
        if let Some(value) = value {
            peak = peak.max(value);
            let drawdown_pct = 100.0 * (1.0 - value / peak);
            max_drawdown_pct = max_drawdown_pct.max(drawdown_pct);
            points.push(HistoryPoint {
                date: day,
                value,
                drawdown_pct,
            });
        }
        prior = Some(day);
    }
    if points.len() < 2 {
        return None;
    }
    let current_drawdown_pct = points.last()?.drawdown_pct;
    Some(History {
        points,
        max_drawdown_pct,
        current_drawdown_pct,
        gap_limited,
    })
}

fn exposures(groups: BTreeMap<String, f64>, total: f64) -> Vec<Exposure> {
    let mut rows: Vec<_> = groups
        .into_iter()
        .map(|(label, value)| Exposure {
            label,
            value,
            weight: value / total * 100.0,
        })
        .collect();
    rows.sort_by(|a, b| {
        b.weight
            .total_cmp(&a.weight)
            .then_with(|| a.label.cmp(&b.label))
    });
    rows
}

fn analyze(
    conn: &Connection,
    p: &Portfolio,
    days: u64,
    scenario: Option<Scenario>,
    today: NaiveDate,
) -> Result<Report> {
    valid_input(p)?;
    if !matches!(days, 90 | 365 | 1095) {
        return Err("Choose a 3-month, 1-year or 3-year history.".into());
    }
    if let Some(s) = &scenario {
        let bad = |value: &f64| !(-100.0..=300.0).contains(value);
        if s.markets
            .iter()
            .any(|(k, v)| !MARKETS.contains(&k.as_str()) || bad(v))
            || s.currencies.len() > 30
            || s.currencies
                .iter()
                .any(|(k, v)| !valid_currency(k) || k == &p.base || bad(v))
        {
            return Err("Stress shocks must be between −100% and +300%. Apply currency shocks only to foreign currencies.".into());
        }
    }
    let mut held = p
        .holdings
        .iter()
        .map(|h| value_position(conn, p, h, today))
        .collect::<Result<Vec<_>>>()?;
    let priced_subtotal = p.cash + held.iter().filter_map(|h| h.position.value).sum::<f64>();
    if !priced_subtotal.is_finite() {
        return Err("Portfolio valuation exceeded numeric limits.".into());
    }
    let total = held
        .iter()
        .all(|h| h.position.value.is_some())
        .then_some(priced_subtotal);
    let history = total.and_then(|_| current_mix(&held, p.cash, today, days));
    let mut market_groups = BTreeMap::new();
    let mut currency_groups = BTreeMap::new();
    let mut stress = None;
    let mut concentration = None;
    if let Some(total) = total.filter(|t| *t > 0.0) {
        if p.cash > 0.0 {
            market_groups.insert("Cash".into(), p.cash);
            currency_groups.insert(p.base.clone(), p.cash);
        }
        for h in &mut held {
            let pos = &mut h.position;
            let value = pos.value.unwrap();
            pos.weight = Some(100.0 * (value / total));
            *market_groups.entry(pos.market.clone()).or_default() += value;
            *currency_groups.entry(pos.currency.clone()).or_default() += value;
        }
        let invested = held.iter().map(|h| h.position.value.unwrap()).sum::<f64>();
        if invested > 0.0 {
            let mut weights: Vec<_> = held
                .iter()
                .map(|h| h.position.value.unwrap() / invested)
                .collect();
            weights.sort_by(|a, b| b.total_cmp(a));
            concentration = Some(Concentration {
                top_position: weights[0] * 100.0,
                top_three: weights.iter().take(3).sum::<f64>() * 100.0,
                hhi: weights.iter().map(|w| w * w).sum::<f64>() * 10_000.0,
            });
        }
        if let Some(s) = scenario {
            let impacts: Vec<_> = held
                .iter()
                .map(|h| {
                    let pos = &h.position;
                    let original = pos.value.unwrap();
                    let market = s.markets.get(&pos.market).copied().unwrap_or(0.0);
                    let currency = s.currencies.get(&pos.currency).copied().unwrap_or(0.0);
                    let value = original * (1.0 + market / 100.0) * (1.0 + currency / 100.0);
                    Impact {
                        asset_id: pos.asset_id.clone(),
                        symbol: pos.symbol.clone(),
                        value,
                        change: value - original,
                    }
                })
                .collect();
            let value = p.cash + impacts.iter().map(|p| p.value).sum::<f64>();
            if !value.is_finite() {
                return Err("Stressed portfolio exceeded numeric limits.".into());
            }
            stress = Some(Stress {
                value,
                change: value - total,
                change_pct: 100.0 * (value / total - 1.0),
                impacts,
            });
        }
    }
    Ok(Report {
        positions: held.into_iter().map(|h| h.position).collect(),
        total,
        priced_subtotal,
        markets: exposures(market_groups, total.unwrap_or(1.0)),
        currencies: exposures(currency_groups, total.unwrap_or(1.0)),
        concentration,
        history,
        stress,
    })
}

#[tauri::command]
pub async fn portfolio_report(
    app: tauri::AppHandle,
    days: u64,
    scenario: Option<Scenario>,
) -> Result<Report> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = store(&app)?;
        let p = load(&conn)?;
        analyze(&conn, &p, days, scenario, Utc::now().date_naive())
    })
    .await
    .map_err(|_| "Portfolio calculation was interrupted.")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn day(date: &str) -> NaiveDate {
        NaiveDate::parse_from_str(date, "%Y-%m-%d").unwrap()
    }

    fn cache() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE snapshots(id TEXT PRIMARY KEY,payload TEXT,updated TEXT);
                          CREATE TABLE portfolio_config(id INTEGER PRIMARY KEY,payload TEXT);",
        )
        .unwrap();
        db
    }

    fn add(
        db: &Connection,
        symbol: &str,
        venue: &str,
        currency: &str,
        bars: &[(&str, f64)],
    ) -> String {
        let id = format!("CSV:{venue}:{symbol}:{currency}");
        let prices:Vec<_>=bars.iter().map(|(date,price)|json!({
            "time":date,"open":price,"high":price,"low":price,"close":price,"volume":null,"fill":0
        })).collect();
        let asset = json!({"source":"CSV","id":id,"currency":currency,"venue":venue,"symbol":symbol,
            "updated":"2025-01-07T00:00:00Z","name":symbol,"bars":prices,"precision":2});
        db.execute(
            "INSERT INTO snapshots VALUES (?1,?2,?3)",
            params![id, asset.to_string(), "now"],
        )
        .unwrap();
        id
    }

    fn holding(asset_id: String, units: f64) -> Holding {
        Holding {
            asset_id,
            units,
            average_cost: None,
        }
    }

    #[test]
    fn fx_exposures_and_joint_stress() {
        let db = cache();
        let local = add(
            &db,
            "BBCA",
            "IDX",
            "IDR",
            &[("2025-01-01", 10000.0), ("2025-01-02", 10000.0)],
        );
        let foreign = add(
            &db,
            "AAPL",
            "US",
            "USD",
            &[("2025-01-01", 1.0), ("2025-01-02", 2.0)],
        );
        let fx = add(
            &db,
            "IDR/USD",
            "FX",
            "USD",
            &[("2025-01-01", 0.0001), ("2025-01-02", 0.0001)],
        );
        let p = Portfolio {
            cash: 10000.0,
            holdings: vec![holding(local, 1.0), holding(foreign, 1.0)],
            fx: BTreeMap::from([("USD".into(), fx)]),
            ..Default::default()
        };
        store_config(&db, &p).unwrap();
        let p = load(&db).unwrap();
        let scenario = Scenario {
            markets: BTreeMap::from([("US".into(), -25.0)]),
            currencies: BTreeMap::from([("USD".into(), -20.0)]),
        };
        let report = analyze(&db, &p, 90, Some(scenario), day("2025-01-02")).unwrap();
        assert_eq!(report.total, Some(40000.0));
        assert_eq!(report.positions[1].weight, Some(50.0));
        assert_eq!(report.currencies[0].weight, 50.0);
        assert!((report.concentration.unwrap().top_position - 200.0 / 3.0).abs() < 1e-10);
        let stress = report.stress.unwrap();
        assert_eq!(stress.value, 32000.0);
        assert!((stress.change_pct + 20.0).abs() < 1e-10);
    }

    #[test]
    fn missing_fx_suppresses_aggregate_and_future_bar_is_excluded() {
        let db = cache();
        let asset = add(
            &db,
            "AAPL",
            "US",
            "USD",
            &[("2025-01-01", 1.0), ("2025-01-03", 1000.0)],
        );
        let p = Portfolio {
            cash: 10.0,
            holdings: vec![holding(asset, 2.0)],
            ..Default::default()
        };
        let r = analyze(&db, &p, 90, Some(Scenario::default()), day("2025-01-02")).unwrap();
        assert_eq!(r.priced_subtotal, 10.0);
        assert!(r.total.is_none() && r.history.is_none() && r.stress.is_none());
        assert!(r.markets.is_empty());
        assert_eq!(r.positions[0].mark.as_ref().unwrap().value, 1.0);
    }

    #[test]
    fn drawdown_aligns_series_and_never_uses_future_fx() {
        let db = cache();
        let foreign = add(
            &db,
            "AAPL",
            "US",
            "USD",
            &[
                ("2025-01-01", 2.0),
                ("2025-01-02", 1.0),
                ("2025-01-03", 2.0),
            ],
        );
        let fx = add(
            &db,
            "USD/IDR",
            "FX",
            "IDR",
            &[("2025-01-01", 10000.0), ("2025-01-03", 20000.0)],
        );
        let p = Portfolio {
            cash: 10000.0,
            holdings: vec![holding(foreign, 1.0)],
            fx: BTreeMap::from([("USD".into(), fx)]),
            ..Default::default()
        };
        let h = analyze(&db, &p, 90, None, day("2025-01-03"))
            .unwrap()
            .history
            .unwrap();
        assert_eq!(h.points.len(), 3);
        assert_eq!(h.points[1].value, 20000.0);
        assert!((h.max_drawdown_pct - 100.0 / 3.0).abs() < 1e-10);
        assert_eq!(h.current_drawdown_pct, 0.0);
    }
}
