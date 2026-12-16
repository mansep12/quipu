# levanta (Soroban contract)

A company deposits a contractor's payment. The contractor collects it unless enough
workers report, anonymously, that their wages are unpaid. One instance manages many
groups and payments. No admin, no upgrade, no constructor. The interface is defined in
`docs/INTERFACES.md`, section 1.

## What it does

- **Groups.** The company registers the workers' list (a Semaphore root), the number of
  members (10 to 1,024) and how many reports freeze a payment (2 to 20% of the group).
  The contractor approves by repeating the root, the threshold, the token and its own
  payout address, so its signature covers where the money goes.
- **Payments.** The company and a one-time mailbox account sign `create_payment`. The
  mailbox has given this contract an allowance. `collect` pulls exactly the total,
  checks that it arrived, and tries to return any surplus to the company. It only works
  while a declaration still fits before the deadline. `sweep` returns late, incomplete or
  leftover deposits to the company once the payment can no longer be collected.
- **Anonymous reports.** `raise_hand` checks a Semaphore v4 proof (depth 10) with the
  BN254 host functions, about 28M instructions. The verifying key is fixed in the wasm
  (`src/proof.rs`, same bytes as `packages/alarm/fixtures/vk.json`). The topic is
  `sha256(xdr(contract) ‖ payment ‖ round)`, so a proof only works for one contract,
  payment and round, and each person reports once per round.
- **Payouts never take each other hostage.** `release`, `settle` and `refund` send each
  party's share separately. If a payout account cannot receive (no trustline, frozen,
  merged), its share is recorded as owed and the payment still ends. `owed(payment)`
  shows it; anyone can call `claim(payment)` later to send it to the same addresses.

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
pnpm contract:test     # unit, attack, boundary and property tests (about a minute)
pnpm contract:build    # wasm in contracts/levanta/target/wasm32v1-none/release/
```

Tests use a real Stellar Asset Contract and the proofs in
`packages/alarm/fixtures/` (made for the address `CADQ…P5KR`). The property tests run
random sequences of calls, time jumps and payout accounts that stop and resume
receiving, and check after every step that the contract holds exactly what its open
payments and its debts add up to, and that ended payments never change.

## Known limits

- Not audited. Testnet only.
- **Fake members.** The contract only sees the root, not who is behind it. Either side
  could add made-up members to the list. Whoever holds them can report with them (the
  company could freeze a payment on its own), and a bigger list allows a higher
  threshold. `members` is declared, not proven. The app must show the list and check
  it against the root before anyone approves or joins.
- **The company alone sets wages, wait and deadline** when it creates a payment. The
  contractor accepts them by declaring; if it does not agree, it does not declare and
  the money is refunded after the deadline. A very short wait (minimum 60 seconds) can
  leave workers no time to react; that minimum is for demos.
- **Colluding workers.** Enough workers acting together can freeze a payment even if
  wages were paid. The result is limited: frozen money is split as agreed (wages to the
  company, the rest to the contractor), never kept by the workers.
- **Intended for issued assets such as USDC** through their Stellar Asset Contract.
  Any token is accepted, but a token that misbehaves only harms payments in that token.
  A token that exhausts the budget cannot be caught, so its payments could stay stuck.
- **The mailbox reserve is locked forever.** The mailbox key is disabled, so the XLM
  reserve of that account cannot be recovered. Its allowance also expires (at most about
  180 days); a deposit sent after that cannot be recovered either.
- A tampered proof whose points are not on the curve makes the host abort the call
  instead of returning `InvalidProof`. Nothing changes either way.
