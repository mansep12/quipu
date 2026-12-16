use soroban_sdk::{contracttype, token::TokenClient, Address, BytesN, Env};

use crate::{
    errors::Error,
    events::{Claimed, Declared, Frozen, Funded, HandRaised, Owed, Paid, PaymentCreated, Refunded, Settled, Swept},
    groups::Group,
    proof::{self, Proof},
    storage::{self, Key},
};

pub const MIN_WAIT: u64 = 60;
pub const MAX_WAIT: u64 = 30 * 86_400;
pub const MAX_TERM: u64 = 90 * 86_400;
pub const MAX_ROUNDS: u32 = 3;

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Status {
    Created = 0,
    Funded = 1,
    Waiting = 2,
    Frozen = 3,
    Paid = 4,
    Settled = 5,
    Refunded = 6,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Payment {
    pub group: u32,
    pub total: i128,
    pub wages: i128,
    pub mailbox: Address,
    pub wait: u64,
    pub deadline: u64,
    pub round: u32,
    pub reports: u32,
    pub wait_ends: u64,
    pub status: Status,
}

fn now(e: &Env) -> u64 {
    e.ledger().timestamp()
}

fn load(e: &Env, id: u32) -> Result<(Payment, Group), Error> {
    let p = storage::payment(e, id)?;
    let g = storage::group(e, p.group)?;
    Ok((p, g))
}

fn require_status(p: &Payment, status: Status) -> Result<(), Error> {
    if p.status == status {
        Ok(())
    } else {
        Err(Error::BadStatus)
    }
}

/// Tries to send `amount` and returns what was sent. `try_transfer` catches the
/// token's errors and traps (no trustline, limit, frozen, merged account) and the host
/// rolls the failed call back. Running out of budget is not caught: the whole call fails.
fn send(e: &Env, token: &TokenClient, to: &Address, amount: i128) -> i128 {
    if amount <= 0 {
        return 0;
    }
    match token.try_transfer(&e.current_contract_address(), to, &amount) {
        Ok(Ok(())) => amount,
        _ => 0,
    }
}

/// Adds the amounts to what the payment owes, then sends each party its share on its
/// own, so a payout account that cannot receive never holds the other party's money.
/// What fails stays owed for `claim`. Returns (sent to company, sent to contractor).
fn pay_out(e: &Env, id: u32, g: &Group, to_company: i128, to_contractor: i128) -> (i128, i128) {
    let before = storage::owed(e, id);
    let owed = (before.0 + to_company, before.1 + to_contractor);
    storage::set_owed(e, id, owed);
    let token = TokenClient::new(e, &g.token);
    let sent = (
        send(e, &token, &g.company_payout, owed.0),
        send(e, &token, &g.contractor_payout, owed.1),
    );
    let left = (owed.0 - sent.0, owed.1 - sent.1);
    storage::set_owed(e, id, left);
    if left != (0, 0) || before != (0, 0) {
        Owed { payment: id, to_company: left.0, to_contractor: left.1 }.publish(e);
    }
    sent
}

pub fn create(
    e: &Env,
    group: u32,
    total: i128,
    wages: i128,
    mailbox: Address,
    wait: u64,
    deadline: u64,
) -> Result<u32, Error> {
    let g = storage::group(e, group)?;
    g.company.require_auth();
    // The mailbox gives this contract an allowance; without its signature anyone
    // could point a new payment at somebody else's mailbox.
    mailbox.require_auth();
    if !g.approved {
        return Err(Error::GroupNotApproved);
    }
    if wages <= 0 || wages > total {
        return Err(Error::BadAmounts);
    }
    let t = now(e);
    if !(MIN_WAIT..=MAX_WAIT).contains(&wait) || deadline < t + wait || deadline > t + MAX_TERM {
        return Err(Error::BadTimes);
    }
    if storage::mailbox_used(e, &mailbox) {
        return Err(Error::MailboxUsed);
    }
    let id = storage::next_id(e, &Key::NextPayment);
    let p = Payment {
        group,
        total,
        wages,
        mailbox: mailbox.clone(),
        wait,
        deadline,
        round: 0,
        reports: 0,
        wait_ends: 0,
        status: Status::Created,
    };
    storage::mark_mailbox(e, &mailbox);
    storage::set_payment(e, id, &p);
    PaymentCreated { payment: id, group }.publish(e);
    Ok(id)
}

/// Only while a declaration still fits before the deadline, so a funded payment can
/// always be declared at least once.
fn collectable(e: &Env, p: &Payment) -> bool {
    p.status == Status::Created && now(e) + p.wait <= p.deadline
}

pub fn collect(e: &Env, id: u32) -> Result<(), Error> {
    let (mut p, g) = load(e, id)?;
    require_status(&p, Status::Created)?;
    if !collectable(e, &p) {
        return Err(Error::TooLate);
    }
    let token = TokenClient::new(e, &g.token);
    let balance = token.balance(&p.mailbox);
    if balance < p.total {
        return Err(Error::InsufficientDeposit);
    }
    p.status = Status::Funded;
    storage::set_payment(e, id, &p);

    let me = e.current_contract_address();
    let held = token.balance(&me);
    token.transfer_from(&me, &p.mailbox, &me, &p.total);
    if token.balance(&me) - held != p.total {
        // Returning an error undoes the whole call, status included.
        return Err(Error::InsufficientDeposit);
    }
    // The surplus is a courtesy: if it cannot be sent it stays in the mailbox for `sweep`.
    let surplus = balance - p.total;
    if surplus > 0 {
        let _ = token.try_transfer_from(&me, &p.mailbox, &g.company_payout, &surplus);
    }
    Funded { payment: id, amount: p.total }.publish(e);
    Ok(())
}

/// Returns late or incomplete deposits to the company. While a payment can still be
/// collected, its mailbox is left alone so the company can finish the deposit.
pub fn sweep(e: &Env, id: u32) -> Result<i128, Error> {
    let (p, g) = load(e, id)?;
    if collectable(e, &p) {
        return Err(Error::TooEarly);
    }
    let token = TokenClient::new(e, &g.token);
    let amount = token.balance(&p.mailbox);
    if amount <= 0 {
        return Err(Error::NothingToSweep);
    }
    storage::extend_instance(e);
    token.transfer_from(&e.current_contract_address(), &p.mailbox, &g.company_payout, &amount);
    Swept { payment: id, amount }.publish(e);
    Ok(amount)
}

pub fn declare(e: &Env, id: u32) -> Result<(), Error> {
    let (mut p, g) = load(e, id)?;
    g.contractor.require_auth();
    if p.status != Status::Funded && p.status != Status::Frozen {
        return Err(Error::BadStatus);
    }
    if p.round >= MAX_ROUNDS {
        return Err(Error::NoRoundsLeft);
    }
    let wait_ends = now(e) + p.wait;
    if wait_ends > p.deadline {
        return Err(Error::TooLate);
    }
    p.round += 1;
    p.reports = 0;
    p.wait_ends = wait_ends;
    p.status = Status::Waiting;
    storage::set_payment(e, id, &p);
    Declared { payment: id, round: p.round, wait_ends }.publish(e);
    Ok(())
}

pub fn raise_hand(e: &Env, id: u32, proof: Proof, code: BytesN<32>) -> Result<u32, Error> {
    let (mut p, g) = load(e, id)?;
    require_status(&p, Status::Waiting)?;
    if now(e) > p.wait_ends {
        return Err(Error::TooLate);
    }
    if !proof::is_canonical(&code) {
        return Err(Error::NotCanonical);
    }
    if storage::code_used(e, id, &code) {
        return Err(Error::AlreadyReported);
    }
    let topic = proof::topic(e, id, p.round);
    if !proof::verify(e, &proof, &g.root, &code, &topic) {
        return Err(Error::InvalidProof);
    }
    storage::mark_code(e, id, &code);
    p.reports += 1;
    let frozen = p.reports >= g.threshold;
    if frozen {
        p.status = Status::Frozen;
    }
    storage::set_payment(e, id, &p);
    HandRaised { payment: id, round: p.round, reports: p.reports }.publish(e);
    if frozen {
        Frozen { payment: id, round: p.round }.publish(e);
    }
    Ok(p.reports)
}

pub fn release(e: &Env, id: u32) -> Result<(), Error> {
    let (mut p, g) = load(e, id)?;
    require_status(&p, Status::Waiting)?;
    if now(e) <= p.wait_ends {
        return Err(Error::TooEarly);
    }
    p.status = Status::Paid;
    storage::set_payment(e, id, &p);
    let (_, sent) = pay_out(e, id, &g, 0, p.total);
    Paid { payment: id, amount: sent }.publish(e);
    Ok(())
}

pub fn settle(e: &Env, id: u32) -> Result<(), Error> {
    let (mut p, g) = load(e, id)?;
    require_status(&p, Status::Frozen)?;
    if now(e) <= p.deadline {
        g.contractor.require_auth();
    }
    p.status = Status::Settled;
    storage::set_payment(e, id, &p);
    let (to_company, to_contractor) = pay_out(e, id, &g, p.wages, p.total - p.wages);
    Settled { payment: id, to_company, to_contractor }.publish(e);
    Ok(())
}

pub fn refund(e: &Env, id: u32) -> Result<(), Error> {
    let (mut p, g) = load(e, id)?;
    require_status(&p, Status::Funded)?;
    if now(e) <= p.deadline {
        return Err(Error::TooEarly);
    }
    p.status = Status::Refunded;
    storage::set_payment(e, id, &p);
    let (sent, _) = pay_out(e, id, &g, p.total, 0);
    Refunded { payment: id, amount: sent }.publish(e);
    Ok(())
}

/// Sends what an ended payment still owes to the same fixed payout addresses.
/// Returns the amount sent; what still fails stays owed.
pub fn claim(e: &Env, id: u32) -> Result<i128, Error> {
    let (_, g) = load(e, id)?;
    if storage::owed(e, id) == (0, 0) {
        return Err(Error::NothingOwed);
    }
    storage::extend_instance(e);
    let (to_company, to_contractor) = pay_out(e, id, &g, 0, 0);
    Claimed { payment: id, to_company, to_contractor }.publish(e);
    Ok(to_company + to_contractor)
}

pub fn owed(e: &Env, id: u32) -> Result<(i128, i128), Error> {
    storage::payment(e, id)?;
    Ok(storage::owed(e, id))
}

pub fn topic(e: &Env, id: u32) -> Result<BytesN<32>, Error> {
    let p = storage::payment(e, id)?;
    Ok(proof::topic(e, id, p.round))
}
