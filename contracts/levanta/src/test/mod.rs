//! Shared setup. Proofs come from `packages/alarm/fixtures`, made for the contract
//! address below, group of 10, payments 1 and 2.
extern crate std;

mod auth;
mod flows;
mod groups;
mod payouts;
mod props;
mod reports;
mod sweep;
mod times;

use crate::{Levanta, LevantaClient, Payment, Proof, Status};
use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, String as SString,
};
use std::sync::OnceLock;

pub const CONTRACT: &str = "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR";
pub const T0: u64 = 1_765_000_000;
pub const SEQ0: u32 = 1_000;
pub const DAY: u64 = 86_400;
pub const MAX_ENTRY_TTL: u32 = 3_110_400;
pub const WAIT: u64 = 3_600;
pub const DEADLINE: u64 = 10 * DAY;

pub struct Fixtures {
    pub vk: serde_json::Value,
    pub reports: serde_json::Value,
}

fn read(name: &str) -> serde_json::Value {
    let path = std::format!("{}/../../packages/alarm/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|_| panic!("missing fixture {path}"));
    serde_json::from_str(&text).unwrap()
}

pub fn fixtures() -> &'static Fixtures {
    static F: OnceLock<Fixtures> = OnceLock::new();
    F.get_or_init(|| Fixtures { vk: read("vk.json"), reports: read("reports.json") })
}

pub fn hex<const N: usize>(e: &Env, s: &str) -> BytesN<N> {
    let v: std::vec::Vec<u8> = (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
        .collect();
    BytesN::from_array(e, &v.try_into().unwrap())
}

pub fn root(e: &Env) -> BytesN<32> {
    hex(e, fixtures().reports["root"].as_str().unwrap())
}

fn proof_of(e: &Env, j: &serde_json::Value) -> (Proof, BytesN<32>) {
    let p = &j["proof"];
    let g = |k: &str| p[k].as_str().unwrap();
    (Proof { a: hex(e, g("a")), b: hex(e, g("b")), c: hex(e, g("c")) }, hex(e, j["code"].as_str().unwrap()))
}

/// Proof made by `member` for `payment` in `round`, if the fixtures have it.
pub fn try_report(e: &Env, payment: u32, round: u32, member: u32) -> Option<(Proof, BytesN<32>)> {
    fixtures().reports["reports"].as_array().unwrap().iter().find(|r| {
        r["payment"].as_u64() == Some(payment as u64)
            && r["round"].as_u64() == Some(round as u64)
            && r["member"].as_u64() == Some(member as u64)
    }).map(|r| proof_of(e, r))
}

pub fn report(e: &Env, payment: u32, round: u32, member: u32) -> (Proof, BytesN<32>) {
    try_report(e, payment, round, member).unwrap()
}

/// A valid proof for payment 1, round 1, made with a different group.
pub fn outsider(e: &Env) -> (Proof, BytesN<32>) {
    proof_of(e, &fixtures().reports["outsider"])
}

pub fn new_env() -> Env {
    let e = Env::default();
    e.ledger().with_mut(|l| {
        l.timestamp = T0;
        l.sequence_number = SEQ0;
        l.max_entry_ttl = MAX_ENTRY_TTL;
        l.min_persistent_entry_ttl = 120_960;
        l.min_temp_entry_ttl = 17_280;
    });
    e.mock_all_auths();
    e
}

pub fn deploy_at<'a>(e: &Env, address: &Address) -> LevantaClient<'a> {
    e.register_at(address, Levanta, ());
    LevantaClient::new(e, address)
}

pub struct Setup<'a> {
    pub e: Env,
    pub c: LevantaClient<'a>,
    pub token: TokenClient<'a>,
    pub asset: StellarAssetClient<'a>,
    pub company: Address,
    pub contractor: Address,
    pub company_payout: Address,
    pub contractor_payout: Address,
    pub group: u32,
}

impl Setup<'_> {
    /// Contract at the fixture address, a real Stellar asset whose issuer can freeze
    /// balances (to make payout accounts stop receiving) and group 1 (10 people,
    /// threshold 2) created and approved.
    pub fn new() -> Self {
        let e = new_env();
        let c = deploy_at(&e, &Address::from_string(&SString::from_str(&e, CONTRACT)));
        let sac = e.register_stellar_asset_contract_v2(Address::generate(&e));
        sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        let token = TokenClient::new(&e, &sac.address());
        let asset = StellarAssetClient::new(&e, &sac.address());
        let [company, contractor, company_payout, contractor_payout] = [0; 4].map(|_| Address::generate(&e));
        let group = c.create_group(&company, &contractor, &token.address, &company_payout, &contractor_payout, &root(&e), &10, &2);
        c.approve_group(&group, &root(&e), &2, &token.address, &contractor_payout);
        Setup { e, c, token, asset, company, contractor, company_payout, contractor_payout, group }
    }

    pub fn now(&self) -> u64 {
        self.e.ledger().timestamp()
    }

    pub fn at(&self, t: u64) {
        self.e.ledger().set_timestamp(t);
    }

    pub fn skip(&self, secs: u64) {
        self.at(self.now() + secs);
    }

    /// A fresh mailbox that already gave the contract an allowance, as `createMailbox` does.
    pub fn mailbox(&self) -> Address {
        let m = Address::generate(&self.e);
        self.token.approve(&m, &self.c.address, &(i64::MAX as i128), &(SEQ0 + MAX_ENTRY_TTL - 1));
        m
    }

    pub fn deposit(&self, mailbox: &Address, amount: i128) {
        self.asset.mint(mailbox, &amount);
    }

    /// Makes a payout account stop or resume receiving, like a removed trustline.
    pub fn receiving(&self, a: &Address, yes: bool) {
        self.asset.set_authorized(a, &yes);
    }

    pub fn owed(&self, id: u32) -> (i128, i128) {
        self.c.owed(&id)
    }

    pub fn bal(&self, a: &Address) -> i128 {
        self.token.balance(a)
    }

    /// Payment with wait WAIT and deadline now + DEADLINE.
    pub fn payment(&self, total: i128, wages: i128) -> (u32, Address) {
        let m = self.mailbox();
        let id = self.c.create_payment(&self.group, &total, &wages, &m, &WAIT, &(self.now() + DEADLINE));
        (id, m)
    }

    pub fn funded(&self, total: i128, wages: i128) -> (u32, Address) {
        let (id, m) = self.payment(total, wages);
        self.deposit(&m, total);
        self.c.collect(&id);
        (id, m)
    }

    pub fn get(&self, id: u32) -> Payment {
        self.c.get_payment(&id)
    }

    pub fn status(&self, id: u32) -> Status {
        self.get(id).status
    }

    pub fn raise(&self, id: u32, member: u32) -> u32 {
        let p = self.get(id);
        let (proof, code) = report(&self.e, id, p.round, member);
        self.c.raise_hand(&id, &proof, &code)
    }

    /// Declares and collects `threshold` (2) reports.
    pub fn freeze(&self, id: u32) {
        self.c.declare(&id);
        self.raise(id, 0);
        self.raise(id, 1);
        assert_eq!(self.status(id), Status::Frozen);
    }
}
