//! Group limits and approval.
use super::*;
use crate::{groups::threshold_allowed, Error};

fn try_create(s: &Setup, root: &BytesN<32>, members: u32, threshold: u32) -> Result<u32, Error> {
    match s.c.try_create_group(&s.company, &s.contractor, &s.token.address, &s.company_payout, &s.contractor_payout, root, &members, &threshold) {
        Ok(Ok(id)) => Ok(id),
        Err(Ok(e)) => Err(e),
        other => panic!("unexpected {other:?}"),
    }
}

#[test]
fn threshold_bounds() {
    let s = Setup::new();
    let r = root(&s.e);
    for (members, threshold, ok) in [
        (10, 1, false),
        (10, 2, true),
        (10, 3, false),
        (14, 2, true),
        (14, 3, false),
        (25, 2, true),
        (25, 5, true),
        (25, 6, false),
        (100, 20, true),
        (100, 21, false),
        (100, 0, false),
        (1024, 204, true),
        (1024, 205, false),
    ] {
        let result = try_create(&s, &r, members, threshold);
        if ok {
            assert!(result.is_ok(), "{members} members should accept {threshold}");
        } else {
            assert_eq!(result, Err(Error::BadThreshold), "{members} members should reject {threshold}");
        }
    }
}

#[test]
fn threshold_rule_matches_twenty_percent() {
    for members in 10..=1024u32 {
        for threshold in 0..=members {
            let expected = threshold >= 2 && threshold * 5 <= members;
            assert_eq!(threshold_allowed(members, threshold), expected);
        }
    }
}

#[test]
fn group_size_bounds() {
    let s = Setup::new();
    let r = root(&s.e);
    assert_eq!(try_create(&s, &r, 9, 2), Err(Error::BadGroupSize));
    assert_eq!(try_create(&s, &r, 0, 0), Err(Error::BadGroupSize));
    assert_eq!(try_create(&s, &r, 1025, 2), Err(Error::BadGroupSize));
    assert_eq!(try_create(&s, &r, u32::MAX, 2), Err(Error::BadGroupSize));
    assert!(try_create(&s, &r, 1024, 2).is_ok());
}

#[test]
fn root_must_be_canonical() {
    let s = Setup::new();
    let mut below = [
        0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
        0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x00,
    ];
    assert!(try_create(&s, &BytesN::from_array(&s.e, &below), 10, 2).is_ok());
    below[31] = 1; // r itself
    assert_eq!(try_create(&s, &BytesN::from_array(&s.e, &below), 10, 2), Err(Error::NotCanonical));
    assert_eq!(try_create(&s, &BytesN::from_array(&s.e, &[0xff; 32]), 10, 2), Err(Error::NotCanonical));
}

#[test]
fn ids_start_at_one_and_groups_start_pending() {
    let s = Setup::new();
    assert_eq!(s.group, 1);
    let id = try_create(&s, &root(&s.e), 10, 2).unwrap();
    assert_eq!(id, 2);
    assert!(!s.c.get_group(&id).approved);
}

#[test]
fn approval_must_match() {
    let s = Setup::new();
    let id = try_create(&s, &root(&s.e), 25, 3).unwrap();
    let (r, t, pay) = (root(&s.e), &s.token.address, &s.contractor_payout);
    let other_root = BytesN::from_array(&s.e, &[1; 32]);
    let stranger = Address::generate(&s.e);
    assert_eq!(s.c.try_approve_group(&id, &other_root, &3, t, pay), Err(Ok(Error::GroupMismatch)));
    assert_eq!(s.c.try_approve_group(&id, &r, &2, t, pay), Err(Ok(Error::GroupMismatch)));
    assert_eq!(s.c.try_approve_group(&id, &r, &3, &stranger, pay), Err(Ok(Error::GroupMismatch)));
    assert_eq!(s.c.try_approve_group(&id, &r, &3, t, &stranger), Err(Ok(Error::GroupMismatch)));
    assert_eq!(s.c.try_approve_group(&id, &r, &3, t, &s.company_payout), Err(Ok(Error::GroupMismatch)));
    assert!(!s.c.get_group(&id).approved);
    assert_eq!(s.c.try_approve_group(&99, &r, &3, t, pay), Err(Ok(Error::NotFound)));
    s.c.approve_group(&id, &r, &3, t, pay);
    assert!(s.c.get_group(&id).approved);
    assert_eq!(s.c.try_approve_group(&id, &r, &3, t, pay), Err(Ok(Error::AlreadyApproved)));
}

#[test]
fn payments_need_an_approved_group() {
    let s = Setup::new();
    let id = try_create(&s, &root(&s.e), 10, 2).unwrap();
    let r = s.c.try_create_payment(&id, &100, &50, &s.mailbox(), &WAIT, &(T0 + DEADLINE));
    assert_eq!(r, Err(Ok(Error::GroupNotApproved)));
}

#[test]
fn amounts() {
    let s = Setup::new();
    let try_amounts = |total: i128, wages: i128| s.c.try_create_payment(&1, &total, &wages, &s.mailbox(), &WAIT, &(T0 + DEADLINE));
    assert_eq!(try_amounts(100, 0), Err(Ok(Error::BadAmounts)));
    assert_eq!(try_amounts(100, -1), Err(Ok(Error::BadAmounts)));
    assert_eq!(try_amounts(100, 101), Err(Ok(Error::BadAmounts)));
    assert_eq!(try_amounts(-5, -10), Err(Ok(Error::BadAmounts)));
    assert_eq!(try_amounts(0, 0), Err(Ok(Error::BadAmounts)));
    assert!(try_amounts(100, 100).is_ok());
    assert!(try_amounts(100, 1).is_ok());
}
