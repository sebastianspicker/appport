use super::{try_bounded, try_join2};
use crate::application::test_support::run;
use std::{
    cell::{Cell, RefCell},
    future::pending,
    time::Duration,
};

#[test]
fn a_slow_read_does_not_delay_the_start_of_later_reads() {
    let started = RefCell::new(Vec::new());
    let running = Cell::new(0_usize);
    let most_running = Cell::new(0_usize);
    let reads: Vec<_> = (0..8_u64)
        .map(|index| {
            let (started, running, most_running) = (&started, &running, &most_running);
            async move {
                started.borrow_mut().push(index);
                running.set(running.get() + 1);
                most_running.set(most_running.get().max(running.get()));
                // The first read ends only after the last one has started.
                let mut turns = 0;
                while index == 0 && started.borrow().len() < 8 && turns < 10_000 {
                    turns += 1;
                    tokio::time::sleep(Duration::from_millis(1)).await;
                }
                tokio::time::sleep(Duration::from_millis(1)).await;
                running.set(running.get() - 1);
                Ok::<_, &str>((index, started.borrow().len()))
            }
        })
        .collect();

    let outputs = run(try_bounded(4, reads, || Ok(()))).expect("reads");

    assert_eq!(
        outputs.iter().map(|(index, _)| *index).collect::<Vec<_>>(),
        (0..8).collect::<Vec<_>>()
    );
    assert_eq!(outputs[0].1, 8);
    assert_eq!(most_running.get(), 4);
}

#[test]
fn the_first_error_ends_the_set_without_waiting_for_other_reads() {
    let started = Cell::new(0);
    let reads: Vec<_> = (0..8)
        .map(|index| {
            let started = &started;
            async move {
                started.set(started.get() + 1);
                if index == 1 {
                    return Err("denied");
                }
                pending::<Result<(), &str>>().await
            }
        })
        .collect();
    assert_eq!(run(try_bounded(4, reads, || Ok(()))), Err("denied"));
    assert!(started.get() <= 4);
}

#[test]
fn an_unwanted_set_starts_no_further_reads() {
    let started = Cell::new(0);
    let reads: Vec<_> = (0..8)
        .map(|_| {
            let started = &started;
            async move {
                started.set(started.get() + 1);
                tokio::time::sleep(Duration::from_millis(1)).await;
                Ok(())
            }
        })
        .collect();
    let result = run(try_bounded(2, reads, || {
        if started.get() < 3 {
            Ok(())
        } else {
            Err("signed out")
        }
    }));
    assert_eq!(result, Err("signed out"));
    assert!(started.get() <= 4);
}

#[test]
fn an_unwanted_set_ends_a_read_that_is_still_loading_pages() {
    let pages = Cell::new(0);
    let read = async {
        while pages.get() < 1_000 {
            pages.set(pages.get() + 1);
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        Ok(())
    };
    let result = run(try_bounded(2, vec![read], || {
        if pages.get() < 3 {
            Ok(())
        } else {
            Err("signed out")
        }
    }));
    assert_eq!(result, Err("signed out"));
}

#[test]
fn a_failed_read_ends_its_pair() {
    let failed = async { Err::<(), _>("inventory denied") };
    assert_eq!(
        run(try_join2(pending::<Result<(), _>>(), failed)),
        Err("inventory denied")
    );
}
