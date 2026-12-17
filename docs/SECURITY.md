# Security

Stellar testnet only. This is a hackathon project. It has had no professional audit and carries no legal claim: we do not say that a payment held by the contract is valid in any court or that it replaces a labor contract.

## What is protected, and against whom

| What | Against whom | How |
|---|---|---|
| Who reported | The company, the contractor, other workers, anyone reading the chain | A report is a proof that the sender is on the list, with a code that is different for each payment and each round. The chain shows the proof, the code and the time, and nothing that names the person. The secret is made on the worker's phone and never sent |
| One person freezing alone | Any single worker | Each person has one valid code per round, and the threshold is at least 2 |
| Reusing a report | Anyone | The proof covers one contract, one payment and one round. A code already used is refused. Values at or above the field size are refused, so `code + r` is not a second code |
| Taking the deposit | Anyone | A payment is registered only with the signatures of the company and the mailbox. The mailbox key is disabled, and the network confirms it before the address is shown |
| One side blocking the other's money | Either party | Each share is sent separately. A share that cannot be received stays owed, and anyone can call `claim` later |
| Tying the contractor to terms it did not see | The company | The contractor signs the root, threshold, token and its own payout address. If any of them differs from the group, the approval is refused |
| Changing the rules afterwards | Us, the company, the contractor | No admin and no upgrade. The verifying key is in the contract code |
| Stealing through the app's routes | Outside callers | Inputs are checked with zod, state-changing routes refuse other origins, the operator login is compared in constant time, webhooks need Fystack's signature, and nothing a caller sends is trusted over the chain |

Reports are relayed by our server and sent by a relay. Our routes do not log the body of a report, an invitation code, a commitment or an address, and the database stores an invitation only as a hash. Rate limits are counted globally, not by address.

## What is not protected

- **Fake members, added by either side.** The contract sees only the root of the list, not who is behind it. The company or the contractor could add invented people and then report with them. The company could freeze a payment on its own that way. `members` in the contract is declared, not proven. As far as we found in the code, the phone does not yet compare the list with the root on the chain, so a worker has to trust the list the app shows.
- **Small groups.** With 10 people, the sender of a report is one of 10. With a threshold of 2 or 3, a few reports in a short time narrow things down. Who gets an invitation is decided outside the app.
- **A person seeing the screen.** The worker's secret sits in the browser's local storage, not encrypted. Anyone who can use that browser can report as that worker, and clearing the storage loses the secret.
- **Our relay sees the internet address for a moment.** The phone sends the proof to our server, so our server can see the address while handling the request. We do not write it down, but we cannot prove that to you, and the hosting provider may keep its own logs. The join request also carries an invitation code and a fingerprint together. We do not store when someone joined and the list is stored shuffled, but a server that wanted to log both could link them. Run your own server if this matters.
- **Simulated members in the demo.** In the demo, 21 of 22 members are made by the server, and the server keeps their secrets. Two of them raise their hand on a timer in round 1. The demo does not show that 22 workers agree.
- **Demo keys sign for both parties.** The server holds keys that sign for the demo company and the demo contractor, so in the demo the server could act as either.
- **Colluding workers.** Enough workers can freeze a payment even if wages were paid. The effect is limited: frozen money is split as agreed, and the workers never receive it.
- **Wages are not checked.** The contract does not see whether wages reach the workers. The company sets wages, wait and deadline when it creates a payment. A very short wait (the minimum is 60 seconds) leaves little time to react.
- **The token.** Any token is accepted. A token that misbehaves harms only the payments made in it. A token that exhausts the call budget cannot be caught.
- **A tampered proof** with points off the curve makes the host abort the call instead of returning `InvalidProof`. Nothing changes either way.
- **The mailbox.** The XLM left in it (3 to 4 XLM) is locked forever. A deposit sent after its allowance expires (about six months) cannot be recovered.
- **Testnet.** Keys, Postgres and hosting are set up for a demo, not for money that matters.
- **No external audit.**

## Review of the contract

An independent AI review read the contract. It was not a professional audit and does not replace one. Its findings:

1. **A company payout account that could not receive blocked the contractor's money.** Fixed: shares are sent separately, the unpaid share is recorded as owed, and `claim` sends it later. Tests: `settle_pays_contractor_while_company_cannot_receive` and the other tests in `contracts/levanta/src/test/payouts.rs`. The same flow ran on testnet (see the README).
2. **A payment could be collected when no declaration could fit before the deadline.** Fixed: `collect` is refused after that point and `sweep` returns the money to the company. Test: `late_collect_is_refused_and_swept`.

It also suggested three improvements. Two are done: the verifying key is now part of the contract code instead of a value given at deployment, and the contractor's approval covers the token and its payout address. The third is partly done: `collect` now checks that exactly the expected amount arrived, but the contract still accepts any token, and it is meant only for issued assets such as USDC. Native XLM would get stuck in the mailbox.

The review found no way for an outsider to take or redirect money. It listed fake members (above) as a limit of the design, and that one remains. The 75 contract tests pass, including random sequences that check that the contract always holds exactly what its open payments and debts add up to.

## Secrets and keys

- `.env.local` is not in the repository. Never commit it.
- The mailbox secret is encrypted in the database until the key is disabled, then deleted.
- The Fystack and Channels keys, the funder key and the demo keys live only in the server environment.

## Report a problem

TODO(security contact): an email address or private issue link will go here. Until then, open an issue in the repository without exploit details and ask for a private channel. Do not test against real money: there is none here, and there should not be.
