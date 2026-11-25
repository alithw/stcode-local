use axum::{extract::State, Json};
use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::importer::{export_bundle, import_bundle, ImportBundle};
use crate::models::ImportSummary;
use crate::AppState;

pub async fn post_import(
    State(state): State<AppState>,
    Json(bundle): Json<ImportBundle>,
) -> AppResult<Json<ImportSummary>> {
    let summary = import_bundle(&state.pool, bundle)
        .await
        .map_err(AppError::Internal)?;
    Ok(Json(summary))
}

pub async fn get_export(State(state): State<AppState>) -> AppResult<Json<Value>> {
    let data = export_bundle(&state.pool)
        .await
        .map_err(AppError::Internal)?;
    Ok(Json(data))
}
