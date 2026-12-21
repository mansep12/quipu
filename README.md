# quipu

A company deposits a contractor's monthly payment in a Stellar contract. The contractor collects it only if the workers do not report, anonymously, that their wages are unpaid. Stellar testnet only.

Built for the Build Your Bridge hackathon with ZK on Soroban and Fystack. A quipu is an account kept in knots, the way accounts were kept in the Andes for centuries.

- Demo video: https://www.youtube.com/watch?v=8mB6LIh7fWk
- Live demo: https://quipu.mansep.xyz

## The problem

A hospital pays a cleaning contractor 100 USDC a month. 70 of that is meant for the cleaners' wages. If the contractor keeps the money, the cleaners wait. If they complain, they risk the job, so many say nothing. The hospital hears about it late, if at all, and has no simple way to hold the payment back.

## How it works

1. **The workers join.** Each worker makes a secret on their own phone. Only a public fingerprint of it goes into a list. The list is fixed in the contract, and the contractor approves it.
2. **The company deposits 100.** The contract holds it.
3. **The contractor says the wages are paid.** A waiting period starts (120 seconds in the demo). During it, any worker can press "I was not paid". The phone makes a proof that says "I am one of the people on the list" without saying which one. Each person can report once per round.
4. **The contract decides.**
   - Fewer reports than the threshold: all 100 go to the contractor.
   - Enough reports (3 in the demo): the payment freezes. The contractor pays the wages and declares again, up to 3 rounds, or accepts a split: 70 back to the company, 30 to the contractor.
   - Nobody declares before the deadline: all 100 go back to the company.

The contract does not check that wages reach the workers. It only checks that enough workers said they did not.

## Stellar tools used

| Tool | What for | Where |
|---|---|---|
| Soroban smart contract (Rust, soroban-sdk 30) | Groups, payments, states, payouts | `contracts/levanta/src/` |
| ZK on Soroban: BN254 host functions | Check the anonymous proof on chain | `contracts/levanta/src/proof.rs` |
| Stellar Asset Contract of USDC | Pull the deposit, pay out | `contracts/levanta/src/payments.rs` |
| Classic accounts: trustline, signer weights | The one-time account that carries a deposit | `packages/payments/src/stellar.ts` |
| Soroban RPC and Horizon | Simulate, send, read state | `packages/payments/src/chain.ts` |
| OpenZeppelin Relayer Channels | Send the calls anyone may make (reports, collect, release) | `packages/payments/src/contract.ts` |
| Fystack Sandbox (API and `@fystack/sdk`) | Company and contractor wallets | `packages/payments/src/fystack.ts` |

**ZK on Soroban.** The worker's browser makes a Semaphore v4 proof (Groth16). The contract checks it with the pairing check and multi-scalar multiplication. One report costs about 27 million instructions in the contract tests.

**Fystack.** A custodial wallet cannot call a contract, so the deposit goes from the Fystack wallet to a one-time account, and the contract pulls it in. That account's key is disabled once it has given the contract an allowance. We ran one complete payment of 10 USDC with Fystack at both ends: the app requested the withdrawal, a person approved it in Fystack, two reports froze the payment, the contractor declared again, and the full amount was [released](https://stellar.expert/explorer/testnet/tx/74b6f1a32e7b1c84c29c80109a5f45bddc19b869cb83b8d924e5df9acc074098) to the contractor's Fystack wallet. Webhooks and retrying a failed withdrawal are tested only with fakes. The public demo does not use Fystack for the deposit, because a person has to approve each withdrawal.

## Live on testnet

Contract: [`CDECSK7DO2HRHQKAJMATBNOC46PVGU2OVMBAZJNW2TSERUCUYSXZRBAB`](https://stellar.expert/explorer/testnet/contract/CDECSK7DO2HRHQKAJMATBNOC46PVGU2OVMBAZJNW2TSERUCUYSXZRBAB)

- Frozen by three separate browsers, none simulated: [c6dbb3...8165](https://stellar.expert/explorer/testnet/tx/c6dbb337b96ae41dfa477b12cb9406929a998ae27965ed202668160c869e8165)
- The same payment, released after a second declaration: [ce895b...6c45](https://stellar.expert/explorer/testnet/tx/ce895b0579f238cd852204f3019966e530235b53d12f57bffe4f86779baa6c45)
- Settled, 70 to the company and 30 to the contractor: [e0afb4...6631](https://stellar.expert/explorer/testnet/tx/e0afb43c780654b14063c8d7503cd3b61849d24bca91bbba454912547a256631)
- A deposit that came from a Fystack wallet, collected: [be386d...d97c](https://stellar.expert/explorer/testnet/tx/be386d59f50f7b99ca381ae0dddaf461fd86764ce44ae733e7b88a0968fcd97c)

## Run it locally

You need Node 22, pnpm 12 and Docker, plus testnet keys, a Fystack Sandbox workspace with two wallets, an OpenZeppelin Channels testnet key and a deployed contract. `.env.example` lists every value.

```
pnpm install
pnpm db:up                       # Postgres on port 5434
cp .env.example .env.local       # fill in every value
cd app && ../node_modules/.bin/tsx scripts/setup-demo.ts   # prepares the demo accounts
pnpm --filter @levanta/app dev   # http://localhost:3100
```

`NEXT_PUBLIC_MOCK=1` makes the screens run on fake data, with no keys and no database. To deploy your own contract you need Rust with the `wasm32v1-none` target and Stellar CLI 30.1.0 at `.tools/stellar`: `pnpm contract:build`, then `pnpm --filter @levanta/payments exec tsx scripts/deploy.ts`.

## Tests

| Command | Result when we ran it |
|---|---|
| `pnpm contract:test` | 75 passed. Unit, attack, time-boundary and random-sequence tests |
| `pnpm --filter @levanta/alarm test` | 16 passed |
| `pnpm --filter @levanta/payments test` | 81 passed, 5 skipped (they need `LIVE=1` and real keys) |
| `pnpm --filter @levanta/app test` | 82 passed. Needs the Postgres from `pnpm db:up` |
| `pnpm --filter @levanta/app e2e` | 22 passed. Browser tests on fake data, phone and desktop, Spanish and English |
| the same with `LIVE=1 BASE_URL=<server>` | 2 passed. Complete stories on testnet, one of them with three phones |

## Limits

- Testnet only. No professional audit.
- The contract cannot tell real workers from invented ones. Either side could add fake members.
- In the demo, 21 of the 22 members are simulated, and the demo keys sign for both company and contractor.
- Nothing here is a legal contract, and we make no claim that a payment held this way is valid in any court.

License: MIT for the code in this repository (`LICENSE`). The proof library `snarkjs` and its dependencies are GPL-3.0, so a build that includes them is distributed under the terms of the GPL.

Photographs on the home page: Inka khipu, c. 1400–1532, The Cleveland Museum of Art (1940.469), public domain.

More detail on the contract: `contracts/levanta/README.md`.
