use chrono::{Datelike, Days, Months, NaiveDate, Utc};
use reqwest::blocking::Client;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use std::{collections::BTreeMap, io::Read, time::Duration};

type Result<T> = std::result::Result<T, String>;
const BI_RATE: &str = "https://www.bi.go.id/en/statistik/indikator/BI-Rate.aspx";
const BI_INFLATION: &str = "https://www.bi.go.id/id/statistik/indikator/data-inflasi.aspx";
const BI_CALENDAR: &str = "https://www.bi.go.id/en/publikasi/Kalender/Default.aspx";

struct Definition {
    id: &'static str,
    country: &'static str,
    label: &'static str,
    source: &'static str,
    unit: &'static str,
    frequency: &'static str,
    max_days: i64,
    transform: &'static str,
}

const SERIES: &[Definition] = &[
    Definition {
        id: "bi-cpi",
        country: "ID",
        label: "Consumer inflation",
        source: "BPS via Bank Indonesia",
        unit: "% YoY",
        frequency: "Monthly",
        max_days: 78,
        transform: "",
    },
    Definition {
        id: "NAEXKP01IDQ657S",
        country: "ID",
        label: "Real GDP growth",
        source: "OECD via FRED",
        unit: "% QoQ",
        frequency: "Quarterly, SA",
        max_days: 215,
        transform: "lin",
    },
    Definition {
        id: "bi-rate",
        country: "ID",
        label: "BI-Rate",
        source: "Bank Indonesia",
        unit: "%",
        frequency: "At policy meetings",
        max_days: 60,
        transform: "",
    },
    Definition {
        id: "RBIDBIS",
        country: "ID",
        label: "Rupiah real effective exchange rate",
        source: "BIS via FRED",
        unit: "Index · 2020=100",
        frequency: "Monthly",
        max_days: 78,
        transform: "lin",
    },
    Definition {
        id: "CPIAUCNS",
        country: "US",
        label: "Consumer inflation",
        source: "BLS via FRED",
        unit: "% YoY",
        frequency: "Monthly",
        max_days: 78,
        transform: "pc1",
    },
    Definition {
        id: "GDPC1",
        country: "US",
        label: "Real GDP growth",
        source: "BEA via FRED",
        unit: "% QoQ",
        frequency: "Quarterly, SA",
        max_days: 215,
        transform: "pch",
    },
    Definition {
        id: "FEDFUNDS",
        country: "US",
        label: "Effective federal funds rate",
        source: "Federal Reserve via FRED",
        unit: "%",
        frequency: "Monthly average",
        max_days: 78,
        transform: "lin",
    },
    Definition {
        id: "UNRATE",
        country: "US",
        label: "Unemployment rate",
        source: "BLS via FRED",
        unit: "%",
        frequency: "Monthly, SA",
        max_days: 78,
        transform: "lin",
    },
    Definition {
        id: "PCEPILFE",
        country: "US",
        label: "Core PCE inflation",
        source: "BEA via FRED",
        unit: "% YoY",
        frequency: "Monthly, SA",
        max_days: 95,
        transform: "pc1",
    },
];

const RELEASES: &[(&str, &str)] = &[
    ("10", "Consumer Price Index"),
    ("50", "Employment Situation"),
    ("53", "Gross Domestic Product"),
    ("54", "Personal Income and Outlays"),
];

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Point {
    date: NaiveDate,
    value: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Indicator {
    id: &'static str,
    label: &'static str,
    source: &'static str,
    url: String,
    unit: &'static str,
    frequency: &'static str,
    stale: bool,
    max_age_days: i64,
    fetched_at: Option<String>,
    points: Vec<Point>,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Event {
    title: String,
    category: String,
    start: NaiveDate,
    end: NaiveDate,
    source: String,
    url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReleaseFeed {
    name: String,
    fetched_at: Option<String>,
    events: Vec<Event>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Driver {
    name: &'static str,
    pub(crate) direction: &'static str,
    rule: &'static str,
    pub(crate) status: &'static str,
    current: Option<Point>,
    reference: Option<Point>,
    value: Option<f64>,
    unit: &'static str,
}

#[derive(Clone, Serialize)]
pub(crate) struct Regime {
    pub(crate) label: String,
    pub(crate) drivers: Vec<Driver>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    today: NaiveDate,
    indicators: Vec<Indicator>,
    calendar: Vec<ReleaseFeed>,
    regime: Regime,
    refreshed: usize,
    issues: Vec<String>,
}

fn checked_country(country: &str) -> Result<chrono_tz::Tz> {
    match country {
        "ID" => Ok(chrono_tz::Asia::Jakarta),
        "US" => Ok(chrono_tz::America::New_York),
        _ => Err("Choose Indonesia or the US.".into()),
    }
}

fn db(app: &tauri::AppHandle) -> Result<Connection> {
    let conn = crate::market::db(app)?;
    init(&conn)?;
    Ok(conn)
}

fn init(conn: &Connection) -> Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS macro_cache (id TEXT PRIMARY KEY, fetched_at TEXT NOT NULL, payload TEXT NOT NULL);")
        .map_err(|_|"Cannot initialize macro cache.")?;
    Ok(())
}

pub(crate) fn decision_regime(conn: &Connection, country: &str) -> Result<Regime> {
    init(conn)?;
    let today = Utc::now()
        .with_timezone(&checked_country(country)?)
        .date_naive();
    let series = SERIES
        .iter()
        .filter(|spec| spec.country == country)
        .map(|spec| indicator(conn, spec, today))
        .collect::<Result<Vec<_>>>()?;
    Ok(classify(&series, country))
}

fn load<T: DeserializeOwned>(db: &Connection, id: &str) -> Result<(Option<String>, Vec<T>)> {
    let row: Option<(String, String)> = db
        .query_row(
            "SELECT fetched_at,payload FROM macro_cache WHERE id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|_| "Cannot read macro cache.")?;
    match row {
        Some((at, body)) => Ok((
            Some(at),
            serde_json::from_str(&body).map_err(|_| "Invalid macro cache entry.")?,
        )),
        None => Ok((None, Vec::new())),
    }
}

fn save<T: Serialize>(db: &Connection, id: &str, data: &[T]) -> Result<()> {
    let body = serde_json::to_string(data).map_err(|_| "Cannot encode macro data.")?;
    db.execute(
        "INSERT OR REPLACE INTO macro_cache (id,fetched_at,payload) VALUES (?1,?2,?3)",
        params![id, Utc::now().to_rfc3339(), body],
    )
    .map_err(|_| "Cannot write macro cache.")?;
    Ok(())
}

fn source_url(id: &str) -> String {
    match id {
        "bi-rate" => BI_RATE.into(),
        "bi-cpi" => BI_INFLATION.into(),
        _ => format!("https://fred.stlouisfed.org/series/{id}"),
    }
}

fn indicator(db: &Connection, spec: &Definition, today: NaiveDate) -> Result<Indicator> {
    let (at, points) = load::<Point>(db, spec.id)?;
    let stale = points
        .last()
        .is_some_and(|p| (today - p.date).num_days() > spec.max_days || p.date > today);
    Ok(Indicator {
        id: spec.id,
        label: spec.label,
        source: spec.source,
        url: source_url(spec.id),
        unit: spec.unit,
        frequency: spec.frequency,
        stale,
        max_age_days: spec.max_days,
        fetched_at: at,
        points,
    })
}

fn classify(series: &[Indicator], country: &str) -> Regime {
    let ids = if country == "ID" {
        ["NAEXKP01IDQ657S", "bi-cpi", "bi-rate"]
    } else {
        ["GDPC1", "CPIAUCNS", "FEDFUNDS"]
    };
    let driver = |index: usize, name, rule, unit| {
        let input = series.iter().find(|s| s.id == ids[index]);
        let current = input.and_then(|s| s.points.last()).cloned();
        let reference = current.as_ref().and_then(|current| {
            let points = &input?.points;
            match index {
                1 => {
                    let target = current.date.checked_sub_months(Months::new(1))?;
                    points
                        .iter()
                        .rev()
                        .find(|p| {
                            p.date.year() == target.year() && p.date.month() == target.month()
                        })
                        .cloned()
                }
                2 => {
                    let target = current.date.checked_sub_months(Months::new(3))?;
                    points
                        .iter()
                        .rev()
                        .find(|p| p.date <= target && (target - p.date).num_days() <= 45)
                        .cloned()
                }
                _ => None,
            }
        });
        let value = current.as_ref().and_then(|p| {
            if index == 0 {
                Some(p.value)
            } else {
                reference.as_ref().map(|r| p.value - r.value)
            }
        });
        let status = if input.is_some_and(|s| s.stale) {
            "Stale observation"
        } else if value.is_none() {
            "Insufficient history"
        } else {
            "Available"
        };
        let direction = if status != "Available" {
            "Unavailable"
        } else {
            let val = value.unwrap();
            match index {
                0 if val >= 0.25 => "Expanding",
                0 if val <= -0.25 => "Contracting",
                1 if val >= 0.2 - 1e-9 => "Rising",
                1 if val <= -0.2 + 1e-9 => "Easing",
                2 if val >= 0.25 - 1e-9 => "Higher",
                2 if val <= -0.25 + 1e-9 => "Lower",
                _ => "Stable",
            }
        };
        Driver {
            name,
            direction,
            rule,
            status,
            current,
            reference,
            value,
            unit,
        }
    };
    let growth=driver(0,"Growth","Real GDP growth of +0.25% QoQ or more is expanding. −0.25% or less is contracting. Between them is stable.","% QoQ");
    let inflation=driver(1,"Inflation","Compare the latest year-over-year CPI rate with the preceding month. A move of at least ±0.20 percentage points is rising or easing.","pp");
    let policy=driver(2,"Policy rates","Compare with the last published rate on or before three months earlier, within 45 days of that reference date. A move of at least ±0.25 percentage points is higher or lower.","pp");
    let label = if growth.status != "Available" || inflation.status != "Available" {
        "Incomplete inputs".into()
    } else {
        format!(
            "{} growth · {} inflation",
            match growth.direction {
                "Expanding" => "Expanding",
                "Contracting" => "Contracting",
                _ => "Stable",
            },
            inflation.direction.to_lowercase()
        )
    };
    Regime {
        label,
        drivers: vec![growth, inflation, policy],
    }
}

fn build(
    db: &Connection,
    country: &str,
    today: NaiveDate,
    refreshed: usize,
    issues: Vec<String>,
) -> Result<Snapshot> {
    let indicators: Vec<_> = SERIES
        .iter()
        .filter(|spec| spec.country == country)
        .map(|spec| indicator(db, spec, today))
        .collect::<Result<_>>()?;
    let mut calendar = Vec::new();
    if country == "ID" {
        let (fetched_at, events) = load(db, "bi-calendar")?;
        calendar.push(ReleaseFeed {
            name: "Bank Indonesia".into(),
            fetched_at,
            events,
        });
    } else {
        for &(id, name) in RELEASES {
            let (fetched_at, events) = load(db, &format!("fred-release-{id}"))?;
            calendar.push(ReleaseFeed {
                name: name.into(),
                fetched_at,
                events,
            });
        }
    }
    let regime = classify(&indicators, country);
    Ok(Snapshot {
        today,
        indicators,
        calendar,
        regime,
        refreshed,
        issues,
    })
}

fn fetch(request: reqwest::blocking::RequestBuilder, limit: u64) -> Result<String> {
    let response = request.send().map_err(|e| {
        if e.is_timeout() {
            "Provider timed out."
        } else {
            "Cannot reach provider."
        }
    })?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            400 | 401 => "Provider rejected the request. Check your key and access.".into(),
            403 => "Provider denied access.".into(),
            429 => "Provider rate limit reached.".into(),
            status => format!("Provider returned HTTP {status}."),
        });
    }
    let mut bytes = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read provider response.")?;
    if bytes.len() > limit as usize {
        return Err("Provider response was too large.".into());
    }
    String::from_utf8(bytes).map_err(|_| "Expected a UTF-8 provider response.".into())
}

fn parse_date(s: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()
}

fn parse_fred_series(body: &str, today: NaiveDate) -> Result<Vec<Point>> {
    let json: Value = serde_json::from_str(body).map_err(|_| "Invalid FRED response.")?;
    let records = json["observations"]
        .as_array()
        .ok_or("Missing FRED observations.")?;
    let mut points = BTreeMap::new();
    for record in records {
        let Some(date) = record["date"]
            .as_str()
            .and_then(parse_date)
            .filter(|date| *date <= today)
        else {
            continue;
        };
        if let Some(value) = record["value"]
            .as_str()
            .and_then(|s| s.parse::<f64>().ok())
            .filter(|v| v.is_finite())
        {
            points.insert(date, value);
        }
    }
    if points.is_empty() {
        return Err("No usable FRED observations.".into());
    }
    Ok(points
        .into_iter()
        .map(|(date, value)| Point { date, value })
        .collect())
}

fn fred_series(
    client: &Client,
    spec: &Definition,
    key: &str,
    today: NaiveDate,
) -> Result<Vec<Point>> {
    let request = client
        .get("https://api.stlouisfed.org/fred/series/observations")
        .query(&[
            ("api_key", key),
            ("file_type", "json"),
            ("series_id", spec.id),
            ("units", spec.transform),
            ("sort_order", "desc"),
            ("limit", "120"),
        ]);
    parse_fred_series(&fetch(request, 1_000_000)?, today)
}

fn fred_releases(
    client: &Client,
    id: &str,
    name: &str,
    key: &str,
    today: NaiveDate,
) -> Result<Vec<Event>> {
    let lower = today.checked_sub_days(Days::new(45)).unwrap().to_string();
    let upper = today.checked_add_days(Days::new(180)).unwrap().to_string();
    let request = client
        .get("https://api.stlouisfed.org/fred/release/dates")
        .query(&[
            ("api_key", key),
            ("file_type", "json"),
            ("release_id", id),
            ("include_release_dates_with_no_data", "true"),
            ("realtime_start", lower.as_str()),
            ("realtime_end", upper.as_str()),
            ("sort_order", "asc"),
            ("limit", "100"),
        ]);
    parse_fred_releases(&fetch(request, 1_000_000)?, id, name)
}

fn parse_fred_releases(body: &str, id: &str, name: &str) -> Result<Vec<Event>> {
    let json: Value = serde_json::from_str(body).map_err(|_| "Invalid FRED calendar response.")?;
    let records = json["release_dates"]
        .as_array()
        .ok_or("Missing FRED calendar dates.")?;
    let mut days: Vec<_> = records
        .iter()
        .filter_map(|r| r["date"].as_str().and_then(parse_date))
        .collect();
    days.sort_unstable();
    days.dedup();
    Ok(days
        .into_iter()
        .map(|date| Event {
            title: name.into(),
            category: "Data release".into(),
            start: date,
            end: date,
            source: "FRED".into(),
            url: format!("https://fred.stlouisfed.org/release?rid={id}"),
        })
        .collect())
}

fn bi_month(text: &str) -> Option<NaiveDate> {
    let (month, year) = text.split_once(' ')?;
    let month = [
        "Januari",
        "Februari",
        "Maret",
        "April",
        "Mei",
        "Juni",
        "Juli",
        "Agustus",
        "September",
        "Oktober",
        "November",
        "Desember",
    ]
    .iter()
    .position(|m| *m == month)?
        + 1;
    NaiveDate::from_ymd_opt(year.trim().parse().ok()?, month as u32, 1)
}

fn parse_bi_series(body: &str, rate: bool, today: NaiveDate) -> Result<Vec<Point>> {
    use scraper::{Html, Selector};
    let html = Html::parse_document(body);
    let rows = Selector::parse("tr.table-body-om").unwrap();
    let cells = Selector::parse("td").unwrap();
    let mut points = BTreeMap::new();
    for row in html.select(&rows) {
        let columns: Vec<_> = row
            .select(&cells)
            .map(|cell| cell.text().collect::<String>().trim().to_string())
            .collect();
        let offset = usize::from(rate);
        let Some(d) = columns.get(offset) else {
            continue;
        };
        let day = if rate {
            NaiveDate::parse_from_str(d, "%d %B %Y").ok()
        } else {
            bi_month(d)
        };
        let Some(date) = day.filter(|d| *d <= today) else {
            continue;
        };
        if let Some(value) = columns
            .get(offset + 1)
            .and_then(|s| {
                s.trim_end_matches('%')
                    .trim()
                    .replace(',', ".")
                    .parse::<f64>()
                    .ok()
            })
            .filter(|x| x.is_finite())
        {
            points.insert(date, value);
        }
    }
    if points.len() < 2 {
        return Err("Bank Indonesia returned no usable indicator table.".into());
    }
    Ok(points
        .into_iter()
        .map(|(date, value)| Point { date, value })
        .collect())
}

fn parse_bi_calendar(body: &str, today: NaiveDate) -> Result<Vec<Event>> {
    let script = body
        .split_once("let rawEvents = JSON.parse('")
        .ok_or("Bank Indonesia calendar format changed.")?
        .1;
    let raw = script
        .split_once("');")
        .ok_or("Incomplete Bank Indonesia calendar.")?
        .0;
    let items: Vec<Value> =
        serde_json::from_str(raw).map_err(|_| "Cannot decode Bank Indonesia calendar.")?;
    let lower = today.checked_sub_days(Days::new(45)).unwrap();
    let upper = today.checked_add_days(Days::new(180)).unwrap();
    let mut events = BTreeMap::new();
    let mut recognized = 0;
    for item in items {
        if item["allDay"] != true {
            continue;
        }
        let group = match item["category"].as_str().unwrap_or("") {
            "Board of Governor's Meeting" | "Rapat Dewan Gubernur (RDG)" => "Policy meeting",
            "Advanced Release Calendar (ARC)" => "Data release",
            _ => continue,
        };
        let Some(start) = item["start"].as_str().and_then(parse_date) else {
            continue;
        };
        let end = item["end"]
            .as_str()
            .and_then(parse_date)
            .and_then(|d| d.pred_opt())
            .unwrap_or(start)
            .max(start);
        let Some(title) = item["title"]
            .as_str()
            .map(str::trim)
            .filter(|t| !t.is_empty())
        else {
            continue;
        };
        recognized += 1;
        if end < lower || start > upper {
            continue;
        }
        events.insert(
            (start, title.to_owned()),
            Event {
                title: title.into(),
                category: group.into(),
                start,
                end,
                source: "Bank Indonesia".into(),
                url: BI_CALENDAR.into(),
            },
        );
    }
    if recognized == 0 {
        return Err("No recognized Bank Indonesia releases or policy meetings.".into());
    }
    Ok(events.into_values().collect())
}

#[tauri::command]
pub async fn macro_snapshot(
    app: tauri::AppHandle,
    country: String,
    refresh: bool,
) -> Result<Snapshot> {
    tauri::async_runtime::spawn_blocking(move || {
        let today = Utc::now()
            .with_timezone(&checked_country(&country)?)
            .date_naive();
        let conn = db(&app)?;
        let mut issues = Vec::new();
        let mut refreshed = 0;
        if refresh {
            let client = Client::builder()
                .user_agent(concat!("MangQuant/", env!("CARGO_PKG_VERSION")))
                .timeout(Duration::from_secs(12))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|_| "Cannot initialize HTTPS.")?;
            let key = match crate::market::credential("FRED").and_then(|entry| {
                match entry.get_password() {
                    Ok(key) => Ok(Some(key)),
                    Err(keyring::Error::NoEntry) => Ok(None),
                    Err(_) => Err("Cannot read the FRED key from the OS credential store.".into()),
                }
            }) {
                Ok(key) => key,
                Err(e) => {
                    issues.push(e);
                    None
                }
            };
            if key.is_none() {
                issues.push("Add your FRED key to refresh FRED indicators and US releases.".into())
            }
            let mut record = |name: &str, result: Result<()>| match result {
                Ok(()) => refreshed += 1,
                Err(e) => issues.push(format!("{name} · {e}")),
            };
            for spec in SERIES.iter().filter(|spec| spec.country == country) {
                let result = match spec.id {
                    "bi-cpi" | "bi-rate" => fetch(client.get(source_url(spec.id)), 6_000_000)
                        .and_then(|text| parse_bi_series(&text, spec.id == "bi-rate", today)),
                    _ => match key.as_deref() {
                        Some(key) => fred_series(&client, spec, key, today),
                        None => continue,
                    },
                };
                record(
                    spec.label,
                    result.and_then(|data| save(&conn, spec.id, &data)),
                );
            }
            if country == "ID" {
                record(
                    "Bank Indonesia calendar",
                    fetch(client.get(BI_CALENDAR), 6_000_000)
                        .and_then(|text| parse_bi_calendar(&text, today))
                        .and_then(|data| save(&conn, "bi-calendar", &data)),
                );
            } else if let Some(key) = key.as_deref() {
                for &(id, name) in RELEASES {
                    record(
                        name,
                        fred_releases(&client, id, name, key, today)
                            .and_then(|data| save(&conn, &format!("fred-release-{id}"), &data)),
                    );
                }
            }
        }
        build(&conn, &country, today, refreshed, issues)
    })
    .await
    .map_err(|_| "Macro refresh was interrupted.")?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }
    fn point(date: &str, value: f64) -> Point {
        Point {
            date: day(date),
            value,
        }
    }

    #[test]
    fn fred_missing_points_and_future_releases() {
        let series = r#"{"observations":[{"date":"2025-02-01","value":"2.20"},{"date":"2025-01-01","value":"2.00"},{"date":"2024-12-01","value":"."},{"date":"2025-03-01","value":"10"}]}"#;
        let points = parse_fred_series(series, day("2025-02-15")).unwrap();
        assert_eq!(points.len(), 2);
        assert_eq!(points[0].date, day("2025-01-01"));
        assert!(parse_fred_series(r#"{"error_code":400}"#, day("2025-02-15")).is_err());
        let feed = r#"{"release_dates":[{"date":"2025-03-15"},{"date":"2025-03-15"},{"date":"2025-03-28"}]}"#;
        let events = parse_fred_releases(feed, "10", "CPI").unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events[1].start, day("2025-03-28"));
    }

    #[test]
    fn bi_series_and_calendar_shapes() {
        let html = r#"<table><tr class="table-body-om"><td>Oktober 2025</td><td>2,25 %</td></tr><tr class="table-body-om"><td>September 2025</td><td>2,50 %</td></tr></table>"#;
        let points = parse_bi_series(html, false, day("2025-11-15")).unwrap();
        assert_eq!(points[1].value, 2.25);
        let html = r#"<script>let rawEvents = JSON.parse('[{"allDay":true,"title":"Policy meeting","category":"Board of Governor\u0027s Meeting","start":"2025-12-01","end":"2025-12-03"},{"allDay":false,"title":"Policy meeting","category":"Board of Governor\u0027s Meeting","start":"2025-12-01T00:00:00"}]');</script>"#;
        let events = parse_bi_calendar(html, day("2025-11-15")).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].end, day("2025-12-02"));
    }

    #[test]
    fn regime_requires_fresh_inputs_and_consecutive_inflation_periods() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE macro_cache(id TEXT PRIMARY KEY,fetched_at TEXT,payload TEXT);",
        )
        .unwrap();
        save(&conn, "NAEXKP01IDQ657S", &[point("2025-07-01", 0.8)]).unwrap();
        save(
            &conn,
            "bi-cpi",
            &[point("2025-09-01", 2.5), point("2025-10-01", 2.7)],
        )
        .unwrap();
        save(
            &conn,
            "bi-rate",
            &[point("2025-07-16", 5.25), point("2025-10-17", 5.0)],
        )
        .unwrap();
        let regime = build(&conn, "ID", day("2025-11-15"), 0, vec![])
            .unwrap()
            .regime;
        assert_eq!(regime.label, "Expanding growth · rising inflation");
        assert_eq!(regime.drivers[2].direction, "Lower");
        let stale = build(&conn, "ID", day("2026-02-15"), 0, vec![])
            .unwrap()
            .regime;
        assert_eq!(stale.label, "Incomplete inputs");
        assert_eq!(stale.drivers[0].status, "Stale observation");
        save(
            &conn,
            "bi-cpi",
            &[point("2025-08-01", 2.0), point("2025-10-01", 2.7)],
        )
        .unwrap();
        let gap = build(&conn, "ID", day("2025-11-15"), 0, vec![])
            .unwrap()
            .regime;
        assert_eq!(gap.drivers[1].status, "Insufficient history");
    }
}
