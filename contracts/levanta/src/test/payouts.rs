//! A payout account that cannot receive never holds the other party's money, and
//! nothing leaves the contract unless the token really moved it. Includes the
//! independent review's findings, inverted to show the fix.
extern crate std;

use super::*;
use crate::{
    events::{Claimed, Owed, Settled},
    storage::Key,
    Error,
};
use soroban_sdk::{contract, contractimpl, contracttype, testutils::Events as _, Event};

const TOTAL: i128 = 1_000;
const WAGES: i128 = 100;

/// Review F1, fixed: a frozen company payout no longer blocks the contractor.
#[test]
fn settle_pays_contractor_while_company_cannot_receive() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, WAGES);
    s.freeze(id);
    s.receiving(&s.company_payout, false);
    s.c.settle(&id);
    assert_eq!(
        s.e.events().all().filter_by_contract(&s.c.address),
        std::vec![
            Owed { payment: id, to_company: WAGES, to_contractor: 0 }.to_xdr(&s.e, &s.c.address),
            Settled { payment: id, to_company: 0, to_contractor: TOTAL - WAGES }.to_xdr(&s.e, &s.c.address),
        ]
    );
    assert_eq!(s.status(id), Status::Settled);
    assert_eq!(s.bal(&s.contractor_payout), TOTAL - WAGES);
    assert_eq!(s.owed(id), (WAGES, 0));
    assert_eq!(s.bal(&s.c.address), WAGES);

    // Still blocked: nothing is sent and nothing is lost.
    assert_eq!(s.c.claim(&id), 0);
    assert_eq!(s.owed(id), (WAGES, 0));

    s.receiving(&s.company_payout, true);
    s.e.set_auths(&[]);
    assert_eq!(s.c.claim(&id), WAGES);
    assert!(s.e.auths().is_empty());
    assert_eq!(
        s.e.events().all().filter_by_contract(&s.c.address),
        std::vec![
            Owed { payment: id, to_company: 0, to_contractor: 0 }.to_xdr(&s.e, &s.c.address),
            Claimed { payment: id, to_company: WAGES, to_contractor: 0 }.to_xdr(&s.e, &s.c.address),
        ]
    );
    assert_eq!(s.bal(&s.company_payout), WAGES);
    assert_eq!(s.bal(&s.c.address), 0);
    assert_eq!(s.owed(id), (0, 0));
    assert_eq!(s.c.try_claim(&id), Err(Ok(Error::NothingOwed)));
    assert_eq!(s.c.try_settle(&id), Err(Ok(Error::BadStatus)));
}

#[test]
fn release_to_a_blocked_contractor_is_owed() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, WAGES);
    s.c.declare(&id);
    s.skip(WAIT + 1);
    s.receiving(&s.contractor_payout, false);
    s.c.release(&id);
    assert_eq!(s.status(id), Status::Paid);
    assert_eq!(s.owed(id), (0, TOTAL));
    assert_eq!(s.c.try_release(&id), Err(Ok(Error::BadStatus)));
    s.receiving(&s.contractor_payout, true);
    assert_eq!(s.c.claim(&id), TOTAL);
    assert_eq!(s.bal(&s.contractor_payout), TOTAL);
    assert_eq!(s.bal(&s.c.address), 0);
}

#[test]
fn refund_to_a_blocked_company_is_owed() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, WAGES);
    s.at(T0 + DEADLINE + 1);
    s.receiving(&s.company_payout, false);
    s.c.refund(&id);
    assert_eq!((s.status(id), s.owed(id)), (Status::Refunded, (TOTAL, 0)));
    s.receiving(&s.company_payout, true);
    assert_eq!(s.c.claim(&id), TOTAL);
    assert_eq!(s.bal(&s.company_payout), TOTAL);
}

#[test]
fn both_blocked_then_claimed_one_at_a_time() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, WAGES);
    let (other, _) = s.funded(TOTAL, WAGES);
    s.freeze(id);
    s.receiving(&s.company_payout, false);
    s.receiving(&s.contractor_payout, false);
    s.c.settle(&id);
    assert_eq!(s.owed(id), (WAGES, TOTAL - WAGES));
    s.receiving(&s.contractor_payout, true);
    assert_eq!(s.c.claim(&id), TOTAL - WAGES);
    assert_eq!(s.owed(id), (WAGES, 0));
    // Claims never touch another payment's money.
    assert_eq!(s.bal(&s.c.address), TOTAL + WAGES);
    assert_eq!(s.c.try_claim(&other), Err(Ok(Error::NothingOwed)));
    s.receiving(&s.company_payout, true);
    assert_eq!(s.c.claim(&id), WAGES);
    assert_eq!(s.bal(&s.c.address), TOTAL);
}

#[test]
fn claim_and_owed_need_an_existing_payment() {
    let s = Setup::new();
    assert_eq!(s.c.try_claim(&9), Err(Ok(Error::NotFound)));
    assert_eq!(s.c.try_owed(&9), Err(Ok(Error::NotFound)));
    let (id, _) = s.funded(TOTAL, WAGES);
    assert_eq!(s.owed(id), (0, 0));
    assert_eq!(s.c.try_claim(&id), Err(Ok(Error::NothingOwed)));
}

/// A blocked company payout or a stranger's dust never blocks the collection.
#[test]
fn surplus_that_cannot_be_returned_stays_in_the_mailbox() {
    let s = Setup::new();
    let (id, m) = s.payment(TOTAL, WAGES);
    s.deposit(&m, TOTAL + 3);
    s.receiving(&s.company_payout, false);
    s.c.collect(&id);
    assert_eq!(s.status(id), Status::Funded);
    assert_eq!(s.bal(&s.c.address), TOTAL);
    assert_eq!(s.bal(&m), 3);
    assert!(s.c.try_sweep(&id).is_err());
    s.receiving(&s.company_payout, true);
    assert_eq!(s.c.sweep(&id), 3);
    assert_eq!(s.bal(&s.company_payout), 3);
}

/// Review F2, fixed: a payment can no longer be funded once no declaration fits.
#[test]
fn late_collect_is_refused_and_swept() {
    let s = Setup::new();
    let (id, m) = s.payment(TOTAL, WAGES);
    s.at(T0 + DEADLINE - WAIT + 1);
    s.deposit(&m, TOTAL);
    assert_eq!(s.c.try_collect(&id), Err(Ok(Error::TooLate)));
    assert_eq!(s.c.sweep(&id), TOTAL);
    assert_eq!(s.bal(&s.company_payout), TOTAL);
}

/// Review F3, a known limit: `members` is declared, not proven. A 10-person root is
/// accepted as 1,024 members with threshold 204. The app must compare list and root.
#[test]
fn members_is_not_bound_to_root() {
    let s = Setup::new();
    let g = s.c.create_group(&s.company, &s.contractor, &s.token.address, &s.company_payout, &s.contractor_payout, &root(&s.e), &1024, &204);
    s.c.approve_group(&g, &root(&s.e), &204, &s.token.address, &s.contractor_payout);
}

/// An archived used-code entry is not read as unused.
#[test]
fn archived_code_entry_is_not_reusable() {
    let s = Setup::new();
    let (id, _) = s.funded(TOTAL, WAGES);
    s.c.declare(&id);
    let (proof, code) = report(&s.e, id, 1, 0);
    s.c.raise_hand(&id, &proof, &code);
    // Ledgers pass the code entry's TTL while the clock stays inside the wait.
    let addr = s.c.address.clone();
    s.e.as_contract(&addr, || {
        let p = s.e.storage().persistent();
        p.extend_ttl(&Key::Payment(id), 3_000_000, 3_000_000);
        p.extend_ttl(&Key::Group(1), 3_000_000, 3_000_000);
        s.e.storage().instance().extend_ttl(3_000_000, 3_000_000);
    });
    s.e.ledger().with_mut(|l| l.sequence_number += crate::storage::EXTEND_TO + 10);
    assert!(s.c.try_raise_hand(&id, &proof, &code).is_err());
}

/// A token that can lie about moving money or trap on transfer.
#[contract]
pub struct FakeToken;

#[contracttype]
enum FakeKey {
    Mode,
    Balance(Address),
}

const HONEST: u32 = 0;
const LIES: u32 = 1;
const TRAPS: u32 = 2;

fn fake_bal(e: &Env, id: &Address) -> i128 {
    e.storage().instance().get(&FakeKey::Balance(id.clone())).unwrap_or(0)
}

fn fake_move(e: &Env, from: &Address, to: &Address, amount: i128) {
    let s = e.storage().instance();
    s.set(&FakeKey::Balance(from.clone()), &(fake_bal(e, from) - amount));
    s.set(&FakeKey::Balance(to.clone()), &(fake_bal(e, to) + amount));
}

#[contractimpl]
impl FakeToken {
    pub fn set_mode(e: Env, mode: u32) {
        e.storage().instance().set(&FakeKey::Mode, &mode);
    }
    pub fn mint(e: Env, to: Address, amount: i128) {
        e.storage().instance().set(&FakeKey::Balance(to.clone()), &(fake_bal(&e, &to) + amount));
    }
    pub fn balance(e: Env, id: Address) -> i128 {
        fake_bal(&e, &id)
    }
    pub fn transfer_from(e: Env, _spender: Address, from: Address, to: Address, amount: i128) {
        if e.storage().instance().get(&FakeKey::Mode) != Some(LIES) {
            fake_move(&e, &from, &to, amount);
        }
    }
    pub fn transfer(e: Env, from: Address, to: Address, amount: i128) {
        if e.storage().instance().get(&FakeKey::Mode) == Some(TRAPS) {
            panic!("trap");
        }
        fake_move(&e, &from, &to, amount);
    }
}

fn fake_setup<'a>(s: &Setup<'a>) -> (FakeTokenClient<'a>, u32, Address) {
    let fake = FakeTokenClient::new(&s.e, &s.e.register(FakeToken, ()));
    let g = s.c.create_group(&s.company, &s.contractor, &fake.address, &s.company_payout, &s.contractor_payout, &root(&s.e), &10, &2);
    s.c.approve_group(&g, &root(&s.e), &2, &fake.address, &s.contractor_payout);
    let m = Address::generate(&s.e);
    (fake, g, m)
}

#[test]
fn collect_checks_that_the_money_arrived() {
    let s = Setup::new();
    let (fake, g, m) = fake_setup(&s);
    let id = s.c.create_payment(&g, &TOTAL, &WAGES, &m, &WAIT, &(T0 + DEADLINE));
    fake.mint(&m, &TOTAL);
    fake.set_mode(&LIES);
    assert_eq!(s.c.try_collect(&id), Err(Ok(Error::InsufficientDeposit)));
    assert_eq!(s.status(id), Status::Created);
    fake.set_mode(&HONEST);
    s.c.collect(&id);
    assert_eq!(fake.balance(&s.c.address), TOTAL);
}

#[test]
fn a_trapping_token_still_ends_the_payment() {
    let s = Setup::new();
    let (fake, g, m) = fake_setup(&s);
    let id = s.c.create_payment(&g, &TOTAL, &WAGES, &m, &WAIT, &(T0 + DEADLINE));
    fake.mint(&m, &TOTAL);
    s.c.collect(&id);
    s.c.declare(&id);
    s.skip(WAIT + 1);
    fake.set_mode(&TRAPS);
    s.c.release(&id);
    assert_eq!((s.status(id), s.owed(id)), (Status::Paid, (0, TOTAL)));
    assert_eq!(s.c.claim(&id), 0);
    fake.set_mode(&HONEST);
    assert_eq!(s.c.claim(&id), TOTAL);
    assert_eq!(fake.balance(&s.contractor_payout), TOTAL);
    assert_eq!(fake.balance(&s.c.address), 0);
}
