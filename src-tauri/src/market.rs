use chrono::{NaiveDate, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::Manager;
pub(crate) mod extensions;
mod feeds;
type R<T> = Result<T, String>;
#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct Spec {
    pub(crate) source: String,
    pub(crate) venue: String,
    pub(crate) symbol: String,
    pub(crate) currency: String,
}
#[derive(Serialize, Deserialize, Debug)]
pub(crate) struct Bar {
    pub(crate) time: String,
    pub(crate) open: f64,
    pub(crate) high: f64,
    pub(crate) low: f64,
    pub(crate) close: f64,
    pub(crate) volume: Option<f64>,
    #[serde(default)]
    fill: i8,
}
#[derive(Serialize, Deserialize, Debug)]
pub struct Asset {
    #[serde(flatten)]
    pub(crate) spec: Spec,
    pub(crate) id: String,
    name: String,
    pub(crate) updated: String,
    pub(crate) bars: Vec<Bar>,
    precision: u8,
}
impl Spec {
    fn check(&self) -> R<()> {
        if !matches!(
            self.venue.as_str(),
            "IDX" | "FX" | "Commodity" | "Crypto" | "US"
        ) || !(matches!(
            self.source.as_str(),
            "Yahoo" | "Twelve Data" | "Alpha Vantage" | "CSV"
        ) || extensions::is_source(&self.source))
            || self.symbol.is_empty()
            || self.symbol.len() > 28
            || !self
                .symbol
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"./-=^".contains(&b))
            || self.currency.len() != 3
            || !self.currency.bytes().all(|b| b.is_ascii_uppercase())
        {
            return Err("Check the ticker, market and three-letter currency.".into());
        }
        Ok(())
    }
    fn id(&self) -> String {
        format!(
            "{}:{}:{}:{}",
            self.source, self.venue, self.symbol, self.currency
        )
    }
}
impl Bar {
    fn check(&self) -> R<()> {
        if self.time.len() != 10 || NaiveDate::parse_from_str(&self.time, "%Y-%m-%d").is_err() {
            return Err("Expected a valid YYYY-MM-DD date.".into());
        }
        if [self.open, self.high, self.low, self.close]
            .iter()
            .any(|n| !n.is_finite() || *n <= 0.)
            || self.low > self.open.min(self.close)
            || self.high < self.open.max(self.close)
            || self.volume.is_some_and(|v| !v.is_finite() || v < 0.)
        {
            return Err("Invalid price range or volume.".into());
        }
        Ok(())
    }
}
fn prepare(spec: Spec, name: String, mut bars: Vec<Bar>) -> R<Asset> {
    spec.check()?;
    if !(2..=25000).contains(&bars.len()) {
        return Err("Need 2–25,000 daily rows.".into());
    }
    for b in &bars {
        b.check().map_err(|e| format!("{}: {e}", b.time))?;
    }
    bars.sort_by(|a, b| a.time.cmp(&b.time));
    if let Some(w) = bars.windows(2).find(|w| w[0].time == w[1].time) {
        return Err(format!("Duplicate session {}", w[0].time));
    }
    let raw: Vec<_> = bars
        .iter()
        .map(|b| [b.open, b.high, b.low, b.close, 0.])
        .collect();
    for (b, fill) in bars.iter_mut().zip(crate::research::replay(&raw)) {
        b.fill = fill;
    }
    let precision = if spec.venue == "FX" {
        5
    } else if bars.last().unwrap().close < 1. {
        8
    } else if spec.venue == "IDX" && bars.iter().all(|b| b.close.fract() == 0.) {
        0
    } else {
        2
    };
    Ok(Asset {
        id: spec.id(),
        spec,
        name,
        bars,
        precision,
        updated: Utc::now().to_rfc3339(),
    })
}
fn parse_csv(data: &str) -> R<Vec<Bar>> {
    if data.len() > 5_000_000 {
        return Err("CSV exceeds 5 MB.".into());
    }
    let mut reader = csv::ReaderBuilder::new()
        .trim(csv::Trim::All)
        .from_reader(data.as_bytes());
    let headers = reader.headers().map_err(|_| "Invalid CSV header")?.clone();
    let col = |s: &str| headers.iter().position(|x| x.eq_ignore_ascii_case(s));
    let mut rows = Vec::new();
    for (i, r) in reader.records().enumerate() {
        let row = r.map_err(|_| format!("Malformed CSV row {}", i + 2))?;
        let get = |s: &str| {
            col(s)
                .and_then(|j| row.get(j))
                .ok_or_else(|| format!("Missing {s} column"))
        };
        let num = |s: &str| {
            get(s)?
                .parse::<f64>()
                .map_err(|_| format!("Invalid {s} on row {}", i + 2))
        };
        let b = Bar {
            time: get("date")?.to_string(),
            open: num("open")?,
            high: num("high")?,
            low: num("low")?,
            close: num("close")?,
            volume: if get("volume").unwrap_or("").is_empty() {
                None
            } else {
                Some(num("volume")?)
            },
            fill: 0,
        };
        b.check().map_err(|e| format!("Row {}: {e}", i + 2))?;
        rows.push(b);
    }
    Ok(rows)
}
pub(crate) fn db(app: &tauri::AppHandle) -> R<Connection> {
    let path = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "Cannot locate app data")?;
    std::fs::create_dir_all(&path).map_err(|_| "Cannot create cache directory")?;
    let conn =
        Connection::open(path.join("markets.sqlite3")).map_err(|_| "Cannot open SQLite cache")?;
    init(&conn)?;
    Ok(conn)
}
fn init(conn: &Connection) -> R<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated TEXT NOT NULL);").map_err(|e|e.to_string())
}
fn persist(conn: &Connection, asset: &Asset) -> R<()> {
    let json = serde_json::to_string(asset).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO snapshots VALUES (?1,?2,?3)",
        params![asset.id, json, asset.updated],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
fn list(conn: &Connection) -> R<Vec<Asset>> {
    let mut stmt = conn
        .prepare("SELECT payload FROM snapshots ORDER BY updated DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    rows.map(|s| serde_json::from_str(&s.map_err(|e| e.to_string())?).map_err(|e| e.to_string()))
        .collect()
}
pub(crate) fn lookup(conn: &Connection, id: &str) -> R<Option<Asset>> {
    use rusqlite::OptionalExtension;
    let payload: Option<String> = conn
        .query_row("SELECT payload FROM snapshots WHERE id=?1", [id], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|_| "Cannot look up cached instrument.")?;
    payload
        .map(|json| serde_json::from_str(&json).map_err(|_| "Invalid instrument snapshot.".into()))
        .transpose()
}
#[tauri::command]
pub fn cached(app: tauri::AppHandle) -> R<Vec<Asset>> {
    list(&db(&app)?)
}
#[tauri::command]
pub fn forget(app: tauri::AppHandle, id: String) -> R<()> {
    db(&app)?
        .execute("DELETE FROM snapshots WHERE id=?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub fn import_csv(app: tauri::AppHandle, spec: Spec, data: String, save: bool) -> R<Asset> {
    if spec.source != "CSV" {
        return Err("Choose CSV".into());
    }
    let a = prepare(spec, "CSV import".into(), parse_csv(&data)?)?;
    if save {
        persist(&db(&app)?, &a)?
    }
    Ok(a)
}
pub(crate) fn credential(source: &str) -> R<keyring::Entry> {
    if !matches!(source, "Twelve Data" | "Alpha Vantage" | "FRED") {
        return Err("Unknown key provider".into());
    }
    #[cfg(test)]
    let service = format!("org.mangquant.test.{}", std::process::id());
    #[cfg(not(test))]
    let service = "org.mangquant.desktop";
    keyring::Entry::new(&service, source).map_err(|_| "Credential store unavailable".into())
}
#[tauri::command]
pub fn manage_key(source: String, action: String, key: Option<String>) -> R<bool> {
    credential_action(&credential(&source)?, &action, key)
}
fn credential_action(entry: &keyring::Entry, action: &str, key: Option<String>) -> R<bool> {
    let error = "Cannot access the OS credential store.";
    match action {
        "save" => {
            let value = key.unwrap_or_default();
            let value = value.trim();
            if value.is_empty() || value.len() > 512 || !value.bytes().all(|b| b.is_ascii_graphic())
            {
                return Err("Enter a valid API key.".into());
            }
            entry.set_password(value).map_err(|_| error)?;
            Ok(true)
        }
        "remove" => {
            entry.delete_credential().map_err(|_| error)?;
            Ok(false)
        }
        "status" => match entry.get_password() {
            Ok(_) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(_) => Err(error.into()),
        },
        _ => Err("Invalid key action".into()),
    }
}
#[tauri::command]
pub async fn refresh(app: tauri::AppHandle, spec: Spec) -> R<Asset> {
    tauri::async_runtime::spawn_blocking(move || {
        spec.check()?;
        let conn = db(&app)?;
        if extensions::is_source(&spec.source) {
            let asset = extensions::download(&conn, spec)?;
            persist(&conn, &asset)?;
            return Ok(asset);
        }
        let key = if matches!(spec.source.as_str(), "Alpha Vantage" | "Twelve Data") {
            credential(&spec.source)?
                .get_password()
                .map_err(|_| "Save your provider key first.")?
        } else {
            String::new()
        };
        let asset = feeds::download(spec, &key)?;
        persist(&conn, &asset)?;
        Ok(asset)
    })
    .await
    .map_err(|_| "Refresh failed.")?
}

#[cfg(test)]
mod tests {
    use super::*;
    const SAMPLE: &str = "Date,Open,High,Low,Close\n2025-02-03,11,13,10,12\n2025-01-31,10,11,9,11";
    fn fixture(source: &str) -> R<Asset> {
        prepare(
            Spec {
                symbol: "TEST".into(),
                currency: "USD".into(),
                source: source.into(),
                venue: "US".into(),
            },
            "fixture".into(),
            parse_csv(SAMPLE)?,
        )
    }
    #[test]
    fn csv_quality() {
        let a = fixture("CSV").unwrap();
        assert_eq!(a.bars[0].time, "2025-01-31");
        assert!(a.bars[0].volume.is_none());
        for bad in [
            "2025-02-30,1,1,1,1",
            "2025-02-10,10,9,8,8",
            "2025-02-10,1,2,1,NaN",
        ] {
            assert!(parse_csv(&format!("{SAMPLE}\n{bad}"))
                .unwrap_err()
                .contains("4"));
        }
        let twice = parse_csv(&SAMPLE.replace("2025-01-31", "2025-02-03")).unwrap();
        assert!(prepare(a.spec, a.name, twice).is_err());
    }
    #[test]
    fn cache_isolates_sources() {
        let db = Connection::open_in_memory().unwrap();
        init(&db).unwrap();
        for source in ["CSV", "Yahoo", "Yahoo"] {
            persist(&db, &fixture(source).unwrap()).unwrap()
        }
        let rows = list(&db).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].bars[1].close, 12.);
    }
    #[test]
    #[ignore = "temporary OS credential required"]
    fn os_key() {
        let op =
            |act: &str| manage_key("Twelve Data".into(), act.into(), Some("demo".into())).unwrap();
        assert!(!op("status"));
        assert!(op("save"));
        assert!(op("status"));
        assert!(!op("remove"));
        assert!(!op("status"));
    }
}
