#![no_std]
//! Levanta la Mano: a company's payment to a contractor that the contractor collects
//! only if the workers do not report, anonymously, that their wages are unpaid.
//! No admin, no upgrade. Testnet only, not audited.

use soroban_sdk::{contract, contractimpl, Address, BytesN, Env};

mod errors;
mod events;
mod groups;
mod payments;
mod proof;
mod storage;

pub use errors::Error;
pub use groups::Group;
pub use payments::{Payment, Status};
pub use proof::Proof;

#[contract]
pub struct Levanta;

#[contractimpl]
impl Levanta {
    #[allow(clippy::too_many_arguments)]
    pub fn create_group(
        e: Env,
        company: Address,
        contractor: Address,
        token: Address,
        company_payout: Address,
        contractor_payout: Address,
        root: BytesN<32>,
        members: u32,
        threshold: u32,
    ) -> Result<u32, Error> {
        groups::create(
            &e,
            company,
            contractor,
            token,
            company_payout,
            contractor_payout,
            root,
            members,
            threshold,
        )
    }

    pub fn approve_group(
        e: Env,
        group: u32,
        root: BytesN<32>,
        threshold: u32,
        token: Address,
        contractor_payout: Address,
    ) -> Result<(), Error> {
        groups::approve(&e, group, root, threshold, token, contractor_payout)
    }

    pub fn create_payment(
        e: Env,
        group: u32,
        total: i128,
        wages: i128,
        mailbox: Address,
        wait: u64,
        deadline: u64,
    ) -> Result<u32, Error> {
        payments::create(&e, group, total, wages, mailbox, wait, deadline)
    }

    pub fn collect(e: Env, payment: u32) -> Result<(), Error> {
        payments::collect(&e, payment)
    }

    pub fn sweep(e: Env, payment: u32) -> Result<i128, Error> {
        payments::sweep(&e, payment)
    }

    pub fn declare(e: Env, payment: u32) -> Result<(), Error> {
        payments::declare(&e, payment)
    }

    pub fn raise_hand(e: Env, payment: u32, proof: Proof, code: BytesN<32>) -> Result<u32, Error> {
        payments::raise_hand(&e, payment, proof, code)
    }

    pub fn release(e: Env, payment: u32) -> Result<(), Error> {
        payments::release(&e, payment)
    }

    pub fn settle(e: Env, payment: u32) -> Result<(), Error> {
        payments::settle(&e, payment)
    }

    pub fn refund(e: Env, payment: u32) -> Result<(), Error> {
        payments::refund(&e, payment)
    }

    /// Sends what an ended payment could not pay out before. Anyone can call it.
    pub fn claim(e: Env, payment: u32) -> Result<i128, Error> {
        payments::claim(&e, payment)
    }

    /// (company, contractor) amounts still owed by an ended payment.
    pub fn owed(e: Env, payment: u32) -> Result<(i128, i128), Error> {
        payments::owed(&e, payment)
    }

    pub fn get_group(e: Env, id: u32) -> Result<Group, Error> {
        storage::group(&e, id)
    }

    pub fn get_payment(e: Env, id: u32) -> Result<Payment, Error> {
        storage::payment(&e, id)
    }

    /// Topic of the current round; phones prove against it.
    pub fn topic(e: Env, payment: u32) -> Result<BytesN<32>, Error> {
        payments::topic(&e, payment)
    }
}

#[cfg(test)]
mod test;
