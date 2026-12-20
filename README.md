# Quipu

A company deposits a contractor's monthly payment in a Stellar contract. The contractor collects it only if the workers do not report, anonymously, that their wages are unpaid. Stellar testnet only.

A quipu is an account kept in knots, the way accounts were kept in the Andes for centuries. Built for the Build Your Bridge hackathon with ZK on Soroban and Fystack.

- Demo video: TODO(video)
- Live demo: TODO(demo url)
- License: MIT for the code in this repository (`LICENSE`). The proof library `snarkjs` and its dependencies are GPL-3.0, so a build that includes them is distributed under the terms of the GPL
- Photographs on the home page: Inka khipu, c. 1400–1532, The Cleveland Museum of Art (1940.469), public domain

## The problem

A hospital pays a cleaning contractor 100 USDC a month. 70 of that is meant for the cleaners' wages. If the contractor keeps the money, the cleaners wait. If they complain, they risk the job, so many say nothing. The hospital hears about it late, if at all, and has no simple way to hold the payment back.

## How it works

1. **The workers join.** Each worker gets an invitation and makes a secret on their own phone. Only a public fingerprint of that secret goes into a list. The list is fixed in the contract, and the contractor approves it.
2. **The company deposits 100.** The money goes through a Fystack wallet to a one-time account, then the contract pulls it in.
3. **The contractor says the wages are paid.** A waiting period starts (120 seconds in the demo). During it, any worker can press "I was not paid". The phone makes a proof that says "I am one of the people on the list" without saying which one. Each person can report once per round.
4. **The contract decides.**
   - Fewer reports than the threshold: all 100 go to the contractor.
   - Enough reports (3 in the demo): the payment freezes. The contractor can accept: 70 (the wages) go back to the company and 30 go to the contractor. Or the contractor pays the wages and declares again, up to 3 rounds. If the deadline passes, anyone can close it the same way.
   - Nobody declares before the deadline: all 100 go back to the company.

The contract does not check that wages reach the workers. It only checks that enough workers said they did not.

The page "Who reported?" of any payment shows everything the network kept of each report, next to the list of people, so anybody can try to find out who sent it.

## What is new here

- The release condition is a group of people who stay unnamed. This is ZK on Soroban: the contract checks a zero-knowledge proof (Groth16, Semaphore v4) with Stellar's BN254 functions. One report costs about 27 million instructions in the contract tests.
- A custodial wallet cannot call a contract, so a one-time "mailbox" account carries the deposit. Its key is disabled once it has given the contract an allowance. See `docs/ARCHITECTURE.md`.
- A payout account that cannot receive does not trap the other side's money. The unpaid share is recorded and sent later with `claim`.

## Stellar pieces used

| Piece | What for | Where |
|---|---|---|
| Soroban smart contract (Rust, soroban-sdk 30) | Groups, payments, states, payouts | `contracts/levanta/src/` |
| BN254 host functions (pairing check, multi-scalar multiplication) | Check the anonymous proof on chain | `contracts/levanta/src/proof.rs` |
| Stellar Asset Contract of USDC (`approve`, `transfer_from`, `transfer`) | Pull the deposit, pay out | `contracts/levanta/src/payments.rs` |
| Classic accounts: trustline, signer weights, thresholds | Create the mailbox and disable its key | `packages/payments/src/stellar.ts` |
| Classic USDC payment | The 0.01 USDC payment that makes Fystack read a balance | `packages/payments/src/stellar.ts` (`nudge`) |
| Soroban RPC and Horizon | Simulate, send, read state, verify the mailbox | `packages/payments/src/chain.ts` |
| OpenZeppelin Relayer Channels | Sends calls anyone may make (reports, collect, release) | `packages/payments/src/contract.ts` |
| Stellar Expert | Links to every transaction | `packages/payments/src/stellar.ts` (`txUrl`) |
| Semaphore v4 (not Stellar), depth 10 | Proof in the browser | `packages/alarm/src/index.ts` |

## Fystack

Fystack Sandbox (API and SDK `@fystack/sdk`) holds the company and contractor wallets. The code in `packages/payments/src/fystack.ts` creates wallets, enables USDC, reads balances, requests withdrawals with an idempotency key, and verifies signed webhooks. A person must still approve each withdrawal in Fystack.

What we saw in the Sandbox, in our own test runs (one wallet, a few runs, cause not known):

- USDC sent by an ordinary payment showed up in Fystack within seconds.
- USDC sent by a contract arrived on the network but Fystack did not show it. It was still missing after six minutes.
- After an ordinary USDC payment of 0.01 to that wallet, Fystack showed the full balance, including the contract's payment. 0.001 did not.
- So the app ends every real payment with a 0.01 USDC payment to the payout wallet. Fystack's history lists only the 0.01, so the app links the large payment on the chain explorer.
- Fystack refuses two requests to the same method and path in the same second. `packages/payments/src/gate.ts` spaces them.

We ran one complete payment of 10 USDC from the app with Fystack at both ends: the app requested the withdrawal, a person approved it in Fystack, and the contract held the money 10 seconds after Fystack started sending it. Two reports froze the payment, the contractor declared again, and the full amount was [released](https://stellar.expert/explorer/testnet/tx/74b6f1a32e7b1c84c29c80109a5f45bddc19b869cb83b8d924e5df9acc074098) to the contractor's Fystack wallet, which showed it about 20 seconds later.

Not tested with Fystack itself: webhooks, which need a public address (the app asked for the withdrawal status instead), and retrying a failed withdrawal. Both are covered by tests with fakes. The public demo does not use Fystack for the deposit, because a person has to approve each withdrawal: the funder account sends the USDC.

## Live on testnet

Contract: `CDECSK7DO2HRHQKAJMATBNOC46PVGU2OVMBAZJNW2TSERUCUYSXZRBAB`

| What happened | Transaction |
|---|---|
| Frozen by three reports | [19813d...eecc](https://stellar.expert/explorer/testnet/tx/19813df3e020140741a34cd358b9da47926457d61560a7612309f9255992eecc) |
| Frozen by three separate browsers, none simulated | [c6dbb3...8165](https://stellar.expert/explorer/testnet/tx/c6dbb337b96ae41dfa477b12cb9406929a998ae27965ed202668160c869e8165) |
| The same payment, released after a second declaration | [ce895b...6c45](https://stellar.expert/explorer/testnet/tx/ce895b0579f238cd852204f3019966e530235b53d12f57bffe4f86779baa6c45) |
| Settled: 70 to the company, 30 to the contractor | [e0afb4...6631](https://stellar.expert/explorer/testnet/tx/e0afb43c780654b14063c8d7503cd3b61849d24bca91bbba454912547a256631) |
| Settled while the company's account could not receive | [8dcee9...e7ee](https://stellar.expert/explorer/testnet/tx/8dcee90f9b7b21654331fd0f3628f7def8ea5671012f9ff64110fcf44f2ce7ee) |
| The company's share claimed later | [a3fb75...6328](https://stellar.expert/explorer/testnet/tx/a3fb75b4a34a60a12fa611a98782640bb6f91cfd99a2af8c996f48e7c7b86328) |
| Deposit that came from a Fystack wallet, collected | [be386d...d97c](https://stellar.expert/explorer/testnet/tx/be386d59f50f7b99ca381ae0dddaf461fd86764ce44ae733e7b88a0968fcd97c) |

The deployed contract is byte for byte what `pnpm contract:build` produces from this repository (sha256 `3f79a38f...65e0d2`).

## Run it locally

You need Node 22, pnpm 12, Docker, and for the contract Rust with the `wasm32v1-none` target and Stellar CLI 30.1.0 at `.tools/stellar`.

```
pnpm install
pnpm db:up                       # Postgres on port 5434
cp .env.example .env.local       # fill in every value, see the comments in the file
cd app && ../node_modules/.bin/tsx scripts/setup-demo.ts   # prepares the demo accounts
pnpm --filter @levanta/app dev   # http://localhost:3100
```

You need testnet keys for a funder, a demo company and a demo contractor, a Fystack Sandbox workspace with two wallets (USDC enabled), an OpenZeppelin Channels testnet key, and a deployed contract (`pnpm contract:build`, then `pnpm --filter @levanta/payments exec tsx scripts/deploy.ts`). `NEXT_PUBLIC_MOCK=1` makes the screens run on fake data without a server.

## Publish it

The app is one long-lived Node process plus Postgres: it moves payments forward between requests, so it must not sleep: on a free plan that stops idle services, something has to call it every few minutes. `Dockerfile` builds it and `render.yaml` describes it for Render (the keys are typed in the dashboard, never in the file). We ran the same image with 512 MB of memory and half a CPU: four demos at once used 181 MB.

```
docker build -t levanta-app .
docker run --network host --env-file .env.local levanta-app   # http://localhost:3100
```

## Tests

| Command | Result when we ran it |
|---|---|
| `pnpm contract:test` | 75 passed, about 63 s. Unit, attack, time-boundary and random-sequence tests with a real Stellar Asset Contract |
| `pnpm --filter @levanta/alarm test` | 16 passed |
| `pnpm --filter @levanta/payments test` | 77 passed, 5 skipped. The skipped ones need `LIVE=1` and real keys |
| `pnpm --filter @levanta/app test` | 80 passed. Needs the Postgres from `pnpm db:up` |
| `pnpm --filter @levanta/app e2e` | 22 passed. Browser tests on fake data: phone and desktop, Spanish and English, mouse and keyboard |
| the same with `LIVE=1 BASE_URL=<server>` | 2 passed. Complete stories on testnet, one of them with three phones |
| `pnpm typecheck` | passes |

## Limits

- Testnet only. No professional audit. See `docs/SECURITY.md`.
- The contract cannot tell real workers from invented ones. Either side could add fake members.
- Small groups give little cover. The minimum is 10 people and the threshold is at most 20% of the group.
- In the demo, 21 of the 22 members are simulated (19 in the demo for three phones), and the demo keys sign for both company and contractor.
- The company alone sets the wages, the wait and the deadline. The contractor accepts by declaring.
- The XLM left in each mailbox (3 to 4 XLM) is locked forever, and its allowance expires after about six months.
- Nothing here is a legal contract, and we make no claim that a payment held this way is valid in any court.
- Screens are in Spanish and English.

## What comes next

- Receive Fystack webhooks on a public address.
- Let the contractor and the company sign with their own wallets instead of demo keys.
- Prove the number of members, or let workers check the list against the root in the app.
- An independent professional audit of the contract.
- Real mainnet USDC only after the audit.

More detail: `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `contracts/levanta/README.md`, `docs/INTERFACES.md`.
