//! Concurrent independent catalog reads, with heap-allocated HTTP futures.

use std::{
    future::{poll_fn, Future},
    pin::Pin,
    task::{Context, Poll},
};

pub(super) fn join2<A: Future, B: Future>(
    first: A,
    second: B,
) -> impl Future<Output = (A::Output, B::Output)> {
    let mut first = Box::pin(first);
    let mut second = Box::pin(second);
    let mut first_output = None;
    let mut second_output = None;
    poll_fn(move |context| {
        if first_output.is_none() {
            if let Poll::Ready(output) = first.as_mut().poll(context) {
                first_output = Some(output);
            }
        }
        if second_output.is_none() {
            if let Poll::Ready(output) = second.as_mut().poll(context) {
                second_output = Some(output);
            }
        }
        match (first_output.take(), second_output.take()) {
            (Some(first), Some(second)) => Poll::Ready((first, second)),
            (first, second) => {
                first_output = first;
                second_output = second;
                Poll::Pending
            }
        }
    })
}

pub(super) fn join3<A: Future, B: Future, C: Future>(
    first: A,
    second: B,
    third: C,
) -> impl Future<Output = (A::Output, B::Output, C::Output)> {
    let joined = join2(join2(first, second), third);
    async move {
        let ((first, second), third) = joined.await;
        (first, second, third)
    }
}

/// Like `join2`, but the first error ends both reads.
pub(super) fn try_join2<A, B, T, U, E>(
    first: A,
    second: B,
) -> impl Future<Output = Result<(T, U), E>>
where
    A: Future<Output = Result<T, E>>,
    B: Future<Output = Result<U, E>>,
{
    let mut first = Box::pin(first);
    let mut second = Box::pin(second);
    let mut first_output = None;
    let mut second_output = None;
    poll_fn(move |context| {
        if first_output.is_none() {
            if let Poll::Ready(output) = first.as_mut().poll(context) {
                first_output = Some(output?);
            }
        }
        if second_output.is_none() {
            if let Poll::Ready(output) = second.as_mut().poll(context) {
                second_output = Some(output?);
            }
        }
        match (first_output.take(), second_output.take()) {
            (Some(first), Some(second)) => Poll::Ready(Ok((first, second))),
            (first, second) => {
                first_output = first;
                second_output = second;
                Poll::Pending
            }
        }
    })
}

/// Runs at most `limit` reads at a time and starts the next one as soon as a slot is free.
/// Outputs keep the input order. The first error ends the whole set, and so does a
/// `still_wanted` that fails when any read makes progress.
pub(super) fn try_bounded<F, T, E>(
    limit: usize,
    reads: Vec<F>,
    still_wanted: impl Fn() -> Result<(), E>,
) -> impl Future<Output = Result<Vec<T>, E>>
where
    F: Future<Output = Result<T, E>>,
{
    let mut waiting = reads.into_iter();
    let mut running: Vec<(usize, Pin<Box<F>>)> = Vec::with_capacity(limit);
    let mut outputs: Vec<Option<T>> = Vec::new();
    poll_fn(move |context| loop {
        still_wanted()?;
        while running.len() < limit {
            let Some(read) = waiting.next() else { break };
            running.push((outputs.len(), Box::pin(read)));
            outputs.push(None);
        }
        if running.is_empty() {
            return Poll::Ready(Ok(outputs.drain(..).flatten().collect()));
        }
        if !take_finished(&mut running, &mut outputs, context)? {
            return Poll::Pending;
        }
    })
}

/// Moves finished outputs into their slots and reports whether any read finished.
fn take_finished<F, T, E>(
    running: &mut Vec<(usize, Pin<Box<F>>)>,
    outputs: &mut [Option<T>],
    context: &mut Context<'_>,
) -> Result<bool, E>
where
    F: Future<Output = Result<T, E>>,
{
    let before = running.len();
    let mut index = 0;
    while index < running.len() {
        if let Poll::Ready(output) = running[index].1.as_mut().poll(context) {
            let (slot, _) = running.swap_remove(index);
            outputs[slot] = Some(output?);
        } else {
            index += 1;
        }
    }
    Ok(running.len() < before)
}

#[cfg(test)]
#[path = "catalog_reads_tests.rs"]
mod tests;
