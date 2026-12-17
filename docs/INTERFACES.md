# Interfaces

Single source of truth shared by the contract, the packages and the app. If code and this file disagree, stop and report it: do not change this file on your own.

Conventions: hex strings are lowercase, without `0x`. Amounts are strings with up to 7 decimals in TypeScript and `i128` stroops in the contract. Times are Unix seconds.

## 1. Contract `levanta` (Soroban, Rust, soroban-sdk 30)

One instance manages many groups and payments. No admin, no upgrade. Group and payment ids start at 1.

### Types

```rust
pub struct VerifyingKey { alpha: BytesN<64>, beta: BytesN<128>, gamma: BytesN<128>, delta: BytesN<128>, ic: Vec<BytesN<64>> } // ic has 5 points
pub struct Proof { a: BytesN<64>, b: BytesN<128>, c: BytesN<64> }

pub struct Group {
    company: Address, contractor: Address,
    token: Address,
    company_payout: Address, contractor_payout: Address, // where money is sent
    root: BytesN<32>, members: u32, threshold: u32,
    approved: bool,
}

pub enum Status { Created = 0, Funded = 1, Waiting = 2, Frozen = 3, Paid = 4, Settled = 5, Refunded = 6 } // u32

pub struct Payment {
    group: u32, total: i128, wages: i128, mailbox: Address,
    wait: u64, deadline: u64,        // seconds, unix time
    round: u32, reports: u32,        // reports of the current round
    wait_ends: u64,                  // 0 before the first declaration
    status: Status,
}
```

### Functions

| Function | Authorization | Requires | Effect |
|---|---|---|---|
| `create_group(company, contractor, token, company_payout, contractor_payout, root, members, threshold) -> u32` | company | 10 ≤ members ≤ 1024, 2 ≤ threshold ≤ members / 5, root < r | Pending group |
| `approve_group(group, root, threshold, token, contractor_payout)` | contractor | same values as the group, not approved yet | Activates it. The signature covers where the money goes |
| `create_payment(group, total, wages, mailbox, wait, deadline) -> u32` | company **and mailbox** | group approved, 0 < wages ≤ total, mailbox never used, 60 s ≤ wait ≤ 30 days, now + wait ≤ deadline ≤ now + 90 days | `Created` |
| `collect(payment)` | anyone | `Created`, now + wait ≤ deadline, mailbox balance ≥ total | Pulls `total` with `transfer_from` and checks it arrived; tries to send the surplus to `company_payout`; `Funded` |
| `sweep(payment) -> i128` | anyone | not `Created`, or too late to collect; balance > 0 | Sends late or incomplete deposits from the mailbox to `company_payout` |
| `declare(payment)` | contractor | `Funded` or `Frozen`, round < 3, now + wait ≤ deadline | round + 1, reports = 0, `Waiting`, `wait_ends = now + wait` |
| `raise_hand(payment, proof, code) -> u32` | anyone with a valid proof | `Waiting`, now ≤ wait_ends, code < r, code unused | reports + 1; `Frozen` when it reaches the threshold |
| `release(payment)` | anyone | `Waiting`, now > wait_ends | total to `contractor_payout`; `Paid` |
| `settle(payment)` | contractor, or anyone after the deadline | `Frozen` | wages to `company_payout`, rest to `contractor_payout`; `Settled` |
| `refund(payment)` | anyone | `Funded`, now > deadline | total to `company_payout`; `Refunded` |
| `claim(payment) -> i128` | anyone | something is owed | Tries again to send what a payout account could not receive; returns the amount sent |
| `owed(payment) -> (i128, i128)` | read | | Still owed to (company, contractor) |
| `get_group(id)`, `get_payment(id)`, `topic(payment) -> BytesN<32>` | read | | `topic` is for the current round |

**Payouts:** `release`, `settle` and `refund` send each party its share separately. If an account cannot receive, the payment still ends and that share stays owed until `claim`, so nobody can block the other party's money by closing an account.

**Verifying key:** fixed in the contract code. There is no constructor and no admin.

**Why the mailbox signs `create_payment`:** the mailbox gives the contract an allowance and then its key is disabled. Without its signature, anyone could register another payment that points to somebody else's mailbox and take the deposit.

### Anonymous proof

- Circuit: Semaphore v4, tree depth **10**, official artifacts 4.13.0.
- `topic = sha256(xdr(contract address) ‖ payment as u32 BE ‖ round as u32 BE)`
- Fixed message: the integer `1`.
- Semaphore hash: `h(x) = keccak256(x as 32 bytes BE) >> 8`
- Public signals, in order: `[root, code, h(message), h(topic)]`. `code` is the nullifier.
- Encoding: G1 = x ‖ y. G2 = x.c1 ‖ x.c0 ‖ y.c1 ‖ y.c0. 32 bytes big endian each.
- Reject any `code` or `root` ≥ r: `Bn254Fr::from_bytes` silently reduces.

### Errors

`1 NotFound, 2 BadGroupSize, 3 BadThreshold, 4 NotCanonical, 5 GroupMismatch, 6 AlreadyApproved, 7 GroupNotApproved, 8 BadAmounts, 9 BadTimes, 10 MailboxUsed, 11 BadStatus, 12 TooEarly, 13 TooLate, 14 NoRoundsLeft, 15 InsufficientDeposit, 16 AlreadyReported, 17 InvalidProof, 18 NothingToSweep, 20 NothingOwed`

### Events

`GroupCreated, GroupApproved, PaymentCreated, Funded, Declared{payment, round, wait_ends}, HandRaised{payment, round, reports}, Frozen{payment, round}, Paid, Settled, Refunded, Swept, Owed, Claimed`. `Paid`, `Settled` and `Refunded` carry only what arrived; `Owed` carries what is still owed. `payment` (or `group`) is a topic. `HandRaised` never includes anything about the person besides what the transaction already shows.

## 2. `packages/alarm` (browser and Node)

```ts
export const DEPTH = 10
export interface Identity { secret: string; commitment: string }          // secret never leaves the device; commitment is 64-char hex
export interface Report { proof: { a: string; b: string; c: string }; code: string } // hex
export interface Artifacts { wasm: string; zkey: string }                 // URLs in the browser, paths in Node
export function createIdentity(): Identity
export function commitmentOf(secret: string): string
export function groupRoot(commitments: string[]): string                  // order matters
export function isMember(secret: string, commitments: string[]): boolean
export function createReport(input: { secret: string; commitments: string[]; topic: string; artifacts: Artifacts }): Promise<Report>
export function checkReport(input: { report: Report; root: string; topic: string; vk: unknown }): Promise<boolean> // tests and server pre-check
// from "@levanta/alarm/server": one thread instead of one per CPU, about 150 MB instead of 800
export function useOneThread(): Promise<void>
```

Also produces, with `packages/alarm/scripts/fixtures.ts`:

- `packages/alarm/fixtures/vk.json`: `{ alpha, beta, gamma, delta, ic: [5 points] }` in hex, contract encoding.
- `packages/alarm/fixtures/reports.json`, for the contract tests: `{ contract, root, members: 10, reports: [{ payment, round, member, proof: {a,b,c}, code }], outsider: { payment: 1, round: 1, proof, code } }`. Contract address `CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR`. Reports for payment 1, rounds 1 to 3, members 0 to 2, and payment 2, round 1, members 0 and 1. `outsider` is a valid proof made with a different group.

## 3. `packages/payments` (server only)

```ts
export interface PaymentsConfig { rpcUrl; horizonUrl; networkPassphrase; contractId; usdcIssuer; channelsUrl; channelsApiKey; fystack: { apiKey; apiSecret; workspaceId }; funderSecret }

// Fystack
createWallet(name): Promise<{ walletId: string; address: string }>        // includes XLM funding on testnet and USDC enabled
usdcBalance(walletId): Promise<string>
requestWithdrawal({ walletId, to, amount, idempotencyKey }): Promise<{ id: string; status: string }>
withdrawalStatus(walletId, id): Promise<{ status: string; txHash?: string }>
verifyWebhook(rawBody: string, headers: Record<string, string>): Promise<FystackEvent> // throws on bad signature

// Stellar
createMailbox(): Promise<{ address: string; secret: string }>             // account, USDC trustline and allowance
lockMailbox(secret): Promise<void>                                        // disables the key and checks trustline, allowance and weights on the network
nudge(address): Promise<string>                                           // classic payment of 0.01 USDC so Fystack reads the real balance
txUrl(hash): string

// Entry point: createPayments(configFromEnv()) returns everything below; contract calls live in `.contract`
// Contract: one function per contract function, returning { hash, value }. hash is null when the call landed but its own transaction could not be read
// anyone-can-call functions go through Channels, with the funder account as fallback
```

Order to open a payment: `createMailbox` → `create_payment` signed by company and mailbox → `lockMailbox` → only then show or use the address.

## 4. App API

Types live in `app/src/lib/types.ts`. All inputs are validated with zod. No route logs an IP, an invitation code or a commitment next to a report.

### Life of a payment in the app

The group root is fixed when the group is created in the contract, so **everybody joins first**:

`enrolling` → (list full) → `preparing` → `created` → (deposit collected) → `funded` → contract states.

1. Creating a payment stores it in Postgres with its simulated members already enrolled, and returns invitations for the real ones. The mailbox is created and given its allowance right away, to save time.
2. When the last invitation is used, the list closes. The server creates the group, the contractor approves it, the payment is created with the mailbox signature, the mailbox is locked.
3. Deposit. Demo: the funder sends USDC (`simulatedDeposit: true`). Real: a Fystack withdrawal that a person approves.
4. `collect`, and from there the contract decides.

Every step is recorded before and after it runs, so it can resume after a crash without paying twice. Steps advance through one function, `advance(paymentId)`, protected by a Postgres advisory lock. It is triggered by the routes, by reads of a payment in progress, by the webhook and by the job route.

### Demo

22 members, threshold 3, 100 USDC with 70 in wages, 120-second wait, 30-minute deadline. One to three members are real people (`people`) and the rest are simulated. In round 1, simulated members raise the hands the real people cannot: two with one person, about 7 and 13 seconds after the declaration, and none with three. In later rounds no simulated member does. Payouts go to accounts of the project, and the USDC returns to the funder afterwards. Limits: 10 new demos per minute and 25 open at once, counted globally, never by IP.

### Routes

| Route | Does |
|---|---|
| `POST /api/demo` | `{ people: 1..3 }`. Creates a demo payment with one invitation per person → `DemoCreated` |
| `POST /api/payments` | Operator only. Creates a payment with a real Fystack deposit → `PaymentCreated` |
| `POST /api/payments/:id/deposit` | Operator only. Requests the Fystack withdrawal to the mailbox |
| `POST /api/operator` | `{ token }` → sets an httpOnly cookie. Compared in constant time with `OPERATOR_TOKEN` |
| `GET /api/payments/:id` | `PaymentView` |
| `GET /api/payments/:id/hands` | `RaisedHands`: what the network kept of each report, read from its transaction |
| `GET /api/groups/:id/members` | `GroupMembers`, in order |
| `GET /api/invitations/:code` | `InvitationPreview` |
| `POST /api/invitations/use` | Exchanges an invitation code and a commitment for a place in the list |
| `POST /api/payments/:id/declare` | Contractor declares. Demo: open to the visitor. Real: operator only |
| `POST /api/payments/:id/settle` | Contractor accepts. Same rule |
| `POST /api/reports` | Relays a report; no session, no cookie, no identifier |
| `POST /api/webhooks/fystack` | Signature, dedupe, then `advance` |
| `GET /api/jobs/advance` | Advances every open payment. Needs `CRON_SECRET`. The server also does this by itself every minute |

Real payments pay out to the two Fystack wallets and end with `nudge`. They have max(10, real people) members, completed with simulated ones; the threshold is 2 for 10 to 14 members and 3 from 15 up.

After a payment ends, `advance` calls `claim` while something is owed.
