//! Attacks on raise_hand.
use super::*;
use crate::{proof::topic, Error};

const R: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

fn add_r(e: &Env, x: &BytesN<32>) -> BytesN<32> {
    let mut a = x.to_array();
    let mut carry = 0u16;
    for i in (0..32).rev() {
        let s = a[i] as u16 + R[i] as u16 + carry;
        a[i] = s as u8;
        carry = s >> 8;
    }
    assert_eq!(carry, 0);
    BytesN::from_array(e, &a)
}

/// Payment 1 declared, in round 1.
fn waiting() -> Setup<'static> {
    let s = Setup::new();
    let (id, _) = s.funded(100, 50);
    assert_eq!(id, 1);
    s.c.declare(&id);
    s
}

#[test]
fn every_fixture_is_accepted() {
    let s = Setup::new();
    let (one, _) = s.funded(100, 50);
    let (two, _) = s.funded(100, 50);
    for round in 1..=3 {
        s.c.declare(&one);
        for member in 0..3 {
            let (proof, code) = report(&s.e, one, round, member);
            let r = s.c.try_raise_hand(&one, &proof, &code);
            // The third report arrives after the payment froze.
            assert_eq!(r, if member < 2 { Ok(Ok(member + 1)) } else { Err(Ok(Error::BadStatus)) });
        }
    }
    s.c.declare(&two);
    assert_eq!(s.raise(two, 0), 1);
    assert_eq!(s.raise(two, 1), 2);
    assert_eq!(s.status(two), Status::Frozen);
}

#[test]
fn topic_follows_payment_and_round() {
    let s = Setup::new();
    let (one, _) = s.funded(100, 50);
    let (two, _) = s.funded(100, 50);
    let t0 = s.c.topic(&one);
    s.c.declare(&one);
    let t1 = s.c.topic(&one);
    assert_ne!(t0, t1);
    assert_ne!(t1, s.c.topic(&two));
    assert_eq!(t1, s.e.as_contract(&s.c.address, || topic(&s.e, one, 1)));
}

#[test]
fn same_person_twice() {
    let s = waiting();
    let (proof, code) = report(&s.e, 1, 1, 0);
    s.c.raise_hand(&1, &proof, &code);
    assert_eq!(s.c.try_raise_hand(&1, &proof, &code), Err(Ok(Error::AlreadyReported)));
    assert_eq!(s.get(1).reports, 1);
}

#[test]
fn altered_code() {
    let s = waiting();
    let (proof, code) = report(&s.e, 1, 1, 0);
    let mut a = code.to_array();
    a[31] ^= 1;
    assert_eq!(s.c.try_raise_hand(&1, &proof, &BytesN::from_array(&s.e, &a)), Err(Ok(Error::InvalidProof)));
    assert_eq!(s.get(1).reports, 0);
}

#[test]
fn code_plus_r_is_rejected() {
    let s = waiting();
    let (proof, code) = report(&s.e, 1, 1, 0);
    let shifted = add_r(&s.e, &code);
    assert_eq!(s.c.try_raise_hand(&1, &proof, &shifted), Err(Ok(Error::NotCanonical)));
    s.c.raise_hand(&1, &proof, &code);
    assert_eq!(s.c.try_raise_hand(&1, &proof, &shifted), Err(Ok(Error::NotCanonical)));
    assert_eq!(s.get(1).reports, 1);
}

#[test]
fn proof_from_another_round() {
    let s = waiting();
    let (proof, code) = report(&s.e, 1, 2, 0);
    assert_eq!(s.c.try_raise_hand(&1, &proof, &code), Err(Ok(Error::InvalidProof)));
    // A round-1 proof is useless in round 2.
    s.raise(1, 0);
    s.raise(1, 1);
    let (proof, code) = report(&s.e, 1, 1, 2);
    s.c.declare(&1);
    assert_eq!(s.c.try_raise_hand(&1, &proof, &code), Err(Ok(Error::InvalidProof)));
}

#[test]
fn proof_from_another_payment() {
    let s = waiting();
    let (proof, code) = report(&s.e, 2, 1, 0);
    assert_eq!(s.c.try_raise_hand(&1, &proof, &code), Err(Ok(Error::InvalidProof)));
}

#[test]
fn person_outside_the_group() {
    let s = waiting();
    let (proof, code) = outsider(&s.e);
    assert_eq!(s.c.try_raise_hand(&1, &proof, &code), Err(Ok(Error::InvalidProof)));
}

#[test]
fn proof_for_another_contract() {
    let s = Setup::new();
    // Same setup, different address.
    let other = deploy_at(&s.e, &Address::generate(&s.e));
    let g = other.create_group(&s.company, &s.contractor, &s.token.address, &s.company_payout, &s.contractor_payout, &root(&s.e), &10, &2);
    other.approve_group(&g, &root(&s.e), &2, &s.token.address, &s.contractor_payout);
    let m = s.mailbox();
    let id = other.create_payment(&g, &100, &50, &m, &WAIT, &(T0 + DEADLINE));
    s.token.approve(&m, &other.address, &1000, &(SEQ0 + 1000));
    s.deposit(&m, 100);
    other.collect(&id);
    other.declare(&id);
    let (proof, code) = report(&s.e, 1, 1, 0);
    assert_eq!(other.try_raise_hand(&id, &proof, &code), Err(Ok(Error::InvalidProof)));
}

#[test]
fn proof_swapped_between_people() {
    let s = waiting();
    let (proof, _) = report(&s.e, 1, 1, 0);
    let (_, code) = report(&s.e, 1, 1, 1);
    assert_eq!(s.c.try_raise_hand(&1, &proof, &code), Err(Ok(Error::InvalidProof)));
}

#[test]
fn tampered_proof_fails_without_changes() {
    let s = waiting();
    let (proof, code) = report(&s.e, 1, 1, 0);
    let mut bad = proof.clone();
    let mut c = bad.c.to_array();
    c[63] ^= 1;
    bad.c = BytesN::from_array(&s.e, &c);
    assert!(s.c.try_raise_hand(&1, &bad, &code).is_err());
    let mut swapped = proof.clone();
    swapped.a = proof.c.clone();
    swapped.c = proof.a.clone();
    assert_eq!(s.c.try_raise_hand(&1, &swapped, &code), Err(Ok(Error::InvalidProof)));
    assert_eq!(s.get(1).reports, 0);
    // The real proof still works: failed attempts did not burn the code.
    s.c.raise_hand(&1, &proof, &code);
}

#[test]
fn only_while_waiting() {
    let s = Setup::new();
    let (id, m) = s.payment(100, 50);
    let (proof, code) = report(&s.e, 1, 1, 0);
    assert_eq!(s.c.try_raise_hand(&id, &proof, &code), Err(Ok(Error::BadStatus)));
    s.deposit(&m, 100);
    s.c.collect(&id);
    assert_eq!(s.c.try_raise_hand(&id, &proof, &code), Err(Ok(Error::BadStatus)));
    s.c.declare(&id);
    s.raise(id, 1);
    s.raise(id, 2);
    assert_eq!(s.c.try_raise_hand(&id, &proof, &code), Err(Ok(Error::BadStatus)));
    assert_eq!(s.c.try_raise_hand(&99, &proof, &code), Err(Ok(Error::NotFound)));
}

#[test]
fn reports_reset_each_round() {
    let s = waiting();
    s.raise(1, 0);
    s.raise(1, 1);
    s.c.declare(&1);
    assert_eq!(s.get(1).reports, 0);
    assert_eq!(s.raise(1, 2), 1);
    s.skip(WAIT + 1);
    s.c.release(&1);
    assert_eq!(s.status(1), Status::Paid);
}
