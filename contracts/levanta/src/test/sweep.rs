//! Money left in a mailbox goes back to the company, but never while it can still be collected.
use super::*;
use crate::Error;

const TOTAL: i128 = 1_000;

#[test]
fn full_deposit_still_collectable_is_not_swept() {
    let s = Setup::new();
    let (id, m) = s.payment(TOTAL, 1);
    s.deposit(&m, TOTAL);
    for t in [T0, T0 + DEADLINE - WAIT] {
        s.at(t);
        assert_eq!(s.c.try_sweep(&id), Err(Ok(Error::TooEarly)));
    }
    s.c.collect(&id);
    assert_eq!(s.bal(&s.c.address), TOTAL);
    assert_eq!(s.bal(&s.company_payout), 0);
}

#[test]
fn partial_deposit_before_deadline_waits() {
    let s = Setup::new();
    let (id, m) = s.payment(TOTAL, 1);
    s.deposit(&m, TOTAL - 1);
    assert_eq!(s.c.try_sweep(&id), Err(Ok(Error::TooEarly)));
    assert_eq!(s.bal(&m), TOTAL - 1);
}

/// As soon as `collect` is no longer possible: one second after the last moment a
/// declaration would still fit.
#[test]
fn partial_deposit_once_collect_is_impossible() {
    let s = Setup::new();
    let (id, m) = s.payment(TOTAL, 1);
    s.deposit(&m, TOTAL - 1);
    s.at(T0 + DEADLINE - WAIT + 1);
    assert_eq!(s.c.try_collect(&id), Err(Ok(Error::TooLate)));
    s.e.set_auths(&[]);
    assert_eq!(s.c.sweep(&id), TOTAL - 1);
    assert!(s.e.auths().is_empty());
    assert_eq!(s.bal(&m), 0);
    assert_eq!(s.bal(&s.company_payout), TOTAL - 1);
    assert_eq!(s.status(id), Status::Created);
}

#[test]
fn full_deposit_too_late_to_declare() {
    let s = Setup::new();
    let (id, m) = s.payment(TOTAL, 1);
    s.at(T0 + DEADLINE - WAIT + 1);
    s.deposit(&m, TOTAL + 5);
    assert_eq!(s.c.try_collect(&id), Err(Ok(Error::TooLate)));
    assert_eq!(s.c.sweep(&id), TOTAL + 5);
    assert_eq!(s.bal(&s.company_payout), TOTAL + 5);
    assert_eq!(s.c.try_sweep(&id), Err(Ok(Error::NothingToSweep)));
}

#[test]
fn late_deposit_while_funded_leaves_the_payment_alone() {
    let s = Setup::new();
    let (id, m) = s.funded(TOTAL, 1);
    s.deposit(&m, 70);
    assert_eq!(s.c.sweep(&id), 70);
    assert_eq!(s.bal(&s.c.address), TOTAL);
    assert_eq!(s.bal(&s.company_payout), 70);
    assert_eq!(s.status(id), Status::Funded);
    s.c.declare(&id);
    s.deposit(&m, 30);
    assert_eq!(s.c.sweep(&id), 30);
    s.skip(WAIT + 1);
    s.c.release(&id);
    assert_eq!(s.bal(&s.contractor_payout), TOTAL);
    assert_eq!(s.bal(&s.company_payout), 100);
}

#[test]
fn deposit_after_the_payment_ended() {
    let s = Setup::new();
    let (id, m) = s.funded(TOTAL, 1);
    s.at(T0 + DEADLINE + 1);
    s.c.refund(&id);
    s.deposit(&m, TOTAL);
    assert_eq!(s.c.sweep(&id), TOTAL);
    assert_eq!(s.bal(&s.company_payout), 2 * TOTAL);
    assert_eq!(s.bal(&s.c.address), 0);
    assert_eq!(s.status(id), Status::Refunded);
}

#[test]
fn nothing_to_sweep() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, 1);
    assert_eq!(s.c.try_sweep(&id), Err(Ok(Error::NothingToSweep)));
    assert_eq!(s.c.try_sweep(&42), Err(Ok(Error::NotFound)));
}
