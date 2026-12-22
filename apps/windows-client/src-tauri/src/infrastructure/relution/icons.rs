//! Raw Relution icon retrieval with bounded response parsing.

use super::{
    encode, network,
    response::{read_body, BodyFailure, ResponseDiagnostic},
    status, RelutionClient,
};
use crate::error::Error;
use crate::infrastructure::logging;
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::header;

const MAX_ICON_BYTES: usize = 1024 * 1024;

impl RelutionClient {
    pub(crate) async fn fetch_icon(
        &self,
        token: &str,
        app_id: &str,
    ) -> Result<Option<String>, Error> {
        let path = format!("/api/management/v1/content/apps/{}/icon", encode(app_id));
        let response = self
            .http
            .get(self.url(&path)?)
            .header("X-User-Access-Token", token)
            .header("tenantOrganizationUuid", &self.config.organization_uuid)
            .send()
            .await
            .map_err(|error| network(error, true))?;
        let content_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default();
        logging::write_relution_icon_response(
            &path,
            response.status().as_u16(),
            content_type,
            response.content_length(),
        );
        icon_data_url(response, &ResponseDiagnostic::new("GET", &path).endpoint()).await
    }
}

async fn icon_data_url(
    response: reqwest::Response,
    endpoint: &str,
) -> Result<Option<String>, Error> {
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(status(response.status(), true, endpoint));
    }
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .filter(|value| matches!(*value, "image/png" | "image/jpeg" | "image/webp"))
        .ok_or_else(|| Error::server("unsupported icon type"))?
        .to_owned();
    let bytes = read_body(response, MAX_ICON_BYTES)
        .await
        .map_err(|failure| match failure {
            BodyFailure::TooLarge => Error::server("icon response is too large"),
            BodyFailure::Interrupted => Error::offline("icon response failed"),
        })?;
    Ok(Some(format!(
        "data:{content_type};base64,{}",
        STANDARD.encode(bytes)
    )))
}
