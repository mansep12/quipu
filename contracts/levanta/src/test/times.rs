//! One second before, exactly at, and one second after every time limit.
use super::*;
use crate::Error;

const TOTAL: i128 = 500;

#[test]
fn create_payment_wait_bounds() {
    let s = Setup::new();
    let try_wait = |wait: u64| s.c.try_create_payment(&1, &TOTAL, &1, &s.mailbox(), &wait, &(T0 + 60 * DAY));
    assert_eq!(try_wait(59), Err(Ok(Error::BadTimes)));
    assert!(try_wait(60).is_ok());
    assert!(try_wait(30 * DAY).is_ok());
    assert_eq!(try_wait(30 * DAY + 1), Err(Ok(Error::BadTimes)));
    assert_eq!(try_wait(0), Err(Ok(Error::BadTimes)));
    assert_eq!(try_wait(u64::MAX), Err(Ok(Error::BadTimes)));
}

#[test]
fn create_payment_deadline_bounds() {
    let s = Setup::new();
    let try_deadline = |deadline: u64| s.c.try_create_payment(&1, &TOTAL, &1, &s.mailbox(), &WAIT, &deadline);
    assert_eq!(try_deadline(T0 + WAIT - 1), Err(Ok(Error::BadTimes)));
    assert!(try_deadline(T0 + WAIT).is_ok());
    assert!(try_deadline(T0 + 90 * DAY).is_ok());
    assert_eq!(try_deadline(T0 + 90 * DAY + 1), Err(Ok(Error::BadTimes)));
    assert_eq!(try_deadline(0), Err(Ok(Error::BadTimes)));
    assert_eq!(try_deadline(u64::MAX), Err(Ok(Error::BadTimes)));
}

/// A payment is only funded while a declaration still fits before the deadline.
#[test]
fn collect_only_while_a_declaration_fits() {
    for (offset, ok) in [(DEADLINE - WAIT - 1, true), (DEADLINE - WAIT, true), (DEADLINE - WAIT + 1, false), (DEADLINE + 1, false)] {
        let s = Setup::new();
        let (id, m) = s.payment(TOTAL, 1);
        s.deposit(&m, TOTAL);
        s.at(T0 + offset);
        let r = s.c.try_collect(&id);
        if ok {
            assert_eq!(r, Ok(Ok(())));
            assert_eq!(s.c.try_declare(&id), Ok(Ok(())));
        } else {
            assert_eq!(r, Err(Ok(Error::TooLate)));
            assert_eq!(s.bal(&m), TOTAL);
            assert_eq!(s.c.sweep(&id), TOTAL);
        }
    }
}

#[test]
fn declare_only_if_the_wait_fits_before_deadline() {
    for (offset, ok) in [(DEADLINE - WAIT - 1, true), (DEADLINE - WAIT, true), (DEADLINE - WAIT + 1, false)] {
        let s = Setup::new();
        let (id, _) = s.funded(TOTAL, 1);
        s.at(T0 + offset);
        let r = s.c.try_declare(&id);
        if ok {
            assert_eq!(r, Ok(Ok(())));
            assert!(s.get(id).wait_ends <= s.get(id).deadline);
        } else {
            assert_eq!(r, Err(Ok(Error::TooLate)));
            assert_eq!(s.status(id), Status::Funded);
        }
    }
}

#[test]
fn raise_hand_until_wait_ends_inclusive() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, 1);
    s.c.declare(&id);
    let ends = s.get(id).wait_ends;
    s.at(ends - 1);
    assert_eq!(s.c.try_release(&id), Err(Ok(Error::TooEarly)));
    assert_eq!(s.raise(id, 0), 1);
    s.at(ends);
    assert_eq!(s.c.try_release(&id), Err(Ok(Error::TooEarly)));
    assert_eq!(s.raise(id, 1), 2);
    assert_eq!(s.status(id), Status::Frozen);
}

#[test]
fn release_only_after_wait_ends() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, 1);
    s.c.declare(&id);
    let ends = s.get(id).wait_ends;
    s.at(ends + 1);
    let (proof, code) = report(&s.e, id, 1, 0);
    assert_eq!(s.c.try_raise_hand(&id, &proof, &code), Err(Ok(Error::TooLate)));
    s.c.release(&id);
    assert_eq!(s.bal(&s.contractor_payout), TOTAL);
}

#[test]
fn refund_only_after_deadline() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, 1);
    for offset in [DEADLINE - 1, DEADLINE] {
        s.at(T0 + offset);
        assert_eq!(s.c.try_refund(&id), Err(Ok(Error::TooEarly)));
    }
    s.at(T0 + DEADLINE + 1);
    s.c.refund(&id);
    assert_eq!(s.bal(&s.company_payout), TOTAL);
}

#[test]
fn refund_never_applies_once_declared() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, 1);
    s.c.declare(&id);
    s.at(T0 + DEADLINE + 1);
    assert_eq!(s.c.try_refund(&id), Err(Ok(Error::BadStatus)));
    s.c.release(&id);
    assert_eq!(s.bal(&s.contractor_payout), TOTAL);
}

#[test]
fn settle_by_third_party_only_after_deadline() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, 100);
    s.freeze(id);
    for offset in [DEADLINE - 1, DEADLINE] {
        s.at(T0 + offset);
        s.e.set_auths(&[]);
        assert!(matches!(s.c.try_settle(&id), Err(Err(_))));
        assert_eq!(s.status(id), Status::Frozen);
    }
    s.at(T0 + DEADLINE + 1);
    s.c.settle(&id);
    assert!(s.e.auths().is_empty());
    assert_eq!(s.bal(&s.company_payout), 100);
    assert_eq!(s.bal(&s.contractor_payout), TOTAL - 100);
}
