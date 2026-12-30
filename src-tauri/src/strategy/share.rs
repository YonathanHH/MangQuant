use super::Strategy;
use serde::{Deserialize, Serialize};
use tauri_plugin_dialog::DialogExt;

const LIMIT: usize = 65_536;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Document {
    schema_version: u32,
    strategy: Strategy,
}

fn read(data: &str) -> Result<Strategy, String> {
    if data.len() > LIMIT {
        return Err("Strategy files must be at most 64 KB.".into());
    }
    let document: Document =
        serde_json::from_str(data.trim_start_matches('\u{feff}')).map_err(|e| {
            format!(
                "Invalid strategy file at line {}, column {}.",
                e.line(),
                e.column()
            )
        })?;
    if document.schema_version != 1 {
        return Err("Unsupported strategy schema version. Use schemaVersion 1.".into());
    }
    document.strategy.validate()?;
    Ok(document.strategy)
}

fn encode(strategy: Strategy) -> Result<String, String> {
    strategy.validate()?;
    serde_json::to_string_pretty(&Document {
        schema_version: 1,
        strategy,
    })
    .map(|mut json| {
        json.push('\n');
        json
    })
    .map_err(|_| "Cannot encode strategy file.".into())
}

#[tauri::command]
pub fn strategy_import(data: String) -> Result<Strategy, String> {
    read(&data)
}

#[tauri::command]
pub async fn strategy_export(
    app: tauri::AppHandle,
    strategy: Strategy,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let title = strategy
            .name
            .trim()
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() {
                    c.to_ascii_lowercase()
                } else {
                    '-'
                }
            })
            .collect::<String>();
        let title = title.trim_matches('-');
        let default_name = format!(
            "{}.strategy.json",
            if title.is_empty() { "mangquant" } else { title }
        );
        let body = encode(strategy)?;
        let Some(target) = app
            .dialog()
            .file()
            .set_title("Export MangQuant strategy")
            .add_filter("MangQuant strategy", &["json"])
            .set_file_name(default_name)
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = target
            .into_path()
            .map_err(|_| "Select a local file path.")?;
        std::fs::write(&path, body).map_err(|_| "Cannot write the selected strategy file.")?;
        Ok(Some(
            path.file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
        ))
    })
    .await
    .map_err(|_| "Strategy export was interrupted.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip_and_reject_unknown_fields() {
        let sample = include_str!("../../../examples/strategies/daily-breakout.strategy.json");
        let parsed = read(sample).unwrap();
        let encoded = encode(parsed).unwrap();
        assert_eq!(read(&encoded).unwrap().name, "Daily breakout");
        assert!(read(&sample.replace("\"schemaVersion\": 1", "\"schemaVersion\": 2")).is_err());
        assert!(read(&sample.replace(
            "\"schemaVersion\": 1",
            "\"schemaVersion\": 1, \"apiKey\": \"bad\""
        ))
        .is_err());
        assert!(read(&sample.replace("\"period\": 20", "\"period\": 900")).is_err());
    }
}
