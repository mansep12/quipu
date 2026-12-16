//! Who must sign what. `env.auths()` checks the exact signers; `mock_auths` with the
//! wrong signer checks the call fails.
extern crate std;

use super::*;
use crate::Error;
use soroban_sdk::{
    testutils::{AuthorizedFunction, AuthorizedInvocation, MockAuth, MockAuthInvoke},
    IntoVal, Symbol, Val, Vec,
};

fn invocation(s: &Setup, who: &Address, name: &str, args: Vec<Val>) -> (Address, AuthorizedInvocation) {
    (
        who.clone(),
        AuthorizedInvocation {
            function: AuthorizedFunction::Contract((s.c.address.clone(), Symbol::new(&s.e, name), args)),
            sub_invocations: std::vec![],
        },
    )
}

fn mock<'a>(s: &'a Setup, who: &'a Address, name: &'a str, args: Vec<Val>) -> MockAuth<'a> {
    let invoke = std::boxed::Box::leak(std::boxed::Box::new(MockAuthInvoke { contract: &s.c.address, fn_name: name, args, sub_invokes: &[] }));
    MockAuth { address: who, invoke }
}

fn fails<T: core::fmt::Debug, E: core::fmt::Debug>(r: Result<T, E>) {
    assert!(r.is_err(), "expected failure, got {r:?}");
}

#[test]
fn create_group_needs_the_company() {
    let s = Setup::new();
    let r = root(&s.e);
    let args: Vec<Val> = (s.company.clone(), s.contractor.clone(), s.token.address.clone(), s.company_payout.clone(), s.contractor_payout.clone(), r.clone(), 10u32, 2u32).into_val(&s.e);
    let call = || s.c.try_create_group(&s.company, &s.contractor, &s.token.address, &s.company_payout, &s.contractor_payout, &r, &10, &2);

    s.e.mock_auths(&[mock(&s, &s.contractor, "create_group", args.clone())]);
    fails(call());
    s.e.set_auths(&[]);
    fails(call());

    s.e.mock_auths(&[mock(&s, &s.company, "create_group", args.clone())]);
    assert_eq!(call(), Ok(Ok(2)));
    assert_eq!(s.e.auths(), std::vec![invocation(&s, &s.company, "create_group", args)]);
}

#[test]
fn approve_group_needs_the_contractor() {
    let s = Setup::new();
    s.c.create_group(&s.company, &s.contractor, &s.token.address, &s.company_payout, &s.contractor_payout, &root(&s.e), &10, &2);
    let args: Vec<Val> = (2u32, root(&s.e), 2u32, s.token.address.clone(), s.contractor_payout.clone()).into_val(&s.e);
    let call = || s.c.try_approve_group(&2, &root(&s.e), &2, &s.token.address, &s.contractor_payout);

    s.e.mock_auths(&[mock(&s, &s.company, "approve_group", args.clone())]);
    fails(call());
    s.e.set_auths(&[]);
    fails(call());
    assert!(!s.c.get_group(&2).approved);

    s.e.mock_auths(&[mock(&s, &s.contractor, "approve_group", args.clone())]);
    assert_eq!(call(), Ok(Ok(())));
    assert_eq!(s.e.auths(), std::vec![invocation(&s, &s.contractor, "approve_group", args)]);
}

#[test]
fn create_payment_needs_company_and_mailbox() {
    let s = Setup::new();
    let m = s.mailbox();
    let deadline = T0 + DEADLINE;
    let args: Vec<Val> = (1u32, 100i128, 50i128, m.clone(), WAIT, deadline).into_val(&s.e);
    let call = || s.c.try_create_payment(&1, &100, &50, &m, &WAIT, &deadline);

    s.e.mock_auths(&[mock(&s, &s.company, "create_payment", args.clone())]);
    fails(call());
    s.e.mock_auths(&[mock(&s, &m, "create_payment", args.clone())]);
    fails(call());
    s.e.mock_auths(&[mock(&s, &s.contractor, "create_payment", args.clone()), mock(&s, &m, "create_payment", args.clone())]);
    fails(call());

    s.e.mock_auths(&[mock(&s, &s.company, "create_payment", args.clone()), mock(&s, &m, "create_payment", args.clone())]);
    assert_eq!(call(), Ok(Ok(1)));
    assert_eq!(
        s.e.auths(),
        std::vec![invocation(&s, &s.company, "create_payment", args.clone()), invocation(&s, &m, "create_payment", args)]
    );
}

/// An attacker with its own approved group points a payment at a victim's mailbox,
/// which already gave this contract an allowance.
#[test]
fn mailbox_hijack() {
    let s = Setup::new();
    let (victim, m) = s.payment(1_000, 1);
    let attacker = Address::generate(&s.e);
    let g = s.c.create_group(&attacker, &attacker, &s.token.address, &attacker, &attacker, &root(&s.e), &10, &2);
    s.c.approve_group(&g, &root(&s.e), &2, &s.token.address, &attacker);

    // A fresh mailbox that is not registered yet: the attacker cannot sign for it.
    let fresh = s.mailbox();
    s.deposit(&fresh, 1_000);
    for target in [&fresh, &m] {
        let args: Vec<Val> = (g, 1_000i128, 1i128, target.clone(), WAIT, T0 + DEADLINE).into_val(&s.e);
        s.e.mock_auths(&[mock(&s, &attacker, "create_payment", args)]);
        fails(s.c.try_create_payment(&g, &1_000, &1, target, &WAIT, &(T0 + DEADLINE)));
    }
    // Even holding the mailbox key, a used mailbox cannot back a second payment.
    s.e.mock_all_auths();
    assert_eq!(s.c.try_create_payment(&g, &1_000, &1, &m, &WAIT, &(T0 + DEADLINE)), Err(Ok(Error::MailboxUsed)));

    s.deposit(&m, 1_000);
    s.c.collect(&victim);
    assert_eq!(s.bal(&attacker), 0);
    assert_eq!(s.bal(&fresh), 1_000);
    assert_eq!(s.bal(&s.c.address), 1_000);
}

#[test]
fn mailbox_reuse() {
    let s = Setup::new();
    let (id, m) = s.funded(100, 1);
    let again = || s.c.try_create_payment(&1, &100, &1, &m, &WAIT, &(s.now() + DEADLINE));
    assert_eq!(again(), Err(Ok(Error::MailboxUsed)));
    s.c.declare(&id);
    s.skip(WAIT + 1);
    s.c.release(&id);
    assert_eq!(again(), Err(Ok(Error::MailboxUsed)));
    // Another company's group cannot reuse it either.
    let other = Address::generate(&s.e);
    let g = s.c.create_group(&other, &s.contractor, &s.token.address, &other, &s.contractor_payout, &root(&s.e), &10, &2);
    s.c.approve_group(&g, &root(&s.e), &2, &s.token.address, &s.contractor_payout);
    assert_eq!(s.c.try_create_payment(&g, &100, &1, &m, &WAIT, &(s.now() + DEADLINE)), Err(Ok(Error::MailboxUsed)));
}

#[test]
fn declare_needs_the_contractor() {
    let s = Setup::new();
    let (id, _) = s.funded(100, 1);
    let args: Vec<Val> = (id,).into_val(&s.e);
    for who in [&s.company, &s.contractor_payout, &Address::generate(&s.e)] {
        s.e.mock_auths(&[mock(&s, who, "declare", args.clone())]);
        fails(s.c.try_declare(&id));
    }
    s.e.set_auths(&[]);
    fails(s.c.try_declare(&id));
    assert_eq!(s.status(id), Status::Funded);

    s.e.mock_auths(&[mock(&s, &s.contractor, "declare", args.clone())]);
    assert_eq!(s.c.try_declare(&id), Ok(Ok(())));
    assert_eq!(s.e.auths(), std::vec![invocation(&s, &s.contractor, "declare", args)]);
}

#[test]
fn settle_before_deadline_needs_the_contractor() {
    let s = Setup::new();
    let (id, _) = s.funded(100, 40);
    s.freeze(id);
    s.at(T0 + DEADLINE);
    let args: Vec<Val> = (id,).into_val(&s.e);
    for who in [&s.company, &s.company_payout, &s.contractor_payout] {
        s.e.mock_auths(&[mock(&s, who, "settle", args.clone())]);
        fails(s.c.try_settle(&id));
    }
    assert_eq!(s.status(id), Status::Frozen);
    s.e.mock_auths(&[mock(&s, &s.contractor, "settle", args.clone())]);
    assert_eq!(s.c.try_settle(&id), Ok(Ok(())));
    assert_eq!(s.e.auths(), std::vec![invocation(&s, &s.contractor, "settle", args)]);
    assert_eq!(s.bal(&s.company_payout), 40);
    assert_eq!(s.bal(&s.contractor_payout), 60);
}

/// collect, raise_hand, release, refund and sweep work with no signature at all.
#[test]
fn open_functions_need_no_signature() {
    let s = Setup::new();
    let (a, ma) = s.payment(100, 1);
    let (b, mb) = s.payment(100, 1);
    s.deposit(&ma, 100);
    s.deposit(&mb, 100);
    s.e.set_auths(&[]);
    s.c.collect(&a);
    assert!(s.e.auths().is_empty());
    s.c.collect(&b);

    s.e.mock_all_auths();
    s.c.declare(&a);
    s.deposit(&ma, 5);
    s.e.set_auths(&[]);
    s.raise(a, 0);
    assert!(s.e.auths().is_empty());
    assert_eq!(s.c.sweep(&a), 5);
    s.skip(WAIT + 1);
    s.c.release(&a);
    assert!(s.e.auths().is_empty());
    s.at(T0 + DEADLINE + 1);
    s.c.refund(&b);
    assert!(s.e.auths().is_empty());
    assert_eq!(s.bal(&s.contractor_payout), 100);
    assert_eq!(s.bal(&s.company_payout), 105);
}
