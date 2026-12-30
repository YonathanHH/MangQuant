use super::*;
use reqwest::Url;
use rusqlite::OptionalExtension;
use serde_json::Value;
use std::{collections::BTreeMap, io::Read};

const PREFIX: &str = "ext/";
const TOKEN: &str = "MANGQUANT_SYMBOL_TOKEN";
const LIMIT: usize = 32_768;
const MAX_RESPONSE: u64 = 4_000_000;

#[derive(Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    schema_version: u32,
    id: String,
    name: String,
    endpoint: String,
    markets: Vec<String>,
    symbol_format: SymbolFormat,
    #[serde(default)]
    query: BTreeMap<String, String>,
    authentication: Authentication,
    response: Mapping,
}

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum SymbolFormat {
    Raw,
    LowercaseAlphanumeric,
}

#[derive(Clone, PartialEq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum Authentication {
    None,
    Bearer,
    Header { name: String },
}

#[derive(Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Mapping {
    rows: String,
    date: String,
    date_format: DateFormat,
    open: String,
    high: String,
    low: String,
    close: String,
    volume: Option<String>,
    currency: Option<String>,
    name: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum DateFormat {
    IsoDate,
    UnixSeconds,
}

#[derive(Serialize)]
pub struct Extension {
    source: String,
    manifest: Manifest,
    enabled: bool,
    requires_key: bool,
}

pub(super) fn is_source(name: &str) -> bool {
    name.strip_prefix(PREFIX).is_some_and(valid_id)
}

fn valid_id(id: &str) -> bool {
    (2..=40).contains(&id.len())
        && id.starts_with(|c: char| c.is_ascii_lowercase())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn loopback(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(host)) => host == "localhost",
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

fn endpoint(raw: &str) -> R<Url> {
    if raw.len() > 500 || raw.contains(TOKEN) || raw.matches("{symbol}").count() > 1 {
        return Err("Use a valid endpoint with at most one symbol path segment.".into());
    }
    let parsed =
        Url::parse(&raw.replace("{symbol}", TOKEN)).map_err(|_| "Use an absolute endpoint URL.")?;
    if parsed.host().is_none()
        || (parsed.scheme() != "https" && !(parsed.scheme() == "http" && loopback(&parsed)))
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || parsed
            .host_str()
            .is_some_and(|h| h.to_ascii_uppercase().contains(TOKEN))
    {
        return Err(
            "Use an HTTPS endpoint or loopback HTTP, without credentials, query, or fragment."
                .into(),
        );
    }
    let segments = parsed.path_segments().ok_or("Invalid endpoint path.")?;
    if segments.clone().any(|s| {
        !s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b))
    }) || (raw.contains("{symbol}") && !segments.clone().any(|s| s == TOKEN))
    {
        return Err(
            "Endpoint paths use plain segments. The symbol placeholder must be its own segment."
                .into(),
        );
    }
    Ok(parsed)
}

fn valid_pointer(value: &str) -> bool {
    if value.len() > 200
        || (!value.is_empty() && !value.starts_with('/'))
        || value.chars().any(char::is_control)
    {
        return false;
    }
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        if c == '~' && !matches!(chars.next(), Some('0' | '1')) {
            return false;
        }
    }
    true
}

impl Manifest {
    fn validate(&self) -> R<()> {
        if self.schema_version != 1 {
            return Err("Unsupported provider schema version. Use schemaVersion 1.".into());
        }
        if !valid_id(&self.id)
            || self.name.trim().is_empty()
            || self.name.chars().count() > 60
            || self.name.chars().any(char::is_control)
        {
            return Err(
                "Use a lowercase provider ID and a display name of at most 60 characters.".into(),
            );
        }
        endpoint(&self.endpoint)?;
        let valid_markets = ["IDX", "FX", "Commodity", "Crypto", "US"];
        let unique: std::collections::BTreeSet<_> = self.markets.iter().collect();
        if self.markets.is_empty()
            || unique.len() != self.markets.len()
            || self
                .markets
                .iter()
                .any(|x| !valid_markets.contains(&x.as_str()))
        {
            return Err("Choose distinct supported market categories.".into());
        }
        if self.query.len() > 16
            || self.query.iter().any(|(k, v)| {
                k.is_empty()
                    || k.len() > 60
                    || v.len() > 200
                    || !k
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
                    || v.chars().any(char::is_control)
                    || ((v.contains('{') || v.contains('}')) && v != "{symbol}")
            })
        {
            return Err(
                "Use valid public query parameters and standalone symbol placeholders.".into(),
            );
        }
        if !self.endpoint.contains("{symbol}") && !self.query.values().any(|q| q == "{symbol}") {
            return Err("Include a symbol placeholder in the endpoint path or query.".into());
        }
        if let Authentication::Header { name } = &self.authentication {
            if !name.to_ascii_lowercase().starts_with("x-")
                || name.len() > 60
                || reqwest::header::HeaderName::from_bytes(name.as_bytes()).is_err()
            {
                return Err("Custom key headers must use a valid X- header name.".into());
            }
        }
        let m = &self.response;
        if [&m.rows, &m.date, &m.open, &m.high, &m.low, &m.close]
            .into_iter()
            .chain(m.volume.iter())
            .chain(m.currency.iter())
            .chain(m.name.iter())
            .any(|pointer| !valid_pointer(pointer))
        {
            return Err("Response mappings must use valid JSON pointers.".into());
        }
        Ok(())
    }

    fn request_url(&self, symbol: &str) -> R<Url> {
        let symbol = match self.symbol_format {
            SymbolFormat::Raw => symbol.to_owned(),
            SymbolFormat::LowercaseAlphanumeric => symbol
                .bytes()
                .filter(u8::is_ascii_alphanumeric)
                .map(|b| b.to_ascii_lowercase() as char)
                .collect(),
        };
        if symbol.is_empty() || symbol == "." || symbol == ".." {
            return Err("The symbol is invalid for this provider.".into());
        }
        let mut url = endpoint(&self.endpoint)?;
        let segments: Vec<_> = url.path_segments().unwrap().map(str::to_owned).collect();
        url.path_segments_mut()
            .map_err(|_| "Cannot construct provider URL.")?
            .clear()
            .extend(segments.iter().map(|segment| {
                if segment == TOKEN {
                    symbol.as_str()
                } else {
                    segment.as_str()
                }
            }));
        if !self.query.is_empty() {
            url.query_pairs_mut()
                .extend_pairs(self.query.iter().map(|(k, v)| {
                    (
                        k.as_str(),
                        if v == "{symbol}" {
                            symbol.as_str()
                        } else {
                            v.as_str()
                        },
                    )
                }));
        }
        Ok(url)
    }
}

fn parse(raw: &str) -> R<Manifest> {
    if raw.len() > LIMIT {
        return Err("Provider manifests must be at most 32 KB.".into());
    }
    let manifest: Manifest = serde_json::from_str(raw).map_err(|e| {
        format!(
            "Invalid provider manifest format at line {}, column {}.",
            e.line(),
            e.column()
        )
    })?;
    manifest.validate()?;
    Ok(manifest)
}

fn init(conn: &Connection) -> R<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS provider_extensions (
      source TEXT PRIMARY KEY, enabled INTEGER NOT NULL, manifest TEXT NOT NULL
    );",
    )
    .map_err(|_| "Cannot initialize provider extensions.".into())
}

fn extension(source: String, enabled: bool, raw: &str) -> R<Extension> {
    let manifest = parse(raw)?;
    let requires_key = manifest.authentication != Authentication::None;
    Ok(Extension {
        source,
        manifest,
        enabled,
        requires_key,
    })
}

fn lookup(conn: &Connection, source: &str) -> R<Extension> {
    init(conn)?;
    let row: Option<(bool, String)> = conn
        .query_row(
            "SELECT enabled, manifest FROM provider_extensions WHERE source=?1",
            [source],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|_| "Cannot read provider extension.")?;
    let (enabled, manifest) =
        row.ok_or("Provider extension is missing. Import its original manifest to refresh.")?;
    extension(source.into(), enabled, &manifest)
}

fn store(conn: &Connection, manifest: &Manifest) -> R<Extension> {
    init(conn)?;
    let source = format!("{PREFIX}{}", manifest.id);
    let old: Option<String> = conn
        .query_row(
            "SELECT manifest FROM provider_extensions WHERE source=?1",
            [&source],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| "Cannot read provider extension.")?;
    if let Some(old) = old {
        if &parse(&old)? != manifest {
            return Err("This provider ID already has a different manifest. Use a new ID for a revised feed.".into());
        }
    }
    let raw = serde_json::to_string(manifest).map_err(|_| "Cannot encode provider manifest.")?;
    conn.execute(
        "INSERT INTO provider_extensions (source,enabled,manifest) VALUES (?1,1,?2)
      ON CONFLICT(source) DO UPDATE SET enabled=1",
        params![source, raw],
    )
    .map_err(|_| "Cannot install provider extension.")?;
    extension(source, true, &raw)
}

#[tauri::command]
pub fn extension_preview(data: String) -> R<Manifest> {
    parse(&data)
}

#[tauri::command]
pub fn extension_install(app: tauri::AppHandle, data: String) -> R<Extension> {
    store(&db(&app)?, &parse(&data)?)
}

#[tauri::command]
pub fn extension_list(app: tauri::AppHandle) -> R<Vec<Extension>> {
    let conn = db(&app)?;
    init(&conn)?;
    let mut stmt = conn
        .prepare("SELECT source,enabled,manifest FROM provider_extensions ORDER BY source")
        .map_err(|_| "Cannot list provider extensions.")?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, bool>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(|_| "Cannot read provider extensions.")?;
    rows.map(|row| {
        let (source, enabled, raw) = row.map_err(|_| "Cannot read provider extension.")?;
        extension(source, enabled, &raw)
    })
    .collect()
}

#[tauri::command]
pub fn extension_enable(app: tauri::AppHandle, source: String, enabled: bool) -> R<Extension> {
    let conn = db(&app)?;
    let mut item = lookup(&conn, &source)?;
    conn.execute(
        "UPDATE provider_extensions SET enabled=?1 WHERE source=?2",
        params![enabled, source],
    )
    .map_err(|_| "Cannot update provider extension.")?;
    item.enabled = enabled;
    Ok(item)
}

fn credential(item: &Extension) -> R<keyring::Entry> {
    keyring::Entry::new(
        "org.mangquant.provider-extensions",
        &format!("{}:{}", item.source, item.manifest.endpoint),
    )
    .map_err(|_| "Cannot open provider credential store.".into())
}

#[tauri::command]
pub fn extension_key(
    app: tauri::AppHandle,
    source: String,
    action: String,
    key: Option<String>,
) -> R<bool> {
    let item = lookup(&db(&app)?, &source)?;
    if !item.requires_key {
        return Err("This provider does not use an API key.".into());
    }
    if action == "save" && !item.enabled {
        return Err("Enable the extension before saving its key.".into());
    }
    super::credential_action(&credential(&item)?, &action, key)
}

fn number(value: &Value) -> R<f64> {
    value
        .as_f64()
        .or_else(|| value.as_str()?.parse().ok())
        .ok_or_else(|| "Missing or invalid price or volume.".into())
}

fn decode(mut spec: Spec, manifest: &Manifest, body: &[u8]) -> R<Asset> {
    let response: Value =
        serde_json::from_slice(body).map_err(|_| "Provider returned invalid JSON.")?;
    let mapping = &manifest.response;
    let rows = response
        .pointer(&mapping.rows)
        .and_then(Value::as_array)
        .ok_or("Provider returned no array at response.rows.")?;
    if !(2..=25000).contains(&rows.len()) {
        return Err("The feed must return 2–25,000 daily rows.".into());
    }
    let currency = mapping
        .currency
        .as_ref()
        .map(|p| {
            response
                .pointer(p)
                .and_then(Value::as_str)
                .ok_or("Provider currency was missing.")
        })
        .transpose()?;
    if let Some(currency) = currency {
        spec.currency = currency.trim().to_ascii_uppercase()
    }
    let label = mapping
        .name
        .as_ref()
        .and_then(|p| response.pointer(p))
        .and_then(Value::as_str)
        .map(|s| s.chars().filter(|c| !c.is_control()).take(100).collect())
        .unwrap_or_else(|| manifest.name.clone());
    let bars = rows
        .iter()
        .enumerate()
        .map(|(i, row)| {
            let get = |pointer: &str| row.pointer(pointer).unwrap_or(&Value::Null);
            let raw = get(&mapping.date);
            let date = match mapping.date_format {
                DateFormat::IsoDate => raw.as_str().map(str::to_owned),
                DateFormat::UnixSeconds => raw
                    .as_i64()
                    .or_else(|| raw.as_str()?.parse().ok())
                    .and_then(|t| chrono::DateTime::from_timestamp(t, 0))
                    .map(|t| t.date_naive().to_string()),
            }
            .ok_or_else(|| format!("Invalid date on response row {}.", i + 1))?;
            let price =
                |p: &str| number(get(p)).map_err(|e| format!("Response row {} · {e}", i + 1));
            let volume = mapping
                .volume
                .as_ref()
                .and_then(|p| row.pointer(p))
                .filter(|v| !v.is_null())
                .map(number)
                .transpose()?;
            Ok(Bar {
                time: date,
                open: price(&mapping.open)?,
                high: price(&mapping.high)?,
                low: price(&mapping.low)?,
                close: price(&mapping.close)?,
                volume,
                fill: 0,
            })
        })
        .collect::<R<Vec<_>>>()?;
    prepare(spec, label, bars)
}

pub(super) fn download(conn: &Connection, spec: Spec) -> R<Asset> {
    let item = lookup(conn, &spec.source)?;
    if !item.enabled {
        return Err("Enable this extension in Data sources before refreshing.".into());
    }
    if !item.manifest.markets.contains(&spec.venue) {
        return Err("Market is not supported by this provider extension.".into());
    }
    let url = item.manifest.request_url(&spec.symbol)?;
    let builder = reqwest::blocking::Client::builder()
        .user_agent(concat!("MangQuant/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none());
    let builder = if loopback(&url) {
        builder.no_proxy()
    } else {
        builder
    };
    let client = builder
        .build()
        .map_err(|_| "Cannot initialize the provider connection.")?;
    let mut request = client
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json");
    if item.requires_key {
        let key = credential(&item)?
            .get_password()
            .map_err(|_| "Save your provider extension key first.")?;
        request = match &item.manifest.authentication {
            Authentication::Bearer => request.bearer_auth(key),
            Authentication::Header { name } => request.header(name.as_str(), key),
            Authentication::None => request,
        };
    }
    let response = request.send().map_err(|e| {
        if e.is_timeout() {
            "Provider request timed out."
        } else {
            "Cannot reach the provider endpoint."
        }
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "Provider returned HTTP {}. Check the ticker, credentials and quota.",
            status.as_u16()
        ));
    }
    let mut data = Vec::new();
    response
        .take(MAX_RESPONSE + 1)
        .read_to_end(&mut data)
        .map_err(|_| "Cannot read provider response.")?;
    if data.len() as u64 > MAX_RESPONSE {
        return Err("Provider response exceeds 4 MB.".into());
    }
    decode(spec, &item.manifest, &data)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!("../../../examples/providers/bitstamp-daily.provider.json");

    #[test]
    fn manifest_url_and_response_mapping() {
        let manifest = parse(SAMPLE).unwrap();
        let url = manifest.request_url("BTC/USD").unwrap();
        assert_eq!(url.path(), "/api/v2/ohlc/btcusd/");
        assert!(url
            .query_pairs()
            .any(|(key, value)| key == "step" && value == "86400"));
        let data=br#"{"data":{"ohlc":[
            {"timestamp":"1735776000","open":"11","high":"13","low":"10","close":"12","volume":"100"},
            {"timestamp":"1735689600","open":10,"high":12,"low":9,"close":11,"volume":null}
        ]}}"#;
        let spec = Spec {
            source: "ext/bitstamp-daily".into(),
            venue: "Crypto".into(),
            symbol: "BTC/USD".into(),
            currency: "USD".into(),
        };
        let asset = decode(spec, &manifest, data).unwrap();
        assert_eq!(asset.id, "ext/bitstamp-daily:Crypto:BTC/USD:USD");
        assert_eq!(asset.bars[0].time, "2025-01-01");
        assert_eq!(asset.bars[0].volume, None);
        assert_eq!(asset.bars[1].close, 12.0);
    }

    #[test]
    fn rejects_unsafe_endpoint_and_invalid_pointer() {
        for url in [
            "http://data.example.com/ohlc/{symbol}",
            "https://{symbol}.example.com/ohlc",
            "https://user:secret@example.com/ohlc/{symbol}",
            "https://data.example.com/ohlc/{symbol}?key=test",
            "https://data.example.com/ohlc/prefix-{symbol}",
        ] {
            assert!(endpoint(url).is_err(), "{url}");
        }
        assert!(endpoint("http://127.0.0.1:3000/ohlc/{symbol}").is_ok());
        assert!(endpoint("https://data.example.com/ohlc/{symbol}").is_ok());
        assert!(!valid_pointer("/a/~3"));
        assert!(valid_pointer("/a~1b/0"));
        assert!(parse(&SAMPLE.replace("\"schemaVersion\": 1", "\"schemaVersion\": 2")).is_err());
    }

    #[test]
    fn reimport_retains_the_source_definition() {
        let conn = Connection::open_in_memory().unwrap();
        let manifest = parse(SAMPLE).unwrap();
        let item = store(&conn, &manifest).unwrap();
        assert_eq!(item.source, "ext/bitstamp-daily");
        let mut changed = manifest.clone();
        changed.endpoint = "https://test.example.com/ohlc/{symbol}/".into();
        assert!(store(&conn, &changed).is_err());
        conn.execute(
            "UPDATE provider_extensions SET enabled=0 WHERE source=?1",
            [&item.source],
        )
        .unwrap();
        assert!(!lookup(&conn, &item.source).unwrap().enabled);
        assert!(store(&conn, &manifest).unwrap().enabled);
    }
}
