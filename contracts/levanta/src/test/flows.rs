//! Full journeys with exact final balances.
extern crate std;

use super::*;
use crate::{
    events::{Frozen, HandRaised},
    storage::{Key, EXTEND_TO},
    Error, Group,
};
use soroban_sdk::{testutils::Events as _, Event};

const TOTAL: i128 = 10_000_000_000;
const WAGES: i128 = 6_000_000_000;

fn assert_balances(s: &Setup, mailbox: &Address, contract: i128, company: i128, contractor: i128) {
    assert_eq!(s.bal(mailbox), 0);
    assert_eq!(s.bal(&s.c.address), contract);
    assert_eq!(s.bal(&s.company_payout), company);
    assert_eq!(s.bal(&s.contractor_payout), contractor);
}

#[test]
fn paid_without_reports() {
    let s = Setup::new();
    let (id, m) = s.payment(TOTAL, WAGES);
    assert_eq!(s.status(id), Status::Created);
    s.deposit(&m, TOTAL);
    s.c.collect(&id);
    assert_eq!(s.status(id), Status::Funded);
    assert_balances(&s, &m, TOTAL, 0, 0);
    s.c.declare(&id);
    let p = s.get(id);
    assert_eq!((p.status, p.round, p.reports, p.wait_ends), (Status::Waiting, 1, 0, T0 + WAIT));
    s.skip(WAIT + 1);
    s.c.release(&id);
    assert_eq!(s.status(id), Status::Paid);
    assert_balances(&s, &m, 0, 0, TOTAL);
}

#[test]
fn one_report_is_not_enough() {
    let s = Setup::new();
    let (id, m) = s.funded(TOTAL, WAGES);
    s.c.declare(&id);
    assert_eq!(s.raise(id, 0), 1);
    assert_eq!(s.status(id), Status::Waiting);
    s.skip(WAIT + 1);
    s.c.release(&id);
    assert_balances(&s, &m, 0, 0, TOTAL);
}

#[test]
fn frozen_then_declared_again_and_paid() {
    let s = Setup::new();
    let (id, m) = s.funded(TOTAL, WAGES);
    s.freeze(id);
    assert_eq!(s.c.try_release(&id), Err(Ok(Error::BadStatus)));
    s.c.declare(&id);
    let p = s.get(id);
    assert_eq!((p.status, p.round, p.reports), (Status::Waiting, 2, 0));
    s.skip(WAIT + 1);
    s.c.release(&id);
    assert_balances(&s, &m, 0, 0, TOTAL);
}

#[test]
fn frozen_and_settled_by_contractor() {
    let s = Setup::new();
    let (id, m) = s.funded(TOTAL, WAGES);
    s.freeze(id);
    s.c.settle(&id);
    assert_eq!(s.status(id), Status::Settled);
    assert_balances(&s, &m, 0, WAGES, TOTAL - WAGES);
}

#[test]
fn wages_equal_to_total() {
    let s = Setup::new();
    let (id, m) = s.funded(TOTAL, TOTAL);
    s.freeze(id);
    s.c.settle(&id);
    assert_balances(&s, &m, 0, TOTAL, 0);
}

#[test]
fn three_rounds_then_settled_by_anyone_after_deadline() {
    let s = Setup::new();
    let (id, m) = s.funded(TOTAL, WAGES);
    for round in 1..=3 {
        s.freeze(id);
        assert_eq!(s.get(id).round, round);
    }
    assert_eq!(s.c.try_declare(&id), Err(Ok(Error::NoRoundsLeft)));
    s.at(s.get(id).deadline + 1);
    s.e.set_auths(&[]);
    s.c.settle(&id);
    assert!(s.e.auths().is_empty());
    assert_balances(&s, &m, 0, WAGES, TOTAL - WAGES);
}

#[test]
fn never_declared_is_refunded() {
    let s = Setup::new();
    let (id, m) = s.funded(TOTAL, WAGES);
    s.at(s.get(id).deadline + 1);
    s.c.refund(&id);
    assert_eq!(s.status(id), Status::Refunded);
    assert_balances(&s, &m, 0, TOTAL, 0);
}

#[test]
fn surplus_goes_back_to_company_on_collect() {
    let s = Setup::new();
    let (id, m) = s.payment(TOTAL, WAGES);
    s.deposit(&m, TOTAL + 123);
    s.c.collect(&id);
    assert_balances(&s, &m, TOTAL, 123, 0);
}

#[test]
fn incomplete_deposit_cannot_be_collected() {
    let s = Setup::new();
    let (id, m) = s.payment(TOTAL, WAGES);
    assert_eq!(s.c.try_collect(&id), Err(Ok(Error::InsufficientDeposit)));
    s.deposit(&m, TOTAL - 1);
    assert_eq!(s.c.try_collect(&id), Err(Ok(Error::InsufficientDeposit)));
    s.deposit(&m, 1);
    s.c.collect(&id);
    assert_balances(&s, &m, TOTAL, 0, 0);
}

#[test]
fn payments_are_kept_apart() {
    let s = Setup::new();
    let (a, ma) = s.funded(TOTAL, WAGES);
    let (b, mb) = s.funded(2 * TOTAL, WAGES);
    s.freeze(a);
    s.c.declare(&b);
    s.skip(WAIT + 1);
    s.c.release(&b);
    assert_eq!(s.bal(&s.c.address), TOTAL);
    s.c.settle(&a);
    assert_balances(&s, &ma, 0, WAGES, 2 * TOTAL + TOTAL - WAGES);
    assert_eq!(s.bal(&mb), 0);
}

#[test]
fn a_payment_ends_only_once() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, WAGES);
    assert_eq!(s.c.try_collect(&id), Err(Ok(Error::BadStatus)));
    s.c.declare(&id);
    s.skip(WAIT + 1);
    s.c.release(&id);
    s.at(s.get(id).deadline + 1);
    assert_eq!(s.c.try_release(&id), Err(Ok(Error::BadStatus)));
    assert_eq!(s.c.try_refund(&id), Err(Ok(Error::BadStatus)));
    assert_eq!(s.c.try_settle(&id), Err(Ok(Error::BadStatus)));
    assert_eq!(s.c.try_declare(&id), Err(Ok(Error::BadStatus)));
    assert_eq!(s.c.try_collect(&id), Err(Ok(Error::BadStatus)));
    assert_eq!(s.bal(&s.contractor_payout), TOTAL);

    let (id, _) = s.funded(TOTAL, WAGES);
    s.freeze(id);
    s.c.settle(&id);
    assert_eq!(s.c.try_settle(&id), Err(Ok(Error::BadStatus)));
    assert_eq!(s.c.try_declare(&id), Err(Ok(Error::BadStatus)));
}

#[test]
fn unknown_ids() {
    let s = Setup::new();
    assert_eq!(s.c.try_get_payment(&1), Err(Ok(Error::NotFound)));
    assert_eq!(s.c.try_get_group(&0), Err(Ok(Error::NotFound)));
    assert_eq!(s.c.try_get_group(&2), Err(Ok(Error::NotFound)));
    assert_eq!(s.c.try_collect(&7), Err(Ok(Error::NotFound)));
    assert_eq!(s.c.try_topic(&7), Err(Ok(Error::NotFound)));
    assert_eq!(s.c.try_create_payment(&9, &1, &1, &s.mailbox(), &WAIT, &(T0 + DAY)), Err(Ok(Error::NotFound)));
}

#[test]
fn stored_values() {
    let s = Setup::new();
    let g = s.c.get_group(&s.group);
    assert_eq!(
        g,
        Group {
            company: s.company.clone(),
            contractor: s.contractor.clone(),
            token: s.token.address.clone(),
            company_payout: s.company_payout.clone(),
            contractor_payout: s.contractor_payout.clone(),
            root: root(&s.e),
            members: 10,
            threshold: 2,
            approved: true,
        }
    );
    let (id, m) = s.payment(TOTAL, WAGES);
    assert_eq!(id, 1);
    assert_eq!(
        s.get(id),
        Payment { group: 1, total: TOTAL, wages: WAGES, mailbox: m, wait: WAIT, deadline: T0 + DEADLINE, round: 0, reports: 0, wait_ends: 0, status: Status::Created }
    );
    assert_eq!(s.payment(TOTAL, WAGES).0, 2);
}

#[test]
fn freezing_emits_hand_raised_then_frozen() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, WAGES);
    s.c.declare(&id);
    s.raise(id, 0);
    s.raise(id, 1);
    assert_eq!(
        s.e.events().all().filter_by_contract(&s.c.address),
        std::vec![
            HandRaised { payment: id, round: 1, reports: 2 }.to_xdr(&s.e, &s.c.address),
            Frozen { payment: id, round: 1 }.to_xdr(&s.e, &s.c.address),
        ]
    );
}

#[test]
fn raise_hand_cost() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, WAGES);
    s.c.declare(&id);
    s.raise(id, 0);
    let r = s.e.cost_estimate().resources();
    std::println!("raise_hand: {} instructions, {} memory bytes", r.instructions, r.mem_bytes);
    assert!(r.instructions < 60_000_000);
}

fn ttl(s: &Setup, key: &Key) -> u32 {
    s.e.as_contract(&s.c.address, || {
        use soroban_sdk::testutils::storage::Persistent as _;
        s.e.storage().persistent().get_ttl(key)
    })
}

fn instance_ttl(s: &Setup) -> u32 {
    s.e.as_contract(&s.c.address, || {
        use soroban_sdk::testutils::storage::Instance as _;
        s.e.storage().instance().get_ttl()
    })
}

/// 90 days plus two weeks, at 5 seconds per ledger.
const NEEDED: u32 = 104 * 17_280;

#[test]
fn entries_outlive_the_longest_payment() {
    let s = Setup::new();
    let (id, m) = s.funded(TOTAL, WAGES);
    s.c.declare(&id);
    let (_, code) = report(&s.e, id, 1, 0);
    s.raise(id, 0);
    for key in [Key::Group(1), Key::Payment(id), Key::Mailbox(m), Key::Code(id, code)] {
        assert!(ttl(&s, &key) >= NEEDED, "ttl too short");
        assert!(ttl(&s, &key) <= EXTEND_TO && EXTEND_TO < MAX_ENTRY_TTL);
    }
    assert!(instance_ttl(&s) >= NEEDED);

    // 100 days later every touch extends the payment, its group and the instance again.
    s.e.ledger().with_mut(|l| {
        l.sequence_number += 100 * 17_280;
        l.timestamp += 100 * DAY;
    });
    assert!(ttl(&s, &Key::Payment(id)) < NEEDED);
    s.skip(0);
    s.c.release(&id);
    assert!(ttl(&s, &Key::Payment(id)) >= NEEDED);
    assert!(ttl(&s, &Key::Group(1)) >= NEEDED);
    assert!(instance_ttl(&s) >= NEEDED);
}

/// The key fixed in the wasm is the one the alarm package publishes.
#[test]
fn verifying_key_matches_fixture() {
    let j = &fixtures().vk;
    let bytes = |k: &serde_json::Value| -> std::vec::Vec<u8> {
        let h = k.as_str().unwrap();
        (0..h.len() / 2).map(|i| u8::from_str_radix(&h[2 * i..2 * i + 2], 16).unwrap()).collect()
    };
    use crate::proof::{ALPHA as alpha, BETA as beta, DELTA as delta, GAMMA as gamma, IC as ic};
    assert_eq!(bytes(&j["alpha"]), alpha);
    assert_eq!(bytes(&j["beta"]), beta);
    assert_eq!(bytes(&j["gamma"]), gamma);
    assert_eq!(bytes(&j["delta"]), delta);
    let fixture_ic = j["ic"].as_array().unwrap();
    assert_eq!(fixture_ic.len(), 5);
    for (f, k) in fixture_ic.iter().zip(ic.iter()) {
        assert_eq!(bytes(f), k.to_vec());
    }
}
