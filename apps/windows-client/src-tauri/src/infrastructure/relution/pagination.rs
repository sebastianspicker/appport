//! Limits and completeness rules for paginated Relution reads.

use super::{dto, response::DecodedResponse, MAX_JSON_BYTES, MAX_PAGINATED_JSON_BYTES, PAGE_SIZE};
use crate::error::Error;

/// Whether a list may end before the total that Relution reports with it.
#[derive(Clone, Copy, Eq, PartialEq)]
pub(super) enum Completeness {
    /// A gap could hide an installed version or a running action.
    Required,
    /// A gap is logged. It hides entries but grants nothing.
    BestEffort,
}

pub(super) enum PagedRead<T> {
    Complete(Vec<T>),
    /// Relution announced more items than it returned.
    Incomplete(Vec<T>),
    LimitReached,
}

pub(super) fn incomplete_list_error() -> Error {
    Error::server("Relution returned fewer items than it announced")
}

pub(super) fn pagination_limit_error<T>() -> Result<Vec<T>, Error> {
    Err(Error::server(
        "Relution pagination exceeded the configured limit",
    ))
}

#[derive(Default)]
pub(super) struct PaginationBudget {
    encoded_bytes: usize,
    /// The last page was empty although the reported total was not reached.
    pub(super) missing: bool,
}

impl PaginationBudget {
    fn remaining(&self) -> Result<usize, Error> {
        MAX_PAGINATED_JSON_BYTES
            .checked_sub(self.encoded_bytes)
            .filter(|remaining| *remaining > 0)
            .ok_or_else(|| Error::server("Relution pagination exceeded the response byte limit"))
    }

    pub(super) fn response_limit(&self) -> Result<usize, Error> {
        Ok(MAX_JSON_BYTES.min(self.remaining()?))
    }

    pub(super) fn append_page<T>(
        &mut self,
        items: &mut Vec<T>,
        response: DecodedResponse<dto::PaginatedPage<T>>,
    ) -> Result<bool, Error> {
        self.encoded_bytes = self
            .encoded_bytes
            .checked_add(response.encoded_bytes)
            .filter(|total| *total <= MAX_PAGINATED_JSON_BYTES)
            .ok_or_else(|| Error::server("Relution pagination exceeded the response byte limit"))?;
        let total = response.value.total;
        let page_len = response.value.results.len();
        items.extend(response.value.results);
        self.missing = page_len == 0 && total.is_some_and(|total| (items.len() as u64) < total);
        // A server may cap `limit` below PAGE_SIZE, so only `total` can say a short page is the last.
        Ok(match total {
            Some(total) => page_len == 0 || items.len() as u64 >= total,
            None => page_len < PAGE_SIZE,
        })
    }
}

#[cfg(test)]
#[path = "pagination_tests.rs"]
mod tests;
