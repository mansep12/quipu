# quipu

A company deposits a contractor's monthly payment in a Stellar contract. The contractor collects it only if the workers do not report, anonymously, that their wages are unpaid.

Built for the Build Your Bridge hackathon with ZK on Soroban and Fystack. A quipu is an account kept in knots, the way accounts were kept in the Andes for centuries.

[![Tests](https://github.com/mansep12/quipu/actions/workflows/ci.yml/badge.svg)](https://github.com/mansep12/quipu/actions/workflows/ci.yml)

**[Try the demo](https://quipu.mansep.xyz)** · **[Watch the video](https://www.youtube.com/watch?v=8mB6LIh7fWk)** · **[See the contract](https://stellar.expert/explorer/testnet/contract/CDECSK7DO2HRHQKAJMATBNOC46PVGU2OVMBAZJNW2TSERUCUYSXZRBAB)**

![A payment on the left and a worker's phone on the right. The worker presses "I was not paid", three reports arrive and the payment freezes.](.github/readme/demo.gif)

The demo running on Stellar testnet.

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

## Try it in five minutes

No sign-up, no wallet, no real money. One browser is enough: you play every role, and the demo signs for the company and the contractor.

1. Open https://quipu.mansep.xyz and press **Try the demo**.
2. Press **Join in this browser**, then **Join**. You are now one of the 22 workers. The deposit takes about 40 seconds.
3. Choose **Contractor** at the top. Press **I already paid the wages** and confirm. A wait of 2 minutes starts.
4. Choose **Worker**. Press **I was not paid** and confirm before the wait ends. Your browser makes the proof and the contract checks it.
5. Choose **Public**. Two more reports arrive, sent by our server with real proofs that the contract checks too. With 3 reports the payment is **Frozen**. That is about 2 minutes from the start.
6. Open **Who reported?** and try to find yourself in what the network kept.
7. Go back to **Contractor** and press **Accept**: 70 USDC return to the company and 30 go to the contractor.

Every step in the payment's history links to its transaction. **Try it with 3 phones** is the same story with three people, each reporting from their own phone.

| The contractor declares | What the network kept of each report |
|---|---|
| ![The contractor confirms that the wages were paid](.github/readme/declare.png) | ![Each report shows what it proves, the account that sent it and a code, but no name](.github/readme/who.png) |

## Stellar tools used

**Why Stellar.** The money and the rule live in the same place. The contract holds the USDC and checks each anonymous report. The one that reaches the threshold freezes the payment in that same transaction, with nobody in between. This is possible because Soroban has built-in functions to check this kind of proof inside a contract. The worker needs no wallet and no balance: another account sends the report and pays the fee. And anyone can check on the network what happened to the money, without learning who reported.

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

## One complete payment with Fystack

**Why Fystack.** A hospital and a cleaning contractor should not have to look after secret keys to use a contract. With Fystack each one has an MPC wallet: there is no seed phrase to keep, and a person approves the money before it leaves the company. Fystack takes care of the wallets at both ends, and the contract takes care of the rule in the middle: the contractor collects only if the workers do not report.

**How they connect.** A custodial wallet cannot call a contract. So the deposit goes from the Fystack wallet to a one-time account, and the contract pulls it in. That account's key is disabled once it has given the contract an allowance.

On 16 December 2026 we ran one payment of 10 USDC with Fystack wallets at both ends. It needed 2 reports to freeze.

| UTC | What happened | Transaction |
|---|---|---|
| 21:36:39 | The payment is created | [8254a7...46d7](https://stellar.expert/explorer/testnet/tx/8254a77653a08174a1763544ddbc93ad6a8ea00566a2f7af73f7d8af4e6f46d7) |
| 21:38:34 | **Fystack sends 10 USDC from the company's wallet**, after a person approved it | [b11efe...e01b](https://stellar.expert/explorer/testnet/tx/b11efe8795187d9885260e246b21cfbad0283606886aa25fb61525f34440e01b) |
| 21:38:44 | The contract collects the deposit | [be386d...d97c](https://stellar.expert/explorer/testnet/tx/be386d59f50f7b99ca381ae0dddaf461fd86764ce44ae733e7b88a0968fcd97c) |
| 21:38:54 | The contractor declares | [fffc6a...af41](https://stellar.expert/explorer/testnet/tx/fffc6af9b3633045f6df4dd57e6a1cad0856a6ec8cae69af914282018c02af41) |
| 21:39:04 | First report | [8cef86...02c9](https://stellar.expert/explorer/testnet/tx/8cef86055a58834534437dc9b952a4b00e8033e5c97d58deab057cf019fd02c9) |
| 21:39:14 | Second report: the payment freezes | [8d9f32...980c](https://stellar.expert/explorer/testnet/tx/8d9f323cb49ee98e55c2b5c0a778cd0d739860bf640138c8942e1e0bffd0980c) |
| 21:39:24 | The contractor declares again | [336d53...3721](https://stellar.expert/explorer/testnet/tx/336d530193c269e161a4b02ae718aaf168ff4df3eff6aa523a15c862dc683721) |
| 21:41:34 | **The contract pays 10 USDC to the contractor's Fystack wallet** | [74b6f1...4098](https://stellar.expert/explorer/testnet/tx/74b6f1a32e7b1c84c29c80109a5f45bddc19b869cb83b8d924e5df9acc074098) |
| 21:41:39 | We send 0.01 USDC to that wallet, so that Fystack updates its balance | [cfc391...ab61](https://stellar.expert/explorer/testnet/tx/cfc39188dbdca2474797303555dafe4372eae7382c55b0394dac773f8d02ab61) |

**Why the public demo deposits from a test account.** In quipu, a person has to approve every withdrawal from the company's Fystack wallet. That is the control a company wants over its money, but it would block an open demo: you would be stuck at the deposit until one of us approved it. So in the demo the deposit comes from a test account instead of Fystack. From there it follows the same path: the one-time account, the contract and the payout.

## Live on testnet

Contract: [`CDECSK7DO2HRHQKAJMATBNOC46PVGU2OVMBAZJNW2TSERUCUYSXZRBAB`](https://stellar.expert/explorer/testnet/contract/CDECSK7DO2HRHQKAJMATBNOC46PVGU2OVMBAZJNW2TSERUCUYSXZRBAB)

What happens in the demo happens on the network:

- The contract holds the money and decides when it moves.
- Every report carries an anonymous proof that the contract checks. Yours is made in your browser.
- The deposit and the payouts move test USDC.
- Every step in the history links to its transaction.

Some transactions to look at:

- Frozen by three separate browsers: [c6dbb3...8165](https://stellar.expert/explorer/testnet/tx/c6dbb337b96ae41dfa477b12cb9406929a998ae27965ed202668160c869e8165)
- The same payment, released after a second declaration: [ce895b...6c45](https://stellar.expert/explorer/testnet/tx/ce895b0579f238cd852204f3019966e530235b53d12f57bffe4f86779baa6c45)
- Settled, 70 to the company and 30 to the contractor: [e0afb4...6631](https://stellar.expert/explorer/testnet/tx/e0afb43c780654b14063c8d7503cd3b61849d24bca91bbba454912547a256631)

## Run it locally

To see only the screens, with sample data, you need Node 22 and pnpm 12. No keys and no database:

```
git clone https://github.com/mansep12/quipu.git
cd quipu
pnpm install
NEXT_PUBLIC_MOCK=1 pnpm --filter @levanta/app dev   # http://localhost:3100
```

The complete app also needs Docker, testnet keys, a Fystack Sandbox workspace with two wallets, an OpenZeppelin Channels testnet key and a deployed contract. `.env.example` lists every value.

```
pnpm db:up                       # Postgres on port 5434
cp .env.example .env.local       # fill in every value
cd app && ../node_modules/.bin/tsx scripts/setup-demo.ts   # prepares the demo accounts
pnpm --filter @levanta/app dev   # http://localhost:3100
```

To deploy your own contract you need Rust with the `wasm32v1-none` target and Stellar CLI 30.1.0 at `.tools/stellar`: `pnpm contract:build`, then `pnpm --filter @levanta/payments exec tsx scripts/deploy.ts`.

## Tests

| Command | Result when we ran it |
|---|---|
| `pnpm contract:test` | 75 passed. Unit, attack, time-boundary and random-sequence tests |
| `pnpm --filter @levanta/alarm test` | 16 passed |
| `pnpm --filter @levanta/payments test` | 81 passed, 5 skipped (they need `LIVE=1` and real keys) |
| `pnpm --filter @levanta/app test` | 84 passed. Needs the Postgres from `pnpm db:up` |
| `pnpm --filter @levanta/app e2e` | 23 passed. Browser tests on fake data, phone and desktop, Spanish and English |
| the same with `LIVE=1 BASE_URL=<server>` | 2 passed. Complete stories on testnet, one of them with three phones |

## Limits

- This is a demo on Stellar testnet.
- The phone trusts our server for the list of members. It does not yet compare that list with the one fixed in the contract.
- Outside the network there can be clues about who reported, for example if only one person was not paid. We cannot control that.
- Nothing here is a legal contract, and we make no claim that a payment held this way is valid in any court.

## License

MIT for the code in this repository.
