use soroban_sdk::{contracttype, Address, BytesN, Env};

use crate::{errors::Error, groups::Group, payments::Payment};

/// Ledgers in one day at 5 seconds per ledger.
const DAY: u32 = 17_280;
/// 120 days: payments last at most 90 days, plus a 30-day margin. Under the network
/// maximum (`max_entry_ttl` = 3,110,400). Each new entry pays rent for this long, so a
/// longer value would make every report more expensive for the relayer.
pub const EXTEND_TO: u32 = 120 * DAY;
/// Re-extend at most once a day, so repeated calls do not pay rent again.
const THRESHOLD: u32 = EXTEND_TO - DAY;

#[contracttype]
pub enum Key {
    NextGroup,
    NextPayment,
    Group(u32),
    Payment(u32),
    Mailbox(Address),
    Code(u32, BytesN<32>),
    Owed(u32),
}

pub fn extend_instance(e: &Env) {
    e.storage().instance().extend_ttl(THRESHOLD, EXTEND_TO);
}

fn set_persistent<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(e: &Env, key: &Key, value: &V) {
    let s = e.storage().persistent();
    s.set(key, value);
    s.extend_ttl(key, THRESHOLD, EXTEND_TO);
}

/// Returns the next id, starting at 1.
pub fn next_id(e: &Env, key: &Key) -> u32 {
    let id = e.storage().instance().get::<_, u32>(key).unwrap_or(0) + 1;
    e.storage().instance().set(key, &id);
    extend_instance(e);
    id
}

pub fn group(e: &Env, id: u32) -> Result<Group, Error> {
    e.storage().persistent().get(&Key::Group(id)).ok_or(Error::NotFound)
}

/// Also used to keep a group alive as long as its payments.
pub fn set_group(e: &Env, id: u32, g: &Group) {
    set_persistent(e, &Key::Group(id), g);
}

pub fn payment(e: &Env, id: u32) -> Result<Payment, Error> {
    e.storage().persistent().get(&Key::Payment(id)).ok_or(Error::NotFound)
}

/// Saves the payment and extends its group, which it reads until it ends.
pub fn set_payment(e: &Env, id: u32, p: &Payment) {
    set_persistent(e, &Key::Payment(id), p);
    e.storage()
        .persistent()
        .extend_ttl(&Key::Group(p.group), THRESHOLD, EXTEND_TO);
    extend_instance(e);
}

pub fn mailbox_used(e: &Env, mailbox: &Address) -> bool {
    e.storage().persistent().has(&Key::Mailbox(mailbox.clone()))
}

pub fn mark_mailbox(e: &Env, mailbox: &Address) {
    set_persistent(e, &Key::Mailbox(mailbox.clone()), &true);
}

pub fn code_used(e: &Env, payment: u32, code: &BytesN<32>) -> bool {
    e.storage().persistent().has(&Key::Code(payment, code.clone()))
}

pub fn mark_code(e: &Env, payment: u32, code: &BytesN<32>) {
    set_persistent(e, &Key::Code(payment, code.clone()), &true);
}

/// (company, contractor) amounts that could not be sent yet.
pub fn owed(e: &Env, payment: u32) -> (i128, i128) {
    e.storage().persistent().get(&Key::Owed(payment)).unwrap_or((0, 0))
}

pub fn set_owed(e: &Env, payment: u32, owed: (i128, i128)) {
    let key = Key::Owed(payment);
    if owed == (0, 0) {
        e.storage().persistent().remove(&key);
    } else {
        set_persistent(e, &key, &owed);
    }
}
