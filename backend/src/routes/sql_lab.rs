use axum::{extract::State, Json};
use serde_json::{json, Value};
use sqlx::Row;

use crate::error::{AppError, AppResult};
use crate::judge::sql::{execute_mysql, execute_tsql};
use crate::models::{SqlDatasetDto, SqlExecuteRequest, SqlExecuteResponse};
use crate::AppState;

pub async fn list_datasets(State(state): State<AppState>) -> AppResult<Json<Vec<SqlDatasetDto>>> {
    let rows = sqlx::query(
        "SELECT id, slug, name, description, schema_json FROM sql_datasets ORDER BY id",
    )
    .fetch_all(&state.pool)
    .await?;

    let items = rows
        .into_iter()
        .map(|r| {
            let schema_str: String = r.get("schema_json");
            let schema_json: Value =
                serde_json::from_str(&schema_str).unwrap_or_else(|_| json!({"tables": []}));
            SqlDatasetDto {
                id: r.get("id"),
                slug: r.get("slug"),
                name: r.get("name"),
                description: r.get("description"),
                schema_json,
            }
        })
        .collect();

    Ok(Json(items))
}

pub async fn execute_sql(
    State(state): State<AppState>,
    Json(req): Json<SqlExecuteRequest>,
) -> AppResult<Json<SqlExecuteResponse>> {
    if req.sql.trim().is_empty() {
        return Err(AppError::BadRequest("SQL query cannot be empty".into()));
    }

    let ds_row = if req.dataset_slug.trim().is_empty() {
        None
    } else {
        sqlx::query("SELECT tsql_setup_sql, mysql_setup_sql FROM sql_datasets WHERE slug = ?1")
            .bind(req.dataset_slug.trim())
            .fetch_optional(&state.pool)
            .await?
    };

    let dialect = req.dialect.trim().to_lowercase();
    let resp = match dialect.as_str() {
        "tsql" | "mssql" | "sqlserver" => {
            let setup: String = ds_row
                .map(|r| r.get("tsql_setup_sql"))
                .unwrap_or_default();
            execute_tsql(&state.config, &setup, "", &req.sql, None, 15_000).await
        }
        "mysql" | "mariadb" => {
            let setup: String = ds_row
                .map(|r| r.get("mysql_setup_sql"))
                .unwrap_or_default();
            execute_mysql(&state.config, &setup, "", &req.sql, None, 15_000).await
        }
        other => {
            return Err(AppError::BadRequest(format!(
                "Unsupported SQL dialect '{}' (expected 'tsql' or 'mysql')",
                other
            )))
        }
    };

    Ok(Json(resp))
}
