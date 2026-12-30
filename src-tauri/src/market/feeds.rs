use super::*;
use serde_json::Value;
use std::io::Read;

fn number(v: &Value) -> R<f64> {
    v.as_f64()
        .or_else(|| v.as_str()?.parse().ok())
        .ok_or_else(|| "Missing or invalid price in provider response.".into())
}
fn volume(v: &Value) -> R<Option<f64>> {
    if v.is_null() || v == "" {
        Ok(None)
    } else {
        number(v).map(Some)
    }
}
pub fn download(spec: Spec, key: &str) -> R<Asset> {
    let client = reqwest::blocking::Client::builder()
        .user_agent(concat!("MangQuant/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Unable to initialize HTTPS.")?;
    let symbol = &spec.symbol;
    let request = match spec.source.as_str() {
        "Yahoo" => {
            let ticker = match spec.venue.as_str() {
                "IDX" => format!("{}.JK", symbol.trim_end_matches(".JK")),
                "FX" => format!("{}=X", symbol.trim_end_matches("=X").replace('/', "")),
                "Crypto" => symbol.replace('/', "-"),
                _ => symbol.clone(),
            };
            if ticker.contains('/') {
                return Err("Use a Yahoo ticker, e.g. GC=F.".into());
            }
            client
                .get(format!(
                    "https://query1.finance.yahoo.com/v8/finance/chart/{ticker}"
                ))
                .query(&[("interval", "1d"), ("range", "1y")])
        }
        "Twelve Data" => {
            let req = client
                .get("https://api.twelvedata.com/time_series")
                .query(&[
                    ("symbol", symbol.as_str()),
                    ("interval", "1day"),
                    ("outputsize", "365"),
                    ("apikey", key),
                ]);
            match spec.venue.as_str() {
                "IDX" => req.query(&[("exchange", "IDX")]),
                "US" => req.query(&[("country", "United States")]),
                _ => req,
            }
        }
        "Alpha Vantage" => {
            let req = client
                .get("https://www.alphavantage.co/query")
                .query(&[("apikey", key)]);
            match spec.venue.as_str() {
                "US" => req.query(&[
                    ("function", "TIME_SERIES_DAILY"),
                    ("symbol", symbol.as_str()),
                ]),
                "FX" => {
                    let (from, to) = symbol
                        .split_once('/')
                        .ok_or("Use a pair such as EUR/USD.")?;
                    req.query(&[
                        ("function", "FX_DAILY"),
                        ("from_symbol", from),
                        ("to_symbol", to),
                    ])
                }
                _ => return Err("Alpha Vantage supports US and FX in this version.".into()),
            }
        }
        _ => return Err("Unknown provider".into()),
    };
    let response = request
        .send()
        .map_err(|_| "Connection failed. Check network and retry.")?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "Provider HTTP {}. Check symbol, access and rate limits.",
            status.as_u16()
        ));
    }
    let mut bytes = Vec::new();
    response
        .take(4_000_000)
        .read_to_end(&mut bytes)
        .map_err(|_| "Incomplete response")?;
    let json = serde_json::from_slice(&bytes).map_err(|_| "Provider returned invalid JSON")?;
    decode(spec, &json)
}
fn decode(mut spec: Spec, j: &Value) -> R<Asset> {
    let mut bars: Vec<Bar> = vec![];
    let mut name = spec.source.clone();
    let missing = "No daily history. Check ticker, API key, subscription and quota.";
    match spec.source.as_str() {
        "Yahoo" => {
            let r = &j["chart"]["result"][0];
            let meta = &r["meta"];
            let q = &r["indicators"]["quote"][0];
            let times = r["timestamp"].as_array().ok_or(missing)?;
            if spec.venue == "IDX" && meta["exchangeName"] != "JKT" {
                return Err("Ticker did not resolve to IDX.".into());
            }
            if let Some(c) = meta["currency"].as_str() {
                spec.currency = c.into()
            }
            if let Some(n) = meta["shortName"].as_str() {
                name = n.into()
            }
            let zone = meta["exchangeTimezoneName"]
                .as_str()
                .and_then(|s| s.parse::<chrono_tz::Tz>().ok())
                .ok_or("Unknown exchange time zone.")?;
            let mut excluded_live = 0;
            for (i, t) in times.iter().enumerate() {
                if ["open", "high", "low", "close"]
                    .iter()
                    .any(|k| q[*k][i].is_null())
                {
                    continue;
                }
                let time = chrono::DateTime::from_timestamp(t.as_i64().ok_or(missing)?, 0)
                    .ok_or(missing)?
                    .with_timezone(&zone)
                    .date_naive()
                    .to_string();
                // A live overnight futures quote can share the previous daily
                // candle's local date. Keep the candle without guessing a new date.
                if spec.venue == "Commodity"
                    && meta["instrumentType"] == "FUTURE"
                    && i + 1 == times.len()
                    && i > 0
                    && t == &meta["regularMarketTime"]
                    && times[i - 1]
                        .as_i64()
                        .is_some_and(|previous| Some(previous) < t.as_i64())
                    && bars
                        .last()
                        .is_some_and(|bar| bar.time == time && bar.check().is_ok())
                {
                    name.push_str(" · Live futures quote excluded");
                    excluded_live = 1;
                    continue;
                }
                bars.push(Bar {
                    time,
                    open: number(&q["open"][i])?,
                    high: number(&q["high"][i])?,
                    low: number(&q["low"][i])?,
                    close: number(&q["close"][i])?,
                    volume: if spec.venue == "FX" {
                        None
                    } else {
                        volume(&q["volume"][i])?
                    },
                    fill: 0,
                });
            }
            bars.retain(|b| b.check().is_ok());
            let dropped = times.len() - bars.len() - excluded_live;
            if dropped > 0 {
                if dropped * 5 > times.len() {
                    return Err("Too many invalid price rows. Previous history preserved.".into());
                }
                name.push_str(&format!(" · {dropped} invalid bars excluded"));
            }
        }
        "Twelve Data" => {
            let m = &j["meta"];
            if spec.venue == "IDX" && m["mic_code"] != "XIDX" && m["exchange"] != "IDX" {
                return Err(missing.into());
            }
            if let Some(c) = m["currency"]
                .as_str()
                .or_else(|| m["currency_quote"].as_str())
            {
                spec.currency = c.into()
            }
            for b in j["values"].as_array().ok_or(missing)? {
                bars.push(Bar {
                    time: b["datetime"].as_str().ok_or(missing)?.into(),
                    open: number(&b["open"])?,
                    high: number(&b["high"])?,
                    low: number(&b["low"])?,
                    close: number(&b["close"])?,
                    volume: volume(&b["volume"])?,
                    fill: 0,
                })
            }
        }
        _ => {
            let field = if spec.venue == "FX" {
                "Time Series FX (Daily)"
            } else {
                "Time Series (Daily)"
            };
            for (time, b) in j[field].as_object().ok_or(missing)? {
                bars.push(Bar {
                    time: time.clone(),
                    open: number(&b["1. open"])?,
                    high: number(&b["2. high"])?,
                    low: number(&b["3. low"])?,
                    close: number(&b["4. close"])?,
                    volume: volume(&b["5. volume"])?,
                    fill: 0,
                })
            }
        }
    }
    prepare(spec, name, bars)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overnight_futures_quote_preserves_daily_close() {
        let spec = Spec {
            source: "Yahoo".into(),
            venue: "Commodity".into(),
            symbol: "GC=F".into(),
            currency: "USD".into(),
        };
        let mut data = serde_json::json!({"chart":{"result":[{
            "meta":{"exchangeTimezoneName":"America/New_York","instrumentType":"FUTURE","regularMarketTime":1798596353},
            "timestamp":[1798434000,1798520400,1798596353],
            "indicators":{"quote":[{"open":[10,10,10],"high":[12,12,12],"low":[9,9,9],"close":[10,11,12]}]}
        }]}});
        let asset = decode(spec.clone(), &data).unwrap();
        assert_eq!(asset.bars.len(), 2);
        assert_eq!(asset.bars[1].close, 11.);
        data["chart"]["result"][0]["meta"]["regularMarketTime"] = Value::Null;
        assert!(decode(spec, &data)
            .unwrap_err()
            .contains("Duplicate session"));
    }
    #[test]
    #[ignore = "manual network test with public endpoints and provider demo keys"]
    fn network() {
        let mut failures = vec![];
        for (source, venue, symbol) in [
            ("Yahoo", "IDX", "BBCA"),
            ("Yahoo", "FX", "EUR/USD"),
            ("Yahoo", "Commodity", "GC=F"),
            ("Yahoo", "Crypto", "BTC/USD"),
            ("Yahoo", "US", "AAPL"),
            ("Twelve Data", "US", "AAPL"),
            ("Alpha Vantage", "US", "IBM"),
        ] {
            let spec = Spec {
                source: source.into(),
                venue: venue.into(),
                symbol: symbol.into(),
                currency: "USD".into(),
            };
            match download(spec, "demo") {
                Ok(a) => println!(
                    "{source} {symbol} {} rows {}",
                    a.bars.len(),
                    a.bars.last().unwrap().time
                ),
                Err(e) => failures.push(format!("{source} {symbol} {e}")),
            }
        }
        assert!(failures.is_empty(), "{failures:?}");
    }
}
