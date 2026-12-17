# Architecture

This file describes the code as it is today. The exact function table of the contract is in `docs/INTERFACES.md`. Stellar testnet only.

## The pieces

| Piece | Folder | Job |
|---|---|---|
| Contract | `contracts/levanta/` | Holds the money, keeps the states, checks the anonymous proof, pays out. No admin, no upgrade |
| Alarm package | `packages/alarm/` | Makes identities, the group root and the proofs in the browser. Checks proofs on the server |
| Payments package | `packages/payments/` | Fystack, mailbox accounts, contract calls, webhook check. Server only |
| App | `app/` | Next.js screens and routes, plus Postgres for what the chain does not know |

The browser holds the worker's secret and makes the proof in a Web Worker. The server holds the demo keys, the list of members and the steps of each payment. The chain holds the money and the truth about each payment.

## Payment states

```mermaid
stateDiagram-v2
    [*] --> Created: create_payment
    Created --> Funded: collect
    Funded --> Waiting: declare
    Funded --> Refunded: refund after the deadline
    Waiting --> Paid: release after the wait
    Waiting --> Frozen: raise_hand reaches the threshold
    Frozen --> Waiting: declare again, up to 3 rounds
    Frozen --> Settled: settle
    Paid --> [*]
    Settled --> [*]
    Refunded --> [*]
```

- `Paid`: everything goes to the contractor. `Settled`: the wages go to the company and the rest to the contractor. `Refunded`: everything goes to the company.
- `settle` needs the contractor until the deadline. After it, anyone can call it.
- `collect` works only while one declaration still fits before the deadline. After that, `sweep` sends whatever is in the mailbox to the company.
- Each party's share is sent separately. If an account cannot receive, the payment still ends and that share stays owed until someone calls `claim`.
- The app has its own stages (`enrolling`, `preparing`, `created`, `live`, `done`) for what happens before and after the contract takes over.

## Flow of a report

```mermaid
sequenceDiagram
    participant W as Worker's phone
    participant S as App server
    participant C as Contract
    participant R as Relay (Channels)

    W->>S: read the list of members and the topic of this round
    Note over W: the proof code refuses a secret that is not in the list
    Note over W: makes the proof in a Web Worker, the secret stays here
    W->>S: proof and code, no session, no cookie
    S->>C: read state, group root, topic
    S->>S: check the proof off chain
    S->>R: raise_hand with the proof and the code
    R->>C: transaction
    C->>C: status Waiting, code unused, proof valid
    C-->>S: reports so far
    S-->>W: link to the transaction
    Note over C: at the threshold the payment becomes Frozen
```

- The topic is `sha256(contract, payment, round)`. A proof works for one contract, one payment and one round. The code (the nullifier) is different in each round, so rounds cannot be linked.
- The server checks the proof first because a wrong proof would cost a transaction fee.
- The server does not store a link between a report and a person. It stores the round and the transaction hash, which are public anyway.

## The mailbox account

**Why it exists.** Fystack can withdraw USDC to a Stellar address, but it cannot call a Soroban contract. The company's Fystack wallet therefore sends the deposit to a plain account (the mailbox). The contract then pulls the money from it with `transfer_from`, which needs an allowance.

**What is done to it.** `createMailbox` creates the account, adds the USDC trustline and gives the contract an allowance of 10^18 stroops for about six months. `lockMailbox` then sets its signing weight to 0, and reads trustline, allowance and weights from the network. The address is shown to nobody until that check passes. After that, nobody can move money out of the mailbox, except the contract through its allowance.

**Why it signs `create_payment`.** The allowance belongs to the mailbox, not to the payment. `collect` can be called by anyone and takes the money to the contract. If registering a payment did not need the mailbox's signature, anyone could register a payment that names somebody else's mailbox and collect that deposit for it. Each mailbox can be used once, and the key is disabled right after.

**Costs we accepted.** The XLM left in the mailbox (3 to 4 XLM) is locked forever. A deposit sent after the allowance expires cannot be recovered. A mailbox serves one payment, and a payment lasts at most 90 days.

## How the server survives a crash

Every action that changes something outside the database is a step, in `app/src/server/steps.ts`:

1. The step writes its intent (name, time) to the `steps` table.
2. It runs the action.
3. One database transaction marks the step done, with the transaction hash, the history rows and any other rows that must change with it.

On the next run of a payment:

- A step marked done is never run again.
- If a step has an intent but no result, the server first looks at the network (`check`): is there a group with this root, a payment with this mailbox, a deposit with this memo, a contract state that already moved? If so, it records the result and goes on.
- For steps that would do harm twice (a deposit, a new group, a new payment), a step with an intent and nothing visible on the network waits 75 seconds. A transaction lasts 60 seconds at most, so after that the first send can no longer land. Only then is it sent again.
- A rejection from the contract comes from the simulation, so nothing was sent and the step can be retried at once. Other errors back off from 3 to 60 seconds.
- If the contract already knows a mailbox, the server finds the payment id by scanning the contract.

`advance(paymentId)` runs the steps. It takes a Postgres advisory lock per payment, so two processes never advance the same payment. Everything signed by the funder account takes a second lock, because that account has one sequence number. To keep that queue short, each mailbox pays for creating its own group and payment, and calls anyone may make go through Channels. Creating a group or a payment takes its own lock, because the contract numbers them one by one and two simultaneous creations would expect the same number. If the process dies, Postgres releases the locks.

`advance` is started by the routes, by any read of a payment that is in progress, by the Fystack webhook, by a pass over every open payment once a minute (`app/src/instrumentation.ts`), and by `GET /api/jobs/advance` with `CRON_SECRET`. A webhook is not trusted: it only makes the next pass ask Fystack for the real withdrawal status. Webhooks are checked with Fystack's Ed25519 signature and de-duplicated by event key.

The mailbox secret is stored encrypted (AES-256-GCM, bound to the payment id) only until `lockMailbox` succeeds, then deleted.

## Main decisions and what we rejected

| Decision | Reason | Rejected |
|---|---|---|
| One contract, many groups and payments, no admin, no upgrade | Nobody, including us, can change the rules or take the money | An admin key for emergencies |
| The group root is fixed when the group is created, so everybody joins first | The contract stores one root | Adding members after the payment starts |
| Semaphore v4, depth 10, verifying key fixed in the contract code | Official artifacts, no trusted setup of our own, anyone can see which circuit is accepted | Our own circuit |
| Fixed message `1`, topic by payment and round | One report per person per round, nothing reusable across payments | A free message field |
| Threshold at least 2 and at most 20% of the group | One person cannot freeze alone, and the company cannot pick a threshold nobody can reach | A threshold set freely |
| Shares paid separately, with `owed` and `claim` | A closed or frozen account on one side cannot block the other side | Sending both shares in one step |
| `collect` only while a declaration still fits | A payment funded too late could never be declared and would sit until `refund` | Collecting at any time |
| The contractor's approval repeats root, threshold, token and payout address | Its signature covers where its money goes | Approving by group id only |
| Reports go through our server and a relay | A worker's phone has no XLM to pay a fee | The phone sends the transaction itself |
| Steps with saved intent in Postgres and advisory locks | Resume after a crash without paying twice | Doing the steps inside the route that started them |
| A 0.01 USDC classic payment after each real payout | It makes Fystack show the real balance | 0.001 USDC (did not work in our runs). A keyless bridge account that forwards the exact amount: it worked in a prototype but is more complex, and we kept the simpler way |
| Rate limits counted globally, never by IP | The app must not hold addresses | Per-IP limits |
| Demo members are simulated | One visitor cannot gather three reports | Asking visitors to bring friends |

Review notes on two of these rows (shares paid separately, `collect` timing) are in `docs/SECURITY.md`.
