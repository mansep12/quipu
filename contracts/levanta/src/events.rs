use soroban_sdk::contractevent;

#[contractevent]
pub struct GroupCreated {
    #[topic]
    pub group: u32,
}

#[contractevent]
pub struct GroupApproved {
    #[topic]
    pub group: u32,
}

#[contractevent]
pub struct PaymentCreated {
    #[topic]
    pub payment: u32,
    pub group: u32,
}

#[contractevent]
pub struct Funded {
    #[topic]
    pub payment: u32,
    pub amount: i128,
}

#[contractevent]
pub struct Declared {
    #[topic]
    pub payment: u32,
    pub round: u32,
    pub wait_ends: u64,
}

#[contractevent]
pub struct HandRaised {
    #[topic]
    pub payment: u32,
    pub round: u32,
    pub reports: u32,
}

#[contractevent]
pub struct Frozen {
    #[topic]
    pub payment: u32,
    pub round: u32,
}

/// Amounts below are what actually arrived. Anything that could not be sent is in `Owed`.
#[contractevent]
pub struct Paid {
    #[topic]
    pub payment: u32,
    pub amount: i128,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub payment: u32,
    pub to_company: i128,
    pub to_contractor: i128,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub payment: u32,
    pub amount: i128,
}

#[contractevent]
pub struct Swept {
    #[topic]
    pub payment: u32,
    pub amount: i128,
}

/// What is still owed for a payment after this call; `claim` sends it.
#[contractevent]
pub struct Owed {
    #[topic]
    pub payment: u32,
    pub to_company: i128,
    pub to_contractor: i128,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub payment: u32,
    pub to_company: i128,
    pub to_contractor: i128,
}
