# levanta (Soroban contract)

A company deposits a contractor's payment. The contractor collects it unless enough
workers report, anonymously, that their wages are unpaid. One instance manages many
groups and payments. No admin, no upgrade. The interface is defined in
`docs/INTERFACES.md`, section 1.

## What it does

- **Groups.** The company registers the workers' list (a Semaphore root), the number of
  members (10 to 1,024) and how many reports freeze a payment (2 to 20% of the group).
  The contractor approves the same root and threshold before any payment can use it.
- **Payments.** The company and a one-time mailbox account sign `create_payment`. The
  mailbox has given this contract an allowance; `collect` pulls the deposit with
  `transfer_from` and returns any surplus to the company. `sweep` returns late or
  incomplete deposits to the company once the payment can no longer be collected.
- **Anonymous reports.** `raise_hand` checks a Semaphore v4 proof (depth 10) with the
  BN254 host functions, about 28M instructions. The topic is
  `sha256(xdr(contract) ‖ payment ‖ round)`, so a proof only works for one contract,
  payment and round, and each person reports once per round.

## States

```
Created --collect--> Funded --declare--> Waiting --release (after wait_ends)--> Paid
                       |                    |
                       |                    +--raise_hand reaches threshold--> Frozen
                       |                                                        |
                       |                    Waiting <--declare (max 3 rounds)---+
                       |                                                        |
                       +--refund (after deadline)--> Refunded     Settled <--settle
```

`raise_hand` is valid until `wait_ends` inclusive; `release` only after it. `settle`
needs the contractor until the deadline and anyone after it: wages go to the company,
the rest to the contractor. Status changes are saved before any transfer. Entries are
extended to 120 days (90-day maximum payment plus margin).

## Test and build

From the repository root:

```
pnpm contract:test     # unit, attack, boundary and property tests
pnpm contract:build    # wasm in contracts/levanta/target/wasm32v1-none/release/
```

Tests use a real Stellar Asset Contract and the proofs in
`packages/alarm/fixtures/` (made for the address `CADQ…P5KR`). The property tests run
random sequences of calls and time jumps against a model and check after every step
that the contract holds exactly what its open payments owe and that ended payments
never change.

## Known limits

- Not audited. Testnet only.
- The contract cannot check that `members` matches the root; the app must compare the
  published list with the root before anyone joins or approves.
- A tampered proof whose points are not on the curve makes the host abort the call
  instead of returning `InvalidProof`. Nothing changes either way.
- The mailbox allowance expires (at most about 180 days). A deposit sent to a locked
  mailbox after that cannot be recovered.
