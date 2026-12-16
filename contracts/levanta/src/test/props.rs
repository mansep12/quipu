//! Random sequences of calls and time jumps, checked against a small model of the
//! rules. After every step: the contract holds exactly the money of its open
//! payments, every payout matches, no money appears or disappears, and an ended
//! payment never changes again.
extern crate std;

use super::*;
use crate::Error;
use proptest::prelude::*;
use std::{collections::HashSet, vec::Vec as V};

#[derive(Debug, Clone)]
enum Op {
    Create { total: i128, wages_pct: i128, wait: u64, extra: u64 },
    Deposit { p: usize, kind: u8 },
    Collect(usize),
    Sweep(usize),
    Declare(usize),
    Raise(usize, u32),
    Release(usize),
    Settle(usize),
    Refund(usize),
    Skip(u64),
}

fn op() -> impl Strategy<Value = Op> {
    let p = 0..4usize;
    prop_oneof![
        1 => (1..1_000_000i128, 1..=100i128, prop::sample::select(std::vec![60u64, 3_600, DAY]), prop::sample::select(std::vec![0u64, 1, 3_600, 5 * DAY, 60 * DAY]))
            .prop_map(|(total, wages_pct, wait, extra)| Op::Create { total, wages_pct, wait, extra }),
        3 => (p.clone(), 0..8u8).prop_map(|(p, kind)| Op::Deposit { p, kind }),
        4 => p.clone().prop_map(Op::Collect),
        1 => p.clone().prop_map(Op::Sweep),
        4 => p.clone().prop_map(Op::Declare),
        4 => (p.clone(), 0..4u32).prop_map(|(p, m)| Op::Raise(p, m)),
        2 => p.clone().prop_map(Op::Release),
        2 => p.clone().prop_map(Op::Settle),
        1 => p.prop_map(Op::Refund),
        3 => prop::sample::select(std::vec![0u64, 1, 59, 60, 61, 3_600, 3_601, DAY, 3 * DAY, 10 * DAY]).prop_map(Op::Skip),
    ]
}

struct Model {
    id: u32,
    mailbox: Address,
    total: i128,
    wages: i128,
    wait: u64,
    deadline: u64,
    status: Status,
    round: u32,
    reports: u32,
    wait_ends: u64,
    used: HashSet<(u32, u32)>,
}

fn open(s: Status) -> bool {
    matches!(s, Status::Funded | Status::Waiting | Status::Frozen)
}

fn result<T, C: core::fmt::Debug, I: core::fmt::Debug>(r: Result<Result<T, C>, Result<Error, I>>) -> Result<T, Error> {
    match r {
        Ok(Ok(v)) => Ok(v),
        Err(Ok(e)) => Err(e),
        other => panic!("unexpected host failure: {:?}", other.err()),
    }
}

fn run(ops: V<Op>) -> V<Status> {
    let s = Setup::new();
    let mut ps: V<Model> = V::new();
    let (mut minted, mut company, mut contractor) = (0i128, 0i128, 0i128);

    for op in ops {
        let now = s.now();
        let pick = |i: usize, ps: &V<Model>| if ps.is_empty() { None } else { Some(i % ps.len()) };
        match op {
            Op::Create { total, wages_pct, wait, extra } => {
                if ps.len() >= 3 {
                    continue;
                }
                let wages = (total * wages_pct / 100).max(1);
                let deadline = (now + wait + extra).min(now + 90 * DAY);
                let mailbox = s.mailbox();
                let id = s.c.create_payment(&s.group, &total, &wages, &mailbox, &wait, &deadline);
                assert_eq!(id as usize, ps.len() + 1);
                ps.push(Model { id, mailbox, total, wages, wait, deadline, status: Status::Created, round: 0, reports: 0, wait_ends: 0, used: HashSet::new() });
            }
            Op::Deposit { p, kind } => {
                let Some(i) = pick(p, &ps) else { continue };
                let m = &ps[i];
                let amount = match kind { 5 => (m.total - 1).max(1), 6 => m.total + 7, 7 => 1, _ => m.total };
                s.deposit(&m.mailbox, amount);
                minted += amount;
            }
            Op::Collect(p) => {
                let Some(i) = pick(p, &ps) else { continue };
                let m = &mut ps[i];
                let balance = s.bal(&m.mailbox);
                let expected = if m.status != Status::Created {
                    Err(Error::BadStatus)
                } else if now > m.deadline {
                    Err(Error::TooLate)
                } else if balance < m.total {
                    Err(Error::InsufficientDeposit)
                } else {
                    Ok(())
                };
                assert_eq!(result(s.c.try_collect(&m.id)), expected);
                if expected.is_ok() {
                    m.status = Status::Funded;
                    company += balance - m.total;
                }
            }
            Op::Sweep(p) => {
                let Some(i) = pick(p, &ps) else { continue };
                let m = &ps[i];
                let balance = s.bal(&m.mailbox);
                let expected = if m.status == Status::Created && now <= m.deadline {
                    Err(Error::TooEarly)
                } else if balance == 0 {
                    Err(Error::NothingToSweep)
                } else {
                    Ok(balance)
                };
                assert_eq!(result(s.c.try_sweep(&m.id)), expected);
                if expected.is_ok() {
                    company += balance;
                }
            }
            Op::Declare(p) => {
                let Some(i) = pick(p, &ps) else { continue };
                let m = &mut ps[i];
                let expected = if !matches!(m.status, Status::Funded | Status::Frozen) {
                    Err(Error::BadStatus)
                } else if m.round >= 3 {
                    Err(Error::NoRoundsLeft)
                } else if now + m.wait > m.deadline {
                    Err(Error::TooLate)
                } else {
                    Ok(())
                };
                assert_eq!(result(s.c.try_declare(&m.id)), expected);
                if expected.is_ok() {
                    m.round += 1;
                    m.reports = 0;
                    m.wait_ends = now + m.wait;
                    m.status = Status::Waiting;
                }
            }
            Op::Raise(p, member) => {
                let Some(i) = pick(p, &ps) else { continue };
                let m = &mut ps[i];
                let fixture = try_report(&s.e, m.id, m.round, member);
                let (proof, code) = fixture.clone().unwrap_or_else(|| outsider(&s.e));
                let expected = if m.status != Status::Waiting {
                    Err(Error::BadStatus)
                } else if now > m.wait_ends {
                    Err(Error::TooLate)
                } else if fixture.is_some() && m.used.contains(&(m.round, member)) {
                    Err(Error::AlreadyReported)
                } else if fixture.is_none() {
                    Err(Error::InvalidProof)
                } else {
                    Ok(m.reports + 1)
                };
                assert_eq!(result(s.c.try_raise_hand(&m.id, &proof, &code)), expected);
                if let Ok(n) = expected {
                    m.used.insert((m.round, member));
                    m.reports = n;
                    if n >= 2 {
                        m.status = Status::Frozen;
                    }
                }
            }
            Op::Release(p) => {
                let Some(i) = pick(p, &ps) else { continue };
                let m = &mut ps[i];
                let expected = if m.status != Status::Waiting {
                    Err(Error::BadStatus)
                } else if now <= m.wait_ends {
                    Err(Error::TooEarly)
                } else {
                    Ok(())
                };
                assert_eq!(result(s.c.try_release(&m.id)), expected);
                if expected.is_ok() {
                    m.status = Status::Paid;
                    contractor += m.total;
                }
            }
            Op::Settle(p) => {
                let Some(i) = pick(p, &ps) else { continue };
                let m = &mut ps[i];
                let expected = if m.status != Status::Frozen { Err(Error::BadStatus) } else { Ok(()) };
                assert_eq!(result(s.c.try_settle(&m.id)), expected);
                if expected.is_ok() {
                    m.status = Status::Settled;
                    company += m.wages;
                    contractor += m.total - m.wages;
                }
            }
            Op::Refund(p) => {
                let Some(i) = pick(p, &ps) else { continue };
                let m = &mut ps[i];
                let expected = if m.status != Status::Funded {
                    Err(Error::BadStatus)
                } else if now <= m.deadline {
                    Err(Error::TooEarly)
                } else {
                    Ok(())
                };
                assert_eq!(result(s.c.try_refund(&m.id)), expected);
                if expected.is_ok() {
                    m.status = Status::Refunded;
                    company += m.total;
                }
            }
            Op::Skip(secs) => s.skip(secs),
        }

        // The contract holds exactly what its open payments owe, never less.
        let owed: i128 = ps.iter().filter(|m| open(m.status)).map(|m| m.total).sum();
        assert_eq!(s.bal(&s.c.address), owed);
        assert_eq!(s.bal(&s.company_payout), company);
        assert_eq!(s.bal(&s.contractor_payout), contractor);
        let in_mailboxes: i128 = ps.iter().map(|m| s.bal(&m.mailbox)).sum();
        assert_eq!(minted, owed + in_mailboxes + company + contractor);
        for m in &ps {
            let p = s.get(m.id);
            assert_eq!((p.status, p.round, p.reports), (m.status, m.round, m.reports));
            if p.status == Status::Waiting {
                assert_eq!(p.wait_ends, m.wait_ends);
                assert!(p.wait_ends <= p.deadline);
            }
        }
    }
    ps.iter().map(|m| m.status).collect()
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]
    #[test]
    fn random_sequences_keep_the_money_rules(ops in prop::collection::vec(op(), 1..100)) {
        run(ops);
    }
}

/// A hand-written sequence that reaches every status, to make sure the model is exercised.
#[test]
fn model_reaches_every_status() {
    let mut ops = std::vec![
        Op::Create { total: 1_000, wages_pct: 40, wait: 60, extra: 5 * DAY },
        Op::Create { total: 500, wages_pct: 100, wait: 60, extra: 5 * DAY },
        Op::Create { total: 300, wages_pct: 10, wait: 60, extra: 5 * DAY },
    ];
    for p in 0..3 {
        ops.push(Op::Deposit { p, kind: 6 });
        ops.push(Op::Collect(p));
    }
    ops.extend([Op::Declare(0), Op::Raise(0, 0), Op::Raise(0, 1), Op::Settle(0)]);
    ops.extend([Op::Declare(1), Op::Raise(1, 0), Op::Raise(1, 0), Op::Raise(1, 1), Op::Declare(1), Op::Skip(61), Op::Release(1)]);
    ops.extend([Op::Raise(2, 0), Op::Refund(2), Op::Skip(10 * DAY), Op::Refund(2), Op::Deposit { p: 0, kind: 7 }, Op::Sweep(0)]);
    assert_eq!(run(ops), std::vec![Status::Settled, Status::Paid, Status::Refunded]);
}
