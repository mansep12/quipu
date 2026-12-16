use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    BadGroupSize = 2,
    BadThreshold = 3,
    NotCanonical = 4,
    GroupMismatch = 5,
    AlreadyApproved = 6,
    GroupNotApproved = 7,
    BadAmounts = 8,
    BadTimes = 9,
    MailboxUsed = 10,
    BadStatus = 11,
    TooEarly = 12,
    TooLate = 13,
    NoRoundsLeft = 14,
    InsufficientDeposit = 15,
    AlreadyReported = 16,
    InvalidProof = 17,
    NothingToSweep = 18,
    // 19 was BadKey: the verifying key is now fixed in the wasm.
    NothingOwed = 20,
}
