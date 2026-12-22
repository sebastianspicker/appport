//! Bounded response decoding, diagnostic capture, and read-only retry policy.

use super::transport;
use crate::error::Error;
use crate::infrastructure::logging::{self, LoggedBody};
use serde::de::DeserializeOwned;
use std::time::Duration;

pub(super) enum RequestAttempt<T> {
    Complete(Result<T, Error>),
    Retry,
}

pub(super) struct DecodedResponse<T> {
    pub value: T,
    pub encoded_bytes: usize,
}

pub(super) struct ResponseDiagnostic<'a> {
    method: String,
    path: &'a str,
}

impl<'a> ResponseDiagnostic<'a> {
    pub(super) fn new(method: &str, path: &'a str) -> Self {
        Self {
            method: method.to_owned(),
            path,
        }
    }

    /// Names the endpoint without identifiers, for error details that reach the client log.
    pub(super) fn endpoint(&self) -> String {
        format!("{} {}", self.method, logging::api_path_only(self.path))
    }
}

/// Why a response body could not be used. Neither case carries any of its content.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum BodyFailure {
    TooLarge,
    Interrupted,
}

pub(super) fn request_attempts(read: bool) -> u32 {
    if read {
        3
    } else {
        1
    }
}

pub(super) async fn response_attempt<T: DeserializeOwned>(
    response: reqwest::Response,
    read: bool,
    attempt: u32,
    diagnostic: &ResponseDiagnostic<'_>,
    maximum: usize,
    log_success_body: bool,
) -> RequestAttempt<DecodedResponse<T>> {
    if logging::relution_diagnostics_enabled() {
        return diagnostic_response_attempt(
            response,
            read,
            attempt,
            diagnostic,
            maximum,
            log_success_body,
        )
        .await;
    }
    let status_code = response.status();
    if status_code.is_success() {
        let body = read_body(response, maximum).await;
        return success_attempt(&body, read, attempt, diagnostic);
    }
    status_response_attempt(status_code, read, attempt, diagnostic)
}

async fn diagnostic_response_attempt<T: DeserializeOwned>(
    response: reqwest::Response,
    read: bool,
    attempt: u32,
    diagnostic: &ResponseDiagnostic<'_>,
    maximum: usize,
    log_success_body: bool,
) -> RequestAttempt<DecodedResponse<T>> {
    let status_code = response.status();
    let body = read_body(response, diagnostic_body_limit(status_code, maximum)).await;
    let result = if status_code.is_success() {
        success_attempt(&body, read, attempt, diagnostic)
    } else {
        status_response_attempt(status_code, read, attempt, diagnostic)
    };
    logging::write_relution_response(
        &diagnostic.method,
        diagnostic.path,
        status_code.as_u16(),
        attempt + 1,
        if matches!(result, RequestAttempt::Retry) {
            "retry"
        } else {
            "complete"
        },
        logged_body(&body, status_code.is_success(), log_success_body),
    );
    result
}

fn logged_body(
    body: &Result<Vec<u8>, BodyFailure>,
    success: bool,
    log_success_body: bool,
) -> LoggedBody<'_> {
    match body {
        Err(BodyFailure::TooLarge) if success => {
            LoggedBody::Omitted("[response omitted: exceeds configured JSON limit]")
        }
        Err(BodyFailure::TooLarge) => {
            LoggedBody::Omitted("[response body omitted: diagnostic limit]")
        }
        Err(BodyFailure::Interrupted) => LoggedBody::Omitted("[response body unavailable]"),
        Ok(_) if success && !log_success_body => {
            LoggedBody::Omitted("[paginated response body omitted]")
        }
        Ok(bytes) => LoggedBody::Json(bytes),
    }
}

fn diagnostic_body_limit(status_code: reqwest::StatusCode, maximum: usize) -> usize {
    if status_code.is_success() {
        maximum
    } else {
        logging::MAX_RELUTION_DIAGNOSTIC_BODY_BYTES
    }
}

/// Decodes a body that was read after a success status. A connection that broke while the body
/// was read is a network problem: a read is repeated, a deployment is not.
fn success_attempt<T: DeserializeOwned>(
    body: &Result<Vec<u8>, BodyFailure>,
    read: bool,
    attempt: u32,
    diagnostic: &ResponseDiagnostic<'_>,
) -> RequestAttempt<DecodedResponse<T>> {
    let error = match body {
        Ok(bytes) => return RequestAttempt::Complete(decode_response_bytes(bytes, diagnostic)),
        Err(BodyFailure::TooLarge) => Error::server(format!(
            "response is too large from {}",
            diagnostic.endpoint()
        )),
        Err(BodyFailure::Interrupted) if read && attempt < 2 => return RequestAttempt::Retry,
        Err(BodyFailure::Interrupted) if read => {
            Error::offline("the connection to Relution was lost during a read")
        }
        Err(BodyFailure::Interrupted) => Error::server("response could not be read"),
    };
    RequestAttempt::Complete(Err(error))
}

fn status_response_attempt<T>(
    status_code: reqwest::StatusCode,
    read: bool,
    attempt: u32,
    diagnostic: &ResponseDiagnostic<'_>,
) -> RequestAttempt<T> {
    if can_retry_status(status_code, read, attempt) {
        RequestAttempt::Retry
    } else {
        RequestAttempt::Complete(Err(transport::status(
            status_code,
            read,
            &diagnostic.endpoint(),
        )))
    }
}

pub(super) fn network_attempt<T>(
    error: reqwest::Error,
    read: bool,
    attempt: u32,
) -> RequestAttempt<T> {
    if read && attempt < 2 {
        RequestAttempt::Retry
    } else {
        RequestAttempt::Complete(Err(transport::network(error, read)))
    }
}

/// Reads at most `maximum` bytes; the first chunk beyond that ends the read.
pub(super) async fn read_body(
    mut response: reqwest::Response,
    maximum: usize,
) -> Result<Vec<u8>, BodyFailure> {
    if response.content_length().unwrap_or(0) > maximum as u64 {
        return Err(BodyFailure::TooLarge);
    }
    let mut body = Vec::with_capacity(maximum.min(64 * 1024));
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| BodyFailure::Interrupted)?
    {
        if chunk.len() > maximum - body.len() {
            return Err(BodyFailure::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn decode_response_bytes<T: DeserializeOwned>(
    bytes: &[u8],
    diagnostic: &ResponseDiagnostic<'_>,
) -> Result<DecodedResponse<T>, Error> {
    // serde's own message can quote values, so only the kind and the position are kept.
    let value = serde_json::from_slice(bytes).map_err(|error| {
        Error::server(format!(
            "invalid Relution response from {}: {:?} error at line {} column {}",
            diagnostic.endpoint(),
            error.classify(),
            error.line(),
            error.column()
        ))
    })?;
    Ok(DecodedResponse {
        value,
        encoded_bytes: bytes.len(),
    })
}

fn can_retry_status(status_code: reqwest::StatusCode, read: bool, attempt: u32) -> bool {
    read && attempt < 2 && matches!(status_code.as_u16(), 429 | 502 | 503 | 504)
}

pub(super) async fn retry_after(attempt: u32) {
    tokio::time::sleep(Duration::from_millis(150 * (1 << attempt))).await
}

#[cfg(test)]
#[path = "response_tests.rs"]
mod tests;
