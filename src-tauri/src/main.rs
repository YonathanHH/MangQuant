#![cfg_attr(feature = "custom-protocol", windows_subsystem = "windows")]
mod ai;
mod decision;
mod macro_data;
mod market;
mod portfolio;
mod quant;
mod research;
mod strategy;
#[tauri::command]
fn demo() -> String {
    research::demo()
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            demo,
            market::cached,
            market::forget,
            market::refresh,
            market::import_csv,
            market::manage_key,
            ai::ai_profiles,
            ai::ai_save,
            ai::ai_delete,
            ai::ai_ask,
            quant::quant_scan,
            strategy::backtest,
            ai::ai_draft,
            ai::ai_pine,
            macro_data::macro_snapshot,
            portfolio::portfolio_load,
            portfolio::portfolio_save,
            portfolio::portfolio_report,
            decision::decision_board,
            market::extensions::extension_preview,
            market::extensions::extension_install,
            market::extensions::extension_list,
            market::extensions::extension_enable,
            market::extensions::extension_key,
            strategy::share::strategy_import,
            strategy::share::strategy_export
        ])
        .run(tauri::generate_context!())
        .expect("Unable to launch MangQuant");
}
