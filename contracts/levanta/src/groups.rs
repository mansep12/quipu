use soroban_sdk::{contracttype, Address, BytesN, Env};

use crate::{
    errors::Error,
    events::{GroupApproved, GroupCreated},
    proof::is_canonical,
    storage::{self, Key},
};

pub const MIN_MEMBERS: u32 = 10;
/// Tree depth 10.
pub const MAX_MEMBERS: u32 = 1024;
pub const MIN_THRESHOLD: u32 = 2;

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Group {
    pub company: Address,
    pub contractor: Address,
    pub token: Address,
    pub company_payout: Address,
    pub contractor_payout: Address,
    pub root: BytesN<32>,
    pub members: u32,
    pub threshold: u32,
    pub approved: bool,
}

/// At least 2, so one person cannot freeze alone; at most 20% of the group,
/// so the company cannot pick a threshold nobody can reach.
pub fn threshold_allowed(members: u32, threshold: u32) -> bool {
    (MIN_THRESHOLD..=members / 5).contains(&threshold)
}

#[allow(clippy::too_many_arguments)]
pub fn create(
    e: &Env,
    company: Address,
    contractor: Address,
    token: Address,
    company_payout: Address,
    contractor_payout: Address,
    root: BytesN<32>,
    members: u32,
    threshold: u32,
) -> Result<u32, Error> {
    company.require_auth();
    if !(MIN_MEMBERS..=MAX_MEMBERS).contains(&members) {
        return Err(Error::BadGroupSize);
    }
    if !threshold_allowed(members, threshold) {
        return Err(Error::BadThreshold);
    }
    if !is_canonical(&root) {
        return Err(Error::NotCanonical);
    }
    let id = storage::next_id(e, &Key::NextGroup);
    let g = Group {
        company,
        contractor,
        token,
        company_payout,
        contractor_payout,
        root,
        members,
        threshold,
        approved: false,
    };
    storage::set_group(e, id, &g);
    GroupCreated { group: id }.publish(e);
    Ok(id)
}

/// The contractor repeats the list, the threshold and where its money goes, so its
/// signature covers them and it cannot approve a group it did not see.
pub fn approve(
    e: &Env,
    id: u32,
    root: BytesN<32>,
    threshold: u32,
    token: Address,
    contractor_payout: Address,
) -> Result<(), Error> {
    let mut g = storage::group(e, id)?;
    g.contractor.require_auth();
    if g.approved {
        return Err(Error::AlreadyApproved);
    }
    if g.root != root || g.threshold != threshold || g.token != token || g.contractor_payout != contractor_payout {
        return Err(Error::GroupMismatch);
    }
    g.approved = true;
    storage::set_group(e, id, &g);
    storage::extend_instance(e);
    GroupApproved { group: id }.publish(e);
    Ok(())
}
